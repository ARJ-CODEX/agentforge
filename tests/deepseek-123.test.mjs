import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Core = require("../core.js");
const { parseCodeCommand } = require("../desktop/code-runner.js");
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");

test("node --run and git history patch forms are blocked, safe forms pass", () => {
  for (const cmd of ["node --run test", "node --run=test", "git log -p", "git log --patch",
    "git log -p -2", "git show HEAD", "git show", "git diff", "git diff -C", "git show -p HEAD:a.js"]) {
    assert.throws(() => parseCodeCommand(cmd), /blocked/, cmd);
  }
  for (const cmd of ["git log --oneline -5", "git show HEAD:src/a.js", "git diff --stat",
    "git diff --name-only", "git status", "node --test"]) {
    assert.doesNotThrow(() => parseCodeCommand(cmd), cmd);
  }
});

test("codeContext: one huge file cannot starve the rest", () => {
  const big = "function alpha() { return 1; }\n".repeat(20000);
  const project = { id: "p", name: "P", openFileIds: ["1"], files: [
    { id: "1", path: "big.js", draft: big },
    { id: "2", path: "small.js", draft: "function small() { return 2; }" },
    { id: "3", path: "other.js", draft: "function other() { return 3; }" },
    { id: "4", path: "fourth.js", draft: "function fourth() { return 4; }" }
  ] };
  const out = Core.codeContext(project, "1", "project", 20000, "");
  assert.ok(out.length <= 20000);
  assert.match(out, /function small/);
  assert.match(out, /function other/);
  assert.match(out, /function fourth/);
  // Many files: outlines/omitted note must fit inside the budget.
  const many = { id: "p", name: "P", openFileIds: ["1"], files: [
    { id: "1", path: "big.js", draft: big },
    ...Array.from({ length: 30 }, (_, i) => ({
      id: String(i + 2), path: `mod${i}.js`,
      draft: `function mod${i}() {}\n` + "x".repeat(4000)
    }))
  ] };
  const out2 = Core.codeContext(many, "1", "project", 30000, "");
  assert.ok(out2.length <= 30000);
  assert.match(out2, /outline only|Not included in full/);
});

test("data-loss paths surface instead of swallowing", () => {
  const app = read("app.js");
  assert.match(app, /corruptStateQuarantineFailed = true/);
  assert.match(app, /localStorage\.getItem\(key\) === value/);
  assert.match(app, /quarantined copy could not be saved/);
  assert.match(app, /if \(save\(true\) === false && !force\)/);
  assert.match(app, /Exit anyway/);
  assert.ok(!app.includes("store.clear()"), "syncMediaStore must not clear-then-restore");
  assert.match(app, /Never clear-then-restore/);
  assert.match(app, /registration\.waiting/);
  const main = read("desktop/main.js");
  assert.match(main, /Date\.now\(\) - exitedAt > 5000/);
  assert.match(main, /Resolve only after reaping/);
});
