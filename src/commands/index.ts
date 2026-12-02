/**
 * `/repo` command router. Returns the text to show; never throws for user
 * errors (they become readable messages).
 */
import { clamp } from "../reports.ts"
import { displayValue } from "../utils/display.ts"
import { WorkspaceError, describeError, isWorkspaceError } from "../utils/errors.ts"
import type { CommandContext } from "./context.ts"
import { tokenize } from "./parser.ts"
import { repoAccess } from "./repo-access.ts"
import { repoAdd } from "./repo-add.ts"
import { repoDiff } from "./repo-diff.ts"
import { repoHelp } from "./repo-help.ts"
import { repoInfo } from "./repo-info.ts"
import { repoList } from "./repo-list.ts"
import { repoRemove } from "./repo-remove.ts"
import { repoStatus } from "./repo-status.ts"
import { repoTrust } from "./repo-trust.ts"

export type { CommandContext } from "./context.ts"

const HANDLERS: Readonly<Record<string, (context: CommandContext, tokens: readonly string[]) => Promise<string>>> = {
  add: repoAdd,
  list: repoList,
  ls: repoList,
  remove: repoRemove,
  rm: repoRemove,
  status: repoStatus,
  diff: repoDiff,
  info: repoInfo,
  trust: repoTrust,
  access: repoAccess,
  grant: repoAccess,
}

export interface CommandOutcome {
  readonly ok: boolean
  readonly subcommand: string
  readonly text: string
}

export async function runRepoCommand(context: CommandContext, argumentText: string): Promise<CommandOutcome> {
  let subcommand = "help"
  try {
    const tokens = tokenize(argumentText)
    subcommand = (tokens[0] ?? "help").toLowerCase()
    if (subcommand === "help" || subcommand === "--help" || subcommand === "-h") {
      return { ok: true, subcommand: "help", text: repoHelp() }
    }
    const handler = Object.hasOwn(HANDLERS, subcommand) ? HANDLERS[subcommand] : undefined
    if (!handler) throw new WorkspaceError("USAGE", `Unknown subcommand "${subcommand}". Run /repo help.`)
    return { ok: true, subcommand, text: clamp(await handler(context, tokens.slice(1))) }
  } catch (error) {
    const message = isWorkspaceError(error) ? error.message : `Unexpected error: ${describeError(error)}`
    return { ok: false, subcommand: displayValue(subcommand).slice(0, 32), text: clamp(`Error: ${message}`) }
  }
}
