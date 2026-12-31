# Changelog

## 0.4.0

- `/repo` output is readable in the OpenCode desktop and web apps, which show only one line per notice: every line is now
  its own notice, and long lines are wrapped.
- `/repo list` opens a card on OpenCode 2.5+: the project root and every repository with branch, local folder and Git
  remote. Pick one to see its status. Older versions show the same information as a text table, also after `/repo add`.
- Adding a repository the project already has is no longer an error; nothing is changed and access is requested again.
  The same repository can be added to several OpenCode projects (as before, now covered by tests).

## 0.3.0

**Breaking:** the registry no longer lives in the project.

- Registered repositories are kept in OpenCode's plugin storage (its database), one entry per workspace folder (the
  OpenCode project root, or the opened folder when there is no project). Nothing is written into the project.
- `.opencode/multi-repo-workspace.json` is no longer read. Delete it and re-add repositories with `/repo add`.
- Removed the configuration trust step and `/repo trust`: only `/repo` commands write the registry.
- New `/repo reset --yes` to forget a workspace's registry, which is also the way to recover from an invalid stored entry.
- Repository paths are stored as canonical absolute paths.
- README: corrected update instructions (OpenCode reuses its cached copy on remove + add; use `#main`).

## 0.2.0

- `/repo add` now asks OpenCode for the agent's access to the new repository (`external_directory`, `read`, `edit` on
  `<repository>/*`). OpenCode's rules decide; where they say "ask", OpenCode shows its own prompt, and "Always allow"
  is saved by OpenCode for the project. The plugin reports the outcome (allowed by rules / once / remembered /
  rejected / denied). Skip with `--no-access` or the `requestAccessOnAdd: false` option.
- New `/repo access <name>` (alias `grant`) to ask again later.
- `/repo remove` explains how to review or revoke approvals saved in OpenCode.
- Demo GIF re-recorded with the new flow.

## 0.1.0

Initial release for OpenCode v2 (verified with OpenCode 2.4.3).

- `/repo add | list | remove | status | diff | info | trust | help`
- Read-only `workspace_*` agent tools gated by OpenCode permission checks
- Metadata-only workspace context in the agent's system prompt
- Escalate-only sensitive-file permission guard
- Hardened read-only Git runner; strict, trust-fingerprinted workspace configuration
- `/repo` output is shown in full in the terminal UI (as the session notice)
- Demo GIF recorded from the real OpenCode TUI
- GitHub installation via `opencode plugin add github:rahulbhooteshwar/opencode-multi-repo-workspace`
