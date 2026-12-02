/**
 * Plugin options from the `opencode.json(c)` plugin entry:
 *
 *   { "package": "...", "options": { "sensitivePatterns": ["*.sops.yaml"] } }
 *
 * Options are validated strictly; an invalid value makes the plugin fail to
 * load rather than silently running with weaker settings.
 */
import { validateSensitivePattern, MAX_EXTRA_PATTERNS } from "./security/sensitive-files.ts"

export interface PluginOptions {
  /** Extra sensitive file patterns, added to the always-on defaults. */
  readonly sensitivePatterns: readonly string[]
  /** Escalate `allow` to `ask` for reads/edits of sensitive files inside registered repositories. */
  readonly guardSensitiveFiles: boolean
  /** After `/repo add`, ask OpenCode for the agent's access to the new repository (OpenCode's prompt decides). */
  readonly requestAccessOnAdd: boolean
  /** Maximum patch bytes returned by a diff. */
  readonly diffMaxBytes: number
  /** Timeout for each Git invocation. */
  readonly gitTimeoutMs: number
}

export const DEFAULT_OPTIONS: PluginOptions = Object.freeze({
  sensitivePatterns: Object.freeze([]),
  guardSensitiveFiles: true,
  requestAccessOnAdd: true,
  diffMaxBytes: 48 * 1024,
  gitTimeoutMs: 10_000,
})

const KNOWN = new Set([
  "sensitivePatterns",
  "guardSensitiveFiles",
  "requestAccessOnAdd",
  "diffMaxBytes",
  "gitTimeoutMs",
])

function boundedInteger(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
    throw new TypeError(`multi-repo-workspace option "${name}" must be an integer between ${min} and ${max}.`)
  return value
}

export function parseOptions(raw: Readonly<Record<string, unknown>> | undefined): PluginOptions {
  if (raw === undefined) return DEFAULT_OPTIONS
  for (const key of Object.keys(raw)) {
    if (!KNOWN.has(key)) throw new TypeError(`Unknown multi-repo-workspace option: ${JSON.stringify(key)}.`)
  }
  let sensitivePatterns: readonly string[] = DEFAULT_OPTIONS.sensitivePatterns
  if (raw["sensitivePatterns"] !== undefined) {
    const value = raw["sensitivePatterns"]
    if (!Array.isArray(value) || value.length > MAX_EXTRA_PATTERNS)
      throw new TypeError(
        `multi-repo-workspace option "sensitivePatterns" must be an array of at most ${MAX_EXTRA_PATTERNS} strings.`,
      )
    sensitivePatterns = Object.freeze(value.map((pattern: unknown) => validateSensitivePattern(pattern)))
  }
  let guardSensitiveFiles = DEFAULT_OPTIONS.guardSensitiveFiles
  if (raw["guardSensitiveFiles"] !== undefined) {
    if (typeof raw["guardSensitiveFiles"] !== "boolean")
      throw new TypeError(`multi-repo-workspace option "guardSensitiveFiles" must be a boolean.`)
    guardSensitiveFiles = raw["guardSensitiveFiles"]
  }
  let requestAccessOnAdd = DEFAULT_OPTIONS.requestAccessOnAdd
  if (raw["requestAccessOnAdd"] !== undefined) {
    if (typeof raw["requestAccessOnAdd"] !== "boolean")
      throw new TypeError(`multi-repo-workspace option "requestAccessOnAdd" must be a boolean.`)
    requestAccessOnAdd = raw["requestAccessOnAdd"]
  }
  const diffMaxBytes =
    raw["diffMaxBytes"] === undefined
      ? DEFAULT_OPTIONS.diffMaxBytes
      : boundedInteger(raw["diffMaxBytes"], "diffMaxBytes", 1024, 1024 * 1024)
  const gitTimeoutMs =
    raw["gitTimeoutMs"] === undefined
      ? DEFAULT_OPTIONS.gitTimeoutMs
      : boundedInteger(raw["gitTimeoutMs"], "gitTimeoutMs", 1000, 120_000)
  return Object.freeze({ sensitivePatterns, guardSensitiveFiles, requestAccessOnAdd, diffMaxBytes, gitTimeoutMs })
}
