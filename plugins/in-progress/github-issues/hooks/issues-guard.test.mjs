import assert from "node:assert/strict";
import { test } from "node:test";
import { commandText, createdIssue, evaluate, forHost, handle, isCodex } from "./issues-guard.mjs";

const HOME = "example-user/side-project";
const WORK = "example-org/product";

const policy = {
  default: "read-only",
  repos: {
    [HOME]: { profile: "full" },
    "example-user/*": { profile: "full" },
    [WORK]: { profile: "story-content-locked", editableFields: ["assignees", "labels"] },
  },
};

function run(tool_name, tool_input, { cwdRepo = WORK, created = {}, withPolicy = policy } = {}) {
  const decision = evaluate(
    { tool_name, tool_input },
    { policy: withPolicy, currentRepo: () => cwdRepo, createdKeys: (repo) => created[repo] ?? [] },
  );
  return decision?.permissionDecision ?? "allow";
}

const mcp = (tool) => `mcp__github__${tool}`;
const work = { owner: "example-org", repo: "product" };
const sh = (command, options) => run("Bash", { command }, options);

test("no policy file restricts nothing", () => {
  assert.equal(run(mcp("update_issue"), { ...work, issue_number: 1, title: "x" }, { withPolicy: null }), "allow");
  assert.equal(sh("gh issue delete 1 --yes", { withPolicy: null }), "allow");
});

test("reads are always allowed", () => {
  assert.equal(run(mcp("issue_read"), { owner: "someone", repo: "else", issue_number: 1 }), "allow");
  assert.equal(run(mcp("search_issues"), { query: "is:open" }), "allow");
  assert.equal(sh("gh issue view 12 --json title,body,labels"), "allow");
  assert.equal(sh("gh issue list --label story --state open --json number,title"), "allow");
  assert.equal(sh("gh api repos/example-org/product/issues/12"), "allow");
  assert.equal(sh("gh api graphql -f query='query { viewer { login } }'"), "allow");
  assert.equal(sh("git status"), "allow");
});

test("other GitHub MCP tools and gh commands are not issue writes", () => {
  assert.equal(run(mcp("create_pull_request"), { ...work, title: "x" }), "allow");
  assert.equal(sh("gh pr create --title x --body y"), "allow");
  assert.equal(run("mcp__atlassian__createJiraIssue", { cloudId: "x" }), "allow");
});

test("full repos allow everything", () => {
  const home = { owner: "example-user", repo: "side-project" };
  assert.equal(run(mcp("update_issue"), { ...home, issue_number: 1, body: "x" }), "allow");
  assert.equal(run(mcp("create_issue"), { ...home, title: "x", type: "Epic" }), "allow");
  assert.equal(sh("gh issue delete 3 --yes", { cwdRepo: HOME }), "allow");
});

test("owner/* covers every repo of that owner", () => {
  assert.equal(sh("gh issue edit 1 --title x -R example-user/another"), "allow");
});

test("unlisted repos fall back to the default profile", () => {
  assert.equal(sh("gh issue comment 1 --body hi -R other/repo"), "deny");
  assert.equal(run(mcp("add_issue_comment"), { owner: "other", repo: "repo", issue_number: 1, body: "x" }), "deny");
});

test("locked repo: comment, link, assign, close, and reopen are allowed", () => {
  for (const tool of ["add_issue_comment", "sub_issue_write", "assign_copilot_to_issue"]) {
    assert.equal(run(mcp(tool), { ...work, issue_number: 1 }), "allow", tool);
  }
  assert.equal(run(mcp("update_issue"), { ...work, issue_number: 1, state: "closed", state_reason: "completed" }), "allow");
  assert.equal(run(mcp("update_issue"), { ...work, issue_number: 1, assignees: ["me"] }), "allow");
  for (const command of [
    'gh issue comment 1 --body "Fixed in #3; see the PR"',
    "gh issue close 1 --comment done --reason completed",
    "gh issue reopen 1",
    "gh issue develop 1 --checkout",
    "gh issue edit 1 --add-assignee @me",
    "gh issue edit 1 --add-blocked-by 4 --parent 2",
    "gh issue edit 1 --add-label backend",
  ]) {
    assert.equal(sh(command), "allow", command);
  }
});

test("locked repo: creating stories and epics is denied, tasks are allowed", () => {
  assert.equal(run(mcp("create_issue"), { ...work, title: "x", type: "Story" }), "deny");
  assert.equal(run(mcp("create_issue"), { ...work, title: "x", labels: ["Epic"] }), "deny");
  assert.equal(run(mcp("issue_write"), { ...work, method: "create", title: "x", labels: ["story"] }), "deny");
  assert.equal(run(mcp("create_issue"), { ...work, title: "x", type: "Task", labels: ["backend"] }), "allow");
  assert.equal(sh('gh issue create --title "x" --body y --label story'), "deny");
  assert.equal(sh('gh issue create --title "x" --body y --label backend,epic'), "deny");
  assert.equal(sh('gh issue create --title "x" --body y --type Story'), "deny");
  assert.equal(sh('gh issue create --title "x" --body-file b.md --type Task --label backend'), "allow");
  assert.equal(sh('gh issue create --title "x" --template "Feature request"'), "ask");
  assert.equal(sh("gh issue create --recover f.json"), "ask");
});

test("locked repo: content edits ask unless the agent created the issue in that repo", () => {
  const edit = { ...work, issue_number: 7, body: "new" };
  assert.equal(run(mcp("update_issue"), edit), "ask");
  assert.equal(run(mcp("update_issue"), edit, { created: { [WORK]: ["7"] } }), "allow");
  assert.equal(run(mcp("update_issue"), edit, { created: { [HOME]: ["7"] } }), "ask");
  assert.equal(sh('gh issue edit 7 --title "x"'), "ask");
  assert.equal(sh('gh issue edit 7 --title "x"', { created: { [WORK]: ["7"] } }), "allow");
});

test("locked repo: changing the type or a locked label always asks", () => {
  const created = { [WORK]: ["7"] };
  assert.equal(sh("gh issue edit 7 --add-label story", { created }), "ask");
  assert.equal(sh("gh issue edit 7 --remove-label Epic", { created }), "ask");
  assert.equal(sh("gh issue edit 7 --type Story", { created }), "ask");
  assert.equal(sh("gh issue edit 7 --remove-type", { created }), "ask");
  assert.equal(run(mcp("update_issue"), { ...work, issue_number: 7, labels: ["backend"] }, { created }), "ask");
  assert.equal(run(mcp("update_issue"), { ...work, issue_number: 7, type: "Story" }, { created }), "ask");
});

test("locked repo: every issue edited must be the agent's own", () => {
  const created = { [WORK]: ["7"] };
  assert.equal(sh("gh issue edit 7 8 --title x", { created }), "ask");
  assert.equal(sh("gh issue edit 7 --title x", { created }), "allow");
});

test("locked repo: deletes, transfers, and API writes are denied", () => {
  assert.equal(sh("gh issue delete 1 --yes"), "deny");
  assert.equal(sh("gh issue transfer 1 example-org/other"), "deny");
  assert.equal(sh("gh api repos/example-org/product/issues/1 -X PATCH -f title=x"), "deny");
  assert.equal(sh("gh api repos/{owner}/{repo}/issues -f title=x"), "deny");
  assert.equal(sh("gh api --method=DELETE repos/example-org/product/issues/1/labels/story"), "deny");
  assert.equal(sh("gh api -XPATCH repos/example-org/product/issues/1"), "ask");
});

test("locked repo: REST writes outside gh are denied, other calls ask", () => {
  const url = "https://api.github.com/repos/example-org/product/issues/1";
  assert.equal(sh(`curl -X PATCH ${url} -d @f.json`), "deny");
  assert.equal(sh(`curl ${url}`), "ask");
  assert.equal(run("PowerShell", { command: `Invoke-RestMethod -Method Patch -Uri ${url}` }), "deny");
  assert.equal(sh(`U=${url}\ncurl -X PATCH $U --data @f.json`), "deny");
  assert.equal(sh(`python -c "import requests; requests.patch('${url}')"`), "ask");
  const full = { repos: { [WORK]: { profile: "full" } } };
  assert.equal(sh(`curl -X PATCH ${url} -d @f.json`, { withPolicy: full }), "allow");
});

test("GraphQL mutations ask, even when the default is read-only", () => {
  assert.equal(sh(`gh api graphql -f query='mutation { closeIssue(input: {issueId: "x"}) { clientMutationId } }'`), "ask");
  assert.equal(sh("gh api graphql -F query=@q.graphql"), "ask");
  assert.equal(sh("curl -X POST https://api.github.com/graphql -d @q.json"), "ask");
});

test("read-only repos deny every issue change", () => {
  const readOnly = { repos: { [WORK]: { profile: "read-only" } } };
  assert.equal(sh("gh issue comment 1 --body hi", { withPolicy: readOnly }), "deny");
  assert.equal(run(mcp("add_issue_comment"), { ...work, issue_number: 1 }, { withPolicy: readOnly }), "deny");
  assert.equal(sh("gh issue view 1", { withPolicy: readOnly }), "allow");
});

test("the repo comes from -R, an issue URL, or the working directory", () => {
  assert.equal(sh("gh issue delete 1 --yes", { cwdRepo: HOME }), "allow");
  assert.equal(sh("gh issue delete 1 --yes -R example-org/product", { cwdRepo: HOME }), "deny");
  assert.equal(sh("gh issue delete https://github.com/example-org/product/issues/1 --yes", { cwdRepo: HOME }), "deny");
  assert.equal(sh("gh issue delete 1 --yes", { cwdRepo: null }), "deny");
});

test("changing directory or default repo in the same command ignores the working directory", () => {
  for (const command of [
    "cd ../product && gh issue delete 1 --yes",
    "gh repo set-default example-org/product; gh issue delete 1 --yes",
    "GH_REPO=example-org/product gh issue delete 1 --yes",
    "Set-Location ..\\product; gh issue delete 1 --yes",
  ]) {
    assert.notEqual(sh(command, { cwdRepo: HOME }), "allow", command);
  }
  assert.equal(sh('gh issue comment 1 --body "cd into the folder first" -R example-user/side-project'), "allow");
});

test("issues in different repos in one command are not treated as one repo", () => {
  const cmd = "gh issue delete https://github.com/example-user/side-project/issues/1 https://github.com/example-org/product/issues/2";
  assert.equal(sh(cmd, { cwdRepo: HOME }), "deny");
});

test("unknown GitHub MCP issue tools ask instead of passing as reads", () => {
  for (const tool of ["update_issue_comment", "bulk_edit_issues", "issue_write"]) {
    assert.equal(run(mcp(tool), { ...work, method: "upsert" }), "ask", tool);
  }
});

test("Codex shell commands are read from cmd, command, or an argument list", () => {
  assert.equal(run("exec_command", { cmd: "gh issue delete 1 --yes" }), "deny");
  assert.equal(run("shell", { command: ["bash", "-lc", "gh issue delete 1 --yes"] }), "deny");
  assert.equal(run("Bash", { command: ["powershell.exe", "-Command", "gh issue view 1; gh issue delete 1 --yes"] }), "deny");
  assert.equal(run("exec_command", { cmd: "gh issue view 1" }), "allow");
  assert.equal(commandText({ command: ["gh", "issue", "view", "1"] }), "gh issue view 1");
});

test("Codex apply_patch cannot change the guard's files unseen", () => {
  const patch = (file) => ({ input: `*** Begin Patch
*** Update File: ${file}
@@
-a
+b
*** End Patch` });
  assert.equal(run("apply_patch", patch("/home/me/.agent-coding-tools/github-issues-policy.json")), "ask");
  assert.equal(run("apply_patch", patch("src/app.js")), "allow");
  const move = ["*** Begin Patch", "*** Update File: notes.md", "*** Move to: ../x/.agent-coding-tools/p.json", "*** End Patch"];
  assert.equal(run("apply_patch", { input: move.join("\n") }), "ask");
  // As JSON text, the patch's newlines are escaped.
  assert.equal(run("apply_patch", JSON.stringify(move.join("\n"))), "ask");
});

test("under Codex, every ask becomes a deny that sends the decision to the user", () => {
  const ask = { permissionDecision: "ask", permissionDecisionReason: "Check this." };
  const denied = forHost(ask, true);
  assert.equal(denied.permissionDecision, "deny");
  assert.match(denied.permissionDecisionReason, /^Check this\. Codex cannot ask/);
  assert.equal(forHost(ask, false), ask);
  assert.equal(forHost(null, true), null);
  const block = { permissionDecision: "deny", permissionDecisionReason: "No." };
  assert.equal(forHost(block, true), block);
});

test("the host is Claude Code only when it clearly is", () => {
  assert.equal(isCodex({ CLAUDE_PROJECT_DIR: "/repo" }), false);
  assert.equal(isCodex({ PLUGIN_ROOT: "/p", CLAUDE_PLUGIN_ROOT: "/p" }), true);
  assert.equal(isCodex({ PLUGIN_ROOT: "/p", CLAUDE_PROJECT_DIR: "/repo" }), true);
  assert.equal(isCodex({}), true);
});

test("Codex hook errors still deny", () => {
  assert.equal(handle("not json", { codex: true }).permissionDecision, "deny");
});

test("the guard's own files need approval to change", () => {
  const policyPath = "/home/me/.agent-coding-tools/github-issues-policy.json";
  assert.equal(run("Write", { file_path: policyPath, content: "{}" }), "ask");
  assert.equal(run("Edit", { file_path: policyPath }, { withPolicy: null }), "ask");
  assert.equal(sh(`echo '{}' > ${policyPath}`), "ask");
  assert.equal(sh("echo 9 >> ~/.agent-coding-tools/github-issues-created.json"), "ask");
  assert.equal(sh("rm ~/.agent-coding-*/github-*.json"), "ask");
  assert.equal(run("Write", { file_path: "setup/github-issues-policy.example.json" }), "allow");
  assert.equal(sh("cd /c/Code/agent-coding-tools && git status"), "allow");
});

test("compound commands take the strictest decision", () => {
  assert.equal(sh("gh issue view 1 && gh issue delete 1 --yes"), "deny");
  assert.equal(sh("gh issue view 1 2>&1"), "allow");
});

test("lower-case shell tool names are still checked", () => {
  assert.equal(run("bash", { command: "gh issue delete 1 --yes" }), "deny");
  assert.equal(run("powershell", { command: "gh issue delete 1 --yes" }), "deny");
  assert.equal(sh("/usr/bin/gh issue delete 1 --yes"), "deny");
  assert.equal(run("PowerShell", { command: "gh.exe issue delete 1 --yes" }), "deny");
});

test("hidden or indirect commands ask on limited repos", () => {
  for (const command of [
    "gh issue view 1 $(gh issue delete 2 --yes)",
    "command gh issue delete 1 --yes",
    "(gh issue delete 1 --yes)",
    "env X=1 gh issue delete 1 --yes",
    "echo 1 | xargs -I{} gh issue delete {} --yes",
    '"gh" issue delete 1 --yes',
    "gh issue edit 1 --title x # comment",
    String.raw`gh issue create --title x --la\bel story`,
    "gh issue create --title x $'--label' story",
    "gh issue create --title x --label $LABEL",
    "gh issue create --title x --label sto​ry",
  ]) {
    assert.notEqual(sh(command), "allow", command);
  }
  assert.equal(sh(`gh issue comment 1 --body 'Use $(x) and \`code\` here'`), "allow");
});

test("indirect commands never deny, because they may not touch issues", () => {
  const readOnly = { default: "read-only" };
  assert.equal(sh('git commit -m "Document the gh api call"', { withPolicy: readOnly }), "ask");
});

test("quoted labels and types are read the way the shell reads them", () => {
  for (const flag of ['--label="story"', "--label='story'", '--label=st"o"ry', '--label "Story"', "-l story", '--type="Epic"']) {
    assert.equal(sh(`gh issue create --title x ${flag}`), "deny", flag);
  }
  assert.equal(sh("gh issue create --title x --type Task --type Story"), "ask");
});

test("an invalid policy denies writes", () => {
  const comment = ["gh issue comment 1 --body x"];
  assert.equal(sh(...comment, { withPolicy: { repos: { [WORK]: { profile: "typo" } } } }), "deny");
  assert.equal(sh(...comment, { withPolicy: { repos: { [WORK]: null } } }), "deny");
  assert.equal(sh(...comment, { withPolicy: { repos: { [WORK]: { profile: "full", lockedLabels: "story" } } } }), "deny");
  assert.equal(sh(...comment, { withPolicy: ["not", "an", "object"] }), "deny");
});

test("unlisted repos ask when the default is full", () => {
  const fullDefault = { default: "full", repos: { [WORK]: { profile: "story-content-locked" } } };
  assert.equal(sh("gh issue create --title x --label story -R other/repo", { withPolicy: fullDefault }), "ask");
  assert.equal(sh("gh issue create --title x --label story", { withPolicy: fullDefault }), "deny");
  assert.equal(sh("gh issue create --title x --label story", { withPolicy: fullDefault, cwdRepo: null }), "ask");
});

test("errors deny instead of letting the call through", () => {
  const decision = handle("not json");
  assert.equal(decision.permissionDecision, "deny");
  assert.match(decision.permissionDecisionReason, /guard failed/);
});

test("records issues only from a standalone, successful create", () => {
  const create = "gh issue create --title x --body-file b.md --label backend";
  const url = "https://github.com/example-org/product/issues/42";
  const ghCreate = (command, stdout, extra = {}) => createdIssue({ tool_name: "Bash", tool_input: { command }, tool_response: { stdout, ...extra } });
  assert.deepEqual(ghCreate(create, `${url}\n`), { repo: WORK, number: "42" });
  assert.deepEqual(ghCreate(`${create} -R example-org/product`, url), { repo: WORK, number: "42" });
  assert.equal(ghCreate(`${create} -R example-user/side-project`, url), null);
  assert.equal(ghCreate(`gh issue view 7; ${create}`, url), null);
  assert.equal(ghCreate(create, `Creating issue\n${url}`), null);
  assert.equal(ghCreate(create, "ok", { stderr: url }), null);
  assert.equal(ghCreate(`./gh issue create --title x`, url), null);
  assert.equal(ghCreate("gh issue create --title $(printf x)", url), null);
  assert.equal(ghCreate("gh issue create --title x --template Bug", url), null);
  assert.equal(ghCreate(`echo ${url}`, url), null);
  const codexCreate = (output) => createdIssue({ tool_name: "exec_command", tool_input: { cmd: create }, tool_response: output });
  assert.deepEqual(codexCreate(`${url}
`), { repo: WORK, number: "42" });
  assert.deepEqual(codexCreate({ output: url }), { repo: WORK, number: "42" });
  assert.equal(codexCreate(`Exit code: 0
Output:
${url}`), null);

  const mcpCreate = { tool_name: mcp("create_issue"), tool_input: { ...work, title: "x" } };
  assert.deepEqual(createdIssue({ ...mcpCreate, tool_response: [{ type: "text", text: '{"id":1,"number":43}' }] }), { repo: WORK, number: "43" });
  assert.deepEqual(
    createdIssue({ ...mcpCreate, tool_response: { content: [{ type: "text", text: `{"id":"1","url":"${url}"}` }] } }),
    { repo: WORK, number: "42" },
  );
  assert.equal(createdIssue({ ...mcpCreate, tool_response: { isError: true, content: '{"number":44}' } }), null);
  const nested = [{ type: "text", text: JSON.stringify({ body: '"number": 1', issue: { number: 2 } }) }];
  assert.equal(createdIssue({ ...mcpCreate, tool_response: nested }), null);
  const otherRepo = [{ type: "text", text: '{"url":"https://github.com/example-user/side-project/issues/9"}' }];
  assert.equal(createdIssue({ ...mcpCreate, tool_response: otherRepo }), null);
});
