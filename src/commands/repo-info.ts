import { infoReport } from "../reports.ts"
import { expectPositionals, parseArgs } from "./parser.ts"
import type { CommandContext } from "./context.ts"

export const INFO_USAGE = "/repo info <name>"

export async function repoInfo(context: CommandContext, tokens: readonly string[]): Promise<string> {
  const args = parseArgs(tokens, {})
  expectPositionals(args, 1, 1, INFO_USAGE)
  const repo = await context.registry.get(args.positionals[0] ?? "", { verifyGit: true })
  const state = await context.registry.state()
  return infoReport(state, repo, context.deps)
}
