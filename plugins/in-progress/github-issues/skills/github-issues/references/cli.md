# GitHub CLI (gh)

GitHub's official CLI. The user signs in with:

```
gh auth login --web
```

This opens the browser to approve access with OAuth. The user must run the
login themselves, because it prompts in the terminal and the agent cannot
answer. In Claude Code they can type `! gh auth login --web` so it runs in the
session. Never use `gh auth login --with-token`, which signs in with a
personal access token.

Check the session before starting:

```
gh auth status
```

The output names the account and shows the start of the token, such as
`gho_****`. `gho_` and `ghu_` are OAuth sign-ins. `ghp_` and `github_pat_` are
personal access tokens; do not use them. The output never shows the whole
token. Never run `gh auth token`, which does.

Some commands need extra permission, such as `project` for adding issues to
projects. When gh says a scope is missing, tell the user to run
`gh auth refresh -s <scope>` themselves.

## Output

Add `--json <fields>` to read results in a structured form, and `--jq` to
filter them. Prefer it whenever you need to parse output. Run a command with
`--json` and no field list to see the fields it offers.

## Commands

Pass `-R owner/repo` to choose the repository. Without it, gh uses the
repository of the current directory.

### Search and list

```
gh issue list -R owner/repo --state open --label bug --limit 50 --json number,title,state,labels,assignees
gh issue list -R owner/repo --search "is:open no:assignee sort:updated-desc" --json number,title
gh issue list -R owner/repo --type Bug --milestone "v1.2" --json number,title
gh search issues "repo:owner/repo is:open label:story" --json number,title,repository,url
```

`gh issue list --search` searches one repository. `gh search issues` searches
across repositories, for example a whole organization with `org:name`.

### Read

```
gh issue view 123 -R owner/repo --json number,title,body,state,labels,assignees,issueType,milestone,parent,subIssues,blockedBy,blocking,url
gh issue view 123 -R owner/repo --comments
gh issue view https://github.com/owner/repo/issues/123 --json title,body
```

### Create

```
gh issue create -R owner/repo --title "..." --body-file body.md --label backend --type Task --assignee @me
gh issue create -R owner/repo --title "..." --body-file body.md --parent 42
```

Other flags: `--milestone <name>`, `--project <title>`, `--blocked-by` and
`--blocking` (issue numbers or URLs), and `--template <name>` to start from
an issue template. `gh issue create` prints the new issue's URL.

Write long bodies to a temporary file and pass `--body-file` rather than
quoting them on the command line. Delete the file afterwards. Avoid
backticks and `$(...)` inside double-quoted text: the shell runs them.

### Edit, label, and assign

```
gh issue edit 123 -R owner/repo --title "..."
gh issue edit 123 -R owner/repo --body-file body.md
gh issue edit 123 -R owner/repo --add-label api --remove-label needs-triage
gh issue edit 123 -R owner/repo --add-assignee @me --remove-assignee someone
gh issue edit 123 -R owner/repo --type Bug
gh issue edit 123 -R owner/repo --milestone "v1.2"
```

`gh issue edit` accepts several issue numbers at once. Do not use that unless
the user has seen and approved the exact list.

### Close and reopen

```
gh issue close 123 -R owner/repo --reason completed --comment "Fixed in #130"
gh issue close 123 -R owner/repo --reason "not planned"
gh issue close 123 -R owner/repo --duplicate-of 99
gh issue reopen 123 -R owner/repo
```

### Comment

```
gh issue comment 123 -R owner/repo --body-file comment.md
```

`--edit-last` edits your most recent comment on the issue instead of adding
one.

### Links

```
gh issue edit 42 -R owner/repo --add-sub-issue 123,124
gh issue edit 123 -R owner/repo --parent 42
gh issue edit 123 -R owner/repo --add-blocked-by 99
gh issue develop 123 -R owner/repo --name fix-123 --checkout
```

`gh issue develop` creates a branch linked to the issue.

### Repository details

```
gh label list -R owner/repo --json name,description --limit 200
gh api repos/owner/repo/milestones --jq '.[] | {number, title, state}'
gh api repos/owner/repo/assignees --jq '.[].login'
gh api orgs/<org>/issue-types --jq '.[] | {name, description}'
gh api repos/owner/repo/contents/.github/ISSUE_TEMPLATE --jq '.[].name'
```

### Other API calls

Use `gh api` only to read. The repo policy cannot check writes made through
`gh api`, so use the `gh issue` commands above to change issues.

## When a flag is unclear

Run the command with `--help`. The CLI changes between releases; trust its
help output over this file.
