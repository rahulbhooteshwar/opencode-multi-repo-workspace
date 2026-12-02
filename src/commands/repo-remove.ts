import { expectPositionals, parseArgs } from "./parser.ts"
import type { CommandContext } from "./context.ts"

export const REMOVE_USAGE = "/repo remove <name>"

export async function repoRemove(context: CommandContext, tokens: readonly string[]): Promise<string> {
  const args = parseArgs(tokens, {})
  expectPositionals(args, 1, 1, REMOVE_USAGE)
  const removed = await context.registry.remove(args.positionals[0] ?? "")
  return [
    `Unregistered repository "${removed.name}" (${removed.path}).`,
    "The repository itself was not modified.",
    'Approvals you saved in OpenCode with "Always allow" are OpenCode\'s and stay in place; review or revoke them with',
    "`opencode api permission.saved.list` and `opencode api permission.saved.remove --param id=<id>`.",
  ].join("\n")
}
