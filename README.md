# multi-repo-workspace

An [OpenCode v2](https://opencode.ai) plugin for working with several independent Git repositories (frontend,
backend, shared libraries, …) in one OpenCode session.

It is similar to Claude Code's additional-directory support, but each repository keeps its own history,
branches, and remotes. Security comes first: registering a repository tells the agent the repository
exists. Access is decided by OpenCode's own permission system: right after `/repo add`, the plugin asks OpenCode,
which shows its normal approval prompt where your rules require one. Choose **Always allow** and OpenCode remembers it
for the project.

![multi-repo-workspace demo: /repo add raises OpenCode's permission prompt and "Always allow" is remembered; a repository added with --no-access still prompts when the agent reads it](docs/demo.gif)

<sub>Recorded from the real OpenCode 2.4.3 terminal UI running this plugin; only the model is a scripted stand-in
(`scripts/demo/`). `frontend` and `shared-library` were approved with **Always allow** in OpenCode's prompt, so the
agent reads them without asking again. `backend` was added with `--no-access`, so OpenCode still asks.</sub>

```text
/repo add ../frontend
/repo add ../backend
/repo add ../shared-library
/repo list
```

```text
/repo list: Project "my-workspace" with 3 added repositories
Repository          │ Branch        │ Local folder         │ Git remote
my-workspace (root) │ main          │ ~/dev/my-workspace   │ acme/my-workspace
frontend            │ feature/login │ ~/dev/frontend       │ acme/frontend
backend             │ develop *     │ ~/dev/backend        │ acme/backend
shared-library      │ main          │ ~/dev/shared-library │ acme/shared-library
* uncommitted changes; see /repo status
backend: Backend API
```

## Contents

- [Features](#features)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Command reference](#command-reference)
- [Agent integration](#agent-integration)
- [Multi-repository workflow](#multi-repository-workflow)
- [Permission behavior](#permission-behavior)
- [Security design](#security-design)
- [Security limitations](#security-limitations)
- [Architecture](#architecture)
- [Troubleshooting](#troubleshooting)
- [Development and testing](#development-and-testing)
- [License](#license)

## Features

- **`/repo` command**: `add`, `list`, `remove`, `status`, `diff`, `info`, `access`, `reset`, `help`.
- **Independent repositories**: each repository is registered by its own Git root. Every Git command runs against
  that root (`git -C <root>`). The plugin never builds a superproject, never touches `.git`, and never assumes the
  current directory is the repository it is working on.
- **Read-only Git integration**: branch, upstream ahead/behind, staged, unstaged, untracked and conflicted files,
  diff statistics and patches, HEAD commit, remotes (credentials redacted), stash count, and shallow-clone
  detection. Nothing commits, checks out, resets, fetches, or pushes.
- **Agent context**: a short, metadata-only summary of the workspace (names, paths, descriptions, availability, which
  instruction files exist) is added to the agent's system prompt.
- **Agent tools** (`workspace_*`): list repositories, find which repository a path belongs to, read Git
  status, diff and info, and read a repository's `AGENTS.md` / `CLAUDE.md`. Every tool that reads repository data
  asks OpenCode for permission first.
- **Repository-specific instructions**: `AGENTS.md` and `CLAUDE.md` are read on demand as project context. They are
  never treated as security policy or plugin configuration.
- **Health reporting**: clearly flags repositories that were moved, deleted, are no longer Git repositories, became
  nested in another repository, or now resolve through a different symlink.
- **Sensitive file protection**: `.env*`, private keys, SSH/cloud/Git credentials, tokens, secret stores and password
  files are never shown in status, diffs or context. An escalate-only permission hook makes OpenCode ask before the
  agent reads or edits such files inside registered repositories.
- **Nothing in your project**: the registry is kept in OpenCode's own plugin storage (its database, next to its
  project and session records), one entry per workspace folder. No file is added to the repository, so nothing can be
  committed, pulled or edited out of band.

## Prerequisites

| Requirement | Notes                                                                                                                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenCode v2 | Verified with OpenCode **2.4.3** and `@opencode/plugin` 2.4.3. OpenCode 1.x is not supported.                                                                                                               |
| Git         | 2.35 or newer on `PATH` (porcelain v2 status with `--show-stash`). Tested with Git 2.43.                                                                                                                    |
| Platform    | Tested on Linux. macOS should work. Windows is untested; see [Security limitations](#security-limitations).                                                                                                 |
| Node.js     | Only for developing the plugin: **22.23.4 or later** (enforced via `engines` + `engine-strict`; CI runs the newest 22.x and 24). OpenCode runs the plugin with its bundled runtime, so users don't need it. |

## Installation

### From GitHub (recommended)

The plugin is installed straight from this repository; it is not published to npm.

```bash
opencode plugin add github:rahulbhooteshwar/opencode-multi-repo-workspace
```

This installs the package and adds it to your global OpenCode configuration
(`~/.config/opencode/opencode.json` or `.jsonc`), so it loads in every workspace. Restart OpenCode (or run
`opencode service restart` when using the background service), then run `/repo help` in a session.

Choose what to follow:

| Specifier                                                        | Behavior                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `github:rahulbhooteshwar/opencode-multi-repo-workspace`          | Installs the default branch as it is now and stays on that version.        |
| `github:rahulbhooteshwar/opencode-multi-repo-workspace#main`     | Follows `main`: OpenCode checks for updates on startup and every 24 hours. |
| `github:rahulbhooteshwar/opencode-multi-repo-workspace#v0.1.0`   | Pinned to a tag (once tags are published).                                 |
| `github:rahulbhooteshwar/opencode-multi-repo-workspace#<commit>` | Pinned to an exact commit.                                                 |

You can also add the plugin to a single project instead of globally, with options (see
[Configuration](#configuration)):

```jsonc
// <workspace>/.opencode/opencode.jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["github:rahulbhooteshwar/opencode-multi-repo-workspace"],
}
```

Why this works without npm: the repository contains the compiled plugin in `dist/`. Its `package.json` exports
`./dist/index.js`, has no runtime dependencies, and deliberately has no `build`, `prepare` or `install` scripts.
OpenCode installs Git plugins with an embedded npm that cannot run Git-dependency preparation, and npm triggers that
step whenever one of those scripts exists. A test (`tests/unit/package.test.ts`) keeps them out.

### Updating

Tested with OpenCode 2.4.3:

- `opencode plugin check` and `opencode plugin update` don't list Git installs, so they never update this plugin.
- `plugin remove` followed by `plugin add` with the **same** specifier reinstalls the cached old copy.

**Recommended: follow `main`, so updates install themselves.** Switch once:

```bash
opencode plugin remove github:rahulbhooteshwar/opencode-multi-repo-workspace
```

```bash
opencode plugin add 'github:rahulbhooteshwar/opencode-multi-repo-workspace#main'
```

Then restart OpenCode (`opencode service restart` if you use the background service). From then on, OpenCode checks
`main` when it starts (and, per its docs, every 24 hours), and installs and loads a newer version. A new specifier
uses a new cache entry, so this switch also fetches the current version immediately.

**Staying on a plain (pinned) install** means clearing OpenCode's cached copy before reinstalling:

```bash
opencode plugin remove github:rahulbhooteshwar/opencode-multi-repo-workspace
```

```bash
rm -rf ~/.cache/opencode/npm/git-opencode-multi-repo-workspace-*
```

```bash
opencode plugin add github:rahulbhooteshwar/opencode-multi-repo-workspace
```

If the cache folder name differs on your system, look in `~/.cache/opencode/npm/` (or `$XDG_CACHE_HOME/opencode/npm/`)
for the entry starting with `git-`.

### Removing

```bash
opencode plugin remove github:rahulbhooteshwar/opencode-multi-repo-workspace
```

Use the same specifier you installed with (including any `#ref`). Removing the plugin leaves its registries in
OpenCode's plugin storage; they are only metadata. Run `/repo reset --yes` in a workspace first if you want them gone.

### Local development installation

```bash
git clone https://github.com/rahulbhooteshwar/opencode-multi-repo-workspace.git
```

```bash
cd opencode-multi-repo-workspace && npm install && npm run compile
```

Then point a workspace at the checkout:

```jsonc
// <workspace>/.opencode/opencode.jsonc
{
  "plugins": ["/absolute/path/to/opencode-multi-repo-workspace"],
}
```

OpenCode loads `dist/index.js` through the package's `exports`. Run `npm run compile` after changing `src/`, then
restart OpenCode.

## Configuration

### Where the registry lives

The registry of repositories is kept in **OpenCode's plugin storage**, not in your project. OpenCode stores it in
its database (`~/.local/share/opencode/opencode.db` on Linux), next to its own project and session records, scoped to
this plugin. There is one entry per workspace folder:

- The **workspace folder** is the OpenCode project root when you open OpenCode anywhere inside a project, so every
  subfolder shares one registry. Without a project, it's the folder OpenCode was opened in.
- `/repo add` and `/repo remove` are the only writers. There is no file to edit, commit or pull, so a repository can't
  smuggle registrations in.
- Every read is still validated strictly. Unknown fields, wrong types, duplicate names, control characters, more than
  64 repositories, or data that names a different workspace make the plugin refuse the whole entry, and it explains
  how to recover with `/repo reset --yes`. Nothing in the registry is ever executed or turned into a permission rule.
- Repository paths are stored as canonical absolute paths. A repository that is later moved or deleted is reported as
  missing; re-add it.
- The registry survives OpenCode restarts and plugin updates. `/repo reset --yes` forgets a workspace's registry. It
  doesn't touch the repositories or any approvals saved in OpenCode.

Earlier versions (0.1 and 0.2) kept `.opencode/multi-repo-workspace.json` in the project. That file is no longer read;
delete it and re-add your repositories with `/repo add`.

### Plugin options

Options go in the plugin entry in `opencode.json(c)` (see [`examples/opencode.jsonc`](examples/opencode.jsonc)):

```jsonc
{
  "plugins": [
    {
      "package": "github:rahulbhooteshwar/opencode-multi-repo-workspace",
      "options": {
        "sensitivePatterns": ["*.sops.yaml", "private/"],
        "guardSensitiveFiles": true,
        "diffMaxBytes": 49152,
        "gitTimeoutMs": 10000,
      },
    },
  ],
}
```

| Option                | Default | Meaning                                                                                                                                                                  |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sensitivePatterns`   | `[]`    | Extra sensitive-file patterns, **added** to the built-in defaults (which can't be removed). `name`/glob = basename, `dir/` = any directory segment, `a/b` = path suffix. |
| `guardSensitiveFiles` | `true`  | Make OpenCode ask (instead of silently allow) when the agent reads or edits a sensitive file inside a registered repository.                                             |
| `requestAccessOnAdd`  | `true`  | After `/repo add`, ask OpenCode for the agent's access to the new repository (see [Granting access](#granting-access-after-repo-add)). `false` = only on `/repo access`. |
| `diffMaxBytes`        | `49152` | Maximum patch size per diff section (1 KiB – 1 MiB).                                                                                                                     |
| `gitTimeoutMs`        | `10000` | Timeout for each Git invocation (1–120 s).                                                                                                                               |

Unknown options or invalid values stop the plugin from loading, so a typo can't silently weaken a setting.

## Command reference

`/repo` is a server-side command, so it is available wherever OpenCode lists server commands (verified in the
OpenCode 2.4.3 terminal UI and through its server API). The output appears in the session as a notice headed
`/repo <subcommand>`. The desktop and web apps show a notice as one line and cut off the rest, so each output line is its
own notice (`/repo list` uses a card instead, see below); from the 40th line on, the rest goes into one last notice that only the terminal UI shows in full. Output
does **not** start a model turn, but it becomes part of the conversation, so the agent sees it
with your next prompt.

| Command                                                                 | Description                                                                                                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/repo add <path> [--name <name>] [--description <text>] [--no-access]` | Register a Git repository, then ask OpenCode for the agent's access to it (skip with `--no-access`). Quote paths with spaces: `/repo add "../my repo"`. |
| `/repo access <name>`                                                   | Ask OpenCode again for the agent's access to a registered repository (alias: `grant`).                                                                  |
| `/repo list`                                                            | Table of the project root and added repositories: branch, folder and, if it fits, Git remote. Flags missing/moved repositories.                         |
| `/repo remove <name>`                                                   | Unregister a repository. The repository itself is untouched. (Alias: `rm`.)                                                                             |
| `/repo status [name]`                                                   | Detailed status for one repository, or all.                                                                                                             |
| `/repo diff <name> [--staged \| --unstaged] [--stat]`                   | Staged and unstaged changes with patches; untracked files are listed by name only.                                                                      |
| `/repo info <name>`                                                     | Path, branch, upstream, HEAD commit, remotes (credentials redacted), stash count, instruction files.                                                    |
| `/repo reset --yes`                                                     | Forget every registered repository for this workspace (repositories and saved approvals are untouched).                                                 |
| `/repo help`                                                            | Command help.                                                                                                                                           |

On OpenCode 2.5 and later, `/repo list` opens a card in place of the prompt box: one entry per repository with branch,
folder, Git remote and description. Pick an entry to post that repository's status, or close the card. Nothing is sent to
the model unless you pick one. Older versions get the text table shown at the top.

`/repo add` validation, in order:

1. The path is checked: not empty, no control characters, at most 4096 characters.
2. It is resolved against the workspace root (`~` expands to your home directory).
3. It is canonicalized: every symlink is resolved, and the target must be an existing directory.
4. Git must report a non-bare work tree whose root is exactly that directory. A subdirectory of a repository is
   rejected with the containing repository's root in the message, so the parent is never registered silently.
5. If this project already has the repository, under any spelling (compared by canonical path and by device/inode),
   nothing is changed. It is an error only if you pass a different `--name` or `--description`. Other projects don't
   matter: the same repository can be added to any number of them, and can be open as a project itself.
6. It is rejected if the name collides with an existing one (case-insensitive); use `--name` to choose another.
7. The entry is saved to OpenCode's plugin storage for this workspace. The stored path is the canonical absolute path
   of the real directory, never a symlink.

## Agent integration

### Workspace context

On every agent request the plugin adds a short block like this to the system prompt:

```text
<multi-repo-workspace>
Workspace "my-workspace" (root: /projects/my-workspace) has 3 registered Git repositories:
- frontend: /projects/frontend — Frontend application [instructions: AGENTS.md]
- backend: /projects/backend — Backend API
- shared-library: /projects/shared-library — Shared components
Each repository is an independent Git repository with its own history, branches and remotes. ...
Registration is informational and grants no access: OpenCode's permission rules apply to every file in these repositories.
</multi-repo-workspace>
```

It contains metadata only. It never includes file contents or Git output.
The plugin never reads every file in every repository.

### Tools

| Tool                          | Purpose                                                                   | Permission check                           |
| ----------------------------- | ------------------------------------------------------------------------- | ------------------------------------------ |
| `workspace_repos`             | Names, paths, descriptions, availability, instruction files               | none (metadata already in context)         |
| `workspace_repo_for_path`     | Which repository a path belongs to (deepest root wins, symlinks resolved) | none (doesn't read files)                  |
| `workspace_repo_status`       | Git status of one or all repositories                                     | `external_directory` (if outside) + `read` |
| `workspace_repo_diff`         | Staged/unstaged diff, optionally for one path                             | `external_directory` (if outside) + `read` |
| `workspace_repo_info`         | Branch, upstream, HEAD, remotes                                           | `external_directory` (if outside) + `read` |
| `workspace_repo_instructions` | Read `AGENTS.md` / `CLAUDE.md` at a repository root                       | `external_directory` (if outside) + `read` |

All tools are read-only. To change code, the agent uses OpenCode's built-in `read`, `edit`, `write` and `shell`
tools, which are governed by your permission rules as usual.

## Multi-repository workflow

Example: add a `displayName` field to user profiles. It touches the shared types, the backend API and the frontend form.

```text
/repo add ../frontend --description "React web app"
/repo add ../backend --description "REST API"
/repo add ../shared-library --description "Shared TypeScript types"

/repo list
/repo status
```

Then ask the agent:

> Add an optional `displayName` to user profiles end to end. Start with the shared types, then the backend endpoint,
> then the profile form. Keep each repository's changes separate.

How the agent works through this:

1. **Discovery.** The system prompt lists the three repositories with their roots. The agent calls
   `workspace_repo_instructions` for each repository it will change, and follows each repository's own `AGENTS.md`
   for that repository's conventions.
2. **Ownership.** For every file it plans to touch, the agent matches the path against the repository roots (or calls
   `workspace_repo_for_path`). `shared-library/src/user.ts` belongs to `shared-library`, and so on.
3. **Changes.** Edits go through OpenCode's normal tools. If your rules say `ask` for `external_directory` or `edit`,
   you approve each one as usual.
4. **Verification.** `workspace_repo_status` and `workspace_repo_diff` show what changed in each repository on its own.
   You can run `/repo diff shared-library` yourself at any point.
5. **Independent history.** Commits are made per repository, from that repository's root (for example
   `git -C ../shared-library commit …` via the shell tool, subject to your `shell` rules). Each repository keeps its own
   branch, history and remote. Nothing links the repositories at the Git level. Order your merges or releases
   (shared library first, then backend, then frontend) the same way you would without the plugin.

## Permission behavior

**A registered repository is known to the plugin. That does not mean the agent may access it.**

- The plugin never approves permissions, never replies to permission requests, never writes permission rules, and
  never changes an `ask` or `deny` decision to `allow`. Its plugin-facing interface (`src/host.ts`) has no way to do
  any of this.
- The built-in tools work exactly as without the plugin. A path outside the OpenCode location is checked against
  `external_directory`, then `read` or `edit`.
- The plugin's own tools call `permission.assert` with the same actions and resources a built-in read would use, so
  `deny` rules block them and `ask` rules prompt you. Rejections propagate unchanged.
- `/repo` commands are run by you, so they don't ask for permission to show Git information. Their output
  (non-sensitive Git information) becomes visible to the agent with your next prompt.

### Granting access after `/repo add`

Right after registering a repository, `/repo add` (and later `/repo access <name>`) asks OpenCode for the access the
agent's built-in tools will need, one step at a time:

| Step | Action               | Resource (also the pattern OpenCode saves on "Always allow")    |
| ---- | -------------------- | --------------------------------------------------------------- |
| 1    | `external_directory` | `/path/to/repo/*` (only for repositories outside the workspace) |
| 2    | `read`               | `/path/to/repo/*`                                               |
| 3    | `edit`               | `/path/to/repo/*`                                               |

OpenCode evaluates each step against your rules. Where they say `allow`, nothing is shown. Where they say `ask`,
OpenCode shows its normal permission prompt:

- **Always allow**: OpenCode saves the pattern as a project-scoped approval. The agent's later reads and edits of that
  repository don't prompt again, in this and future sessions, and after restarts. This was verified against
  OpenCode 2.4.3, and it covers the whole repository rather than the single directory a built-in tool would propose.
- **Allow once**: approves only this request; OpenCode will ask again when the agent touches the repository.
- **Reject**, or a `deny` rule: stops there. The repository stays registered, and the agent gets nothing new.

The `/repo add` output reports what happened, for example:

```text
Access for the agent (decided by OpenCode, not by this plugin):
  ✓ access the directory — external_directory /projects/frontend/*: Always allow — remembered by OpenCode for this project
  ✓ read files — read /projects/frontend/*: already allowed by your OpenCode rules (no prompt needed)
  ✓ edit files — edit /projects/frontend/*: already allowed by your OpenCode rules (no prompt needed)
```

What stays true:

- The plugin only **asks**. The decision is OpenCode's (your rules) or yours (the prompt). The plugin never answers a
  prompt, writes a rule, or stores an approval.
- Saved approvals never override a configured `deny`. The sensitive-file guard still makes OpenCode ask before the
  agent reads or edits `.env`, keys and similar files, even inside an approved repository.
- With OpenCode's default rules (`external_directory` allowed), no prompt appears at all, and the report says so.
- Skip the request with `/repo add <path> --no-access`, or turn it off with `"requestAccessOnAdd": false`.
- Approvals belong to OpenCode, so `/repo remove` doesn't revoke them. Review or revoke them with:

```bash
opencode api permission.saved.list
```

```bash
opencode api permission.saved.remove --param id=<id>
```

> **Important:** OpenCode v2's default policy **allows** `external_directory`. Unless you add a rule, the agent can read
> and edit files outside the workspace (including registered repositories) without a prompt, with or without this plugin.
> To be asked first:
>
> ```jsonc
> {
>   "permissions": [{ "action": "external_directory", "resource": "*", "effect": "ask" }],
> }
> ```
>
> Then allow specific trusted repositories yourself if you want, for example
> `{ "action": "external_directory", "resource": "~/projects/backend/*", "effect": "allow" }`. The plugin never adds
> such rules for you.

The **sensitive-file guard** (`guardSensitiveFiles`, on by default) can only make decisions stricter. When the agent
reads or edits a file that matches a sensitive pattern inside a registered repository, and your rules said `allow`, it
changes the decision to `ask`. It never changes `ask` or `deny`, and never produces `allow`.

## Security design

Security is a core requirement of this plugin. The threat model and reporting process are in [SECURITY.md](SECURITY.md).

| Area            | Control                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Permissions     | No auto-approval; access only _requested_ via `permission.assert` (OpenCode/user decide); tools gated by `permission.assert`; escalate-only guard; no permission-rule writes (see above).                                                                                                                                                                                                                          |
| Paths           | Input validation (non-empty, length limit, no NUL/control characters); `realpath` canonicalization before every comparison; segment-based containment via `path.relative` (no string prefixes); case-insensitive comparison on macOS/Windows; device/inode identity for duplicate detection; nested repositories handled explicitly; registered paths that later resolve through a different symlink are disabled. |
| Symlinks        | Registration binds to the real target. Instruction files that are symlinks are never followed (`lstat` + `O_NOFOLLOW`). Tool paths are re-validated after canonicalization so they can't escape the repository.                                                                                                                                                                                                    |
| Git execution   | Only `git`, via `spawn` with an argument array and `shell: false`; no string interpolation; literal pathspecs; timeouts and output caps; inherited `GIT_*` variables dropped; `GIT_OPTIONAL_LOCKS=0` (no index writes); repository-configured programs neutralized (`core.fsmonitor`, filter drivers, external diff, textconv, signature programs, network transports).                                            |
| Sensitive files | Never read, diffed or named. Names in status are hidden behind a count. Defaults can't be removed.                                                                                                                                                                                                                                                                                                                 |
| Output          | Control characters are escaped, so file names or commit messages can't inject terminal escape sequences or fake lines. Remote URL credentials and token-like strings are redacted. Output size is capped.                                                                                                                                                                                                          |
| Registry        | Kept in OpenCode's plugin storage, not in the project (no committable or out-of-band-editable file); keyed by the canonical workspace root; strict schema validation on every read, failing closed with `/repo reset` as recovery; updates serialized per workspace.                                                                                                                                               |
| Instructions    | `AGENTS.md`/`CLAUDE.md` read only on demand, size-capped, labelled as untrusted project guidance, never parsed as configuration.                                                                                                                                                                                                                                                                                   |
| Dependencies    | Zero runtime dependencies; `@opencode/plugin` is used for types only.                                                                                                                                                                                                                                                                                                                                              |

## Security limitations

- **OpenCode's defaults.** The plugin doesn't change OpenCode's permission policy. OpenCode's default allows
  `external_directory`, so add an `ask` rule if you want prompts.
- **Shell access.** If you allow the agent's `shell` tool, commands run with your user's full authority. OpenCode's
  directory inference for shell commands is best effort. That is outside this plugin's control.
- **TOCTOU.** Path checks and later uses aren't atomic at the filesystem level. The plugin narrows the window by
  canonicalizing immediately before use, opening files with `O_NOFOLLOW`, and comparing device/inode of what it
  inspected with what it opened. Someone who can write to a registered repository's directories while the plugin runs
  could still swap a _parent directory_ between check and use. Git itself follows the repository's own layout. On
  Windows, `O_NOFOLLOW` isn't available, so symlinks are rejected by `lstat` checks only.
- **Repository-local Git config.** The plugin neutralizes the known config-driven program hooks that read-only
  commands could run. Git's own `safe.directory` ownership check is left intact (repositories owned by another user are
  refused). New Git features that execute configured programs during `status`/`diff` would need to be added. Treat
  repositories from untrusted sources (especially archives that contain a `.git` directory) with care.
- **Submodules.** Status uses `--ignore-submodules=dirty`, so changes _inside_ a submodule's work tree aren't
  inspected.
- **Pattern-based secret detection.** Sensitive files are recognized by name, not content. A secret in `config.ts`
  isn't detected. Add project-specific names with `sensitivePatterns`.
- **Command output in conversation.** `/repo diff` output (non-sensitive patches) becomes model context with your next
  prompt.
- **Registry storage scope.** The registry lives in OpenCode's plugin storage. Anything that can write OpenCode's
  database can change it, which requires the same access as editing your OpenCode configuration. Updates are
  serialized within one OpenCode server process; two separate OpenCode servers editing the same workspace at the
  same moment could overwrite each other's change.
- **Platforms.** Tested on Linux. Case-insensitive handling for macOS/Windows is covered by unit tests, not by runs on
  those systems.

## Architecture

```text
src/
├── index.ts                  Entry point: adapts the @opencode/plugin Context to PluginHost (only file using the API)
├── host.ts                   Narrow PluginHost interface (no way to write permission rules)
├── plugin.ts                 Setup: /repo command, tools, context hook, sensitive guard; workspace root discovery
├── options.ts                Strict plugin options
├── notices.ts                Splits output into notices that desktop and terminal clients show in full
├── reports.ts                Human-readable list/status/diff/info reports shared by commands and tools
├── commands/                 /repo router, quote-aware tokenizer (no shell), one file per subcommand
├── git/
│   ├── git-client.ts         Hardened read-only Git runner
│   ├── repository.ts         Root detection, status, diff, remotes, HEAD
│   └── status-parser.ts      Porcelain v2 / numstat parsers (pure)
├── workspace/
│   ├── configuration.ts      Registry schema and strict validation
│   ├── storage.ts            Registry persistence in OpenCode plugin storage (per workspace)
│   ├── registry.ts           Add/remove/resolve, availability, nesting, duplicate detection
│   ├── context.ts            Metadata-only agent context
│   └── instructions.ts       Safe AGENTS.md/CLAUDE.md reading
├── permissions/
│   ├── resources.ts          permission.assert helpers (external_directory + read)
│   └── sensitive-guard.ts    Escalate-only evaluate hook
├── security/
│   ├── path-validator.ts     Canonicalization, containment, identity
│   ├── sensitive-files.ts    Sensitive file patterns
│   ├── safe-execution.ts     The only process spawner (allowlist, argv, timeout, output cap)
│   └── redact.ts             Credential redaction
├── tools/agent-tools.ts      workspace_* tools
└── utils/                    Errors, output sanitization, tables
```

OpenCode v2 APIs used (all public, from `@opencode/plugin`):

- `ctx.command.transform` registers `/repo`.
- `ctx.session.synthetic({ resume: false })` posts command output without starting a model turn. This is the same
  pattern OpenCode's built-in fork notice uses.
- `ctx.session.form.create` (OpenCode 2.5+, optional) shows the `/repo list` card.
- `ctx.tool.transform` registers the `workspace_*` tools.
- `ctx.session.hook("context")` adds the workspace summary to agent requests.
- `ctx.permission.assert` gates repository reads.
- `ctx.permission.hook("evaluate")` is used only to escalate decisions for sensitive files.
- `ctx.storage` holds the registry, one entry per workspace folder.
- `ctx.location` determines the workspace root.

Differences from the reference implementation [add-dir-opencode](https://github.com/0xkuze/add-dir-opencode):

- That plugin sets `external_directory` decisions to `allow` in the `evaluate` hook for added directories. This
  plugin never grants permissions.
- That plugin can inline instruction files into the prompt. This plugin reads them only on demand, behind a
  permission check.
- That plugin uses string-prefix path matching. This plugin compares canonical paths segment by segment.
- This plugin adds the Git integration and strict validation, and keeps its registry out of your project.

## Troubleshooting

| Symptom                                                              | Cause and fix                                                                                                                                                                                                      |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/repo` is not a known command                                       | The plugin isn't loaded. Check the `plugins` entry, then restart OpenCode (`opencode service restart` for the background service). Start with `--print-logs --log-level info` and look for `loading plugin` lines. |
| `opencode plugin add` fails with "git dep preparation failed"        | The package being installed has a `build`/`prepare`/`install` script. This repository has none; if you forked it, keep them out (`npm run compile` is the build).                                                  |
| Plugin fails to load: "Unknown multi-repo-workspace option"          | A typo in `options`. Options are validated strictly.                                                                                                                                                               |
| "is inside the Git repository rooted at …"                           | You pointed at a subdirectory. Register the repository root shown in the message.                                                                                                                                  |
| "This project already has this repository as …"                      | You added it again with another `--name` or `--description`. Remove it first, then add it again.                                                                                                                   |
| "The stored workspace registry is invalid"                           | The stored entry failed validation (corrupted or written by something else). Run `/repo reset --yes`, then re-add your repositories.                                                                               |
| An old `.opencode/multi-repo-workspace.json` is still in the project | Versions 0.1–0.2 used it; 0.3+ ignores it. Delete it and re-add the repositories with `/repo add`.                                                                                                                 |
| "owned by another user (safe.directory protection)"                  | Git refuses repositories owned by other users. Configure `safe.directory` yourself if you trust it. The plugin won't override this.                                                                                |
| A repository shows `missing (moved or deleted?)`                     | `/repo remove <name>`, then `/repo add <new path> --name <name>`.                                                                                                                                                  |
| "path now resolves somewhere else"                                   | A path component became a symlink to another location. The repository is disabled until you re-add it.                                                                                                             |
| The agent reads other repositories without asking                    | That's OpenCode's default (`external_directory` is allowed). Add the `ask` rule shown in [Permission behavior](#permission-behavior).                                                                              |
| Repositories registered in a subfolder session don't show up         | The registry belongs to the project root (or the opened folder when there is no project). Open OpenCode in the same project.                                                                                       |
| Git commands time out on very large repositories                     | Raise `gitTimeoutMs`.                                                                                                                                                                                              |

## Development and testing

```bash
npm install
```

```bash
npm run check
```

`npm run check` runs `typecheck` (strict TypeScript), `lint` (ESLint with type-aware `strictTypeChecked`),
`format:check` (Prettier), `test`, and `check:dist` (the committed `dist/` must match a fresh build).

| Script                     | Purpose                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `npm run compile`          | Build `dist/` (commit the result).                                                                                              |
| `npm test`                 | All tests: Node's built-in runner, TypeScript executed natively.                                                                |
| `npm run test:unit`        | Pure units: paths, patterns, parsers, configuration, options, packaging.                                                        |
| `npm run test:security`    | Attack scenarios: traversal, symlinks, Git config injection, config tampering, concurrency, permission bypass, secret exposure. |
| `npm run test:integration` | Real temporary repositories through the `/repo` command and agent tools.                                                        |
| `npm run test:e2e`         | Real OpenCode v2 binary with a mock model (see below).                                                                          |

Tests create throwaway repositories under the OS temp directory and never touch your own repositories.

### End-to-end test against real OpenCode

```bash
OPENCODE_BIN=/path/to/opencode npm run test:e2e
```

```bash
OPENCODE_BIN=/path/to/opencode node scripts/e2e-opencode.mjs --install github:rahulbhooteshwar/opencode-multi-repo-workspace
```

The script starts `opencode serve` with a throwaway `HOME` and a local mock model. It then checks:

- plugin loading;
- all `/repo` commands on three real repositories;
- the system-prompt context and tool list sent to the model;
- that, with an `external_directory: ask` rule, the plugin's tool triggers an OpenCode permission prompt;
- that the agent's built-in `read` of a registered repository still needs its own approval, and is blocked when
  rejected.

With `--install`, it installs the plugin from GitHub through `opencode plugin add` first. To get a binary without
installing OpenCode globally:

```bash
npm pack @opencode/cli-linux-x64 && tar xzf opencode-cli-linux-x64-*.tgz
```

Then use `OPENCODE_BIN=$PWD/package/bin/opencode`.

### Re-recording the demo GIF

```bash
bash scripts/demo/setup-demo.sh
```

```bash
pip install pyte pillow fonttools && OPENCODE_BIN=/path/to/opencode python3 scripts/demo/record-demo.py docs/demo.gif
```

The recorder runs the real OpenCode TUI in a pseudo-terminal, emulates it with `pyte` and renders frames with Pillow.
Only the model is scripted.

## License

[MIT](LICENSE)
