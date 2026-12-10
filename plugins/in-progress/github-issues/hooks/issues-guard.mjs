// Enforces the GitHub Issues repo policy for Claude Code and Codex.
//
// Runs as a PreToolUse hook on GitHub MCP tools, shell commands, and file
// edits, and as a PostToolUse hook to remember issues the agent created. Both
// tools send a similar payload and accept the same deny output. Any error
// denies the call rather than letting it through.
//
// Codex cannot ask the user from a hook: it treats "ask" as a failed hook and
// runs the call anyway. So under Codex, every "ask" becomes a deny that tells
// the agent to get the user's approval and have the user run it.
//
// The policy file maps each repository to a profile. Without a policy file,
// issue changes are not restricted. See
// skills/github-issues/references/repo-policy.md.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const POLICY_FILE =
  process.env.GITHUB_ISSUES_POLICY_FILE ??
  path.join(os.homedir(), ".agent-coding-tools", "github-issues-policy.json");
const CREATED_FILE = path.join(
  process.env.CLAUDE_PLUGIN_DATA ?? path.join(os.homedir(), ".agent-coding-tools"),
  "github-issues-created.json",
);

const DEFAULT_LOCKED_TYPES = ["Story", "Epic"];
const DEFAULT_LOCKED_LABELS = ["story", "epic"];
const DEFAULT_EDITABLE_FIELDS = ["assignees"];
const PROFILES = ["full", "read-only", "story-content-locked"];

// A value the guard cannot read reliably, such as a label hidden in a variable.
const UNKNOWN = Symbol("unknown");
// The repository gh resolves from the working directory.
const CWD = Symbol("cwd");

// Claude Code: Bash, PowerShell, Edit, Write, MultiEdit, NotebookEdit.
// Codex: Bash (also its exec_command and shell tools) and apply_patch.
const SHELL_TOOLS = new Set(["bash", "powershell", "exec_command", "shell", "local_shell", "unified_exec"]);
const FILE_TOOLS = new Set(["edit", "write", "multiedit", "notebookedit", "apply_patch"]);
// Shells that take their script after one of these flags, as Codex passes them.
const SCRIPT_FLAGS = new Set(["-c", "-lc", "-command", "/c", "-encodedcommand"]);
const MCP_READ = /^(get|list|search|issue_read)/i;
const MCP_FIELDS = { title: "title", body: "body", labels: "labels", assignees: "assignees", milestone: "milestone", type: "type" };
const MCP_NEUTRAL = new Set(["owner", "repo", "issue_number", "method", "state", "state_reason", "duplicate_of"]);

const GH_READ_VERBS = new Set([undefined, "list", "view", "status", "--help", "-h", "help"]);
// Flags that take no value. Every other flag is followed by its value.
const GH_BOOL_FLAGS = new Set([
  "-e", "--editor", "-w", "--web", "-h", "--help", "--remove-milestone", "--remove-parent", "--remove-type",
  "--yes", "-y", "--edit-last", "--delete-last", "--create-if-none",
]);
const GH_BOOL_FLAGS_BY_VERB = { develop: new Set(["-c", "--checkout", "-l", "--list"]) };
const GH_API_VALUE_FLAGS = new Set([
  "-X", "--method", "-f", "--raw-field", "-F", "--field", "-H", "--header", "--input",
  "-q", "--jq", "-t", "--template", "--cache", "--hostname", "-p", "--preview",
]);
const GH_API_BOOL_FLAGS = new Set(["--paginate", "--slurp", "-i", "--include", "--silent", "--verbose", "-h", "--help"]);
const GH_CREATE_FLAGS = new Set([
  "-a", "--assignee", "--blocked-by", "--blocking", "-b", "--body", "-F", "--body-file", "-e", "--editor",
  "-l", "--label", "-m", "--milestone", "--parent", "-p", "--project", "-t", "--title", "--type", "-w", "--web",
  "-R", "--repo",
]);
const GH_EDIT_FLAGS = {
  "-t": "title", "--title": "title",
  "-b": "body", "--body": "body", "-F": "body", "--body-file": "body",
  "--add-label": "labels", "--remove-label": "labels",
  "--add-assignee": "assignees", "--remove-assignee": "assignees",
  "-m": "milestone", "--milestone": "milestone", "--remove-milestone": "milestone",
  "--add-project": "projects", "--remove-project": "projects",
  "--type": "type", "--remove-type": "type",
};
// Relationships are links, which every profile but read-only allows.
const GH_EDIT_NEUTRAL = new Set([
  "-R", "--repo", "-h", "--help",
  "--add-blocked-by", "--add-blocking", "--remove-blocked-by", "--remove-blocking",
  "--add-sub-issue", "--remove-sub-issue", "--parent", "--remove-parent",
]);

// Shell checks are best-effort. On a repo that is not "full", any command
// that calls the GitHub issues API outside gh is denied when it visibly
// writes and asks otherwise; the guard does not try to prove it only reads.
const REST_ISSUES = /api\.github\.com\/repos\/([\w.-]+)\/([\w.-]+)\/issues/gi;
const REST_GRAPHQL = /api\.github\.com\/graphql/i;
const REST_WRITE =
  /(-X|--request|-Method|--method)[\s=]*['"]?(POST|PUT|PATCH|DELETE)\b|(^|\s)(-d|--data[\w-]*|--json|-F|--form|-T|--upload-file|-Body|-InFile|--post-data|--post-file|--body-data|--body-file)(?=[\s=@'"]|$)/im;
const GUARD_FILES = /github-issues-policy\.json|github-issues-created|\.agent-coding-tools/i;
// In shell commands, also catch globbed or quoted forms such as ~/.agent-coding-*.
const GUARD_SHELL = /\.agent-coding|issues-policy|issues-created/i;
// Changing directory or the default repo changes which repo gh acts on, so
// the guard cannot rely on the working directory.
const MOVES_REPO = /(^|[\s;&|(])(cd|pushd|popd|chdir|set-location|sl|push-location)(\s|$)|GH_REPO|set-default/i;
const ISSUE_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)\/?$/i;

// ---- Read shell text ------------------------------------------------------

const stripSingle = (text) => text.replace(/'[^']*'/g, "''");
const stripQuoted = (text) => stripSingle(text).replace(/"(?:[^"\\]|\\.)*"/g, '""');

// Command substitution, comments, escapes, and $'...' quoting can hide what a
// command really does. Single-quoted text is literal, and a # inside quotes
// is not a comment, so "Fixes #12" in a body is fine.
export function opaque(command) {
  return /`|\$\(|<\(|\\|\$['"]/.test(stripSingle(command)) || /(^|\s)#|<#/.test(stripQuoted(command));
}

// Splits a command at ; & | and newlines that are outside quotes.
function segments(command) {
  const parts = [""];
  // Redirections such as 2>&1 are not separators.
  for (const m of command.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'|\d*[<>]&\d*-?|&>>?|[;&|\n]|[^;&|\n"'<>]+|[<>"']/g)) {
    if (/^[;&|\n]$/.test(m[0])) parts.push("");
    else parts[parts.length - 1] += m[0];
  }
  return parts.filter((p) => p.trim());
}

// Splits text into words the way a shell does, joining quoted and unquoted
// parts of one word (--label="story" is --label=story), then splits --flag=value.
function tokenize(text) {
  const words = [];
  let word = null;
  for (const m of text.matchAll(/"([^"]*)"|'([^']*)'|(\s+)|([^\s"']+)/g)) {
    if (m[3] !== undefined) {
      if (word !== null) words.push(word);
      word = null;
    } else {
      word = (word ?? "") + (m[1] ?? m[2] ?? m[4]);
    }
  }
  if (word !== null) words.push(word);
  return words.flatMap((t) => t.match(/^(--?[\w-]+)=(.*)$/s)?.slice(1) ?? [t]);
}

function parseFlags(tokens, verb) {
  const flags = [];
  const positional = [];
  const boolFlags = GH_BOOL_FLAGS_BY_VERB[verb] ?? new Set();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.length > 1 && t.startsWith("-")) {
      if (GH_BOOL_FLAGS.has(t) || boolFlags.has(t)) flags.push([t, true]);
      else flags.push([t, tokens[++i]]);
    } else {
      positional.push(t);
    }
  }
  const values = (...names) => flags.filter(([f]) => names.includes(f)).map(([, v]) => v);
  return { flags, positional, values };
}

// ---- Identify repos and values ---------------------------------------------

// owner/repo in lower case, from a name, an issue URL, or an API URL.
export function repoId(value) {
  const text = String(value ?? "").trim().toLowerCase()
    .replace(/^https?:\/\//, "").replace(/^(www\.)?github\.com\//, "").replace(/^api\.github\.com\/repos\//, "");
  const [owner, repo] = text.split("/");
  const name = repo?.replace(/\.git$/, "");
  return owner && name && /^[\w.-]+$/.test(owner) && /^[\w.-]+$/.test(name) ? `${owner}/${name}` : undefined;
}

// A label or type name, or UNKNOWN when it has quotes, escapes, variables,
// or unusual characters that could hide a locked name.
function plainName(value) {
  const name = String(value ?? "").trim();
  return /^[A-Za-z0-9 _.:\/-]+$/.test(name) && /[a-z]/i.test(name) ? name : UNKNOWN;
}

function nameList(values) {
  const names = values.flatMap((v) => (typeof v === "string" ? v.split(",") : [v])).map(plainName);
  return names.includes(UNKNOWN) ? UNKNOWN : names;
}

// The one type named, null for none, or UNKNOWN when repeated or unreadable.
function typeName(values) {
  const given = values.filter((v) => v !== undefined && v !== null);
  if (given.length === 0) return null;
  return given.length === 1 ? plainName(given[0]) : UNKNOWN;
}

function issueRef(token) {
  const url = String(token).match(ISSUE_URL);
  if (url) return { repo: repoId(`${url[1]}/${url[2]}`), number: url[3] };
  const number = String(token).match(/^#?(\d+)$/);
  return number ? { number: number[1] } : null;
}

// ---- Classify a tool call into issue write actions ------------------------

// The shell text of a command. Claude Code sends a string in "command"; Codex
// may send "cmd", or an argument list such as ["powershell", "-Command", "..."].
export function commandText(input) {
  const value = input?.command ?? input?.cmd ?? "";
  if (!Array.isArray(value)) return String(value);
  const i = value.findIndex((a) => SCRIPT_FLAGS.has(String(a).toLowerCase()));
  return i >= 0 && i + 1 < value.length ? value.slice(i + 1).join(" ") : value.join(" ");
}

export function classify(toolName, toolInput) {
  const input = toolInput ?? {};
  const name = String(toolName ?? "").toLowerCase();
  if (SHELL_TOOLS.has(name)) return classifyShell(commandText(input));
  if (FILE_TOOLS.has(name)) {
    // Codex's apply_patch names its files inside the patch text.
    const text = typeof input === "string" ? input : JSON.stringify(input);
    const patched = [...text.replace(/\\n/g, "\n").matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((m) => m[1].trim());
    const files = [input.file_path, input.path, input.notebook_path, ...patched].filter((f) => typeof f === "string" && f);
    const guarded =
      GUARD_FILES.test(text) ||
      files.some((f) => GUARD_FILES.test(f) || path.resolve(f) === path.resolve(POLICY_FILE) || path.resolve(f) === CREATED_FILE);
    return guarded ? [{ kind: "guard-file" }] : [];
  }
  if (!/github/i.test(name)) return [];
  const action = classifyMcp(String(toolName).split(/__|-/).pop(), input);
  return action ? [action] : [];
}

function classifyMcp(tool, input) {
  const repo = typeof input.owner === "string" && typeof input.repo === "string" ? repoId(`${input.owner}/${input.repo}`) : undefined;
  let kind = tool;
  if (tool === "issue_write") kind = { create: "create_issue", update: "update_issue" }[input.method] ?? "unknown";
  switch (kind) {
    case "create_issue":
      return {
        kind: "create", repo,
        type: typeName([input.type]),
        labels: input.labels === undefined ? [] : Array.isArray(input.labels) ? nameList(input.labels) : UNKNOWN,
      };
    case "update_issue": {
      const fields = Object.keys(input).filter((k) => !MCP_NEUTRAL.has(k)).map((k) => MCP_FIELDS[k] ?? "other fields");
      const number = input.issue_number === undefined ? [] : [String(input.issue_number)];
      // labels replaces the whole set, so it can drop a locked label unseen.
      return { kind: "edit", repo, keys: number, fields, labels: input.labels === undefined ? [] : UNKNOWN };
    }
    case "add_issue_comment":
      return { kind: "comment", repo };
    case "sub_issue_write":
    case "add_sub_issue":
    case "remove_sub_issue":
    case "reprioritize_sub_issue":
      return { kind: "link", repo };
    case "assign_copilot_to_issue":
      return { kind: "assign", repo };
  }
  return /issue/i.test(tool) && !MCP_READ.test(tool) ? { kind: "unknown-write", repo } : null;
}

function classifyShell(command) {
  const actions = [];
  let ghSegments = 0;
  let other = 0;
  const hidden = opaque(command);
  const cwdRepo = MOVES_REPO.test(stripQuoted(command)) ? undefined : CWD;
  for (const segment of segments(command)) {
    // gh counts only as the command itself, not as words inside another one.
    const gh = segment.match(/^\s*(?:\S*[\\/])?gh(?:\.exe)?\s+(.*)$/is);
    if (gh) {
      ghSegments++;
      const action = classifyGh(tokenize(gh[1]), cwdRepo);
      if (action) actions.push(action);
    } else if (/(^|[^\w.-])gh(\.exe)?\b/i.test(segment) && /\b(issue|api)\b/i.test(segment)) {
      // gh run indirectly, such as through env, xargs, or quotes.
      actions.push({ kind: "indirect", repo: cwdRepo });
    } else {
      other++;
    }
  }
  if (hidden && ghSegments > 0) actions.push({ kind: "indirect", repo: cwdRepo });
  // Judge the whole command, so a URL in one line and a write in the next
  // are still seen together.
  if (other > 0 || hidden) {
    const kind = REST_WRITE.test(command) ? "rest-write" : "rest-unknown";
    for (const m of command.matchAll(REST_ISSUES)) actions.push({ kind, repo: repoId(`${m[1]}/${m[2]}`) });
    if (REST_GRAPHQL.test(command)) actions.push({ kind: "api-unknown" });
  }
  if (GUARD_SHELL.test(command)) actions.push({ kind: "guard-file" });
  return actions;
}

function classifyGh(tokens, cwdRepo) {
  if (tokens[0] === "api") return classifyGhApi(tokens.slice(1), cwdRepo);
  if (tokens[0] !== "issue") return null;
  const verb = tokens[1];
  if (GH_READ_VERBS.has(verb)) return null;
  const { flags, positional, values } = parseFlags(tokens.slice(2), verb);
  const refs = positional.map(issueRef);
  const repoFlag = values("-R", "--repo");
  const repos = new Set([...repoFlag.map(repoId), ...refs.filter((r) => r?.repo).map((r) => r.repo)]);
  const repo = repos.size === 0 ? cwdRepo : repos.size === 1 && !repos.has(undefined) ? [...repos][0] : undefined;
  switch (verb) {
    case "create": {
      if (flags.some(([f]) => f === "-w" || f === "--web")) return null; // the user submits it in the browser
      const known = flags.every(([f]) => GH_CREATE_FLAGS.has(f));
      return {
        kind: "create", repo,
        type: known ? typeName(values("--type")) : UNKNOWN,
        labels: known ? nameList(values("-l", "--label")) : UNKNOWN,
      };
    }
    case "edit": {
      const fields = flags.filter(([f]) => !GH_EDIT_NEUTRAL.has(f)).map(([f]) => GH_EDIT_FLAGS[f] ?? "other fields");
      const keys = refs.map((r) => r?.number).filter(Boolean);
      const unreadable = refs.some((r) => r === null);
      return { kind: "edit", repo, keys: unreadable ? [] : keys, fields, labels: nameList(values("--add-label", "--remove-label")) };
    }
    case "comment":
      return { kind: "comment", repo };
    case "close":
    case "reopen":
      return { kind: "transition", repo };
    case "develop":
      return { kind: "link", repo };
    case "delete":
    case "transfer":
      return { kind: "delete", repo };
    default:
      return { kind: "unknown-write", repo };
  }
}

function classifyGhApi(tokens, cwdRepo) {
  const flags = [];
  const positional = [];
  let unknownFlag = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.length > 1 && t.startsWith("-")) {
      // Unknown or combined flags, such as -XPATCH, hide the method.
      if (!GH_API_VALUE_FLAGS.has(t) && !GH_API_BOOL_FLAGS.has(t)) unknownFlag = true;
      flags.push([t, GH_API_VALUE_FLAGS.has(t) ? tokens[++i] : true]);
    } else {
      positional.push(t);
    }
  }
  const fields = flags.filter(([f]) => ["-f", "--raw-field", "-F", "--field", "--input"].includes(f));
  const method = String(flags.find(([f]) => f === "-X" || f === "--method")?.[1] ?? (fields.length > 0 ? "POST" : "GET")).toUpperCase();
  const endpoint = String(positional[0] ?? "").replace(/^https?:\/\/[^/]+\//, "").replace(/^\//, "");
  if (endpoint === "graphql") {
    const fromFile = fields.some(([f, v]) => f === "--input" || String(v).includes("=@"));
    const text = fields.map(([, v]) => String(v)).join(" ");
    return fromFile || unknownFlag || /\bmutation\b/i.test(text) ? { kind: "api-unknown" } : null;
  }
  const m = endpoint.match(/^repos\/([^/]+)\/([^/?#]+)\/issues(?:[/?#]|$)/i);
  if (!m) return null;
  if (method === "GET" && !unknownFlag) return null;
  const placeholder = /^[{:]/.test(m[1]) || /^[{:]/.test(m[2]);
  const repo = placeholder ? cwdRepo : repoId(`${m[1]}/${m[2]}`);
  return { kind: method === "GET" ? "rest-unknown" : "rest-write", repo };
}

// ---- Decide -------------------------------------------------------------

function stringList(value, fallback) {
  if (value === undefined) return fallback;
  return Array.isArray(value) && value.every((v) => typeof v === "string") ? value : null;
}

export function repoRule(policy, repo) {
  const id = repoId(repo);
  const label = id ?? "an unidentified repo";
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
    return { profile: "invalid", repo: label, lockedTypes: [], lockedLabels: [], editableFields: [] };
  }
  const entries = Object.entries(policy.repos ?? {});
  const find = (key) => key && entries.find(([k]) => k.toLowerCase() === key);
  // An exact repo wins over owner/*.
  const [, rule] = find(id) || find(id && `${id.split("/")[0]}/*`) || [];
  const resolved = rule === undefined ? { profile: policy.default ?? "read-only" } : rule;
  const lockedTypes = stringList(resolved?.lockedTypes, DEFAULT_LOCKED_TYPES);
  const lockedLabels = stringList(resolved?.lockedLabels, DEFAULT_LOCKED_LABELS);
  const editableFields = stringList(resolved?.editableFields, DEFAULT_EDITABLE_FIELDS);
  const valid = resolved && typeof resolved === "object" && lockedTypes && lockedLabels && editableFields;
  return {
    repo: label,
    unlisted: rule === undefined,
    profile: valid ? resolved.profile : "invalid",
    lockedTypes: (lockedTypes ?? []).map((t) => t.toLowerCase()),
    lockedLabels: (lockedLabels ?? []).map((t) => t.toLowerCase()),
    editableFields: editableFields ?? [],
  };
}

function lockedName(list, name) {
  return name === UNKNOWN || (typeof name === "string" && list.includes(name.trim().toLowerCase()));
}

export function decide(action, rule, createdKeys) {
  const where = `${rule.repo} (${rule.profile} in ${POLICY_FILE})`;
  const locked = [
    rule.lockedTypes.length > 0 ? `type ${rule.lockedTypes.join(", ")}` : null,
    rule.lockedLabels.length > 0 ? `label ${rule.lockedLabels.join(", ")}` : null,
  ].filter(Boolean).join(" or ") || "locked issues";
  if (!PROFILES.includes(rule.profile)) {
    return deny(`The GitHub Issues policy for ${rule.repo} is invalid ("${rule.profile}"). Fix ${POLICY_FILE}.`);
  }
  if (rule.profile === "full") {
    return rule.unlisted
      ? ask(`${rule.repo} is not listed in ${POLICY_FILE}, so its rules are unknown. Approve only if this is a repo whose issues you may change freely, and add it to the policy.`)
      : null;
  }
  // These may not touch issues at all, so they ask even on read-only repos.
  if (action.kind === "indirect") {
    return ask(`This command may run gh in a way the GitHub Issues guard cannot read, against ${where}. Approve only if it does not change issues the policy protects.`);
  }
  if (action.kind === "api-unknown") {
    return ask(`This GitHub GraphQL call may change issues, and the guard cannot tell which repo (${where}). Approve only if it does not change issues the policy protects.`);
  }
  if (rule.profile === "read-only") {
    return deny(`Issues in ${where} are read-only. Do not retry. Tell the user what you would have changed.`);
  }

  switch (action.kind) {
    case "comment":
    case "link":
    case "assign":
    case "transition":
      return null;
    case "create": {
      if (action.type === UNKNOWN || action.labels === UNKNOWN) {
        return ask(`Cannot tell the type or labels of the issue being created in ${where}. Creating issues with ${locked} is not allowed there.`);
      }
      const hit = lockedName(rule.lockedTypes, action.type) || action.labels.some((l) => lockedName(rule.lockedLabels, l));
      return hit
        ? deny(`Creating an issue with ${locked} is not allowed in ${where}; only the product owner creates those. Create a task without those labels instead, or draft it for the product owner.`)
        : null;
    }
    case "edit": {
      const touchesLocked = action.labels === UNKNOWN || action.labels.some((l) => lockedName(rule.lockedLabels, l));
      const fields = [...action.fields, ...(touchesLocked ? ["type"] : [])];
      const content = [...new Set(fields.filter((f) => !rule.editableFields.includes(f)))];
      if (content.length === 0) return null;
      // The created-issue exemption never covers changing the type or a
      // locked label, which could turn a task into a locked story.
      const allCreated = action.keys.length > 0 && action.keys.every((k) => createdKeys.includes(k));
      if (allCreated && !content.includes("type")) return null;
      const issues = action.keys.map((k) => `#${k}`).join(", ") || "This issue";
      return ask(
        `${issues} may have ${locked}; their content (${content.join(", ")}) is locked in ${where}. ` +
          `Only approve if it does not. Otherwise add a comment proposing the change for the product owner.`,
      );
    }
    case "delete":
      return deny(`Deleting or transferring issues is not allowed in ${where}.`);
    case "rest-write":
      return deny(`Writes through the GitHub API are not allowed in ${where}. Use gh issue commands or the GitHub MCP server, which the policy can check.`);
    case "rest-unknown":
      return ask(`This command calls the GitHub issues API for ${where} outside gh and may change it. Approve only if it only reads.`);
    default:
      return ask(`This issue change in ${where} is not covered by the policy. Approve only if it does not change issues with ${locked}.`);
  }
}

function deny(reason) {
  return { permissionDecision: "deny", permissionDecisionReason: reason };
}

function ask(reason) {
  return { permissionDecision: "ask", permissionDecisionReason: reason };
}

// Returns the strictest decision for a tool call, or null to allow it.
export function evaluate(event, { policy, currentRepo, createdKeys }) {
  const decisions = classify(event.tool_name, event.tool_input).map((action) => {
    if (action.kind === "guard-file") {
      return ask(`This changes or reads the GitHub Issues guard's files. Only the user should change the policy; approve only if you asked for this.`);
    }
    if (policy === null) return null;
    const repo = action.repo === CWD ? currentRepo() : action.repo;
    return decide(action, repoRule(policy, repo), createdKeys(repoId(repo)));
  });
  return decisions.find((d) => d?.permissionDecision === "deny") ?? decisions.find(Boolean) ?? null;
}

// ---- Remember issues the agent created ----------------------------------

// Returns { repo, number } from a successful, standalone create, or null. The
// number must come from gh's own output (the new issue's URL and nothing
// else) or from the top level of the JSON the MCP tool returned, so text in a
// title or on stderr cannot add one.
export function createdIssue(event) {
  const shell = SHELL_TOOLS.has(String(event.tool_name ?? "").toLowerCase());
  const actions = classify(event.tool_name, event.tool_input);
  if (actions.length !== 1 || actions[0].kind !== "create") return null;
  const [action] = actions;
  if (action.type === UNKNOWN || action.labels === UNKNOWN) return null;
  const response = event.tool_response;
  if (!response || response.isError) return null;

  if (shell) {
    const text = commandText(event.tool_input);
    if (segments(text).length !== 1 || opaque(text) || !/^\s*gh(?:\.exe)?\s+issue\s+create\s/i.test(text)) return null;
    const stdout = typeof response === "string" ? response : response.stdout ?? response.output ?? "";
    const url = String(stdout).trim().match(ISSUE_URL);
    if (!url) return null;
    const repo = repoId(`${url[1]}/${url[2]}`);
    if (action.repo !== CWD && action.repo !== repo) return null;
    return { repo, number: url[3] };
  }

  if (!action.repo) return null;
  for (const candidate of [response, ...[response.content ?? response].flat().map((block) => block?.text)]) {
    const number = topLevelNumber(candidate, action.repo);
    if (number) return { repo: action.repo, number };
  }
  return null;
}

function topLevelNumber(value, repo) {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  if (Number.isInteger(parsed.number) && parsed.number > 0) return String(parsed.number);
  for (const url of [parsed.html_url, parsed.url]) {
    const m = typeof url === "string" ? url.match(ISSUE_URL) : null;
    if (m && repoId(`${m[1]}/${m[2]}`) === repo) return m[3];
  }
  return null;
}

function readJson(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

// A missing or damaged store only means more questions, never fewer.
function readCreated() {
  try {
    const store = readJson(CREATED_FILE);
    return store && typeof store === "object" && !Array.isArray(store) ? store : {};
  } catch {
    return {};
  }
}

// The repo gh would use in this directory, or undefined if it cannot tell.
function readCurrentRepo(cwd) {
  try {
    const out = execFileSync("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], {
      cwd,
      encoding: "utf8",
      timeout: 10000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return repoId(out.trim());
  } catch {
    return undefined;
  }
}

function readPolicy() {
  if (!fs.existsSync(POLICY_FILE)) return null;
  try {
    const policy = JSON.parse(fs.readFileSync(POLICY_FILE, "utf8"));
    return policy && typeof policy === "object" && !Array.isArray(policy) ? policy : { default: "invalid" };
  } catch {
    return { default: "invalid" };
  }
}

// Codex sets PLUGIN_ROOT for plugin hooks; Claude Code sets CLAUDE_PROJECT_DIR
// and not PLUGIN_ROOT. When in doubt, assume Codex, which only makes the
// guard stricter.
export function isCodex(env = process.env) {
  return Boolean(env.PLUGIN_ROOT) || !env.CLAUDE_PROJECT_DIR;
}

// Codex cannot ask, so an "ask" becomes a deny that sends the decision to the user.
export function forHost(decision, codex) {
  if (!codex || decision?.permissionDecision !== "ask") return decision;
  return deny(
    `${decision.permissionDecisionReason} Codex cannot ask for approval here, so this was blocked. ` +
      `Show the user the exact command or change and why it needs approval. If they approve, they can run it themselves.`,
  );
}

export function handle(inputText, { codex = isCodex() } = {}) {
  let event;
  try {
    event = JSON.parse(inputText);
    if (event.hook_event_name === "PostToolUse") {
      const created = createdIssue(event);
      if (created) {
        const store = readCreated();
        store[created.repo] = [...new Set([...(store[created.repo] ?? []), created.number])].slice(-500);
        fs.mkdirSync(path.dirname(CREATED_FILE), { recursive: true });
        fs.writeFileSync(CREATED_FILE, JSON.stringify(store));
      }
      return null;
    }

    let repo;
    const store = readCreated();
    const cwd = event.tool_input?.workdir || event.cwd || process.cwd();
    const decision = evaluate(event, {
      policy: readPolicy(),
      currentRepo: () => (repo ??= readCurrentRepo(cwd)),
      createdKeys: (r) => (r && Array.isArray(store[r]) ? store[r].map(String) : []),
    });
    return forHost(decision, codex);
  } catch (err) {
    if (event?.hook_event_name === "PostToolUse") return null;
    return deny(`The GitHub Issues policy guard failed (${err.message}), so this call was blocked. Fix the problem or tell the user.`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let input = "";
  process.stdin.on("data", (chunk) => (input += chunk));
  process.stdin.on("end", () => {
    const decision = handle(input);
    if (decision) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...decision } }));
    }
  });
}
