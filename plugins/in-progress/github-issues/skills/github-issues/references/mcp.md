# GitHub MCP server

The GitHub MCP server acts with the signed-in user's GitHub permissions.
GitHub hosts it at `https://api.githubcopilot.com/mcp/`, and GitHub Copilot
CLI includes it. Tool names below are as the server publishes them; the agent
may show them with a prefix. The server changes its tools between releases,
and some installs enable only some of them, so if a call is rejected or a
tool is missing, re-read the tool list and schema, or use the CLI.

Only use a server that signed in with OAuth. If the server is set up with a
personal access token, do not use it; use the CLI instead.

The server also offers pull request, repository, and other tools. This skill
uses only the issue ones.

## Repository

Every issue tool needs `owner` and `repo`. If the user gave an issue URL or
`owner/repo#123`, take them from it. Otherwise use the current repository if
there is one, and say so; if not, ask.

## Tools

Newer servers group issue tools by method; older ones have one tool per
action. Use whichever the server offers.

| Task | Newer tool | Older tool |
| --- | --- | --- |
| Search | `search_issues` (`query`) | `search_issues` |
| List | `list_issues` (`owner`, `repo`, `state`, `labels`) | `list_issues` |
| Read an issue | `issue_read` (`method: "get"`, `issue_number`) | `get_issue` |
| Read comments | `issue_read` (`method: "get_comments"`) | `get_issue_comments` |
| Read sub-issues | `issue_read` (`method: "get_sub_issues"`) | `list_sub_issues` |
| Read labels | `issue_read` (`method: "get_labels"`) | |
| Create | `issue_write` (`method: "create"`, `title`) | `create_issue` |
| Edit, close, reopen | `issue_write` (`method: "update"`, `issue_number`) | `update_issue` |
| Comment | `add_issue_comment` (`issue_number`, `body`) | `add_issue_comment` |
| Sub-issues | `sub_issue_write` (`method: "add"` or `"remove"`) | `add_sub_issue`, `remove_sub_issue` |
| Issue types | `list_issue_types` (`owner` is the organization) | |
| Assign to Copilot | `assign_copilot_to_issue` | |

## Notes

- **Markdown works.** `body` is GitHub-flavored Markdown.
- **Lists replace.** `labels` and `assignees` in an update replace the whole
  list. Read the issue first and send the full new list, and show the user
  what is removed as well as what is added.
- **Closing.** Set `state: "closed"` with `state_reason` `"completed"`,
  `"not_planned"`, or `"duplicate"` (with `duplicate_of`).
- **Types.** `type` takes an issue type name defined by the organization,
  such as `Bug`. Repositories owned by a user have no issue types; use labels.
- **Paging.** List and search tools take `perPage` and `page` or `after`.
  Fetch more only when the user needs it.
- **Sub-issue ids.** Sub-issue tools may need the child's `sub_issue_id`, which
  is the issue's `id`, not its number. Read the child issue to get it.
