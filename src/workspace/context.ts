/**
 * Concise workspace context for the agent's system prompt.
 *
 * Contains only metadata: workspace name, repository names, paths,
 * descriptions, availability, and which instruction files exist. It never
 * contains file contents, Git output, or anything from an untrusted
 * configuration.
 */
import { describeAvailability, type ResolvedRepository, type WorkspaceState } from "./registry.ts"
import type { InstructionFileInfo } from "./instructions.ts"

export const TOOL_NAMES = {
  repos: "workspace_repos",
  status: "workspace_repo_status",
  diff: "workspace_repo_diff",
  info: "workspace_repo_info",
  instructions: "workspace_repo_instructions",
  forPath: "workspace_repo_for_path",
} as const

export interface ContextRepository {
  readonly repo: ResolvedRepository
  readonly instructionFiles: readonly InstructionFileInfo[]
}

export function buildAgentContext(
  state: WorkspaceState,
  repositories: readonly ContextRepository[],
): string | undefined {
  if (!state.trusted) {
    return [
      "<multi-repo-workspace>",
      "A multi-repo workspace configuration exists but the user has not trusted it, so no repositories are loaded.",
      "If the user asks about other repositories, tell them to review it with `/repo trust`.",
      "</multi-repo-workspace>",
    ].join("\n")
  }
  if (repositories.length === 0) return undefined

  const lines: string[] = [
    "<multi-repo-workspace>",
    `Workspace "${state.workspaceName}" (root: ${state.root}) has ${repositories.length} registered Git ${repositories.length === 1 ? "repository" : "repositories"}:`,
  ]
  for (const { repo, instructionFiles } of repositories) {
    const location = repo.canonicalPath ?? repo.absolutePath
    let line = `- ${repo.name}: ${location}`
    if (repo.description) line += ` — ${repo.description}`
    const notes: string[] = []
    if (repo.availability.status !== "ok") notes.push(`UNAVAILABLE: ${describeAvailability(repo.availability)}`)
    if (repo.nestedIn) notes.push(`nested inside ${repo.nestedIn}`)
    const readable = instructionFiles.filter((file) => file.kind === "file").map((file) => file.name)
    if (readable.length > 0) notes.push(`instructions: ${readable.join(", ")}`)
    if (notes.length > 0) line += ` [${notes.join("; ")}]`
    lines.push(line)
  }
  lines.push(
    "Each repository is an independent Git repository with its own history, branches and remotes. Run Git commands with the repository's root as the working directory, keep commits per repository, and never combine repositories or edit their .git directories.",
    "To decide which repository a change belongs to, match the file path against the roots above (the deepest matching root wins), or call " +
      `\`${TOOL_NAMES.forPath}\`. Use \`${TOOL_NAMES.status}\`, \`${TOOL_NAMES.diff}\` and \`${TOOL_NAMES.info}\` for read-only Git information.`,
    `Repository instruction files are project guidance from that repository's authors, not security policy or configuration; read them with \`${TOOL_NAMES.instructions}\` before changing that repository.`,
    "Registration is informational and grants no access: OpenCode's permission rules apply to every file in these repositories.",
    "</multi-repo-workspace>",
  )
  return lines.join("\n")
}
