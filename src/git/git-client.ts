/**
 * Hardened, read-only Git runner.
 *
 * Every invocation:
 * - targets an explicit repository root with `-C <root>` (and `cwd` = root),
 *   never the plugin process's working directory;
 * - runs through `runFixed` (no shell, argument vector, timeout, output cap);
 * - drops inherited `GIT_*` environment variables (GIT_DIR, GIT_WORK_TREE,
 *   GIT_INDEX_FILE, GIT_CONFIG_PARAMETERS, ...) so nothing can redirect it;
 * - sets GIT_OPTIONAL_LOCKS=0 so `status` does not rewrite the index, and
 *   GIT_TERMINAL_PROMPT=0 so Git never prompts;
 * - neutralizes repository-configured programs that read-only commands could
 *   otherwise execute: `core.fsmonitor`, `filter.<driver>.{clean,smudge,process}`,
 *   external diff drivers and textconv (`--no-ext-diff --no-textconv` in callers),
 *   signature verification, and any network transport (`protocol.allow=never`).
 *
 * Git's own `safe.directory` ownership check is deliberately left intact.
 */
import { redactText } from "../security/redact.ts"
import { buildChildEnv, runFixed, type RunResult } from "../security/safe-execution.ts"
import { WorkspaceError } from "../utils/errors.ts"

export const GIT_TIMEOUT_MS = 10_000

const BASE_CONFIG: readonly string[] = [
  "core.fsmonitor=false",
  "core.quotePath=false",
  "core.pager=cat",
  "color.ui=false",
  "protocol.allow=never",
  "log.showSignature=false",
  "gc.auto=0",
  "maintenance.auto=false",
  "diff.external=",
]

export const GIT_ENV: Readonly<Record<string, string>> = Object.freeze({
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_LITERAL_PATHSPECS: "1",
  GIT_NO_LAZY_FETCH: "1",
  GIT_PAGER: "cat",
  LC_ALL: "C",
  LANG: "C",
})

// Config keys we pass back to `git -c key=` must be simple; anything else makes us fail closed.
// eslint-disable-next-line no-control-regex
const SAFE_CONFIG_KEY = /^filter\.[^\s=\u0000-\u001f]{1,200}\.(?:clean|smudge|process)$/i

export interface GitRunOptions {
  readonly maxOutputBytes?: number
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  /** Exit codes treated as success (default: [0]). */
  readonly okExitCodes?: readonly number[]
  /** Skip enumerating filter drivers (only for commands that never read file contents). */
  readonly skipFilterNeutralization?: boolean
}

export class GitError extends WorkspaceError {
  readonly exitCode: number | null
  readonly stderr: string

  constructor(message: string, exitCode: number | null, stderr: string) {
    super("GIT_FAILED", message)
    this.name = "GitError"
    this.exitCode = exitCode
    this.stderr = stderr
  }
}

function configArgs(entries: readonly string[]): string[] {
  return entries.flatMap((entry) => ["-c", entry])
}

function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ""
  )
}

export class GitClient {
  readonly #timeoutMs: number

  constructor(options: { timeoutMs?: number } = {}) {
    this.#timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS
  }

  /** Runs `git` against `root`, throwing GitError on unexpected exit codes. */
  async run(root: string, args: readonly string[], options: GitRunOptions = {}): Promise<RunResult> {
    const neutralize = options.skipFilterNeutralization ? [] : await this.#filterOverrides(root, options.signal)
    const fullArgs = ["-C", root, "--no-pager", ...configArgs([...BASE_CONFIG, ...neutralize]), ...args]
    const result = await runFixed("git", fullArgs, {
      cwd: root,
      env: buildChildEnv(GIT_ENV),
      timeoutMs: options.timeoutMs ?? this.#timeoutMs,
      ...(options.maxOutputBytes !== undefined ? { maxOutputBytes: options.maxOutputBytes } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    })
    if (result.timedOut) throw new GitError(`git ${args[0] ?? ""} timed out`, result.exitCode, result.stderr)
    const ok = options.okExitCodes ?? [0]
    // A truncated run was killed on purpose; callers inspect `truncated`.
    if (!result.truncated && (result.exitCode === null || !ok.includes(result.exitCode))) {
      const detail = redactText(firstLine(result.stderr)) || `exit code ${String(result.exitCode)}`
      throw new GitError(`git ${args[0] ?? ""} failed: ${detail}`, result.exitCode, redactText(result.stderr))
    }
    return result
  }

  /**
   * Lists configured filter drivers (from every config scope) and returns `-c`
   * overrides that blank them, so status/diff cannot execute them.
   */
  async #filterOverrides(root: string, signal?: AbortSignal): Promise<string[]> {
    const result = await runFixed(
      "git",
      [
        "-C",
        root,
        "--no-pager",
        ...configArgs(BASE_CONFIG),
        "config",
        "--null",
        "--name-only",
        "--get-regexp",
        "^filter\\.",
      ],
      {
        cwd: root,
        env: buildChildEnv(GIT_ENV),
        timeoutMs: this.#timeoutMs,
        maxOutputBytes: 256 * 1024,
        ...(signal ? { signal } : {}),
      },
    )
    // Exit code 1 means "no matching keys".
    if (result.exitCode === 1) return []
    if (result.exitCode !== 0 || result.truncated) {
      throw new GitError(
        "Unable to inspect repository Git configuration; refusing to run.",
        result.exitCode,
        redactText(result.stderr),
      )
    }
    const keys = result.stdout
      .toString("utf8")
      .split("\0")
      .map((key) => key.trim())
      .filter((key) => key.length > 0)
    const overrides: string[] = []
    for (const key of keys) {
      // Only the program-valued keys matter; `filter.<driver>.required` and others are left alone.
      if (!/\.(?:clean|smudge|process)$/i.test(key)) continue
      if (!SAFE_CONFIG_KEY.test(key)) {
        throw new GitError(
          "Repository Git configuration defines a filter driver with an unsupported name; refusing to run Git in it.",
          null,
          "",
        )
      }
      overrides.push(`${key}=`)
    }
    return overrides
  }
}
