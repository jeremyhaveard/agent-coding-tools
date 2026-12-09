# Issue fields and structure

## Fields

| Field | Notes |
| --- | --- |
| Title | One line. |
| Body | GitHub-flavored Markdown. Task lists (`- [ ]`) render as checkboxes. |
| Labels | Defined per repository. Look them up with `gh label list` and use existing ones; never create a label unless the user asks. |
| Issue type | Defined per organization, such as Task, Bug, Feature, or Story. Look them up; repos owned by a user have none. |
| Assignees | GitHub logins, up to 10. Only people with access to the repo. |
| Milestone | Defined per repository, by title. |
| Projects | GitHub Projects the issue belongs to. A project's own fields, such as Status, are separate from the issue's open or closed state. |
| State | Open or closed. Closed issues have a reason: completed, not planned, or duplicate. |

## Stories, epics, and tasks

GitHub has no fixed issue hierarchy. Teams mark stories and epics with an
issue type, a label, or both. Read a few existing issues to see which the
repo uses before creating new ones, and follow the same pattern.

- **Epic → story → task:** use sub-issues. Add each child as a sub-issue of
  its parent. An issue has at most one parent.
- **Dependencies:** use "blocked by" and "blocking".
- **Acceptance criteria:** put them in the story's body as a task list, one
  Given / When / Then per line.

## Issue templates

A repository can have issue templates in `.github/ISSUE_TEMPLATE/`. Templates
may add labels, a type, or assignees automatically, so read the template
before using it and include those in the draft you show the user. Issue
forms (`.yml` templates) cannot be filled in from the CLI; read their fields
and write the body to match.

## Mentions and references

- `@login` notifies that person. Only mention people the user asked you to.
- `#123` links an issue in the same repo; `owner/repo#123` links one
  elsewhere.
- "Fixes #123", "Closes #123", or "Resolves #123" in a pull request
  description closes the issue when the pull request merges into the default
  branch.
