# GitHub issue search

GitHub search syntax works in `gh issue list --search`, `gh search issues`,
and the MCP `search_issues` tool. Show the user the query before running it.

| To find | Query |
| --- | --- |
| Open issues in a repo | `repo:owner/repo is:issue is:open` |
| Across an organization | `org:name is:issue is:open` |
| Assigned to me | `assignee:@me is:open` |
| Unassigned | `no:assignee` |
| With a label | `label:bug` (several labels: `label:bug label:api` means both) |
| With either label | `label:bug,api` |
| Without a label | `-label:wontfix` |
| Of a type | `type:Bug` |
| In a milestone | `milestone:"v1.2"` |
| Without a milestone | `no:milestone` |
| Created or updated recently | `created:>=2026-11-01`, `updated:>@today-7d` |
| Closed as not planned | `is:closed reason:"not planned"` |
| Sub-issues of an issue | `parent-issue:owner/repo#42` |
| Issues with no parent | `no:parent-issue` |
| Text in title or body | `"login timeout" in:title,body` |
| Mentioning me | `mentions:@me` |

Combine terms with spaces (AND), `OR`, and parentheses:
`repo:owner/repo is:open (label:bug OR label:incident) -label:wontfix`.

Sort with `sort:updated-desc`, `sort:created-asc`, or `sort:comments-desc`.

Always include `is:issue` with `gh search issues` and the MCP search tool, so
pull requests are left out.
