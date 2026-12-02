import { relativePosix } from "../security/path-validator.ts"
import { expectPositionals, parseArgs, stringFlag } from "./parser.ts"
import type { CommandContext } from "./context.ts"

export const ADD_USAGE = "/repo add <path> [--name <name>] [--description <text>]"

export async function repoAdd(context: CommandContext, tokens: readonly string[]): Promise<string> {
  const args = parseArgs(tokens, { name: "string", description: "string" })
  expectPositionals(args, 1, 1, ADD_USAGE)
  const name = stringFlag(args, "name")
  const description = stringFlag(args, "description")
  const result = await context.registry.add({
    path: args.positionals[0] ?? "",
    ...(name !== undefined ? { name } : {}),
    ...(description !== undefined ? { description } : {}),
  })
  const lines = [
    `Registered repository "${result.entry.name}"`,
    `  Path: ${result.canonicalPath}`,
    `  Stored as: ${result.entry.path} (in ${relativePosix(context.registry.root, context.registry.store.file)})`,
  ]
  if (result.entry.description) lines.push(`  Description: ${result.entry.description}`)
  if (result.nestedIn)
    lines.push(`  Note: nested inside registered repository "${result.nestedIn}"; it stays an independent repository.`)
  if (result.contains.length > 0)
    lines.push(
      `  Note: contains registered repositories ${result.contains.join(", ")}; they stay independent repositories.`,
    )
  lines.push(
    "",
    "Registration only tells the agent about this repository. It does not grant file access:",
    result.external
      ? "this repository is outside the workspace, so OpenCode's external_directory and read/edit permission rules decide what the agent may do there."
      : "OpenCode's read/edit permission rules still decide what the agent may do there.",
  )
  return lines.join("\n")
}
