# Changelog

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
