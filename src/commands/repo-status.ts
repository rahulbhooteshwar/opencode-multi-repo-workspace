import { clamp, statusReport, untrustedReport } from "../reports.ts"
import { expectPositionals, parseArgs } from "./parser.ts"
import type { CommandContext } from "./context.ts"

export const STATUS_USAGE = "/repo status [name]"

export async function repoStatus(context: CommandContext, tokens: readonly string[]): Promise<string> {
  const args = parseArgs(tokens, {})
  expectPositionals(args, 0, 1, STATUS_USAGE)
  const name = args.positionals[0]
  if (name !== undefined) {
    const repo = await context.registry.get(name, { verifyGit: true })
    return statusReport(repo, context.deps)
  }
  const state = await context.registry.state()
  if (!state.trusted) return untrustedReport(state)
  const repositories = await context.registry.resolveAll(state.snapshot.config, { verifyGit: true })
  if (repositories.length === 0) return "No repositories registered. Add one with /repo add <path>."
  const reports: string[] = []
  for (const repo of repositories) reports.push(await statusReport(repo, context.deps))
  return clamp([`Workspace: ${state.workspaceName}`, "", reports.join("\n\n")].join("\n"))
}
