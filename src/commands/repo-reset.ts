import { WorkspaceError } from "../utils/errors.ts"
import { booleanFlag, expectPositionals, parseArgs } from "./parser.ts"
import type { CommandContext } from "./context.ts"

export const RESET_USAGE = "/repo reset --yes"

/** Deletes this workspace's registry from OpenCode's plugin storage. Repositories and saved approvals are untouched. */
export async function repoReset(context: CommandContext, tokens: readonly string[]): Promise<string> {
  const args = parseArgs(tokens, { yes: "boolean" })
  expectPositionals(args, 0, 0, RESET_USAGE)
  if (!booleanFlag(args, "yes"))
    throw new WorkspaceError(
      "USAGE",
      `This forgets every registered repository for ${context.registry.root}. Run ${RESET_USAGE} to confirm.`,
    )
  await context.registry.store.clear()
  return [
    `Forgot all registered repositories for workspace ${context.registry.root}.`,
    "The repositories themselves and any approvals saved in OpenCode were not changed.",
  ].join("\n")
}
