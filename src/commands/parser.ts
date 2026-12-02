/**
 * Argument parsing for `/repo`. Pure string processing: arguments are never
 * passed to a shell. Supports single quotes (literal), double quotes (with
 * `\"` and `\\` escapes), and `--flag value` / `--flag=value`. Backslashes
 * outside quotes are literal so Windows paths work unchanged.
 */
import { WorkspaceError } from "../utils/errors.ts"

const MAX_ARGUMENT_TEXT = 8192

export function tokenize(text: string): string[] {
  if (text.length > MAX_ARGUMENT_TEXT) throw new WorkspaceError("USAGE", "Arguments are too long.")
  const tokens: string[] = []
  let current = ""
  let inToken = false
  let quote: '"' | "'" | undefined
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i)
    if (quote === "'") {
      if (ch === "'") quote = undefined
      else current += ch
      continue
    }
    if (quote === '"') {
      if (ch === "\\" && (text[i + 1] === '"' || text[i + 1] === "\\")) {
        current += text.charAt(i + 1)
        i++
      } else if (ch === '"') quote = undefined
      else current += ch
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      inToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current)
        current = ""
        inToken = false
      }
      continue
    }
    current += ch
    inToken = true
  }
  if (quote)
    throw new WorkspaceError("USAGE", `Unterminated ${quote === '"' ? "double" : "single"} quote in arguments.`)
  if (inToken) tokens.push(current)
  return tokens
}

export interface FlagSpec {
  readonly [flag: string]: "string" | "boolean"
}

export interface ParsedArgs {
  readonly positionals: readonly string[]
  readonly flags: Readonly<Record<string, string | boolean>>
}

export function parseArgs(tokens: readonly string[], spec: FlagSpec): ParsedArgs {
  const positionals: string[] = []
  const flags: Record<string, string | boolean> = {}
  let onlyPositionals = false
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? ""
    if (onlyPositionals || !token.startsWith("--") || token === "-") {
      positionals.push(token)
      continue
    }
    if (token === "--") {
      onlyPositionals = true
      continue
    }
    const eq = token.indexOf("=")
    const name = eq === -1 ? token.slice(2) : token.slice(2, eq)
    const kind = Object.hasOwn(spec, name) ? spec[name] : undefined
    if (kind === undefined) throw new WorkspaceError("USAGE", `Unknown option --${name}.`)
    if (Object.hasOwn(flags, name)) throw new WorkspaceError("USAGE", `Option --${name} given more than once.`)
    if (kind === "boolean") {
      if (eq !== -1) throw new WorkspaceError("USAGE", `Option --${name} does not take a value.`)
      flags[name] = true
      continue
    }
    if (eq !== -1) {
      flags[name] = token.slice(eq + 1)
      continue
    }
    const value = tokens[i + 1]
    if (value === undefined) throw new WorkspaceError("USAGE", `Option --${name} requires a value.`)
    flags[name] = value
    i++
  }
  return { positionals, flags }
}

export function stringFlag(args: ParsedArgs, name: string): string | undefined {
  const value = args.flags[name]
  return typeof value === "string" ? value : undefined
}

export function booleanFlag(args: ParsedArgs, name: string): boolean {
  return args.flags[name] === true
}

export function expectPositionals(args: ParsedArgs, min: number, max: number, usage: string): void {
  if (args.positionals.length < min || args.positionals.length > max)
    throw new WorkspaceError("USAGE", `Usage: ${usage}`)
}
