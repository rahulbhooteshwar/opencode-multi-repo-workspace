/**
 * Path validation and canonicalization.
 *
 * Rules enforced here:
 * - Input paths are validated before use: non-empty, bounded length, no NUL or
 *   other control characters (which also keeps paths safe to print and to put in
 *   model context).
 * - Paths are canonicalized with `realpath` (symlinks resolved) before any
 *   comparison.
 * - Containment is decided segment by segment with `path.relative`, never with
 *   string prefixes (`/repo-evil` is not inside `/repo`).
 * - Case-insensitive comparison is used on platforms whose default file systems
 *   are case-insensitive (Windows, macOS). Identity checks additionally compare
 *   device and inode numbers, which is independent of spelling.
 */
import { constants as fsConstants } from "node:fs"
import { lstat, realpath, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { WorkspaceError, errnoCode } from "../utils/errors.ts"

export const MAX_PATH_LENGTH = 4096

// C0 controls, DEL and C1 controls. Paths containing these are rejected: they
// enable terminal/prompt injection and are never needed for repositories.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/

export interface PathPlatform {
  readonly caseInsensitive: boolean
  readonly path: path.PlatformPath
}

export function hostPlatform(): PathPlatform {
  return {
    caseInsensitive: process.platform === "win32" || process.platform === "darwin",
    path: process.platform === "win32" ? path.win32 : path.posix,
  }
}

/** Throws INVALID_PATH unless `input` is a plausible path string. */
export function assertSafePathInput(input: unknown, label = "Path"): asserts input is string {
  if (typeof input !== "string") throw new WorkspaceError("INVALID_PATH", `${label} must be a string.`)
  if (input.trim().length === 0) throw new WorkspaceError("INVALID_PATH", `${label} must not be empty.`)
  if (input.length > MAX_PATH_LENGTH)
    throw new WorkspaceError("INVALID_PATH", `${label} is longer than ${MAX_PATH_LENGTH} characters.`)
  if (input.includes("\0")) throw new WorkspaceError("INVALID_PATH", `${label} contains a NUL byte.`)
  if (CONTROL_CHARACTERS.test(input))
    throw new WorkspaceError("INVALID_PATH", `${label} contains control characters, which are not allowed.`)
}

/** True when the string contains characters that are unsafe to display or inject into prompts. */
export function hasControlCharacters(value: string): boolean {
  return CONTROL_CHARACTERS.test(value)
}

/** Expands a leading `~` or `~/` (and `~\` on Windows) to the user's home directory. */
export function expandHome(
  input: string,
  home: string = os.homedir(),
  platform: PathPlatform = hostPlatform(),
): string {
  if (input === "~") return home
  if (input.startsWith("~/") || (platform.path === path.win32 && input.startsWith("~\\")))
    return platform.path.join(home, input.slice(2))
  return input
}

/** The inverse of `expandHome`, for display: paths in the home directory start with `~`. */
export function abbreviateHome(
  p: string,
  home: string = os.homedir(),
  platform: PathPlatform = hostPlatform(),
): string {
  if (home.length === 0 || !isWithin(home, p, platform)) return p
  const relative = platform.path.relative(home, p)
  return relative === "" ? "~" : `~${platform.path.sep}${relative}`
}

/**
 * Resolves a user-supplied path against `base` without touching the file
 * system. The result is absolute and lexically normalized (no `.`/`..`).
 */
export function resolveUserPath(input: string, base: string, platform: PathPlatform = hostPlatform()): string {
  assertSafePathInput(input)
  const expanded = expandHome(input.trim(), undefined, platform)
  return platform.path.resolve(base, expanded)
}

function comparable(p: string, platform: PathPlatform): string {
  // `resolve` normalizes and drops trailing separators (absolute inputs never consult the cwd).
  const normalized = platform.path.isAbsolute(p) ? platform.path.resolve(p) : platform.path.normalize(p)
  return platform.caseInsensitive ? normalized.toLowerCase() : normalized
}

/**
 * Segment-aware containment: true when `child` equals `parent` or lies inside
 * it. Both arguments must be absolute. Never uses string prefixes.
 */
export function isWithin(parent: string, child: string, platform: PathPlatform = hostPlatform()): boolean {
  if (!platform.path.isAbsolute(parent) || !platform.path.isAbsolute(child)) return false
  const relative = platform.path.relative(comparable(parent, platform), comparable(child, platform))
  if (relative === "") return true
  if (platform.path.isAbsolute(relative)) return false // different drive/root on Windows
  const first = relative.split(platform.path.sep)[0]
  return first !== ".."
}

/** Lexical equality of two absolute paths, honoring platform case rules. */
export function samePath(a: string, b: string, platform: PathPlatform = hostPlatform()): boolean {
  return comparable(a, platform) === comparable(b, platform)
}

/** Path of `child` relative to `parent`, using `/` separators (for display and config). */
export function relativePosix(parent: string, child: string, platform: PathPlatform = hostPlatform()): string {
  const relative = platform.path.relative(parent, child)
  return relative.split(platform.path.sep).join("/") || "."
}

export function toPosix(p: string, platform: PathPlatform = hostPlatform()): string {
  return p.split(platform.path.sep).join("/")
}

/** Maps file-system errors to typed, human-readable errors. */
export function mapFsError(error: unknown, target: string): WorkspaceError {
  const code = errnoCode(error)
  switch (code) {
    case "ENOENT":
      return new WorkspaceError("PATH_NOT_FOUND", `Path does not exist: ${target}`, { cause: error })
    case "ENOTDIR":
      return new WorkspaceError("PATH_NOT_DIRECTORY", `A component of the path is not a directory: ${target}`, {
        cause: error,
      })
    case "EACCES":
    case "EPERM":
      return new WorkspaceError("PATH_ACCESS_DENIED", `Permission denied: ${target}`, { cause: error })
    case "ELOOP":
      return new WorkspaceError("SYMLINK_REJECTED", `Too many levels of symbolic links: ${target}`, { cause: error })
    case "ENAMETOOLONG":
      return new WorkspaceError("INVALID_PATH", `Path is too long: ${target}`, { cause: error })
    default:
      return new WorkspaceError("INVALID_PATH", `Cannot access path ${target} (${code ?? "unknown error"})`, {
        cause: error,
      })
  }
}

/** Canonical absolute path with every symlink resolved. Throws typed errors. */
export async function canonicalize(absolutePath: string): Promise<string> {
  try {
    return await realpath(absolutePath)
  } catch (error) {
    throw mapFsError(error, absolutePath)
  }
}

/** Canonicalizes and requires the target to be a directory. */
export async function canonicalDirectory(absolutePath: string): Promise<string> {
  const canonical = await canonicalize(absolutePath)
  let info
  try {
    info = await stat(canonical)
  } catch (error) {
    throw mapFsError(error, absolutePath)
  }
  if (!info.isDirectory()) throw new WorkspaceError("PATH_NOT_DIRECTORY", `Not a directory: ${absolutePath}`)
  return canonical
}

/** File identity (device + inode). Two paths with the same identity are the same object. */
export interface FileIdentity {
  readonly dev: number
  readonly ino: number
}

export async function fileIdentity(p: string): Promise<FileIdentity | undefined> {
  try {
    const info = await stat(p, { bigint: false })
    // Some file systems (and Windows in some cases) report ino 0; identity is then unknown.
    if (info.ino === 0) return undefined
    return { dev: info.dev, ino: info.ino }
  } catch {
    return undefined
  }
}

export function sameIdentity(a: FileIdentity | undefined, b: FileIdentity | undefined): boolean {
  return a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino
}

/** True when `p` itself (not its target) is a symbolic link. */
export async function isSymlink(p: string): Promise<boolean> {
  try {
    return (await lstat(p)).isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Resolves `relativeInside` beneath `root` and guarantees the canonical result
 * stays within the canonical `root` (symlinks are followed, then checked).
 * Rejects absolute inputs and traversal that escapes the boundary.
 */
export async function resolveWithinBoundary(
  root: string,
  relativeInside: string,
  platform: PathPlatform = hostPlatform(),
): Promise<string> {
  assertSafePathInput(relativeInside)
  if (platform.path.isAbsolute(relativeInside) && !isWithin(root, platform.path.normalize(relativeInside), platform)) {
    throw new WorkspaceError("PATH_OUTSIDE_BOUNDARY", `Path is outside the repository: ${relativeInside}`)
  }
  const lexical = platform.path.resolve(root, relativeInside)
  if (!isWithin(root, lexical, platform)) {
    throw new WorkspaceError("PATH_OUTSIDE_BOUNDARY", `Path escapes the repository: ${relativeInside}`)
  }
  const canonical = await canonicalize(lexical)
  if (!isWithin(root, canonical, platform)) {
    throw new WorkspaceError(
      "SYMLINK_REJECTED",
      `Path resolves through a symbolic link to a location outside the repository: ${relativeInside}`,
    )
  }
  return canonical
}

/** `O_NOFOLLOW` where supported (not on Windows). */
export const O_NOFOLLOW: number = (fsConstants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0
/** `O_NONBLOCK` keeps opening a FIFO from blocking forever. */
export const O_NONBLOCK: number = (fsConstants as { O_NONBLOCK?: number }).O_NONBLOCK ?? 0
