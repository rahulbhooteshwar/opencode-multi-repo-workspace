/**
 * Parser for `git status --porcelain=v2 --branch -z [--show-stash]` output.
 * Pure function, no I/O. Paths are returned verbatim (porcelain -z output is
 * never quoted), so names containing spaces, quotes or shell metacharacters
 * are handled exactly.
 */

export type EntryKind = "changed" | "renamed" | "unmerged" | "untracked" | "ignored"

export interface StatusEntry {
  readonly kind: EntryKind
  /** Index (staged) status letter, `.` when unchanged. */
  readonly index: string
  /** Work-tree (unstaged) status letter, `.` when unchanged. */
  readonly worktree: string
  readonly path: string
  readonly originalPath?: string
  readonly submodule: boolean
}

export interface BranchInfo {
  readonly oid: string | undefined
  readonly head: string | undefined
  readonly upstream: string | undefined
  readonly ahead: number | undefined
  readonly behind: number | undefined
  readonly detached: boolean
  readonly unborn: boolean
}

export interface StatusSummary {
  readonly staged: number
  readonly modified: number
  readonly deleted: number
  readonly untracked: number
  readonly conflicted: number
  readonly renamed: number
  readonly added: number
  readonly clean: boolean
}

export interface ParsedStatus {
  readonly branch: BranchInfo
  readonly entries: readonly StatusEntry[]
  readonly stash: number
  readonly summary: StatusSummary
}

/** Splits `text` on the first `count` spaces, returning `count + 1` parts. */
function splitFields(text: string, count: number): string[] | undefined {
  const parts: string[] = []
  let rest = text
  for (let i = 0; i < count; i++) {
    const space = rest.indexOf(" ")
    if (space === -1) return undefined
    parts.push(rest.slice(0, space))
    rest = rest.slice(space + 1)
  }
  parts.push(rest)
  return parts
}

export function parsePorcelainV2(output: string): ParsedStatus {
  const records = output.split("\0")
  let oid: string | undefined
  let head: string | undefined
  let upstream: string | undefined
  let ahead: number | undefined
  let behind: number | undefined
  let stash = 0
  const entries: StatusEntry[] = []

  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (record === undefined || record.length === 0) continue
    const type = record[0]
    switch (type) {
      case "#": {
        const header = record.slice(2)
        const [key, ...valueParts] = header.split(" ")
        const value = valueParts.join(" ")
        if (key === "branch.oid") oid = value
        else if (key === "branch.head") head = value
        else if (key === "branch.upstream") upstream = value
        else if (key === "branch.ab") {
          const match = /^\+(\d+) -(\d+)$/.exec(value)
          if (match) {
            ahead = Number(match[1])
            behind = Number(match[2])
          }
        } else if (key === "stash") {
          const count = Number(value)
          if (Number.isSafeInteger(count) && count >= 0) stash = count
        }
        break
      }
      case "1": {
        // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
        const fields = splitFields(record, 8)
        if (!fields) break
        const xy = fields[1] ?? ".."
        entries.push({
          kind: "changed",
          index: xy[0] ?? ".",
          worktree: xy[1] ?? ".",
          path: fields[8] ?? "",
          submodule: (fields[2] ?? "N").startsWith("S"),
        })
        break
      }
      case "2": {
        // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
        const fields = splitFields(record, 9)
        if (!fields) break
        const xy = fields[1] ?? ".."
        const originalPath = records[i + 1]
        i++
        entries.push({
          kind: "renamed",
          index: xy[0] ?? ".",
          worktree: xy[1] ?? ".",
          path: fields[9] ?? "",
          ...(originalPath !== undefined ? { originalPath } : {}),
          submodule: (fields[2] ?? "N").startsWith("S"),
        })
        break
      }
      case "u": {
        // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
        const fields = splitFields(record, 10)
        if (!fields) break
        const xy = fields[1] ?? "UU"
        entries.push({
          kind: "unmerged",
          index: xy[0] ?? "U",
          worktree: xy[1] ?? "U",
          path: fields[10] ?? "",
          submodule: (fields[2] ?? "N").startsWith("S"),
        })
        break
      }
      case "?":
        entries.push({ kind: "untracked", index: "?", worktree: "?", path: record.slice(2), submodule: false })
        break
      case "!":
        entries.push({ kind: "ignored", index: "!", worktree: "!", path: record.slice(2), submodule: false })
        break
      default:
        // Unknown record types are ignored for forward compatibility.
        break
    }
  }

  const branch: BranchInfo = {
    oid: oid === "(initial)" ? undefined : oid,
    head: head === "(detached)" ? undefined : head,
    upstream,
    ahead,
    behind,
    detached: head === "(detached)",
    unborn: oid === "(initial)",
  }
  return { branch, entries, stash, summary: summarize(entries) }
}

export function summarize(entries: readonly StatusEntry[]): StatusSummary {
  let staged = 0
  let modified = 0
  let deleted = 0
  let untracked = 0
  let conflicted = 0
  let renamed = 0
  let added = 0
  for (const entry of entries) {
    switch (entry.kind) {
      case "untracked":
        untracked++
        break
      case "ignored":
        break
      case "unmerged":
        conflicted++
        break
      case "changed":
      case "renamed":
        if (entry.index !== ".") staged++
        if (entry.kind === "renamed") renamed++
        if (entry.index === "A") added++
        if (entry.worktree === "M" || entry.worktree === "T") modified++
        if (entry.worktree === "D") deleted++
        break
    }
  }
  const clean = staged + modified + deleted + untracked + conflicted === 0
  return { staged, modified, deleted, untracked, conflicted, renamed, added, clean }
}

/** Human summary such as `clean` or `2 staged, 3 modified, 1 untracked`. */
export function formatSummary(summary: StatusSummary): string {
  if (summary.clean) return "clean"
  const parts: string[] = []
  if (summary.staged) parts.push(`${summary.staged} staged`)
  if (summary.modified) parts.push(`${summary.modified} modified`)
  if (summary.deleted) parts.push(`${summary.deleted} deleted`)
  if (summary.untracked) parts.push(`${summary.untracked} untracked`)
  if (summary.conflicted) parts.push(`${summary.conflicted} conflicted`)
  return parts.join(", ")
}

export interface NumstatEntry {
  readonly path: string
  readonly originalPath?: string
  /** `undefined` for binary files. */
  readonly added: number | undefined
  readonly deleted: number | undefined
}

/** Parses `git diff --numstat -z`. Renames appear as `a\td\t\0old\0new\0`. */
export function parseNumstat(output: string): NumstatEntry[] {
  const records = output.split("\0")
  const entries: NumstatEntry[] = []
  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    if (record === undefined || record.length === 0) continue
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(record)
    if (!match) continue
    const added = match[1] === "-" ? undefined : Number(match[1])
    const deleted = match[2] === "-" ? undefined : Number(match[2])
    const inlinePath = match[3] ?? ""
    if (inlinePath.length > 0) {
      entries.push({ path: inlinePath, added, deleted })
    } else {
      const originalPath = records[i + 1] ?? ""
      const path = records[i + 2] ?? ""
      i += 2
      entries.push({ path, originalPath, added, deleted })
    }
  }
  return entries
}
