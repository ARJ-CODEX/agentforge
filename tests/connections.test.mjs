import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const C = require("../connections.js");
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
function storage() { const m = new Map(); return { getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),map:m }; }
function response(data, status=200, headers={}) {
  return { ok:status>=200&&status<300,status,headers:{get:(n)=>headers[n.toLowerCase()]||null},
    body:null,text:async()=>typeof data==="string"?data:JSON.stringify(data) };
}
function setup(fetchImpl) {
  const persistent=storage(),session=storage(),store=new C.ConnectionStore({persistent,session});
  return {persistent,session,store,client:new C.ConnectionClient(store,{fetch:fetchImpl,timeoutMs:1000})};
}
test("catalog covers GitHub and Cloudflare read/write/deploy/destructive tools",()=>{
  assert.ok(C.TOOLS.length>=39);
  for(const service of ["github","cloudflare"]) for(const access of C.ACCESS_LEVELS)
    assert.ok(C.TOOLS.some(t=>t.service===service&&t.access===access),`${service} ${access}`);
  for(const name of ["github_account","github_list_repositories","github_list_issues","github_list_pull_requests","github_list_actions_runs","github_list_releases","cloudflare_account","cloudflare_list_zones","cloudflare_list_dns_records","cloudflare_list_pages_projects","cloudflare_list_workers","cloudflare_pages_deployment_logs"])
    assert.ok(C.toolInfo(name),name);
});
test("credentials are separate, session by default, disconnect removes both stores",()=>{
  const {persistent,session,store}=setup(async()=>response({}));
  store.set("github",{token:"secret-token-value",status:"connected",persistence:"session"});
  assert.equal(persistent.map.has(C.STORAGE_KEY),false);
  assert.match(session.map.get(C.SESSION_KEY),/secret-token-value/);
  store.set("github",{persistence:"persistent"});
  assert.match(persistent.map.get(C.STORAGE_KEY),/secret-token-value/);
  assert.doesNotMatch(session.map.get(C.SESSION_KEY),/secret-token-value/);
  store.disconnect("github");
  assert.doesNotMatch(persistent.map.get(C.STORAGE_KEY),/secret-token-value/);
  assert.equal(store.get("github").expectedAccount,"ARJ-CODEX");
});
test("policy defaults read only and gates writes before network",async()=>{
  let calls=0; const {store,client}=setup(async()=>{calls++;return response({});});
  store.set("github",{token:"x".repeat(30),status:"connected"});
  await assert.rejects(()=>client.execute("github_create_issue",{owner:"ARJ-CODEX",repo:"agentforge",title:"x"}),/write access is disabled/);
  assert.equal(calls,0);
  assert.deepEqual(C.githubScopesForPolicy({read:true}),["read:user"]);
  assert.ok(C.githubScopesForPolicy({write:true,deploy:true}).includes("workflow"));
  assert.ok(C.cloudflareScopesForPolicy({write:true}).includes("dns.write"));
});
test("GitHub verify enforces ARJ-CODEX and captures scopes/rate limit",async()=>{
  const {store,client}=setup(async(url,opts)=>{
    assert.equal(opts.headers.Authorization,"Bearer "+"g".repeat(30));
    return response({login:"ARJ-CODEX",id:1},200,{"x-oauth-scopes":"read:user, repo","x-ratelimit-limit":"5000","x-ratelimit-remaining":"4999","x-ratelimit-reset":"2000000000"});
  });
  store.set("github",{token:"g".repeat(30),status:"setup-required"});
  const result=await client.verify("github");
  assert.equal(result.login,"ARJ-CODEX"); assert.equal(store.get("github").status,"connected");
  assert.deepEqual(store.get("github").scopes,["read:user","repo"]);
  assert.equal(store.get("github").rateLimit.remaining,4999);
});
test("GitHub account mismatch is honest and public test is anonymous",async()=>{
  const seen=[]; const {store,client}=setup(async(url,opts)=>{seen.push([url,opts.headers.Authorization]);return response(url.includes("/user")?{login:"someone-else"}:{full_name:"ARJ-CODEX/agentforge",private:false,default_branch:"main",owner:{login:"ARJ-CODEX"}});});
  store.set("github",{token:"g".repeat(30),status:"setup-required"});
  await assert.rejects(()=>client.verify("github"),/not expected ARJ-CODEX/);
  const pub=await client.testGitHubPublic();
  assert.equal(pub.authenticated,false); assert.equal(seen.at(-1)[1],undefined);
});
test("GitHub tools build official REST paths and bodies",async()=>{
  const seen=[]; const {store,client}=setup(async(url,opts)=>{seen.push([url,opts.method,opts.body]);return response({ok:true,id:7});});
  store.set("github",{token:"g".repeat(30),status:"connected",policy:{read:true,write:true,deploy:true,destructive:true}});
  await client.execute("github_create_issue",{owner:"ARJ-CODEX",repo:"agentforge",title:"Bug",body:"Details"});
  await client.execute("github_dispatch_workflow",{owner:"ARJ-CODEX",repo:"agentforge",workflow_id:"ci.yml",ref:"main",inputs:{x:"1"}});
  await client.execute("github_delete_release",{owner:"ARJ-CODEX",repo:"agentforge",release_id:7});
  assert.match(seen[0][0],/api\.github\.com\/repos\/ARJ-CODEX\/agentforge\/issues$/);
  assert.match(seen[1][0],/actions\/workflows\/ci\.yml\/dispatches$/);
  assert.equal(seen[2][1],"DELETE");
});
test("Cloudflare verify, envelope, DNS/Pages/Workers/logs/deploy paths",async()=>{
  const seen=[]; const {store,client}=setup(async(url,opts)=>{
    seen.push([url,opts.method,opts.body]);
    if(url.endsWith("/user/tokens/verify")) return response({success:true,result:{status:"active"}});
    if(url.includes("/accounts?")) return response({success:true,result:[{id:"acct1",name:"Main"}]});
    return response({success:true,result:{ok:true}});
  });
  store.set("cloudflare",{token:"c".repeat(40),status:"setup-required",policy:{read:true,write:true,deploy:true,destructive:true}});
  const verified=await client.verify("cloudflare"); assert.equal(verified.accounts[0].id,"acct1");
  await client.execute("cloudflare_create_dns_record",{zone_id:"zone1",type:"A",name:"www",content:"192.0.2.1",proxied:true});
  await client.execute("cloudflare_pages_deployment_logs",{project_name:"site",deployment_id:"dep1"});
  await client.execute("cloudflare_deploy_worker",{script_name:"api",code:"export default {fetch(){return new Response('ok')}}"});
  await client.execute("cloudflare_delete_dns_record",{zone_id:"zone1",record_id:"rec1"});
  assert.ok(seen.some(([u,m])=>u.includes("/zones/zone1/dns_records")&&m==="POST"));
  assert.ok(seen.some(([u])=>u.includes("/pages/projects/site/deployments/dep1/history/logs")));
  const deploy=seen.find(([u,m])=>u.includes("/workers/scripts/api")&&m==="PUT");
  assert.ok(deploy[2] instanceof FormData);
});
test("errors redact secrets, classify rate limits, audit has no token",async()=>{
  const secret="ghp_"+"x".repeat(40);
  const {persistent,store,client}=setup(async()=>response({message:`rate limit ${secret}`},403,{"retry-after":"60","x-ratelimit-remaining":"0"}));
  store.set("github",{token:secret,status:"connected"});
  await assert.rejects(()=>client.execute("github_account",{}),(e)=>e.kind==="rate-limit"&&e.retryAfterSeconds===60&&!e.message.includes(secret));
  assert.doesNotMatch(persistent.map.get(C.AUDIT_KEY),new RegExp(secret));
});
test("hostile identifiers and oversized responses are rejected",async()=>{
  const {store,client}=setup(async()=>response("x".repeat(1024*1024+1)));
  store.set("github",{token:"g".repeat(30),status:"connected"});
  await assert.rejects(()=>client.execute("github_get_repository",{owner:"../evil",repo:"x"}),/Invalid owner/);
  await assert.rejects(()=>client.execute("github_account",{}),/too large/);
});
test("OAuth helpers use device flow and PKCE without client secret",async()=>{
  const seen=[]; const {client}=setup(async(url,opts)=>{seen.push([url,String(opts.body)]);return response(url.includes("device/code")?{device_code:"d",user_code:"ABCD",verification_uri:"https://github.com/login/device",expires_in:900,interval:5}:{access_token:"token",scope:"read:user"});});
  const start=await client.githubDeviceStart("client-id",["read:user"]); assert.equal(start.user_code,"ABCD");
  const poll=await client.githubDevicePoll("client-id","d"); assert.equal(poll.access_token,"token");
  assert.ok(seen.every(([,body])=>!body.includes("client_secret")));
  const url=client.cloudflareOAuthUrl("cid","https://example.com/cb",["zone.read"],"s".repeat(64),"c".repeat(43));
  assert.match(url,/code_challenge_method=S256/); assert.doesNotMatch(url,/secret/);
});
test("UI/app integration: dedicated section, approval, exports exclude credentials",()=>{
  const app=read("app.js"),html=read("index.html"),ui=read("connections-ui.js"),core=read("core.js"),sw=read("sw.js");
  assert.match(app,/connections: renderConnections/);
  assert.match(app,/"connections", "Connections"/);
  assert.match(read("permission-runtime.js"),/connectionTool\.access !== "read"[\s\S]*always require approval/);
  assert.match(app,/AgentForgeConnectionsUI\.execute/);
  assert.match(html,/connections\.js/); assert.match(html,/connections-ui\.js/); assert.match(sw,/connections-ui\.js/);
  assert.match(ui,/ARJ-CODEX|DEFAULT_GITHUB_ACCOUNT/);
  assert.match(ui,/type.*password|input\("", "password"/);
  assert.doesNotMatch(core,/agentforge\.connections/,"workspace export state must not include connection store");
});
test("stress: 5000 policy/tool lookups and audit cap stay bounded",()=>{
  const {store}=setup(async()=>response({}));
  store.set("github",{token:"g".repeat(30),status:"connected",policy:{read:true,write:true}});
  for(let i=0;i<5000;i++) assert.ok(C.toolInfo("github_list_repositories"));
  for(let i=0;i<250;i++) store.audit({service:"github",action:"x",access:"read",resource:"r",result:"success"});
  assert.equal(store.auditLog().length,200);
});
