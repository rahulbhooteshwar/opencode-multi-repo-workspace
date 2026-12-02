import { WorkspaceError } from "../utils/errors.ts"
import { describeAvailability, isAvailable } from "../workspace/registry.ts"
import { expectPositionals, parseArgs } from "./parser.ts"
import type { CommandContext } from "./context.ts"

export const ACCESS_USAGE = "/repo access <name>"

export async function repoAccess(context: CommandContext, tokens: readonly string[]): Promise<string> {
  const args = parseArgs(tokens, {})
  expectPositionals(args, 1, 1, ACCESS_USAGE)
  if (!context.requestAccess) throw new WorkspaceError("USAGE", "Access requests need an OpenCode session.")
  const repo = await context.registry.get(args.positionals[0] ?? "", { verifyGit: true })
  if (!isAvailable(repo))
    throw new WorkspaceError(
      "REPOSITORY_UNAVAILABLE",
      `Repository "${repo.name}" is ${describeAvailability(repo.availability)}; fix it before requesting access.`,
    )
  const report = await context.requestAccess({ name: repo.name, root: repo.canonicalPath }, `/repo access ${repo.name}`)
  return [`Repository "${repo.name}" (${repo.canonicalPath})`, report].join("\n")
}
