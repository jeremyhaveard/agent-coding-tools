# agent-coding-tools

The company's plugin marketplace for Claude Code and Codex. Both tools read
the same files in this repo. Each plugin does one thing, so install
only what you need.

## Install

Follow [SETUP.md](SETUP.md). It walks through prerequisites, sign-in, and the
GitHub Issues repo policy, and its script installs a profile of agents the same way on
every machine:

```
node setup/setup.mjs --profile engineer
```

To install a single plugin by hand instead, in Claude Code:

```
/plugin marketplace add ThePatrickPlatform/agent-coding-tools
/plugin install <plugin>@agent-coding-tools
```

Codex:

```
codex plugin marketplace add ThePatrickPlatform/agent-coding-tools
codex plugin add <plugin>@agent-coding-tools
```

In Claude Code, installing an agent also installs the plugins it depends on.
In Codex, install them yourself. Codex also ignores agents inside plugins, so
use the setup script for agents in Codex: it writes them to
`~/.codex/agents/`.

## Plugins

Each plugin has its own version and stage (`in-progress`, `alpha`, `beta`, or
`release`). See [Versioning and releases](VERSIONING.md). Normal installs follow
the default branch, including work in progress.

### Agents

| Plugin | Stage | Version | Uses | Use it to |
| --- | --- | --- | --- | --- |
| [`product-owner`](plugins/in-progress/product-owner) | in-progress | 0.0.4 | github-issues, figma | Turn an idea into a problem statement, user stories with acceptance criteria, and a prioritized scope. |
| [`ux-designer`](plugins/in-progress/ux-designer) | in-progress | 0.0.2 | figma | Design flows, screens, interaction states, and copy, or review an interface for usability and accessibility. |
| [`architect`](plugins/in-progress/architect) | in-progress | 0.0.2 | | Decide structure, boundaries, data model, and technology, with trade-offs and implementation steps. |
| [`software-engineer`](plugins/in-progress/software-engineer) | in-progress | 0.0.3 | github-issues | Implement features, fix bugs, and refactor, following existing conventions. |
| [`qa-engineer`](plugins/in-progress/qa-engineer) | in-progress | 0.0.2 | | Write test plans, find edge cases, verify changes, and write bug reports. |

### Skills

None yet. See [Contributing](CONTRIBUTING.md) to add one.

### Integrations

| Plugin | Stage | Version | Description |
| --- | --- | --- | --- |
| [`github-issues`](plugins/in-progress/github-issues) | in-progress | 0.0.1 | GitHub Issues, OAuth only. Uses the GitHub MCP server or the GitHub CLI (`gh`), whichever is available. |
| [`figma`](plugins/in-progress/figma) | in-progress | 0.0.2 | Figma designs, OAuth only. Uses the Figma MCP server or the REST API, whichever is available. |

## How agents use skills

Each agent's instructions name the skills it uses and what for:

| Agent | github-issues | figma |
| --- | --- | --- |
| `product-owner` | Read existing issues; create epics and stories | Review designs against stories; comment |
| `ux-designer` | | Read designs and tokens; comment; edit frames |
| `software-engineer` | Read issues; close them from PRs; comment with PR links | |

This is guidance, not a lock. Neither tool can limit a skill to specific
agents, so any agent can use any installed skill if asked.

## Integration setup

Integrations sign in through OAuth only. They never use API tokens, personal
access tokens, or passwords. They read without asking, but show every change
and wait for your approval before writing.

### github-issues

Set up at least one of these:

- **CLI:** install `gh` and run `gh auth login --web`. This is the path that
  works in every tool, and the repo policy uses it to find the current repo.
- **MCP:** connect the GitHub MCP server and sign in through the browser.
  Do not set it up with a personal access token.

#### Limit what it can change in each repo

To set different rules for different repositories, create
`~/.agent-coding-tools/github-issues-policy.json`. For example, give your own
repos full access and lock story content at work:

```json
{
  "default": "read-only",
  "repos": {
    "example-user/*": { "profile": "full" },
    "example-org/*": {
      "profile": "story-content-locked",
      "lockedTypes": ["Story", "Epic"],
      "lockedLabels": ["story", "epic"],
      "editableFields": ["assignees"]
    }
  }
}
```

In a `story-content-locked` repo, agents can read, comment, link, assign,
close and reopen, and create and edit tasks. They cannot create stories or
epics or change their content; they draft those changes for the product
owner instead. An issue counts as a story or epic by its issue type or its
label. Unlisted repos get `default`. Without the file, nothing is limited.
The policy covers issues only, not code or pull requests.

A hook in the plugin enforces the policy in both Claude Code and Codex, so a
blocked change is stopped even if the agent tries it. It needs Node.js on your
`PATH`. In Codex, trust the hook with `/hooks` after each install or update,
or it does not run. Codex hooks cannot ask, so where Claude Code would ask you
to approve a change, Codex blocks it and the agent asks you in chat instead. Profiles and options are in
`plugins/in-progress/github-issues/skills/github-issues/references/repo-policy.md`.

### figma

Set up at least one of these:

- **MCP:** add the remote Figma MCP server, `https://mcp.figma.com/mcp`, and
  sign in through the browser. In Claude Code:
  `claude mcp add --transport http figma https://mcp.figma.com/mcp`, then
  `/mcp` to authenticate.
- **REST API:** register an OAuth app with Figma and export its access token
  as `FIGMA_ACCESS_TOKEN`. This path can read and comment but cannot edit the
  canvas. See `plugins/in-progress/figma/skills/figma/references/rest-api.md`.

Editing the canvas needs a Full seat, and the MCP server limits calls by seat
and plan.

## Layout

```
.claude-plugin/marketplace.json          catalog for Claude Code and Codex
plugins/
  in-progress/<name>/                    plugins still taking shape
  <name>/                                graduated: alpha, beta, release
    .claude-plugin/plugin.json           manifest
    .codex-plugin/plugin.json            Codex manifest, when a plugin needs one
    agents/<name>.agent.md               agent plugins
    skills/<name>/SKILL.md               skill and integration plugins
scripts/check_versions.py                checks versions, stages, and the catalog
setup/setup.mjs                          installs and checks a profile on a machine
setup/profiles.json                      profiles, MCP servers, retired plugins
setup/github-issues-policy.example.json  starting point for a repo policy
AGENTS.md                                rules for plugins in this repo
CONTRIBUTING.md                          how to add a plugin
SETUP.md                                 how to set up a machine
VERSIONING.md                            versioning and release process
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).
