// Installs and checks this marketplace's plugins the same way on every
// machine, for Claude Code and GitHub Copilot CLI. See SETUP.md.
//
//   node setup/setup.mjs --profile engineer           install or update
//   node setup/setup.mjs --profile engineer --check   report only, change nothing
//
// Options:
//   --profile <name[,name]>   profiles from setup/profiles.json (required)
//   --tool claude|copilot     only set up one tool (default: every one installed)
//   --check                   change nothing; exit 1 if anything is missing
//   --github-repo <repo>      add or update owner/repo (or owner/*) in your
//   --github-access <profile> GitHub Issues repo policy, with this access
//                             (full, story-content-locked, or read-only)

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG = readJson(path.join(ROOT, "setup", "profiles.json"));
const MARKETPLACE = readJson(path.join(ROOT, ".claude-plugin", "marketplace.json"));
const MKT = CONFIG.marketplace.name;
const POLICY_DIR = path.join(os.homedir(), ".agent-coding-tools");
const POLICY_FILE = process.env.GITHUB_ISSUES_POLICY_FILE ?? path.join(POLICY_DIR, "github-issues-policy.json");
const OLD_JIRA_POLICY = path.join(POLICY_DIR, "jira-policy.json");
const POLICY_PROFILES = ["full", "read-only", "story-content-locked"];
const LOCKED_DEFAULTS = { lockedTypes: ["Story", "Epic"], lockedLabels: ["story", "epic"], editableFields: ["assignees"] };

const args = parseArgs(process.argv.slice(2));
const CHECK = args.check;
let problems = 0;

const ok = (msg) => console.log(`  ✔ ${msg}`);
const warn = (msg) => console.log(`  ! ${msg}`);
const fail = (msg) => {
  problems++;
  console.log(`  ✖ ${msg}`);
};

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function parseArgs(argv) {
  const value = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const profiles = value("--profile")?.split(",").filter(Boolean) ?? [];
  const unknown = profiles.filter((p) => !CONFIG.profiles[p]);
  const githubRepo = value("--github-repo")
    ?.trim().toLowerCase().replace(/^https?:\/\/(www\.)?github\.com\//, "").replace(/\.git$/, "").replace(/\/+$/, "");
  const githubAccess = value("--github-access");
  const problems = [
    ...(unknown.length > 0 ? [`Unknown profile: ${unknown.join(", ")}`] : []),
    ...(githubRepo !== undefined && !/^[a-z0-9-]+\/([\w.-]+|\*)$/.test(githubRepo) ? ["--github-repo must be owner/repo or owner/*"] : []),
    ...(Boolean(githubRepo) !== Boolean(githubAccess) ? ["--github-repo and --github-access go together"] : []),
    ...(githubAccess && !POLICY_PROFILES.includes(githubAccess) ? [`--github-access must be one of ${POLICY_PROFILES.join(", ")}`] : []),
  ];
  if (profiles.length === 0 || problems.length > 0) {
    console.error(
      `Usage: node setup/setup.mjs --profile <${Object.keys(CONFIG.profiles).join("|")}> [--tool claude|copilot] [--check]\n` +
        `       [--github-repo <owner/repo|owner/*> --github-access <${POLICY_PROFILES.join("|")}>]`,
    );
    problems.forEach((p) => console.error(p));
    process.exit(2);
  }
  return { profiles, tool: value("--tool"), check: argv.includes("--check"), githubRepo, githubAccess };
}

// On Windows, claude and copilot are often .cmd shims, which need a shell.
function run(cmd, cmdArgs, { quiet = false, shell = process.platform === "win32" } = {}) {
  const result = spawnSync(cmd, cmdArgs, { encoding: "utf8", shell, timeout: 180000 });
  if (!quiet && result.status !== 0) {
    console.log(`    ${(result.stderr || result.stdout || "").trim().split("\n").join("\n    ")}`);
  }
  return { ok: result.status === 0, out: result.stdout ?? "" };
}

function runJson(cmd, cmdArgs) {
  const { ok, out } = run(cmd, cmdArgs, { quiet: true });
  try {
    return ok ? JSON.parse(out) : null;
  } catch {
    return null;
  }
}

// Makes a change, or in --check mode reports it as missing.
function change(description, cmd, cmdArgs) {
  if (CHECK) return fail(`${description} (run setup without --check)`);
  console.log(`  → ${description}: ${cmd} ${cmdArgs.join(" ")}`);
  if (!run(cmd, cmdArgs).ok) fail(`${description} failed`);
}

// ---- What this profile needs --------------------------------------------

function pluginManifest(name) {
  const entry = MARKETPLACE.plugins.find((p) => p.name === name);
  if (!entry) throw new Error(`setup/profiles.json names ${name}, which is not in the marketplace`);
  return readJson(path.join(ROOT, entry.source, ".claude-plugin", "plugin.json"));
}

function wantedPlugins() {
  const wanted = new Map();
  const add = (name) => {
    if (wanted.has(name)) return;
    const manifest = pluginManifest(name);
    wanted.set(name, manifest.version);
    for (const dep of manifest.dependencies ?? []) add(dep);
  };
  for (const profile of args.profiles) CONFIG.profiles[profile].forEach(add);
  return wanted;
}

// ---- Claude Code ----------------------------------------------------------

function setupClaude(wanted) {
  const marketplaces = runJson("claude", ["plugin", "marketplace", "list", "--json"]) ?? [];
  if (marketplaces.some((m) => m.name === MKT)) ok(`marketplace ${MKT}`);
  else change(`add marketplace ${MKT}`, "claude", ["plugin", "marketplace", "add", CONFIG.marketplace.repo]);
  if (!CHECK) run("claude", ["plugin", "marketplace", "update", MKT], { quiet: true });

  const installed = new Map((runJson("claude", ["plugin", "list", "--json"]) ?? []).map((p) => [p.id, p]));
  for (const name of CONFIG.retired) {
    if (installed.has(`${name}@${MKT}`)) change(`remove retired plugin ${name}`, "claude", ["plugin", "uninstall", `${name}@${MKT}`]);
  }
  for (const [name, version] of wanted) {
    const id = `${name}@${MKT}`;
    const plugin = installed.get(id);
    if (!plugin) change(`install ${name}`, "claude", ["plugin", "install", id, "--scope", "user"]);
    else if (plugin.version !== version) change(`update ${name} ${plugin.version} → ${version}`, "claude", ["plugin", "update", id]);
    else if (!plugin.enabled) change(`enable ${name}`, "claude", ["plugin", "enable", id]);
    else ok(`${name} ${version}`);
  }

  const servers = run("claude", ["mcp", "list"], { quiet: true }).out.toLowerCase();
  for (const server of neededServers(wanted)) {
    if (servers.includes(server.match)) ok(`MCP server for ${server.match}`);
    else change(`add MCP server ${server.name}`, "claude", ["mcp", "add", "--transport", "http", "--scope", "user", server.name, server.url]);
  }
}

// ---- GitHub Copilot CLI ---------------------------------------------------

function setupCopilot(wanted) {
  const marketplaces = runJson("copilot", ["plugin", "marketplace", "list", "--json"]) ?? [];
  if (marketplaces.some((m) => m.name === MKT)) ok(`marketplace ${MKT}`);
  else change(`add marketplace ${MKT}`, "copilot", ["plugin", "marketplace", "add", CONFIG.marketplace.repo]);
  if (!CHECK) run("copilot", ["plugin", "marketplace", "update"], { quiet: true });

  const installed = new Map(
    (runJson("copilot", ["plugin", "list", "--json"]) ?? []).filter((p) => p.marketplace === MKT).map((p) => [p.name, p]),
  );
  for (const name of CONFIG.retired) {
    if (installed.has(name)) change(`remove retired plugin ${name}`, "copilot", ["plugin", "uninstall", name]);
  }
  for (const [name, version] of wanted) {
    const plugin = installed.get(name);
    if (!plugin) change(`install ${name}`, "copilot", ["plugin", "install", `${name}@${MKT}`]);
    else if (plugin.version !== version) change(`update ${name} ${plugin.version} → ${version}`, "copilot", ["plugin", "update", name]);
    else if (plugin.enabled === false) fail(`${name} is disabled; enable it in Copilot CLI`);
    else ok(`${name} ${version}`);
  }

  const servers = runJson("copilot", ["mcp", "list", "--json"])?.mcpServers ?? {};
  for (const server of neededServers(wanted)) {
    const found = Object.entries(servers).some(([name, s]) => `${name} ${s.url ?? ""}`.toLowerCase().includes(server.match));
    if (found) ok(`MCP server for ${server.match}`);
    else change(`add MCP server ${server.name}`, "copilot", ["mcp", "add", "--transport", "http", server.name, server.url]);
  }
}

function neededServers(wanted) {
  return Object.entries(CONFIG.mcpServers)
    .filter(([plugin]) => wanted.has(plugin))
    .map(([, server]) => server);
}

// ---- Shared ---------------------------------------------------------------

// Versions are compared with this checkout, so it should match what users install.
function checkClone() {
  const git = (...gitArgs) => run("git", ["-C", ROOT, ...gitArgs], { quiet: true, shell: false });
  const branch = git("rev-parse", "--abbrev-ref", "HEAD").out.trim();
  if (branch !== "main") return warn(`this clone is on ${branch}, not main; expected versions come from ${branch}`);
  git("fetch", "--quiet", "origin", "main");
  const behind = Number(git("rev-list", "--count", "HEAD..origin/main").out.trim() || 0);
  if (behind > 0) warn(`this clone is ${behind} commit(s) behind origin/main; run git pull first`);
  else ok("clone is up to date with main");
}

function checkNode() {
  const major = Number(process.versions.node.split(".")[0]);
  if (major >= 20) ok(`Node.js ${process.versions.node}`);
  else fail(`Node.js ${process.versions.node}; plugin hooks need 20 or later`);
}

// Adds or updates one repo in the policy file, keeping everything else.
function setGithubRepo(repo, access) {
  let policy = { default: "read-only", repos: {} };
  if (fs.existsSync(POLICY_FILE)) {
    try {
      policy = readJson(POLICY_FILE);
    } catch (err) {
      return fail(`${POLICY_FILE} is not valid JSON, so ${repo} was not added: ${err.message}`);
    }
  }
  const current = policy.repos?.[repo];
  const { profile: _, ...kept } = current ?? {};
  const wanted = { profile: access, ...(access === "story-content-locked" ? LOCKED_DEFAULTS : {}), ...kept };
  const sorted = (rule) => JSON.stringify(rule, Object.keys(rule ?? {}).sort());
  if (sorted(current) === sorted(wanted)) return ok(`GitHub Issues policy: ${repo} ${access}`);
  if (CHECK) return fail(`GitHub Issues policy: set ${repo} to ${access} (run setup without --check)`);
  policy.repos = { ...policy.repos, [repo]: wanted };
  fs.mkdirSync(path.dirname(POLICY_FILE), { recursive: true });
  fs.writeFileSync(POLICY_FILE, JSON.stringify(policy, null, 2) + "\n");
  console.log(`  → GitHub Issues policy: set ${repo} to ${access} in ${POLICY_FILE}`);
}

function checkIssuesPolicy() {
  if (fs.existsSync(OLD_JIRA_POLICY)) warn(`${OLD_JIRA_POLICY} is no longer used; delete it when you no longer need it`);
  if (!fs.existsSync(POLICY_FILE)) {
    warn(`no GitHub Issues repo policy at ${POLICY_FILE}; agents can change issues in every repo you can`);
    warn(`to limit a repo, run setup with --github-repo <owner/repo> --github-access <profile> (see SETUP.md)`);
    return;
  }
  let policy;
  try {
    policy = readJson(POLICY_FILE);
  } catch (err) {
    return fail(`${POLICY_FILE} is not valid JSON: ${err.message}`);
  }
  const repos = Object.entries(policy.repos ?? {});
  const bad = [
    ...(policy.default && !POLICY_PROFILES.includes(policy.default) ? [`default "${policy.default}"`] : []),
    ...repos.filter(([, rule]) => !POLICY_PROFILES.includes(rule?.profile)).map(([repo, rule]) => `${repo}: "${rule?.profile}"`),
  ];
  if (bad.length > 0) fail(`unknown policy profile (${bad.join(", ")}); use ${POLICY_PROFILES.join(", ")}`);
  const badNames = repos.filter(([repo]) => !/^[\w-]+\/([\w.-]+|\*)$/.test(repo)).map(([repo]) => repo);
  if (badNames.length > 0) fail(`repos must be owner/repo or owner/* in ${POLICY_FILE}: ${badNames.join(", ")}`);
  const placeholders = repos.filter(([repo]) => repo.startsWith("your-")).map(([repo]) => repo);
  if (placeholders.length > 0) fail(`replace the example repo names in ${POLICY_FILE}: ${placeholders.join(", ")}`);
  if (bad.length === 0 && badNames.length === 0 && placeholders.length === 0) {
    ok(`GitHub Issues policy: ${repos.map(([repo, rule]) => `${repo} ${rule.profile}`).join(", ")}; others ${policy.default ?? "read-only"}`);
  }
}

// Reports how gh is signed in without printing the token: gh shows only its
// prefix, which tells an OAuth sign-in from a personal access token.
function checkGh() {
  if (!run("gh", ["--version"], { quiet: true }).ok) {
    return warn("gh not installed (optional with the GitHub MCP server; needed for the repo policy to resolve the current repo)");
  }
  const status = spawnSync("gh", ["auth", "status", "--active", "--hostname", "github.com"], { encoding: "utf8", timeout: 30000 });
  const out = `${status.stdout ?? ""}${status.stderr ?? ""}`;
  if (status.status !== 0) return warn("gh is installed but not signed in; run: gh auth login --web");
  const account = out.match(/account (\S+)/)?.[1] ?? "GitHub";
  if (/Token:\s*(gho_|ghu_)/.test(out)) ok(`gh signed in to ${account} with OAuth`);
  else fail(`gh is signed in to ${account} with a token that is not an OAuth sign-in; run gh auth logout, then gh auth login --web`);
}

async function main() {
  const wanted = wantedPlugins();
  const commit = run("git", ["-C", ROOT, "log", "-1", "--format=%h %cs"], { quiet: true, shell: false }).out.trim();
  console.log(`${CHECK ? "Checking" : "Setting up"} profile ${args.profiles.join(", ")} from ${CONFIG.marketplace.repo} (${commit})`);
  console.log(`Plugins: ${[...wanted.keys()].join(", ")}\n`);

  console.log("Machine");
  checkClone();
  checkNode();
  if (args.githubRepo) setGithubRepo(args.githubRepo, args.githubAccess);
  if (wanted.has("github-issues")) {
    checkIssuesPolicy();
    checkGh();
  }

  const tools = { claude: setupClaude, copilot: setupCopilot };
  const selected = args.tool ? [args.tool] : Object.keys(tools);
  for (const tool of selected) {
    console.log(`\n${tool === "claude" ? "Claude Code" : "GitHub Copilot CLI"}`);
    if (!tools[tool]) fail(`unknown tool ${tool}`);
    else if (!run(tool, ["--version"], { quiet: true }).ok) (args.tool ? fail : warn)(`${tool} is not installed; skipped`);
    else tools[tool](wanted);
  }

  console.log(problems === 0 ? "\nAll set." : `\n${problems} problem(s) found.`);
  if (!CHECK && neededServers(wanted).length > 0) {
    console.log("Sign in to each MCP server once per tool: run /mcp in Claude Code and in Copilot CLI.");
  }
  process.exit(problems === 0 ? 0 : 1);
}

main();
