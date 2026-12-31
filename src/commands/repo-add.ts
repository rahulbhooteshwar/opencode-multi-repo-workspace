import { listReport } from "../reports.ts"
import { booleanFlag, expectPositionals, parseArgs, stringFlag } from "./parser.ts"
import type { CommandContext } from "./context.ts"

export const ADD_USAGE = "/repo add <path> [--name <name>] [--description <text>] [--no-access]"

export async function repoAdd(context: CommandContext, tokens: readonly string[]): Promise<string> {
  const args = parseArgs(tokens, { name: "string", description: "string", "no-access": "boolean" })
  expectPositionals(args, 1, 1, ADD_USAGE)
  const name = stringFlag(args, "name")
  const description = stringFlag(args, "description")
  const result = await context.registry.add({
    path: args.positionals[0] ?? "",
    ...(name !== undefined ? { name } : {}),
    ...(description !== undefined ? { description } : {}),
  })
  const { name: registered } = result.entry
  const lines = [
    result.alreadyRegistered
      ? `Repository "${registered}" is already in this project.`
      : `Registered repository "${registered}" in this project.`,
  ]
  if (result.nestedIn)
    lines.push(`  Note: nested inside registered repository "${result.nestedIn}"; it stays an independent repository.`)
  if (result.contains.length > 0)
    lines.push(
      `  Note: contains registered repositories ${result.contains.join(", ")}; they stay independent repositories.`,
    )
  const requestAccess = context.requestAccess
  const wantAccess = (context.requestAccessOnAdd ?? true) && !booleanFlag(args, "no-access")
  if (requestAccess && wantAccess) {
    lines.push(await requestAccess({ name: registered, root: result.canonicalPath }, `/repo add ${registered}`))
  } else {
    lines.push(
      "No file access was requested; OpenCode's permission rules decide what the agent may do there.",
      `Run /repo access ${registered} to have OpenCode ask for (and optionally remember) access now.`,
    )
  }
  if (context.cardsAvailable) {
    lines.push("Run /repo list to see all repositories in this project.")
    return lines.join("\n")
  }
  const { state, repositories } = await context.registry.load({ verifyGit: true })
  lines.push("", await listReport(state, repositories, context.deps))
  return lines.join("\n")
}
