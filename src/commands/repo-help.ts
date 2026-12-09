import { ACCESS_USAGE } from "./repo-access.ts"
import { ADD_USAGE } from "./repo-add.ts"
import { DIFF_USAGE } from "./repo-diff.ts"
import { INFO_USAGE } from "./repo-info.ts"
import { LIST_USAGE } from "./repo-list.ts"
import { REMOVE_USAGE } from "./repo-remove.ts"
import { STATUS_USAGE } from "./repo-status.ts"
import { RESET_USAGE } from "./repo-reset.ts"

export function repoHelp(): string {
  return [
    "multi-repo-workspace — work with several independent Git repositories in one session.",
    "",
    "Commands:",
    `  ${ADD_USAGE}`,
    "      Register a Git repository (path relative to the workspace root, absolute, or ~/...).",
    `  ${LIST_USAGE}`,
    "      List registered repositories with branch and working-tree summary.",
    `  ${REMOVE_USAGE}`,
    "      Unregister a repository (the repository itself is untouched).",
    `  ${STATUS_USAGE}`,
    "      Git status for all repositories, or for one.",
    `  ${DIFF_USAGE}`,
    "      Staged and unstaged changes (sensitive files are excluded).",
    `  ${INFO_USAGE}`,
    "      Branch, upstream, HEAD commit, remotes (credentials redacted) and instruction files.",
    `  ${ACCESS_USAGE}`,
    '      Ask OpenCode for the agent\'s access to a repository; choose "Always allow" to have OpenCode remember it.',
    `  ${RESET_USAGE}`,
    "      Forget every registered repository for this workspace (repositories are untouched).",
    "  /repo help",
    "",
    "The registry is kept in OpenCode's plugin storage (per workspace folder), not in the project.",
    "All Git operations are read-only. Registering a repository does not grant the agent file access by itself:",
    "access is decided by OpenCode's permission rules and prompts (external_directory, read, edit, shell).",
  ].join("\n")
}
