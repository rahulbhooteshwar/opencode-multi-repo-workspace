# Changelog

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
