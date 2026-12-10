---
name: github-issues
description: "In progress: Work with GitHub Issues using OAuth only - search, read, create, edit, close, assign, comment on, and link issues, including sub-issues, issue types, labels, and milestones. Uses the GitHub MCP server when connected, otherwise the GitHub CLI (gh) signed in through the browser. Use when the user mentions GitHub issues, an issue number such as #123 or owner/repo#123, an issue URL, or wants stories, bugs, or tasks created or updated in GitHub."
metadata:
  version: "0.0.2"
  lifecycle: "in-progress"
---

# GitHub Issues

Work with GitHub Issues through one of two access paths. Both sign in with
OAuth. Never use personal access tokens (classic or fine-grained) or
passwords, even if the user offers one; explain that this skill is OAuth-only.

## Choose an access path

Check in this order and use the first that works. Say which one you are using.

1. **MCP.** A connected GitHub MCP server exposes tools such as `issue_read`
   or `get_issue` and `search_issues` (the client may add a prefix to the
   names). See [references/mcp.md](references/mcp.md). Some servers are
   read-only; if the server has no tool for a write, use the CLI for it.
2. **CLI.** `gh auth status` reports a logged-in account whose token starts
   with `gho_` (a browser sign-in) or `ghu_` (a GitHub App sign-in). See
   [references/cli.md](references/cli.md).

If the CLI's token starts with `ghp_` or `github_pat_`, it is a personal
access token. Do not use it. Tell the user to sign in through the browser
instead.

If neither works, stop and tell the user how to set one up:

- MCP: connect the GitHub MCP server in their agent and complete the OAuth
  sign-in in the browser. If their agent only offers a personal access token
  for the server, use the CLI instead.
- CLI: install `gh`, then run `gh auth login --web` themselves. It prompts in
  the terminal, so do not run it for them.

## Rules

- **Follow the repo policy.** If `~/.agent-coding-tools/github-issues-policy.json`
  (or the file in `GITHUB_ISSUES_POLICY_FILE`) exists, it sets what you may
  change in each repository, for example locking story and epic content at
  work. Check it before every write, and offer the allowed alternative when a
  change is blocked. See [references/repo-policy.md](references/repo-policy.md).
- **When the guard needs approval, stop.** In Claude Code the guard asks the
  user directly. In Codex it cannot ask, so it blocks the call and says it
  needs approval. Then show the user the exact command and why, and let them
  run it themselves if they approve. Never retry it another way.
- **Read freely, confirm before writing.** Searching and viewing need no
  approval. Before creating, editing, closing, reopening, assigning,
  labelling, commenting, linking, or deleting, show the user exactly what
  will be sent (repo, issue numbers, fields, and text) and wait for approval.
  One approval covers one stated change, not later ones.
- **Never touch credentials.** Do not print, log, write to files, or commit
  tokens. Never run `gh auth token`, and never pass a token on the command
  line. Never run `gh auth login`, `gh auth refresh`, or `gh auth switch` for
  the user.
- **Name the repo.** Pass `--repo owner/repo` (`-R`) to every `gh issue`
  command unless the user is clearly working in the current repository's
  issues. State the repo when you show a change.
- **Discover before you create.** Labels, issue types, milestones, and issue
  templates differ between repositories. Look them up instead of guessing.
  Never create a new label unless the user asks.
- **Use people's logins.** GitHub identifies people by login. If the user
  gives a name, look it up among the repo's assignable users; if several
  match, ask which one.
- **Stay in scope.** Only the issues the user named or the search they
  approved. Bulk changes need the user to see the full list of affected
  issues first.
- **Report what happened.** After a write, give the issue number and its URL
  (`https://github.com/<owner>/<repo>/issues/<number>`). If a call fails, show
  the error and do not retry with different fields without saying so.

## Workflows

### Find issues

Translate the request into GitHub search syntax
([references/search.md](references/search.md)), show the query, run it, and
summarize the results as a table of number, title, state, labels, and
assignees. Page through results only when the user needs more than the
first page.

### Create an issue

1. Confirm the repository. If unknown, use the current repository's if there
   is one, and say so; otherwise ask.
2. Look up the repo's labels, issue types, milestones, and issue templates
   ([references/fields.md](references/fields.md)).
3. Draft the title, body, labels, type, assignees, and milestone. Write the
   body in GitHub-flavored Markdown.
4. Show the draft, get approval, create it, and report the number and URL.

For a user story, use "As a <user>, I want <capability> so that <outcome>" as
the opening line of the body, and put acceptance criteria below it as a
Given / When / Then checklist (`- [ ] Given ... when ... then ...`).

### Create several issues

Show all drafts together as a numbered list, get one approval for the list,
then create them in order. Stop at the first failure and report which were
created. To group them under a parent, such as tasks under a story, add them
as sub-issues of the parent.

### Update, assign, label, or comment

Read the issue first so the change is based on its current state. Show the
before and after for each field you change. Prefer adding or removing labels
and assignees over replacing the whole list.

### Close or reopen an issue

Confirm the reason: `completed`, `not planned`, or a duplicate of another
issue. Add a closing comment when the user gives one. If the issue is in a
GitHub project with its own status field, say that the project status is
separate and change it only if the user asks.

### Link issues

Use sub-issues for parent and child (a story and its tasks) and
"blocked by" / "blocking" for dependencies
([references/fields.md](references/fields.md)). Confirm the direction in
words, for example "#2 is blocked by #1", before creating the link. To link
a pull request, put "Fixes #123" in the pull request description, which
closes the issue when the pull request merges.
