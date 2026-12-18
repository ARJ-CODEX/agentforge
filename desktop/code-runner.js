"use strict";
/* AgentForge desktop code command runner by A.R.J.
   Clean-room design: one direct allowlisted command, no shell, native
   approval in the main process, workspace-root cwd guard, bounded
   output, secret-stripped environment, timeout with process-group /
   process-tree cleanup. Used for test/build verification from the
   coding workflow; never a general shell.
   MiniMax 1.2.1 hardening: inline-eval flags (node -e, python -c,
   php -r, ruby -e, deno/bun eval), remote-code fetchers (npx, dlx),
   git config/fsmonitor/pager/output escapes, and secret-file reads
   through git object syntax (git show HEAD:.env) are refused even
   though the executable itself is allowlisted. The cwd guard is
   fail-closed: no configured workspace root means no run. Runs are
   cancellable (AbortSignal / cancel(runId) / cancelAll) and bounded
   in concurrency. */
const fs = require("node:fs");
const path = require("node:path");

const ALLOWED_EXECUTABLES = new Set([
  "node", "npm", "pnpm", "yarn", "bun", "deno",
  "python", "python3", "pytest", "cargo", "go", "make",
  "git", "java", "mvn", "gradle", "gradlew", "dotnet", "php", "ruby", "bundle"
]);
const GIT_READ_ONLY = new Set(["status", "diff", "log", "show", "branch", "rev-parse"]);
const MAX_OUTPUT_CHARS = 200000;
const DEFAULT_MAX_CONCURRENT = 2;

/* Secret-bearing path segments, wherever they appear in a token:
   ".env", "HEAD:.env", "config/credentials.json", "x.pem:stream". */
const SECRET_TOKEN_RE = /(^|[/\\:])(\.env(\..*)?|\.envrc|\.git|\.docker|\.kube|\.ssh|\.aws|\.gnupg|\.npmrc|\.pypirc|\.netrc|\.git-credentials|id_(rsa|ed25519|ecdsa|dsa)(\..*)?|credentials(\..*)?|.*secret.*|.*\.pem|.*\.key|.*\.p12|.*\.pfx|.*\.keystore|.*\.jks)([/\\:]|$)/i;

/* Inline-code / code-loading flags per executable. Matching is on
   whole tokens plus bundled short flags (python -Ic, node -pe). */

/* Nested exec (pnpm/yarn/bundle exec <cmd>) must not launder a
   blocked command through an allowlisted wrapper (DeepSeek 1.2.3
   re-review): the nested command is validated by the same rules,
   shells/REPLs are refused outright, and package-manager nesting
   recurses. Global options before `exec` (pnpm --filter x exec …,
   yarn workspace x exec …) are skipped when locating it. */
const SHELL_OR_REPL = new Set(["sh","bash","zsh","fish","cmd","powershell","pwsh","irb","pry","rails-console","console"]);
function nestedExecViolation(name, args) {
  const at = args.findIndex((arg) => arg === "exec");
  if (at < 0) return "";
  let rest = args.slice(at + 1);
  while (rest[0] === "--") rest = rest.slice(1);
  if (!rest.length) return `${name} exec needs a command; bare exec is blocked.`;
  if (/[/\\]/.test(rest[0])) return `Path-qualified nested commands (${name} exec ${rest[0]}) are blocked; use the bare tool name.`;
  const nested = path.basename(rest[0]).toLowerCase().replace(/\.(exe|cmd|bat)$/i, "");
  if (SHELL_OR_REPL.has(nested)) return `${name} exec into a shell/REPL (${nested}) is blocked.`;
  if (nested === "rails" && ["console","c","runner","r"].includes(String(rest[1]||"").toLowerCase()))
    return `${name} exec rails console/runner is blocked.`;
  if (nested === "npx") return "npx downloads and runs remote code and is blocked.";
  const inner = inlineCodeViolation(nested, rest.slice(1));
  if (inner) return `${name} exec: ${inner}`;
  return "";
}
/* Install/add/update fetches and executes remote code (lifecycle
   scripts) — outside this runner's approval model, which approves
   one exact local command. Refused for every package manager. */
const INSTALL_SUBCOMMANDS = {
  npm: ["install","i","ci","add","update","upgrade"],
  pnpm: ["install","i","add","update","upgrade","import"],
  yarn: ["install","add","upgrade","import"],
  bun: ["install","i","add","update","upgrade"],
  bundle: ["install","add","update"],
  cargo: ["install","add","update"],
  go: ["install","get"],
  deno: ["install","add","cache"],
  dotnet: ["tool","add"],
  make: ["install"]
};
function installViolation(name, args) {
  const subs = INSTALL_SUBCOMMANDS[name];
  if (!subs) return "";
  // First non-option token is the subcommand (global options may
  // precede it: npm --prefix x install, pnpm --filter x add …).
  const VALUE_OPTS = new Set(["--prefix","--filter","-w","--workspace","--dir","-C","--cwd","--registry"]);
  let sub = "";
  for (let i = 0; i < args.length; i++) {
    if (VALUE_OPTS.has(args[i])) { i++; continue; }
    if (args[i].startsWith("-")) continue;
    sub = args[i]; break;
  }
  if (sub && subs.includes(sub.toLowerCase())) {
    if (name === "dotnet" && sub === "tool" && !args.some((a)=>["install","update","run"].includes(a.toLowerCase()))) return "";
    return `Install commands (${name} ${sub}) fetch and run remote code and are blocked in the code runner; install dependencies yourself, then run tests/builds here.`;
  }
  // yarn with no subcommand installs.
  if (name === "yarn" && !sub) return "Bare yarn installs dependencies (remote code) and is blocked in the code runner.";
  return "";
}

function inlineCodeViolation(name, args, options = {}) {
  const has = (...flags) => args.some((arg) => flags.includes(arg) ||
    flags.some((flag) => flag.startsWith("--") && arg.startsWith(`${flag}=`)));
  const bundledShort = (letters) => args.some((arg) =>
    /^-[A-Za-z]+$/.test(arg) && [...arg.slice(1)].some((ch) => letters.includes(ch)));
  switch (name) {
    case "node":
      if (has("--run") || args.some((arg) => arg.startsWith("--run="))) {
        return "node --run is blocked: package scripts run only through the package manager (npm/pnpm/yarn run/test), the single auditable script path whose approval warns that scripts may invoke a shell.";
      }
      if (has("-e", "--eval", "-p", "--print", "-r", "--require", "--import",
        "--loader", "--experimental-loader", "--inspect", "--inspect-brk",
        "--env-file", "--env-file-if-exists", "--input-type", "-") ||
        bundledShort("ep")) {
        return "Inline Node evaluation/loading flags (-e/-p/-r/--import/--inspect) are blocked; run a script file instead.";
      }
      /* Bare `node --test` (optionally with test-runner flags) is the
         standard test form: it discovers test files under the guarded
         workspace cwd, runs no inline code, and stays approval-gated.
         Flags that load code (--import/--require/--loader/--env-file)
         are already blocked above, including with --test. */
      const testRunnerForm = args.includes("--test");
      if (!testRunnerForm && !args.some((arg) => !arg.startsWith("-")) &&
          !args.some((arg) => ["-v", "--version", "-h", "--help"].includes(arg))) {
        return "Node needs a script file argument; the REPL/stdin form is blocked.";
      }
      return "";
    case "python": case "python3": case "py": {
      if (has("-c", "-") || bundledShort("c") || args.some((a)=>/^-[A-Za-z]*c.+/.test(a))) {
        return "Inline Python code (-c) is blocked; run a script file or pytest instead.";
      }
      // -m runs arbitrary stdlib modules: pip installs remote code,
      // http.server exposes files, zipfile -e extracts archives.
      // Only test runners are allowlisted.
      const mAt = args.findIndex((arg) => arg === "-m" || /^-[A-Za-z]*m/.test(arg));
      if (mAt >= 0) {
        const bundledMod = args[mAt].match(/^-[A-Za-z]*m(.+)$/);
        const mod = String(bundledMod ? bundledMod[1] : (args[mAt + 1] || "")).toLowerCase();
        if (!["pytest", "unittest", ...(options.allowPythonModules || [])].includes(mod)) {
          return `Python module execution (-m ${mod || "?"}) is blocked except -m pytest / -m unittest; run a script file instead.`;
        }
      }
      return "";
    }
    case "php":
      if (has("-r", "--run", "-a") || bundledShort("r")) return "Inline PHP code (-r) is blocked.";
      return "";
    case "ruby":
      if (has("-e", "-S", "-r", "--require") || bundledShort("eSr") || args.some((a)=>/^-[A-Za-z]*[eSr].+/.test(a) || a.startsWith("--require="))) return "Inline Ruby code / PATH search / require flags (-e/-S/-r) are blocked; run a script file in the workspace instead.";
      return "";
    case "pnpm": case "yarn": case "npm": case "bundle": case "bun":
    case "cargo": case "go": case "deno": case "dotnet": case "make": {
      if (name === "bun" && (has("-e", "--eval") || bundledShort("e"))) return "Inline Bun evaluation is blocked.";
      if (name === "bun" && (args[0] === "x" || args[0] === "create")) return "Fetching/running remote packages (bun x/create) is blocked.";
      if (name === "deno" && (args[0] === "eval" || has("--eval"))) return "Inline Deno evaluation is blocked.";
      if (name === "deno" && args.some((arg) => /^https?:\/\//i.test(arg))) return "Running remote code by URL is blocked.";
      if ((name === "pnpm" || name === "yarn") && args.some((arg) => arg === "dlx" || arg === "create")) {
        return `Fetching/running remote packages (${name} dlx/create) is blocked; use an installed project script.`;
      }
      const firstSub = (() => { const VO=new Set(["--prefix","--filter","-w","--workspace","--dir","-C","--cwd","--registry"]);
        for (let i=0;i<args.length;i++){ if(VO.has(args[i])){i++;continue;} if(args[i].includes("=")&&args[i].startsWith("-"))continue; if(!args[i].startsWith("-"))return args[i].toLowerCase(); } return ""; })();
      if (name === "npm" && ["exec", "x", "create", "init"].includes(firstSub)) {
        return "Fetching/running remote packages (npm exec/create) is blocked; use an installed project script.";
      }
      const install = installViolation(name, args);
      if (install) return install;
      /* Publish/config/account/link subcommands mutate state outside
         the workspace (registry, global config, home dotfiles) or
         spawn an interactive shell/editor — outside this runner's
         test/build purpose, however the approval dialog is worded. */
      const BLOCKED_SUBCOMMANDS = {
        npm: ["publish","unpublish","deprecate","dist-tag","access","token","login","logout","adduser","link","unlink","config","explore","edit","version","cache","prune","rebuild","star","unstar"],
        pnpm: ["publish","config","link","unlink","setup","env","login","logout","version"],
        yarn: ["publish","config","link","unlink","login","logout","global","version"],
        bun: ["publish","link","unlink"],
        bundle: ["config","gem"],
        cargo: ["publish","yank","login","logout","owner"],
        deno: ["publish","deploy"],
        dotnet: ["workload"]
      };
      if ((BLOCKED_SUBCOMMANDS[name] || []).includes(firstSub)) {
        return `Subcommand "${name} ${firstSub}" is blocked in the code runner (publishes, changes global config/account state, or opens a shell/editor). Run tests/builds here; do that step yourself.`;
      }
      if (name === "npm" && firstSub === "audit" && args.some((a) => a.toLowerCase() === "fix"))
        return "npm audit fix modifies dependencies and is blocked in the code runner.";
      if (name === "dotnet" && firstSub === "nuget" &&
          args.some((a) => ["push","delete"].includes(a.toLowerCase())))
        return "dotnet nuget push/delete is blocked in the code runner.";
      if (name === "go" && firstSub === "env" && args.some((a) => a === "-w" || a === "-u"))
        return "go env -w/-u writes persistent Go configuration outside the workspace and is blocked.";
      if (["pnpm", "yarn", "bundle"].includes(name)) {
        const nested = nestedExecViolation(name, args);
        if (nested) return nested;
        // yarn/pnpm <tool> … runs the tool directly (yarn node -e …).
        if ((name === "yarn" || name === "pnpm") && firstSub &&
            !["run","test","build","dev","start","lint","typecheck","check","exec"].includes(firstSub)) {
          const at = args.findIndex((a)=>a.toLowerCase()===firstSub);
          const inner = inlineCodeViolation(firstSub, args.slice(at+1));
          if (inner) return `${name} ${firstSub}: ${inner}`;
          if (SHELL_OR_REPL.has(firstSub)) return `${name} into a shell/REPL (${firstSub}) is blocked.`;
        }
      }
      return "";
    }
    case "pytest": {
      // -p loads an arbitrary plugin module; only disabling a
      // built-in plugin (-p no:cacheprovider) is a test-runner form.
      for (let i = 0; i < args.length; i++) {
        const value = args[i] === "-p" ? args[i + 1] : args[i].startsWith("-p") && args[i].length > 2 ? args[i].slice(2) : null;
        if (value !== null && value !== undefined && !String(value).startsWith("no:"))
          return "pytest -p loads an arbitrary plugin module and is blocked (only -p no:<plugin> is allowed).";
      }
      return "";
    }
    case "java":
      if (has("-jar")) return ""; // Project jar, approval-gated like a script.
      return "";
    default:
      return "";
  }
}

function gitViolation(args) {
  const sub = (args[0] || "").toLowerCase();
  if (!GIT_READ_ONLY.has(sub)) {
    return "Only read-only git commands are allowed here (status, diff, log, show, branch, rev-parse).";
  }
  const rest = args.slice(1);
  /* History content can print secrets committed long ago; argument
     checks cannot see it and output redaction is pattern-based only.
     Block patch output and whole-commit show; `git show REV:path`
     stays allowed for non-secret paths (checked below). */
  if ((sub === "log" || sub === "show" || sub === "diff") && rest.some((arg) =>
      arg === "-p" || arg === "--patch" || arg.startsWith("--patch=") ||
      /^-[A-Za-z]*p[A-Za-z]*$/.test(arg) || arg === "-u" || arg === "--unified" ||
      arg.startsWith("--unified=") || /^-[A-Za-z]*U\d*$/.test(arg) ||
      arg === "--cc" || arg === "--combined" || arg.startsWith("--word-diff") ||
      arg.startsWith("--color-words") || arg === "-W" || arg.startsWith("--function-context") ||
      arg.startsWith("--format=") && /%[Bb]/.test(arg) || arg === "--format" ||
      arg.startsWith("--pretty=") && /%[Bb]/.test(arg) || arg === "--pretty" ||
      arg === "--raw" || arg === "--patch-with-raw" || arg === "--patch-with-stat")) {
    return "Git patch output (log/show/diff -p) is blocked: history can contain secrets. Use git log --oneline or git show REV:path for a non-secret file.";
  }
  if (sub === "diff" && !rest.some((arg) => ["--stat", "--name-only", "--name-status", "--check", "--summary"].includes(arg))) {
    return "Bare git diff is blocked: it prints patch content that can contain secrets. Use git diff --stat or --name-only.";
  }
  if (sub === "show" && !rest.some((arg) => !arg.startsWith("-") && arg.includes(":"))) {
    return "Whole-commit git show is blocked: history can contain secrets. Use git show REV:path for a non-secret file.";
  }
  // `git branch` is only read-only as a listing: creating/copying/
  // renaming/deleting branches and setting upstreams are writes.
  if (sub === "branch" && rest.some((arg) =>
      !arg.startsWith("-") || /^-[A-Za-z]*[cCmMdD]/.test(arg) ||
      arg.startsWith("--set-upstream") || arg.startsWith("--unset-upstream") ||
      arg.startsWith("--edit-description") || arg === "--create-reflog")) {
    return "Only listing git branches is allowed here.";
  }
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    const lower = arg.toLowerCase();
    // -c core.fsmonitor=/core.pager=/protocol.ext.allow= (global -c/-C
    // before the subcommand already fails the read-only check above),
    // --config-env, --exec-path, --git-dir/--work-tree (escape the
    // workspace), --output (arbitrary file write), --ext-diff/
    // --textconv (config-driven external commands), --no-index (read
    // arbitrary files), -O/--open-files-in-pager (pager execution).
    if ((lower === "-c" && /[=]/.test(rest[i + 1] || "")) ||
        (lower.startsWith("-c") && lower.includes("=")) ||
        lower.startsWith("--config") || lower.startsWith("--exec-path") ||
        lower === "--git-dir" || lower.startsWith("--git-dir=") ||
        lower === "--work-tree" || lower.startsWith("--work-tree=") ||
        lower === "--namespace" || lower.startsWith("--namespace=") ||
        lower.startsWith("--output") || lower === "--ext-diff" ||
        lower.startsWith("--textconv") || lower === "--no-index" ||
        lower.startsWith("--ext-diff") || /^-[A-Za-z]*O/.test(arg) ||
        lower === "-o" || lower.startsWith("--open-files-in-pager") ||
        lower.startsWith("--super-prefix")) {
      return `Git option "${arg}" is blocked (config/fsmonitor/pager/path escape).`;
    }
    // Object syntax: git show HEAD:.env / HEAD~1:config/secret.key
    const colon = arg.indexOf(":");
    if (colon > 0 && SECRET_TOKEN_RE.test(arg.slice(colon + 1))) {
      return "Reading secret files through git object syntax is blocked.";
    }
    if (SECRET_TOKEN_RE.test(arg)) return "Commands naming secret files are blocked.";
  }
  return "";
}

function tokenize(command) {
  const tokens = [];
  let current = "";
  let quote = "";
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = "";
      else if (ch === "\\" && quote === '"' && i + 1 < command.length) current += command[++i];
      else current += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (/\s/.test(ch)) {
      if (current) { tokens.push(current); current = ""; }
    } else current += ch;
  }
  if (quote) throw new Error("Command has an unterminated quote.");
  if (current) tokens.push(current);
  return tokens;
}

function parseCodeCommand(command) {
  const raw = String(command || "").trim().slice(0, 1000);
  if (!raw) throw new Error("Command is required.");
  const unquoted = raw.replace(/"[^"]*"|'[^']*'/g, "");
  if (/[\r\n\0;&|<>`$()]/.test(unquoted)) {
    throw new Error("Shell operators are not allowed. Enter one direct command, for example: npm test");
  }
  const tokens = tokenize(raw);
  if (!tokens.length) throw new Error("Command is required.");
  // A path-qualified executable must still be the bare allowlisted
  // tool, never a same-named binary dropped in the workspace.
  if (/[/\\]/.test(tokens[0]) && !/^\.[/\\]gradlew(\.bat)?$/i.test(tokens[0])) {
    throw new Error("Path-qualified executables are blocked; use the bare tool name so PATH resolution applies.");
  }
  const executable = path.basename(tokens[0]).toLowerCase().replace(/\.(exe|cmd|bat)$/i, "");
  if (executable === "npx") {
    throw new Error("npx downloads and runs remote code and is blocked; use an installed project script (npm run …).");
  }
  if (!ALLOWED_EXECUTABLES.has(executable)) {
    throw new Error(`Executable "${executable}" is not in the code-runner allowlist (${[...ALLOWED_EXECUTABLES].join(", ")}).`);
  }
  const args = tokens.slice(1);
  if (executable === "git") {
    const violation = gitViolation(args);
    if (violation) throw new Error(violation);
  } else {
    const violation = inlineCodeViolation(executable, args);
    if (violation) throw new Error(violation);
    if (args.some((token) => SECRET_TOKEN_RE.test(token))) {
      throw new Error("Commands naming secret files are blocked.");
    }
  }
  return { executable: tokens[0], name: executable, args, display: raw };
}

function isInsideRoot(target, root) {
  const relative = path.relative(root, target);
  return relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/* Windows alternate data streams / device names / trailing dot-space
   aliases must not alias a different file than the one validated. */
function hasWindowsAlias(value) {
  const text = String(value || "");
  if (/^\\\\[?.]\\/.test(text)) return true; // \\?\ and \\.\ extended/device paths
  const withoutDrive = text.replace(/^[A-Za-z]:/, "");
  if (withoutDrive.includes(":")) return true; // ADS stream (file.txt:stream)
  return withoutDrive.split(/[\\/]/).some((segment) =>
    /[. ]$/.test(segment) && segment !== "." && segment !== ".." ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(segment));
}

/* Path-bearing arguments must stay inside the workspace roots too:
   the cwd guard alone let npm --prefix /tmp/evil, make -f
   /tmp/Makefile, go -C /tmp, dotnet build /tmp/x.csproj escape.
   Any absolute path, Windows drive path, or relative path that
   resolves outside the roots is refused. Plain names, flags, and
   in-workspace relative paths pass unchanged. */
function validatePathArgs(parsed, cwd, workspaceRoots) {
  const roots = (Array.isArray(workspaceRoots) ? workspaceRoots : []).slice(0, 50)
    .map((root) => { try { return fs.realpathSync(String(root)); } catch { return ""; } })
    .filter(Boolean);
  if (!roots.length) return; // resolveCwd already failed closed.
  const check = (value, token) => {
    if (!value) return;
    if (/^https?:\/\//i.test(value)) return;
    if (hasWindowsAlias(value)) throw new Error(`Argument "${token}" uses a blocked Windows path alias.`);
    const resolved = path.resolve(cwd, value);
    /* Resolve the deepest existing ancestor, then re-join the
       not-yet-existing tail: a symlinked parent must not launder
       an outside path just because the leaf does not exist yet
       (link/new.js, --prefix link/sub). */
    let probe = resolved;
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    let real = resolved;
    try {
      const suffix = path.relative(probe, resolved);
      real = suffix ? path.join(fs.realpathSync(probe), suffix) : fs.realpathSync(probe);
    } catch { /* Lexical check below still applies. */ }
    if (!roots.some((root) => isInsideRoot(real, root))) {
      throw new Error(`Argument "${token}" points outside the configured workspace roots.`);
    }
  };
  const checkValue = (value, token, force = false) => {
    if (/^https?:\/\//i.test(String(value || ""))) return;
    // Classpath-style lists and key=value path settings
    // (php -d auto_prepend_file=link/x, --config a.b=link/x).
    for (const part of String(value || "").split(/[:;]/)) {
      const eq = part.lastIndexOf("=");
      const candidate = eq > 0 && /[/\\]/.test(part.slice(eq + 1)) ? part.slice(eq + 1) : part;
      if (candidate === "./..." || candidate === "...") continue; // Go package pattern, not a path.
      if (candidate && (force || /[/\\]/.test(candidate) || path.isAbsolute(candidate))) check(candidate, token);
    }
  };
  const VALUE_OPTS = new Set(["--prefix","--dir","--cwd","-C","--directory","-f","--file",
    "--manifest-path","--target-dir","-p","--project-dir","--project","--config",
    "--workspace","-w","--root","--out-dir","--output","-o","--init-script","-I",
    "--script-shell","-cp","-classpath","--class-path","--module-path","--source-path",
    "-d","--define"]);
  const args = parsed.args;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") continue;
    const eq = arg.indexOf("=");
    if (arg.startsWith("-") && eq > 0) { checkValue(arg.slice(eq + 1), arg); continue; }
    if (VALUE_OPTS.has(arg)) { checkValue(args[i + 1], arg, true); i++; continue; }
    const bundled = arg.match(/^-(?:cp|classpath|I|C|f|p|o)(.+)$/);
    if (bundled) { checkValue(bundled[1], arg, true); continue; }
    if (arg.startsWith("-")) {
      // Other bundled value flags carrying a path (-xlink/y, -x/y).
      const rest = arg.slice(2);
      if (/^-[A-Za-z]/.test(arg) && /[/\\]/.test(rest)) checkValue(rest, arg);
      continue;
    }
    // Any path-like positional (node link/app.js, src/app.js):
    // plain names/subcommands/versions are not paths.
    if (/[/\\]/.test(arg) || arg === "..") checkValue(arg, arg);
  }
}

function resolveCwd(cwd, workspaceRoots) {
  const raw = String(cwd || "").trim();
  if (!raw || !path.isAbsolute(raw)) {
    throw new Error("A workspace folder (absolute path) is required. Set a workspace root in Code Studio project settings.");
  }
  if (hasWindowsAlias(raw)) throw new Error("Workspace folder uses a blocked Windows path alias (ADS/device/trailing dot).");
  // Fail-closed: renderer-supplied cwd alone is never sufficient.
  const roots = (Array.isArray(workspaceRoots) ? workspaceRoots : []).slice(0, 50)
    .map((root) => { try { return fs.realpathSync(String(root)); } catch { return ""; } })
    .filter(Boolean);
  if (!roots.length) {
    throw new Error("No workspace root is configured, so the command was not run (fail-closed). Add a workspace root in Code Studio project settings.");
  }
  let real;
  try { real = fs.realpathSync(raw); } catch { throw new Error(`Workspace folder does not exist: ${raw}`); }
  if (!fs.statSync(real).isDirectory()) throw new Error("Workspace folder is not a directory.");
  if (!roots.some((root) => isInsideRoot(real, root))) {
    throw new Error("Working folder is outside the configured workspace roots.");
  }
  return real;
}

/* Environment handed to child processes. Deny secret-bearing names
   and code-loading hooks (NODE_OPTIONS=--require, PYTHONPATH,
   LD_PRELOAD, GIT_CONFIG_* fsmonitor injection, …), not just the
   obvious token/secret names. */
const DANGEROUS_ENV_EXACT = new Set([
  "NODE_OPTIONS", "NODE_PATH", "PYTHONPATH", "PYTHONSTARTUP", "PYTHONHOME",
  "RUBYOPT", "RUBYLIB", "PERL5OPT", "PERL5LIB", "JAVA_TOOL_OPTIONS",
  "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS", "CLASSPATH", "BASH_ENV", "ENV",
  "SHELLOPTS", "ZDOTDIR", "ELECTRON_RUN_AS_NODE", "GIT_SSH", "GIT_SSH_COMMAND",
  "GIT_EXTERNAL_DIFF", "GIT_PAGER", "PAGER", "GIT_DIR", "GIT_WORK_TREE",
  "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "COMSPEC", "PATHEXT", "SSH_AUTH_SOCK", "GPG_AGENT_INFO", "AWS_PROFILE", "KUBECONFIG",
  "DOCKER_HOST", "PSMODULEPATH", "MAKEFLAGS", "MAKEFILES",
  "RUSTFLAGS", "GOFLAGS", "GOPROXY", "MAVEN_OPTS", "GRADLE_OPTS",
  "BUNDLE_GEMFILE", "GEM_HOME", "GEM_PATH", "DOTNET_CLI_HOME", "NUGET_PACKAGES",
  "CARGO_HOME", "RUSTUP_HOME", "GOPATH", "GOMODCACHE", "GOCACHE", "MAVEN_CONFIG",
  "GRADLE_USER_HOME", "YARN_CACHE_FOLDER", "COREPACK_HOME", "DENO_DIR",
  "BUN_INSTALL", "PHP_INI_SCAN_DIR", "PHPRC", "OPENSSL_CONF", "SSL_CERT_FILE",
  "SSL_CERT_DIR", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE", "NODE_EXTRA_CA_CERTS",
  "GIT_TEMPLATE_DIR", "GIT_EXEC_PATH", "GIT_ASKPASS", "SSH_ASKPASS",
  "EDITOR", "VISUAL", "LESSOPEN", "LESSCLOSE", "SYSTEMD_PAGER", "MANPAGER",
  "UV_CACHE_DIR", "POETRY_HOME"
]);
const SECRET_ENV_RE = /(token|secret|pass(word|wd|phrase)?|\bpwd\b|api[_-]?key|credential|private|auth|cookie|session|bearer|\bjwt\b|\bdsn\b|connection[_-]?string|access[_-]?key|_key$|key[_-]?id|signing|encryption|webhook|\bcert(ificate)?\b|ssh|gpg|pgp|vault|mnemonic|seed[_-]?phrase)/i;
function cleanEnv(env, options = {}) {
  const allow = new Set(options.allow || []);
  const out = {};
  for (const [key, value] of Object.entries(env || {})) {
    if (allow.has(key)) { out[key] = value; continue; }
    const upper = key.toUpperCase();
    if (DANGEROUS_ENV_EXACT.has(upper)) continue;
    if (/^(LD_|DYLD_|GIT_CONFIG|NPM_CONFIG_|PIP_|BUNDLE_|GEM_|DOTNET_|NUGET_|CARGO_|RUSTUP_|GOFLAGS|GOPROXY|MAVEN_|GRADLE_|YARN_|COREPACK_|DENO_|BUN_|UV_|POETRY_|CONDA_|PYENV_)/.test(upper)) continue;
    // A parent test-runner context makes a child `node --test` skip its
    // files ("run() called recursively"); a fresh run must not inherit it.
    if (upper === "NODE_TEST_CONTEXT") continue;
    if (SECRET_ENV_RE.test(key)) continue;
    // Credential-bearing URLs (postgres://user:pass@host, redis://:pass@…)
    if (/(_url|_uri)$/i.test(key) && /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]*@/i.test(String(value || ""))) continue;
    if (/^(DATABASE|REDIS|MONGO|AMQP|MYSQL|POSTGRES)/i.test(key) && /(_url|_uri|_dsn)$/i.test(key)) continue;
    if (upper === "PATH") {
      /* Relative PATH entries (".", "bin") resolve against the
         workspace cwd, letting a dropped-in binary shadow the
         allowlisted tool name. Keep absolute entries only. */
      const sep = /(^|;)[A-Za-z]:[\\/]/.test(value) ? ";" : ":";
      const kept = String(value).split(sep).filter((entry) =>
        path.isAbsolute(entry) || /^[A-Za-z]:[\\/]/.test(entry) || entry.startsWith("\\\\"));
      if (kept.length) out[key] = kept.join(sep);
      continue;
    }
    out[key] = value;
  }
  out.CI = "true"; // Never inherit CI=false; runs are non-interactive.
  out.NO_COLOR = "1";
  // A stray config in the workspace must not turn read-only git into
  // pager/fsmonitor execution through the environment either.
  out.GIT_TERMINAL_PROMPT = "0";
  // Environment config outranks repo config: neutralize fsmonitor /
  // pager / ext-transport command execution a hostile .git/config
  // could otherwise trigger from a nominally read-only git command.
  const overrides = [
    ["core.fsmonitor", "false"], ["core.pager", "cat"],
    ["protocol.ext.allow", "never"], ["core.hooksPath", "/dev/null"]
  ];
  out.GIT_CONFIG_COUNT = String(overrides.length);
  overrides.forEach(([key, value], index) => {
    out[`GIT_CONFIG_KEY_${index}`] = key;
    out[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return out;
}

function redactOutput(text) {
  return String(text || "")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gi, "[redacted-private-key]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted]")
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|ya29\.[0-9A-Za-z_-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/g, "[redacted]")
    .replace(/\b([A-Za-z0-9_-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|credential|password|passwd|pwd|private[_-]?key|secret|session|token)[A-Za-z0-9_-]*\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}&]+)/gi, "$1[redacted]")
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^/@\s:]+:)[^/@\s]+@/gi, "$1[redacted]@");
}

function capOutput(text) {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  const head = Math.floor(MAX_OUTPUT_CHARS * 0.6);
  const tail = MAX_OUTPUT_CHARS - head;
  return `${text.slice(0, head)}\n... [output truncated by AgentForge] ...\n${text.slice(-tail)}`;
}

function createCodeRunner(deps = {}) {
  const spawnImpl = deps.spawn || require("node:child_process").spawn;
  const platform = deps.platform || process.platform;
  const confirmAction = deps.confirmAction;
  const trackChild = deps.trackChild || ((child) => child);
  const maxConcurrent = Math.max(1, Math.min(8, Number(deps.maxConcurrent) || DEFAULT_MAX_CONCURRENT));
  const active = new Map(); // runId -> { cancel() }
  let sequence = 0;
  const killTree = deps.killTree || ((child, force) => {
    if (!child || !child.pid) return;
    try {
      if (platform === "win32") {
        const killer = spawnImpl("taskkill.exe", ["/PID", String(child.pid), "/T", ...(force ? ["/F"] : [])],
          { shell: false, windowsHide: true, stdio: "ignore" });
        killer.once("error", () => { try { child.kill(force ? "SIGKILL" : "SIGTERM"); } catch { /* Exited. */ } });
      } else {
        try { process.kill(-child.pid, force ? "SIGKILL" : "SIGTERM"); }
        catch { try { child.kill(force ? "SIGKILL" : "SIGTERM"); } catch { /* Exited. */ } }
      }
    } catch { /* Already exited. */ }
  });

  async function run(options = {}) {
    const parsed = parseCodeCommand(options.command);
    const cwd = resolveCwd(options.cwd, options.workspaceRoots);
    validatePathArgs(parsed, cwd, options.workspaceRoots);
    const timeoutMs = Math.max(1000, Math.min(600000, Number(options.timeoutMs) || 120000));
    if (typeof confirmAction !== "function") throw new Error("Native approval is unavailable, so the command was not run.");
    if (options.signal && options.signal.aborted) throw new Error("Command was cancelled before it started.");
    if (active.size >= maxConcurrent) {
      throw new Error(`Code runner is busy (${maxConcurrent} command(s) already running); wait or cancel one first.`);
    }
    const runId = String(options.runId || `run-${++sequence}`).slice(0, 80);
    if (active.has(runId)) throw new Error(`A code command with id "${runId}" is already running.`);
    // Reserve the slot before approval so a burst of requests cannot
    // queue unbounded native dialogs / processes behind approvals.
    const slot = { cancel: null, cancelled: false, cleanup: null };
    active.set(runId, slot);
    try {
      const approved = await confirmAction({
        scope: "Code", action: "run_command",
        args: { command: parsed.display, cwd, timeoutSeconds: Math.round(timeoutMs / 1000) },
        reason: "Run this exact allowlisted command in the workspace folder. No shell is used by AgentForge, secret-like environment variables are stripped, and output is capped. Package-manager script commands (npm/pnpm/yarn run/test) execute the project script, which may itself invoke a shell — approve only scripts you trust."
      });
      if (!approved) throw new Error("Command was not approved in the native dialog.");
      if (slot.cancelled || (options.signal && options.signal.aborted)) {
        throw new Error("Command was cancelled before it started.");
      }
      const executable = platform === "win32" && ["npm", "pnpm", "yarn"].includes(parsed.name)
        ? `${parsed.executable}.cmd` : parsed.executable;
      const startedAt = Date.now();
      return await new Promise((resolve, reject) => {
        let child;
        try {
          child = spawnImpl(executable, parsed.args, {
            cwd, shell: false, windowsHide: true,
            detached: platform !== "win32",
            stdio: ["ignore", "pipe", "pipe"],
            env: cleanEnv(deps.env || process.env)
          });
        } catch (error) { reject(error); return; }
        trackChild(child);
        let stdout = "", stderr = "", timedOut = false, cancelled = false, settled = false;
        const append = (current, chunk) => {
          const next = current + chunk.toString("utf8");
          if (next.length <= MAX_OUTPUT_CHARS * 2) return next;
          const head = Math.floor(MAX_OUTPUT_CHARS * 1.2);
          return next.slice(0, head) + next.slice(-(MAX_OUTPUT_CHARS * 2 - head));
        };
        if (child.stdout) child.stdout.on("data", (chunk) => { stdout = append(stdout, chunk); });
        if (child.stderr) child.stderr.on("data", (chunk) => { stderr = append(stderr, chunk); });
        let escalation = null;
        let hardSettle = null;
        let cleanupDone = null;
        let escalationFired = false;
        const stopTree = (reason) => {
          if (reason === "timeout") timedOut = true;
          if (reason === "cancel") cancelled = true;
          killTree(child, false);
          /* No unref, and finish() must not clear this when the
             parent exits first: a SIGTERM-ignoring grandchild in
             the group still has to receive the SIGKILL. */
          if (!escalation) {
            /* The active slot is held until this cleanup settles:
               freeing it at parent exit let a same-id run start
               (and cancel() miss) while grandchildren still lived. */
            slot.cleanup = new Promise((done) => { cleanupDone = done;
              escalation = setTimeout(() => {
                escalationFired = true;
                killTree(child, true);
                try { child.stdout?.destroy(); child.stderr?.destroy(); } catch { /* Closed. */ }
                hardSettle = setTimeout(() => { finish({ exitCode: null, signal: "SIGKILL" }); done(); }, 500);
              }, 1200);
            });
          }
        };
        slot.cancel = () => stopTree("cancel");
        const onAbort = () => stopTree("cancel");
        if (options.signal) options.signal.addEventListener("abort", onAbort, { once: true });
        const timer = setTimeout(() => stopTree("timeout"), timeoutMs);
        const finish = (result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (hardSettle) clearTimeout(hardSettle);
          if (cleanupDone && escalationFired) cleanupDone();
          // Deliberately do NOT clear `escalation` here: parent exit
          // (this close event) cancelling the pending SIGKILL is
          // exactly how grandchildren were orphaned. It fires once,
          // against the (possibly empty) process group, then ends.
          if (options.signal) options.signal.removeEventListener("abort", onAbort);
          resolve({
            runId, command: parsed.display, cwd, exitCode: result.exitCode, signal: result.signal || "",
            timedOut, cancelled, durationMs: Date.now() - startedAt,
            stdout: capOutput(redactOutput(stdout)), stderr: capOutput(redactOutput(stderr))
          });
        };
        child.once("error", (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (options.signal) options.signal.removeEventListener("abort", onAbort);
          reject(new Error(`Could not start ${parsed.name}: ${error.message}`));
        });
        child.once("close", (code, signal) => finish({ exitCode: code, signal }));
      });
    } finally {
      if (slot.cleanup) await slot.cleanup;
      active.delete(runId);
    }
  }
  function cancel(runId) {
    const slot = active.get(String(runId || ""));
    if (!slot) return false;
    slot.cancelled = true;
    if (slot.cancel) slot.cancel();
    return true;
  }
  function cancelAll() {
    let count = 0;
    for (const slot of active.values()) {
      slot.cancelled = true;
      if (slot.cancel) slot.cancel();
      count++;
    }
    return count;
  }
  return { run, cancel, cancelAll, activeCount: () => active.size, maxConcurrent };
}

module.exports = {
  createCodeRunner, parseCodeCommand, resolveCwd, validatePathArgs, cleanEnv, capOutput,
  redactOutput, hasWindowsAlias, isInsideRoot, ALLOWED_EXECUTABLES,
  inlineCodeViolation, gitViolation, SECRET_TOKEN_RE
};
