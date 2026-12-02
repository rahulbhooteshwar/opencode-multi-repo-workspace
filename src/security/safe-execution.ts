/**
 * The only place in the plugin that starts processes.
 *
 * - Executables come from a fixed allowlist (`git` only).
 * - Arguments are passed as an array to `spawn` with `shell: false`; nothing is
 *   ever concatenated into a command string, so shell metacharacters in paths
 *   or names are inert.
 * - The environment is rebuilt from an allowlist; inherited `GIT_*` variables
 *   that could redirect Git to another repository are dropped.
 * - Every run has a timeout and a cap on captured output; the process is killed
 *   when either is exceeded.
 */
import { spawn } from "node:child_process"

import { WorkspaceError } from "../utils/errors.ts"

export const ALLOWED_EXECUTABLES: ReadonlySet<string> = new Set(["git"])

export const DEFAULT_TIMEOUT_MS = 10_000
export const DEFAULT_MAX_OUTPUT_BYTES = 4 * 1024 * 1024
const MAX_STDERR_BYTES = 16 * 1024
const MAX_ARGUMENTS = 512
const MAX_ARGUMENT_LENGTH = 8192

/** Environment variables passed through to child processes. Everything else is dropped. */
const PASSTHROUGH_ENV = [
  "PATH",
  "Path",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "SYSTEMROOT",
  "SystemRoot",
  "WINDIR",
  "TEMP",
  "TMP",
  "TMPDIR",
  "XDG_CONFIG_HOME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
] as const

export interface RunOptions {
  readonly cwd: string
  readonly timeoutMs?: number
  readonly maxOutputBytes?: number
  readonly env?: Readonly<Record<string, string>>
  readonly signal?: AbortSignal
}

export interface RunResult {
  readonly exitCode: number | null
  readonly signal: NodeJS.Signals | null
  readonly stdout: Buffer
  readonly stderr: string
  readonly truncated: boolean
  readonly timedOut: boolean
}

export function buildChildEnv(
  extra: Readonly<Record<string, string>> = {},
  source: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const key of PASSTHROUGH_ENV) {
    const value = source[key]
    if (typeof value === "string") env[key] = value
  }
  for (const [key, value] of Object.entries(extra)) env[key] = value
  return env
}

function validateArguments(args: readonly unknown[]): asserts args is readonly string[] {
  if (args.length > MAX_ARGUMENTS) throw new WorkspaceError("EXECUTION_REJECTED", "Too many process arguments.")
  for (const arg of args) {
    if (typeof arg !== "string") throw new WorkspaceError("EXECUTION_REJECTED", "Process arguments must be strings.")
    if (arg.includes("\0")) throw new WorkspaceError("EXECUTION_REJECTED", "Process argument contains a NUL byte.")
    if (arg.length > MAX_ARGUMENT_LENGTH) throw new WorkspaceError("EXECUTION_REJECTED", "Process argument too long.")
  }
}

/**
 * Runs an allowlisted executable with an explicit argument vector.
 * Resolves with the result for any exit status; rejects only when the process
 * cannot be started or the request itself is invalid.
 */
export function runFixed(executable: string, args: readonly string[], options: RunOptions): Promise<RunResult> {
  if (!ALLOWED_EXECUTABLES.has(executable)) {
    return Promise.reject(new WorkspaceError("EXECUTION_REJECTED", `Executable is not allowed: ${executable}`))
  }
  try {
    validateArguments(args)
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)))
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES

  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(executable, [...args], {
      cwd: options.cwd,
      env: options.env ?? buildChildEnv(),
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    })

    const stdoutChunks: Buffer[] = []
    let stdoutBytes = 0
    let stderr = ""
    let truncated = false
    let timedOut = false
    let settled = false

    const kill = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL")
    }
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, timeoutMs)
    timer.unref()

    const onAbort = () => {
      kill()
    }
    options.signal?.addEventListener("abort", onAbort, { once: true })

    child.stdout.on("data", (chunk: Buffer) => {
      if (truncated) return
      const remaining = maxOutputBytes - stdoutBytes
      if (chunk.length > remaining) {
        stdoutChunks.push(chunk.subarray(0, Math.max(0, remaining)))
        stdoutBytes = maxOutputBytes
        truncated = true
        kill()
        return
      }
      stdoutChunks.push(chunk)
      stdoutBytes += chunk.length
    })
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_STDERR_BYTES) stderr += chunk.toString("utf8").slice(0, MAX_STDERR_BYTES - stderr.length)
    })

    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener("abort", onAbort)
      fn()
    }

    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(() => {
        if (error.code === "ENOENT") {
          reject(new WorkspaceError("GIT_UNAVAILABLE", `${executable} executable not found on PATH.`, { cause: error }))
        } else {
          reject(new WorkspaceError("EXECUTION_REJECTED", `Failed to start ${executable}: ${error.message}`))
        }
      })
    })
    child.on("close", (exitCode, signal) => {
      finish(() => {
        resolve({ exitCode, signal, stdout: Buffer.concat(stdoutChunks), stderr, truncated, timedOut })
      })
    })
  })
}
