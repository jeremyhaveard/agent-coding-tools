# GitHub Issues repo policy

A repo policy limits what the agent may change in each repository's issues,
such as full access in your own repos and locked story content at work. The
user owns the policy file; never create or edit it for them unless they ask.

The policy covers issues only. It does not limit code, branches, or pull
requests.

## The policy file

`~/.agent-coding-tools/github-issues-policy.json`, or the path in
`GITHUB_ISSUES_POLICY_FILE`.

```json
{
  "default": "read-only",
  "repos": {
    "example-user/*": { "profile": "full" },
    "example-org/*": { "profile": "story-content-locked" },
    "example-org/sandbox": { "profile": "full" },
    "example-org/product": {
      "profile": "story-content-locked",
      "lockedTypes": ["Story", "Epic"],
      "lockedLabels": ["story", "epic"],
      "editableFields": ["assignees", "labels"]
    }
  }
}
```

- Repos are keyed by `owner/repo`, or `owner/*` for every repo of an owner.
  An exact repo wins over `owner/*`. Names are not case-sensitive.
- A repo that is not listed gets `default`. If `default` is missing, it is
  `read-only`.
- If `default` is `full`, writes to a repo that is not listed ask first.
- With no policy file, nothing is restricted.

## Profiles

| Profile | Allowed | Not allowed |
| --- | --- | --- |
| `full` | Everything | Nothing |
| `read-only` | Search and read | Any change |
| `story-content-locked` | Read; comment; link (sub-issues, blocked by, branches); assign; close and reopen; create and edit issues that are not locked; change `editableFields` on any issue | Create a locked issue; change other fields on a locked issue; add or remove a locked label or change the type of any issue; delete or transfer; writes through `gh api` or other API calls |

An issue is locked when its type is in `lockedTypes` or it has a label in
`lockedLabels`. `lockedTypes` defaults to `Story` and `Epic`, `lockedLabels`
to `story` and `epic`, and `editableFields` to `assignees`. Field names are
`title`, `body`, `labels`, `assignees`, `milestone`, `projects`, and `type`.

## How to follow it

1. Before any write, read the policy file if it exists and find the profile
   for the repo you are using.
2. If the change is not allowed, do not try it, and do not try a different
   access path to get around it. Tell the user it is blocked by their policy
   and offer what is allowed instead:
   - Instead of changing a story's content, draft the change as a comment
     addressed to the product owner, or as text the user can pass on.
   - Instead of creating a story or epic, create a task without the locked
     type or labels and add it as a sub-issue of the right story, or draft
     the story for the product owner.
3. Before editing an issue in a `story-content-locked` repo, read it and
   check its type and labels.
4. Name the repo with `--repo owner/repo` in `gh issue` commands, and pass
   `owner` and `repo` to MCP tools, so the policy can identify it.

## Enforcement

The plugin's hook checks every GitHub MCP issue tool and every `gh issue`,
`gh api`, or GitHub API command against the policy before it runs, in both
Claude Code and Codex. It blocks changes the policy does not allow. When it
cannot tell whether an issue is locked, it asks the user to confirm.

Codex hooks cannot ask. Under Codex, every case that would ask is blocked
instead, with a message saying it needs the user's approval; the user can run
the command themselves if they approve. Codex also runs a plugin's hooks only
after the user has reviewed and trusted them with `/hooks`, and again after
each update to the plugin's hook files. Until then, nothing is enforced in
Codex.
It remembers issues the agent created in each repo, from standalone create
calls only, so it can allow editing them. If the hook itself fails, for
example because the policy file is malformed, it blocks the call.

When a `gh` command does not name the repo, the hook asks `gh` which repo it
would use in the current directory. If the command changes directory or the
default repo first, the hook cannot tell, and treats the repo as unlisted.

It also asks before a tool touches the policy file or the hook's list of
created issues, so an agent does not loosen its own limits by mistake.

### Limits

The hook catches mistakes; it is not a security boundary. GitHub's own
permissions are the real authority. In particular:

- **Shell checks are best-effort.** The hook reads the command text. On a
  repo that is not `full`, it blocks API writes it can see and asks before
  other API calls to the issues it can see. It cannot see a repo or URL
  hidden in a variable, built at run time, or kept in a script file that is
  written first and run later. It does not expand `gh` aliases or
  extensions.
- **It cannot see an issue's labels or type** before an edit. It asks
  instead, unless the agent created the issue.
- **Issue templates can add labels.** Creating from a template on a locked
  repo asks first.
- **It does not protect itself.** An agent that edits the installed plugin
  files or turns the plugin off disables the hook; only the tool's normal
  permission prompts stand in the way. Keep those prompts on for files
  outside your project.
- **Set `GITHUB_ISSUES_POLICY_FILE` only in your own shell profile.** The hook
  protects the policy file itself, but not settings files that could point
  the variable somewhere else.
- **It only sees the agent's own tool calls,** not other programs, scripts,
  or anything you run yourself.
- **It needs Node.js.** Without it, the hook cannot run and the policy is not
  enforced.

Where locked content really must not change, rely on GitHub permissions as
well. For example, give most people the Triage role, which can label, assign,
close, and comment, but cannot edit other people's issues.
