# Security policy

`multi-repo-workspace` is an OpenCode v2 plugin that lets an agent know about several Git repositories in one session.
Its central security promise is:

> **Registering a repository never grants the agent access to it.** OpenCode's permission system remains the only
> authority over what the agent may read, edit, or execute.

## Supported versions

| Version                         | Supported |
| ------------------------------- | --------- |
| `main` / latest release (0.1.x) | ✅        |
| Older commits                   | ❌        |

The plugin targets OpenCode v2 (`@opencode/plugin` 2.x); OpenCode 1.x is not supported.

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

1. Use GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a
   vulnerability** (`https://github.com/rahulbhooteshwar/opencode-multi-repo-workspace/security/advisories/new`).
2. Include the affected commit or version, your OpenCode and Git versions, your OS, reproduction steps (a minimal
   workspace layout and the `/repo` commands or tool calls), and the impact you observed.
3. Do not include real secrets. Use dummy values.

What to expect:

- acknowledgement within **5 business days**;
- an initial assessment within **10 business days**;
- a fix or mitigation plan for confirmed issues, coordinated disclosure, and credit in the advisory unless you prefer
  otherwise.

Issues in OpenCode itself (its permission engine, built-in tools or shell scanner) should be reported to the OpenCode
project; we're happy to help coordinate.

## Threat model

### Assets

- Files in registered repositories and elsewhere on the machine, especially credentials and secrets.
- The integrity of each repository's Git metadata (`.git`).
- The integrity of the user's OpenCode permission decisions.
- The user's terminal and the agent's context (which can be steered by injected text).

### Trust boundaries and actors

| Actor / input                                                                                      | Trust                                                          |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| The user typing `/repo …`                                                                          | Trusted to make decisions. Inputs are still validated.         |
| OpenCode (server, permission engine, plugin storage)                                               | Trusted platform.                                              |
| The agent / model and its tool inputs                                                              | **Untrusted**; may be prompt-injected.                         |
| Contents of registered repositories (files, names, `AGENTS.md`, `.gitattributes`, commit messages) | **Untrusted**.                                                 |
| Repository-local Git configuration (`.git/config`)                                                 | **Untrusted** (e.g. repositories from archives).               |
| The workspace registry (OpenCode plugin storage, written only by `/repo` commands)                 | Trusted platform data, still validated strictly on every read. |
| Plugin options in the user's `opencode.json(c)`                                                    | Trusted configuration, still strictly validated.               |

### Threats and mitigations

| #   | Threat                                                                                                                                                                        | Mitigation                                                                                                                                                                                                                                                                                                                        | Tests                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| T1  | Registration silently widens agent access (auto-approval, permission rules, reply to prompts), or the access request after `/repo add` grants access without consent.         | No API for it in `PluginHost`. Tools call `permission.assert`. The access request after `/repo add` uses `permission.assert` only: OpenCode's rules or the user's prompt decide, OpenCode itself stores "Always allow", and `deny` still wins. The guard is escalate-only. Command and config values are never turned into rules. | `permission-boundaries`, `access-requests`, E2E (prompt, remembered approval, restart)                 |
| T2  | Agent tool input escapes a repository (`../`, absolute paths, symlinks).                                                                                                      | Lexical containment, then canonical containment after `realpath`. Sensitive-path refusal. Unknown repository names rejected.                                                                                                                                                                                                      | `permission-boundaries`, `path-attacks`, `unit/path-validator`                                         |
| T3  | Path tricks during registration (traversal, symlink aliases, case variants, nested repositories, parent-repository substitution).                                             | Canonicalization. Exact Git-root requirement. Duplicates checked by canonical path and inode. Nesting reported explicitly. Symlink retargeting detected later.                                                                                                                                                                    | `tests/security/path-attacks.test.ts`                                                                  |
| T4  | Command injection via paths, names, file names, or arguments.                                                                                                                 | No shell anywhere. `spawn` with an argv array. Executable allowlist (`git`). Literal pathspecs. Quote-aware tokenizer.                                                                                                                                                                                                            | `git-hardening`, `sensitive-exposure`, `unit/parser`                                                   |
| T5  | Code execution through repository Git config during read-only operations (`core.fsmonitor`, filter drivers, textconv, external diff, signature programs, network transports). | All neutralized with `-c` overrides and flags. Inherited `GIT_*` variables dropped.                                                                                                                                                                                                                                               | `tests/security/git-hardening.test.ts` (includes a control case showing plain Git _does_ execute them) |
| T6  | Modification of `.git` (index refresh, locks, gc).                                                                                                                            | `GIT_OPTIONAL_LOCKS=0`, `gc.auto=0`, `maintenance.auto=false`. Read-only commands only.                                                                                                                                                                                                                                           | `git-hardening`                                                                                        |
| T7  | Secret exposure through status, diffs, context, instructions, logs, or remote URLs.                                                                                           | Sensitive-file patterns (defaults always on). Names hidden. Contents never read. Credentials redacted from URLs and errors. Context is metadata-only.                                                                                                                                                                             | `tests/security/sensitive-exposure.test.ts`                                                            |
| T8  | Malicious workspace configuration smuggled in through the project (a commit, a `git pull`, another tool).                                                                     | The registry isn't stored in the project at all: it lives in OpenCode's plugin storage and only `/repo` commands write it. Stored data is validated strictly on every read, must name the workspace it is stored under, and fails closed.                                                                                         | `registry-storage`                                                                                     |
| T9  | Corrupted or tampered stored registry; lost updates from concurrent writers.                                                                                                  | Strict validation that fails closed with `/repo reset --yes` as recovery. Malicious stored paths are only ever resolved, never trusted. Updates are serialized per workspace.                                                                                                                                                     | `registry-storage`, `unit/configuration`                                                               |
| T10 | Prompt or terminal injection through file names, commit messages, descriptions, or instruction files.                                                                         | Control characters escaped in all output. Descriptions and names validated. Instruction files labelled as untrusted guidance and size-capped. Symlinked instruction files not followed.                                                                                                                                           | `sensitive-exposure`                                                                                   |
| T11 | Resource exhaustion (huge repositories, outputs, configs).                                                                                                                    | Git timeouts, output caps, report size cap, config size cap, repository count cap.                                                                                                                                                                                                                                                | `git-hardening`, `unit/configuration`                                                                  |

### Out of scope

- The agent's use of OpenCode's built-in tools, including `shell`. These are governed by your OpenCode permission
  rules. Note that OpenCode v2 allows `external_directory` by default; see the README's _Permission behavior_ section.
- A local attacker who can already write to your OpenCode configuration, plugin storage, or plugin installation.
- Secrets in files whose names don't look sensitive (detection is name-based).
- Vulnerabilities in Git or OpenCode themselves.

## Known limitations

### Time-of-check/time-of-use (TOCTOU)

Filesystem checks and later uses can't be made fully atomic from user space. The plugin narrows the window:

- it canonicalizes immediately before each use;
- it opens files with `O_NOFOLLOW` (POSIX) and verifies that the opened object's device/inode match the object it
  inspected;
- it writes configuration through exclusive temp files and `rename`;
- it re-validates registered paths on every operation.

An attacker who can rename or replace **parent directories** inside a registered repository while an operation runs
can still race a check. Git itself traverses the repository's own layout. On Windows, `O_NOFOLLOW` is unavailable,
and symlink and junction handling relies on `lstat`/`realpath` checks only.

### Other

- Git's `safe.directory` check is intentionally not overridden.
- Submodule work trees aren't inspected (`--ignore-submodules=dirty`).
- Program-executing Git settings that future Git versions introduce must be added to the hardening list.
