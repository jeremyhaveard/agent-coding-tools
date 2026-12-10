# Setting up your agents

Follow this once on each machine, and re-run step 3 whenever you want to pick
up changes. The setup script installs the same plugins, versions, and MCP
servers every time, for both Claude Code and Codex, so every
machine ends up configured the same way.

## Rolling this out to a team

This repo is public, so it never names your company's GitHub organization.
Give your team the organization name in your internal setup notes, and have
everyone run the same command. For example, for product owners on Codex:

```
git clone https://github.com/ThePatrickPlatform/agent-coding-tools.git
cd agent-coding-tools
node setup/setup.mjs --profile product-owner --tool codex --github-repo <your-company-org>/* --github-access story-content-locked
```

Then each person signs in once (step 4) and runs the check (step 6).

Before you start:

- **Ask your GitHub organization admin** whether the GitHub CLI and the
  GitHub MCP server are approved OAuth apps for your organization. If the
  organization restricts OAuth apps, sign-in works but the organization's
  repos stay hidden until an admin approves them.
- **Choose each person's access.** Use `story-content-locked` for everyone
  who should not change approved stories. The product owner
  who owns the stories can use `full`; agents still show every change and wait
  for approval.
- **Pick one tool for the team** if you can, and pass `--tool claude` or
  `--tool codex`, so everyone's setup matches.

## 1. Install the prerequisites

| Tool | Needed for | Check |
| --- | --- | --- |
| Git | Cloning this repo | `git --version` |
| Node.js 20 or later | The setup script and plugin hooks | `node --version` |
| Claude Code | Claude agents | `claude --version` |
| Codex CLI | Codex agents | `codex --version` |
| GitHub CLI | The `github-issues` plugin and its repo policy | `gh --version` |

You need at least one of Claude Code and Codex. The script sets up whichever
are installed.

To install Node.js: on macOS, `brew install node`; on Windows,
`winget install OpenJS.NodeJS.LTS`; or download it from nodejs.org. To
install the GitHub CLI: `brew install gh`, `winget install GitHub.cli`, or see
cli.github.com.

Node.js must stay on your `PATH`. The `github-issues` plugin's safety check
runs on it. If Node.js is missing, the check cannot run, so your repo policy
is **not enforced**.

## 2. Clone this repo

```
git clone https://github.com/ThePatrickPlatform/agent-coding-tools.git
cd agent-coding-tools
```

Keep the clone on `main`. The script compares what is installed with this
checkout.

## 3. Run the setup script

Pick a profile:

| Profile | Agents | Also installs |
| --- | --- | --- |
| `product-owner` | product-owner | github-issues, figma |
| `designer` | ux-designer | figma |
| `engineer` | architect, software-engineer, qa-engineer | github-issues |
| `all` | all five | github-issues, figma |

Then run:

```
git pull
node setup/setup.mjs --profile engineer
```

Combine profiles with a comma, for example `--profile engineer,designer`. Add
`--tool claude` or `--tool codex` to set up only one tool.

For each tool, the script:

1. Adds this marketplace if it is missing, and refreshes it.
2. Removes retired plugins, such as `dev-team` and `jira`.
3. Installs the profile's agents and the plugins they depend on, at user scope.
   It updates any that are out of date and enables any that are disabled.
4. For Codex, writes each agent to `~/.codex/agents/<name>.toml`, because
   Codex does not load agents from plugins. It overwrites only files it wrote
   itself, and removes them when their plugin is retired.
5. Adds the MCP servers those plugins need (Figma for `figma`) unless one is
   already configured. `github-issues` uses the GitHub CLI, so it needs no
   server. Codex starts the server's sign-in as soon as it is added, and may
   open your browser.

It prints every command before running it. Profiles are defined in
`setup/profiles.json`.

## 4. Sign in

The script adds the servers but cannot sign in for you. Do this once per tool:

- **Claude Code:** start `claude`, run `/mcp`, choose each server marked as
  needing authentication, and finish the sign-in in your browser.
- **Codex:** run `codex mcp login <server>` for each server that is not
  signed in, such as `codex mcp login figma`, and finish in your browser.
- **Codex hooks:** start `codex`, run `/hooks`, and trust the `github-issues`
  hooks. Codex skips a plugin's hooks until you do, and asks again after each
  update, so the repo policy is not enforced in Codex until then.

Sign in with your own account. At work, use your work account so GitHub's own
permissions apply.

**The GitHub CLI.** Run this yourself, and approve access in the browser:

```
gh auth login --web
```

Never use `gh auth login --with-token` or a personal access token; these
plugins only use OAuth. `gh auth status` should show a token starting with
`gho_`.

## 5. Set your GitHub Issues repo policy

Skip this if you want agents to be able to change issues in every repo you
can, after you approve each change.

The policy decides what agents may change in each repository's issues. Run
the setup script once for each repo or owner you use, as `owner/repo` or
`owner/*` for all of an owner's repos, with the access you want there:

```
node setup/setup.mjs --profile product-owner --github-repo <your-company-org>/* --github-access story-content-locked
node setup/setup.mjs --profile product-owner --github-repo <your-github-user>/* --github-access full
```

| Access | Use it for | Agents can |
| --- | --- | --- |
| `full` | Your own repos, or the product owner who owns the stories | Make any change, after you approve it |
| `story-content-locked` | Repos where only the product owner changes approved stories | Read, comment, link, assign, close and reopen, and create and edit tasks. Not create stories or epics, or change their content. |
| `read-only` | Any repo you only want to look at | Search and read |

The script writes `~/.agent-coding-tools/github-issues-policy.json`, keeping
any repos already there. An exact repo wins over `owner/*`, so you can lock
an organization and still give full access to a sandbox repo in it.

Any repo not in the file is `read-only`. Keep that default, so a new repo is
protected until you add it. The policy covers issues only; it does not stop
agents from pushing code or opening pull requests.

For `story-content-locked`, an issue is a story or epic when its issue type is
in `lockedTypes` or it has a label in `lockedLabels`. Match these to how your
team marks stories. `editableFields` lists the fields anyone may still change
on a story or epic; the script allows only `assignees`. Add fields your team
lets everyone change, such as `labels` or `milestone`, by editing the file:

```json
"your-company-org/*": {
  "profile": "story-content-locked",
  "lockedTypes": ["Story", "Epic"],
  "lockedLabels": ["story", "epic"],
  "editableFields": ["assignees", "labels"]
}
```

`setup/github-issues-policy.example.json` shows the whole format. The file
stays on your machine. Do not commit it to any repo.

If you used the old `jira` plugin, `~/.agent-coding-tools/jira-policy.json` is
no longer used. Setup removes the `jira` plugin; delete the file when you no
longer need it.

## 6. Check the setup

```
node setup/setup.mjs --profile engineer --check
```

`--check` changes nothing. It lists each item as `✔` (done), `!` (optional
or a warning), or `✖` (missing), and exits with an error if anything is
missing. It also checks your repo policy for typos and leftover example
repos, and that the GitHub CLI is signed in with OAuth. Add the same
`--github-repo` and `--github-access` options to confirm a repo has the
access you expect.

Then, in each tool:

1. In Claude Code, run `/agents` and confirm the profile's agents are listed.
   In Codex, check that `~/.codex/agents/` has a `.toml` file for each of
   them; Codex offers them as subagent roles when you ask for one by name.
2. Ask an agent to read something, for example: "Use the product-owner agent
   to summarize issue owner/repo#123." It should say which GitHub access path
   it is using.
3. In a `story-content-locked` repo, ask it to change a story's title. It
   should refuse and offer a comment or a task instead.

## Keeping it up to date

Re-run the script whenever the marketplace changes:

```
git pull
node setup/setup.mjs --profile engineer
```

It only changes what differs, so it is safe to run as often as you like.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `✖ update github-issues 0.0.1 → 0.0.2` straight after setup | The clone is ahead of what the marketplace serves, usually because it is not on an up-to-date `main`. Run `git switch main` and `git pull`, then run setup again. |
| Agents don't appear | Restart the tool, or run `/reload-plugins` in Claude Code. |
| GitHub issue tools are missing | Run `gh auth status`, and sign in with `gh auth login --web` if needed (step 4). |
| Figma tools are missing | Sign in to the MCP server (step 4). |
| The repo policy is ignored in Codex | Codex has not trusted the plugin's hooks. Start `codex`, run `/hooks`, and trust the `github-issues` hooks. Do it again after each update. |
| Codex blocks a change and says it needs approval | Codex hooks cannot ask, so the guard blocks what Claude Code would ask about. If the change is right, run the command yourself. |
| Setup says a Codex agent file was not written by setup | A file with the same name already exists in `~/.codex/agents/`. Rename or remove it, then run setup again. |
| The repo policy is ignored in Claude Code | Node.js is not on your `PATH`, so the check cannot run. Install it and restart Claude Code. |
| An issue change you expected to work is blocked | Check the repo's profile in `~/.agent-coding-tools/github-issues-policy.json`. The block message names the repo and profile. |
| `story-content-locked` asks before editing a task | The agent cannot tell whether the issue is a story. Approve it if it is not a story or epic. |
| The block message names the wrong repo | `gh` chose a different repo for the current folder, such as a fork's parent. Ask the agent to pass `--repo owner/repo`, or run `gh repo set-default` in that folder. |
| A command that does not name a repo is treated as unlisted | It changes directory or the default repo first, so the hook cannot tell which repo it acts on. Ask the agent to pass `--repo owner/repo`. |
