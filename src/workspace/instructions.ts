/**
 * Repository instruction files (AGENTS.md, CLAUDE.md).
 *
 * These are project context written by repository authors. They are never
 * interpreted as plugin configuration or security policy, are only read on
 * demand (through a permission-checked tool), and are read defensively:
 * - only fixed file names at the repository root;
 * - symbolic links are not followed (O_NOFOLLOW + lstat), so an instruction
 *   file cannot point outside the repository boundary;
 * - the opened file must be the same regular file that was inspected (dev/ino),
 *   which narrows time-of-check/time-of-use races;
 * - content is size-capped.
 */
import { constants as fsConstants } from "node:fs"
import { lstat, open } from "node:fs/promises"
import path from "node:path"

import { O_NOFOLLOW, O_NONBLOCK, isWithin } from "../security/path-validator.ts"
import { WorkspaceError, errnoCode } from "../utils/errors.ts"

export const INSTRUCTION_FILES: readonly string[] = Object.freeze(["AGENTS.md", "CLAUDE.md"])
export const MAX_INSTRUCTION_BYTES = 32 * 1024

export interface InstructionFileInfo {
  readonly name: string
  readonly path: string
  /** `symlink` files are reported but never read. */
  readonly kind: "file" | "symlink"
}

export async function findInstructionFiles(root: string): Promise<InstructionFileInfo[]> {
  const found: InstructionFileInfo[] = []
  for (const name of INSTRUCTION_FILES) {
    const full = path.join(root, name)
    try {
      const info = await lstat(full)
      if (info.isSymbolicLink()) found.push({ name, path: full, kind: "symlink" })
      else if (info.isFile()) found.push({ name, path: full, kind: "file" })
    } catch {
      // Absent or unreadable: not listed.
    }
  }
  return found
}

export interface InstructionContent {
  readonly name: string
  readonly path: string
  readonly content: string
  readonly truncated: boolean
}

export async function readInstructionFile(root: string, name: string): Promise<InstructionContent> {
  if (!INSTRUCTION_FILES.includes(name)) throw new WorkspaceError("INVALID_PATH", `Not an instruction file: ${name}`)
  const full = path.join(root, name)
  if (!isWithin(root, full))
    throw new WorkspaceError("PATH_OUTSIDE_BOUNDARY", `Instruction file escapes the repository.`)
  let before
  try {
    before = await lstat(full)
  } catch (error) {
    if (errnoCode(error) === "ENOENT")
      throw new WorkspaceError("PATH_NOT_FOUND", `${name} does not exist in this repository.`)
    throw new WorkspaceError("PATH_ACCESS_DENIED", `Cannot inspect ${name}.`)
  }
  if (before.isSymbolicLink())
    throw new WorkspaceError(
      "SYMLINK_REJECTED",
      `${name} is a symbolic link; the plugin does not follow links out of a repository.`,
    )
  if (!before.isFile()) throw new WorkspaceError("INVALID_PATH", `${name} is not a regular file.`)

  let handle
  try {
    handle = await open(full, fsConstants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  } catch (error) {
    if (errnoCode(error) === "ELOOP") throw new WorkspaceError("SYMLINK_REJECTED", `${name} is a symbolic link.`)
    throw new WorkspaceError("PATH_ACCESS_DENIED", `Cannot open ${name}.`)
  }
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino)
      throw new WorkspaceError("SYMLINK_REJECTED", `${name} changed while it was being opened.`)
    const buffer = Buffer.alloc(MAX_INSTRUCTION_BYTES + 1)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    const truncated = bytesRead > MAX_INSTRUCTION_BYTES
    return {
      name,
      path: full,
      content: buffer.subarray(0, Math.min(bytesRead, MAX_INSTRUCTION_BYTES)).toString("utf8"),
      truncated,
    }
  } finally {
    await handle.close()
  }
}
