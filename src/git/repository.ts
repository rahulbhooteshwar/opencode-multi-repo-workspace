/**
 * Read-only repository operations built on the hardened GitClient.
 * No function here commits, checks out, resets, fetches, pushes, or writes.
 */
import { canonicalize, isWithin, samePath } from "../security/path-validator.ts"
import { redactUrlCredentials } from "../security/redact.ts"
import type { SensitiveFileMatcher } from "../security/sensitive-files.ts"
import { WorkspaceError } from "../utils/errors.ts"
import { GitError, type GitClient } from "./git-client.ts"
import { parseNumstat, parsePorcelainV2, type NumstatEntry, type ParsedStatus } from "./status-parser.ts"

const STATUS_MAX_BYTES = 8 * 1024 * 1024
export const DEFAULT_DIFF_MAX_BYTES = 48 * 1024
const MAX_PATCH_FILES = 150

export interface RepositoryRoot {
  /** Canonical work-tree root. */
  readonly root: string
}

function gitFailureToWorkspaceError(error: unknown, directory: string): never {
  if (error instanceof GitError) {
    const stderr = error.stderr.toLowerCase()
    if (stderr.includes("not a git repository")) {
      throw new WorkspaceError("NOT_A_GIT_REPOSITORY", `Not a Git working tree: ${directory}`)
    }
    if (stderr.includes("dubious ownership")) {
      throw new WorkspaceError(
        "GIT_FAILED",
        `Git refused to open ${directory} because it is owned by another user (safe.directory protection). ` +
          "The plugin does not override this protection; review the repository and configure safe.directory yourself if you trust it.",
      )
    }
  }
  throw error
}

/**
 * Determines the Git work-tree root for `canonicalDirectory`.
 * Throws NOT_A_GIT_REPOSITORY, BARE_REPOSITORY, or NOT_REPOSITORY_ROOT (the
 * directory is inside a repository but is not its root; the parent repository
 * is never silently substituted).
 */
export async function detectRepositoryRoot(git: GitClient, canonicalDirectory: string): Promise<RepositoryRoot> {
  let output: string
  try {
    const result = await git.run(
      canonicalDirectory,
      ["rev-parse", "--is-bare-repository", "--is-inside-git-dir", "--is-inside-work-tree"],
      { skipFilterNeutralization: true, maxOutputBytes: 4096 },
    )
    output = result.stdout.toString("utf8")
  } catch (error) {
    gitFailureToWorkspaceError(error, canonicalDirectory)
  }
  const [bare, insideGitDir, insideWorkTree] = output.trim().split(/\r?\n/)
  if (bare === "true")
    throw new WorkspaceError("BARE_REPOSITORY", `Bare repositories are not supported: ${canonicalDirectory}`)
  if (insideGitDir === "true")
    throw new WorkspaceError("NOT_A_GIT_REPOSITORY", `Path is inside a .git directory: ${canonicalDirectory}`)
  if (insideWorkTree !== "true")
    throw new WorkspaceError("NOT_A_GIT_REPOSITORY", `Not a Git working tree: ${canonicalDirectory}`)

  const top = await git.run(canonicalDirectory, ["rev-parse", "--show-toplevel"], {
    skipFilterNeutralization: true,
    maxOutputBytes: 8192,
  })
  const reported = top.stdout.toString("utf8").replace(/\r?\n$/, "")
  if (reported.length === 0)
    throw new WorkspaceError("NOT_A_GIT_REPOSITORY", `Not a Git working tree: ${canonicalDirectory}`)
  const root = await canonicalize(reported)
  if (!samePath(root, canonicalDirectory)) {
    const relation = isWithin(root, canonicalDirectory) ? "inside" : "related to"
    throw new WorkspaceError(
      "NOT_REPOSITORY_ROOT",
      `${canonicalDirectory} is ${relation} the Git repository rooted at ${root}, but is not a repository root itself. ` +
        `Refusing to register the parent repository implicitly; run \`/repo add ${root}\` if that is what you want.`,
    )
  }
  return { root }
}

export async function readStatus(
  git: GitClient,
  root: string,
  signal?: AbortSignal,
): Promise<ParsedStatus & { truncated: boolean }> {
  const result = await git.run(
    root,
    [
      "status",
      "--porcelain=v2",
      "--branch",
      "--show-stash",
      "-z",
      "--untracked-files=normal",
      "--ignore-submodules=dirty",
    ],
    { maxOutputBytes: STATUS_MAX_BYTES, ...(signal ? { signal } : {}) },
  )
  return { ...parsePorcelainV2(result.stdout.toString("utf8")), truncated: result.truncated }
}

export interface DiffFileStat {
  readonly path: string
  readonly originalPath?: string
  readonly added: number | undefined
  readonly deleted: number | undefined
}

export interface DiffResult {
  readonly staged: boolean
  readonly files: readonly DiffFileStat[]
  readonly hiddenSensitiveFiles: number
  readonly insertions: number
  readonly deletions: number
  readonly patch: string
  readonly patchTruncated: boolean
  readonly patchOmittedFiles: number
}

export interface DiffOptions {
  readonly staged: boolean
  readonly matcher: SensitiveFileMatcher
  readonly maxBytes?: number
  readonly includePatch?: boolean
  /** Repository-relative paths to restrict the diff to (already validated by the caller). */
  readonly paths?: readonly string[]
  readonly signal?: AbortSignal
}

const DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color", "--submodule=short"] as const

export async function readDiff(git: GitClient, root: string, options: DiffOptions): Promise<DiffResult> {
  const base = ["diff", ...DIFF_FLAGS, ...(options.staged ? ["--cached"] : [])]
  const pathspec = options.paths && options.paths.length > 0 ? ["--", ...options.paths] : []
  const numstat = await git.run(root, [...base, "--numstat", "-z", ...pathspec], {
    maxOutputBytes: STATUS_MAX_BYTES,
    ...(options.signal ? { signal: options.signal } : {}),
  })
  const all: NumstatEntry[] = parseNumstat(numstat.stdout.toString("utf8"))
  const visible = all.filter(
    (entry) =>
      !options.matcher.isSensitive(entry.path) &&
      (entry.originalPath === undefined || !options.matcher.isSensitive(entry.originalPath)),
  )
  const hiddenSensitiveFiles = all.length - visible.length
  const insertions = visible.reduce((sum, entry) => sum + (entry.added ?? 0), 0)
  const deletions = visible.reduce((sum, entry) => sum + (entry.deleted ?? 0), 0)

  let patch = ""
  let patchTruncated = false
  let patchOmittedFiles = 0
  if ((options.includePatch ?? true) && visible.length > 0) {
    const maxBytes = options.maxBytes ?? DEFAULT_DIFF_MAX_BYTES
    const patchFiles = visible.slice(0, MAX_PATCH_FILES)
    patchOmittedFiles = visible.length - patchFiles.length
    // Literal pathspecs (GIT_LITERAL_PATHSPECS=1) for exactly the non-sensitive files.
    const files = patchFiles.flatMap((entry) =>
      entry.originalPath !== undefined ? [entry.originalPath, entry.path] : [entry.path],
    )
    const result = await git.run(root, [...base, "--patch", "--", ...files], {
      maxOutputBytes: maxBytes,
      ...(options.signal ? { signal: options.signal } : {}),
    })
    patch = result.stdout.toString("utf8")
    patchTruncated = result.truncated
  }

  return {
    staged: options.staged,
    files: visible,
    hiddenSensitiveFiles,
    insertions,
    deletions,
    patch,
    patchTruncated,
    patchOmittedFiles,
  }
}

export interface RemoteInfo {
  readonly name: string
  readonly fetch: string | undefined
  readonly push: string | undefined
}

export async function readRemotes(git: GitClient, root: string, signal?: AbortSignal): Promise<RemoteInfo[]> {
  const result = await git.run(root, ["remote", "-v"], {
    skipFilterNeutralization: true,
    maxOutputBytes: 256 * 1024,
    ...(signal ? { signal } : {}),
  })
  const remotes = new Map<string, { fetch?: string; push?: string }>()
  for (const line of result.stdout.toString("utf8").split(/\r?\n/)) {
    const match = /^(\S+)\t(.+) \((fetch|push)\)$/.exec(line)
    if (!match) continue
    const [, name = "", url = "", kind] = match
    const entry = remotes.get(name) ?? {}
    if (kind === "fetch") entry.fetch = redactUrlCredentials(url)
    else entry.push = redactUrlCredentials(url)
    remotes.set(name, entry)
  }
  return [...remotes.entries()].map(([name, urls]) => ({ name, fetch: urls.fetch, push: urls.push }))
}

export interface CommitInfo {
  readonly hash: string
  readonly shortHash: string
  readonly subject: string
  readonly author: string
  readonly date: string
}

export async function readHeadCommit(
  git: GitClient,
  root: string,
  signal?: AbortSignal,
): Promise<CommitInfo | undefined> {
  const result = await git.run(
    root,
    ["log", "-1", "--no-show-signature", "--no-color", "--format=%H%x00%h%x00%s%x00%an%x00%cI", "--"],
    { skipFilterNeutralization: true, maxOutputBytes: 64 * 1024, okExitCodes: [0, 128], ...(signal ? { signal } : {}) },
  )
  if (result.exitCode !== 0) return undefined // unborn branch
  const [hash, shortHash, subject, author, date] = result.stdout.toString("utf8").replace(/\n$/, "").split("\0")
  if (!hash) return undefined
  return {
    hash,
    shortHash: shortHash ?? hash.slice(0, 7),
    subject: subject ?? "",
    author: author ?? "",
    date: date ?? "",
  }
}

export async function readIsShallow(git: GitClient, root: string, signal?: AbortSignal): Promise<boolean> {
  const result = await git.run(root, ["rev-parse", "--is-shallow-repository"], {
    skipFilterNeutralization: true,
    maxOutputBytes: 1024,
    ...(signal ? { signal } : {}),
  })
  return result.stdout.toString("utf8").trim() === "true"
}
