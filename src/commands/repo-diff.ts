import { diffReport } from "../reports.ts"
import { booleanFlag, expectPositionals, parseArgs } from "./parser.ts"
import type { CommandContext } from "./context.ts"

export const DIFF_USAGE = "/repo diff <name> [--staged | --unstaged] [--stat]"

export async function repoDiff(context: CommandContext, tokens: readonly string[]): Promise<string> {
  const args = parseArgs(tokens, { staged: "boolean", unstaged: "boolean", stat: "boolean" })
  expectPositionals(args, 1, 1, DIFF_USAGE)
  const staged = booleanFlag(args, "staged")
  const unstaged = booleanFlag(args, "unstaged")
  const repo = await context.registry.get(args.positionals[0] ?? "", { verifyGit: true })
  return diffReport(repo, context.deps, {
    staged: staged && !unstaged ? true : unstaged && !staged ? false : undefined,
    statOnly: booleanFlag(args, "stat"),
  })
}
