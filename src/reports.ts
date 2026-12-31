/**
 * Human-readable reports shared by `/repo` commands and agent tools.
 * Every report hides sensitive file names and never includes file contents
 * other than (non-sensitive) diff hunks the caller explicitly requested.
 */
import { GitError, type GitClient } from "./git/git-client.ts"
import { readDiff, readHeadCommit, readIsShallow, readRemotes, readStatus, type DiffResult } from "./git/repository.ts"
import { formatSummary, type ParsedStatus, type StatusEntry } from "./git/status-parser.ts"
import { NOTICE_WIDTH } from "./notices.ts"
import { abbreviateHome, samePath } from "./security/path-validator.ts"
import { redactText } from "./security/redact.ts"
import type { SensitiveFileMatcher } from "./security/sensitive-files.ts"
import { displayText, displayValue } from "./utils/display.ts"
import { describeError } from "./utils/errors.ts"
import { formatTable } from "./utils/table.ts"
import { findInstructionFiles } from "./workspace/instructions.ts"
import {
  describeAvailability,
  isAvailable,
  type ResolvedRepository,
  type WorkspaceState,
} from "./workspace/registry.ts"

export const MAX_REPORT_CHARS = 96 * 1024
const MAX_FILES_PER_SECTION = 60
const STATUS_CONCURRENCY = 4

export interface ReportDeps {
  readonly git: GitClient
  readonly matcher: SensitiveFileMatcher
  readonly diffMaxBytes: number
  readonly signal?: AbortSignal
}

/** Sanitizes control characters and bounds the size of a report. */
export function clamp(text: string, max = MAX_REPORT_CHARS): string {
  const safe = displayText(text)
  if (safe.length <= max) return safe
  return `${safe.slice(0, max)}\n… output truncated (${safe.length - max} more characters).`
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index] as T)
    }
  })
  await Promise.all(workers)
  return results
}

function branchLabel(status: ParsedStatus): string {
  const { branch } = status
  if (branch.detached) return `(detached at ${branch.oid?.slice(0, 7) ?? "unknown"})`
  const name = displayValue(branch.head ?? "(unknown)")
  return branch.unborn ? `${name} (no commits yet)` : name
}

function trackingLabel(status: ParsedStatus): string | undefined {
  const { branch } = status
  if (!branch.upstream) return undefined
  const parts: string[] = []
  if (branch.ahead) parts.push(`${branch.ahead} ahead`)
  if (branch.behind) parts.push(`${branch.behind} behind`)
  return `${displayValue(branch.upstream)}${parts.length > 0 ? ` (${parts.join(", ")})` : " (up to date)"}`
}

interface SafeStatus {
  readonly status: ParsedStatus & { truncated: boolean }
  readonly visible: readonly StatusEntry[]
  readonly hidden: number
}

function filterEntries(status: ParsedStatus & { truncated: boolean }, matcher: SensitiveFileMatcher): SafeStatus {
  const relevant = status.entries.filter((entry) => entry.kind !== "ignored")
  const visible = relevant.filter(
    (entry) => !matcher.isSensitive(entry.path) && !(entry.originalPath && matcher.isSensitive(entry.originalPath)),
  )
  return { status, visible, hidden: relevant.length - visible.length }
}

function repoHeader(repo: ResolvedRepository): string[] {
  const lines = [repo.name]
  if (repo.description) lines.push(`  Description: ${repo.description}`)
  lines.push(`  Path: ${repo.canonicalPath ?? repo.absolutePath}`)
  if (repo.nestedIn) lines.push(`  Nested inside: ${repo.nestedIn}`)
  return lines
}

function unavailableLines(repo: ResolvedRepository): string[] {
  const lines = [`  Status: ${describeAvailability(repo.availability)}`, `  Configured path: ${repo.configuredPath}`]
  if (repo.availability.detail) lines.push(`  Detail: ${repo.availability.detail}`)
  if (
    repo.availability.status === "missing" ||
    repo.availability.status === "not-root" ||
    repo.availability.status === "path-changed"
  ) {
    lines.push(`  Fix: /repo remove ${repo.name}, then /repo add <new location> --name ${repo.name}`)
  }
  return lines
}

/** `owner/repo` for a remote URL (`git@host:owner/repo.git`, `https://host/owner/repo`), or the URL itself. */
export function shortRemote(url: string): string {
  const match = /^(?:[a-z][a-z0-9+.-]*:\/\/[^/]+\/|[^/:\\]{2,}:)(.+)$/i.exec(url)
  return (match?.[1] ?? url).replace(/^\/+|\/+$/g, "").replace(/\.git$/, "") || url
}

async function gitCells(
  root: string,
  deps: ReportDeps,
): Promise<{ branch: string; changed: boolean; remote?: string }> {
  try {
    const [status, remotes] = await Promise.all([
      readStatus(deps.git, root, deps.signal),
      readRemotes(deps.git, root, deps.signal),
    ])
    const url = (remotes.find((candidate) => candidate.name === "origin") ?? remotes[0])?.fetch
    return {
      branch: branchLabel(status),
      changed: !status.summary.clean,
      ...(url ? { remote: displayValue(shortRemote(url)) } : {}),
    }
  } catch (error) {
    if (error instanceof GitError && /not a git repository/i.test(error.stderr))
      return { branch: "(not a Git repository)", changed: false }
    return { branch: "(Git error, see /repo status)", changed: false }
  }
}

/** One line of the repository overview. */
export interface OverviewRow {
  /** The registered repository; absent for a project root that isn't registered itself. */
  readonly repo: ResolvedRepository | undefined
  readonly name: string
  readonly isRoot: boolean
  readonly branch: string
  readonly changed: boolean
  readonly folder: string
  readonly remote?: string
}

/** The project root first, then every added repository. */
export async function readOverview(
  state: WorkspaceState,
  repositories: readonly ResolvedRepository[],
  deps: ReportDeps,
): Promise<OverviewRow[]> {
  const registeredRoot = repositories.find(
    (repo) => repo.canonicalPath !== undefined && samePath(repo.canonicalPath, state.root),
  )
  const rootRow: OverviewRow = {
    repo: registeredRoot,
    name: registeredRoot?.name ?? state.workspaceName,
    isRoot: true,
    folder: abbreviateHome(state.root),
    ...(await gitCells(state.root, deps)),
  }
  const others = repositories.filter((repo) => repo !== registeredRoot)
  const rows = await mapLimit(others, STATUS_CONCURRENCY, async (repo): Promise<OverviewRow> => ({
    repo,
    name: repo.name,
    isRoot: false,
    folder: abbreviateHome(repo.canonicalPath ?? repo.absolutePath),
    ...(isAvailable(repo)
      ? await gitCells(repo.canonicalPath, deps)
      : { branch: `(${describeAvailability(repo.availability)})`, changed: false }),
  }))
  return [rootRow, ...rows]
}

export function overviewTitle(state: WorkspaceState, rows: readonly OverviewRow[]): string {
  const added = rows.length - 1
  return `Project "${state.workspaceName}" with ${added} added ${added === 1 ? "repository" : "repositories"}`
}

/** The overview as a text table, followed by notes for what doesn't fit a cell. */
export async function listReport(
  state: WorkspaceState,
  repositories: readonly ResolvedRepository[],
  deps: ReportDeps,
): Promise<string> {
  const rows = await readOverview(state, repositories, deps)
  const cells = rows.map((row) => [
    row.isRoot ? `${row.name} (root)` : row.name,
    row.repo && !isAvailable(row.repo) ? "(unavailable)" : `${row.branch}${row.changed ? " *" : ""}`,
    row.folder,
    row.remote ?? "-",
  ])
  const lines = [
    overviewTitle(state, rows),
    "",
    ...formatTable(["Repository", "Branch", "Local folder", "Git remote"], cells, NOTICE_WIDTH),
    "",
  ]
  if (rows.some((row) => row.changed)) lines.push("* uncommitted changes; see /repo status")
  for (const repo of repositories) {
    if (repo.description) lines.push(`${repo.name}: ${repo.description}`)
    if (repo.nestedIn) lines.push(`${repo.name}: nested inside ${repo.nestedIn}`)
    if (!isAvailable(repo)) lines.push(`${repo.name}:`, ...unavailableLines(repo))
  }
  if (repositories.length === 0) lines.push("No repositories registered. Add one with /repo add <path>.")
  return clamp(lines.join("\n").trimEnd())
}

function formatEntry(entry: StatusEntry): string {
  const code = `${entry.index}${entry.worktree}`.replace(/\./g, " ")
  const rename = entry.originalPath ? `${displayValue(entry.originalPath)} -> ` : ""
  return `    ${code} ${rename}${displayValue(entry.path)}${entry.submodule ? " (submodule)" : ""}`
}

function section(title: string, entries: readonly StatusEntry[]): string[] {
  if (entries.length === 0) return []
  const lines = [`  ${title} (${entries.length}):`]
  for (const entry of entries.slice(0, MAX_FILES_PER_SECTION)) lines.push(formatEntry(entry))
  if (entries.length > MAX_FILES_PER_SECTION) lines.push(`    … ${entries.length - MAX_FILES_PER_SECTION} more`)
  return lines
}

export async function statusReport(repo: ResolvedRepository, deps: ReportDeps): Promise<string> {
  const lines = repoHeader(repo)
  if (!isAvailable(repo)) return clamp([...lines, ...unavailableLines(repo)].join("\n"))
  try {
    const safe = filterEntries(await readStatus(deps.git, repo.canonicalPath, deps.signal), deps.matcher)
    const { status } = safe
    lines.push(`  Branch: ${branchLabel(status)}`)
    const tracking = trackingLabel(status)
    if (tracking) lines.push(`  Upstream: ${tracking}`)
    if (status.stash > 0) lines.push(`  Stashes: ${status.stash}`)
    lines.push(`  Git: ${formatSummary(status.summary)}`)
    const staged = safe.visible.filter(
      (entry) => (entry.kind === "changed" || entry.kind === "renamed") && entry.index !== ".",
    )
    const unstaged = safe.visible.filter(
      (entry) => (entry.kind === "changed" || entry.kind === "renamed") && entry.worktree !== ".",
    )
    lines.push(...section("Staged", staged))
    lines.push(...section("Unstaged", unstaged))
    lines.push(
      ...section(
        "Conflicts",
        safe.visible.filter((entry) => entry.kind === "unmerged"),
      ),
    )
    lines.push(
      ...section(
        "Untracked",
        safe.visible.filter((entry) => entry.kind === "untracked"),
      ),
    )
    if (safe.hidden > 0) lines.push(`  ${safe.hidden} sensitive file(s) changed (names hidden)`)
    if (status.truncated) lines.push("  (status output was truncated: too many changes)")
  } catch (error) {
    lines.push(`  Git: error — ${redactText(describeError(error))}`)
  }
  return lines.join("\n")
}

function diffSection(title: string, diff: DiffResult, includePatch: boolean): string[] {
  const lines = [`${title}: ${diff.files.length} file(s), +${diff.insertions} -${diff.deletions}`]
  for (const file of diff.files.slice(0, MAX_FILES_PER_SECTION)) {
    const counts = file.added === undefined ? "binary" : `+${file.added} -${file.deleted ?? 0}`
    lines.push(
      `  ${file.originalPath ? `${displayValue(file.originalPath)} -> ` : ""}${displayValue(file.path)} (${counts})`,
    )
  }
  if (diff.files.length > MAX_FILES_PER_SECTION) lines.push(`  … ${diff.files.length - MAX_FILES_PER_SECTION} more`)
  if (diff.hiddenSensitiveFiles > 0)
    lines.push(`  ${diff.hiddenSensitiveFiles} sensitive file(s) excluded (names and contents hidden)`)
  if (includePatch && diff.patch.length > 0) {
    lines.push("", "```diff", diff.patch.trimEnd(), "```")
    if (diff.patchTruncated) lines.push(`(patch truncated at the configured size limit)`)
    if (diff.patchOmittedFiles > 0) lines.push(`(patch omitted for ${diff.patchOmittedFiles} more file(s))`)
  }
  return lines
}

export interface DiffReportOptions {
  readonly staged?: boolean | undefined
  readonly statOnly?: boolean | undefined
  readonly paths?: readonly string[] | undefined
}

export async function diffReport(
  repo: ResolvedRepository,
  deps: ReportDeps,
  options: DiffReportOptions = {},
): Promise<string> {
  const lines = repoHeader(repo)
  if (!isAvailable(repo)) return [...lines, ...unavailableLines(repo)].join("\n")
  const includePatch = !options.statOnly
  const modes = options.staged === true ? [true] : options.staged === false ? [false] : [true, false]
  try {
    lines.push("")
    for (const staged of modes) {
      const diff = await readDiff(deps.git, repo.canonicalPath, {
        staged,
        matcher: deps.matcher,
        maxBytes: deps.diffMaxBytes,
        includePatch,
        ...(options.paths ? { paths: options.paths } : {}),
        ...(deps.signal ? { signal: deps.signal } : {}),
      })
      lines.push(...diffSection(staged ? "Staged changes" : "Unstaged changes", diff, includePatch), "")
    }
    if (!options.paths) {
      const safe = filterEntries(await readStatus(deps.git, repo.canonicalPath, deps.signal), deps.matcher)
      const untracked = safe.visible.filter((entry) => entry.kind === "untracked")
      if (untracked.length > 0) {
        lines.push(`Untracked files (${untracked.length}, contents not shown):`)
        for (const entry of untracked.slice(0, MAX_FILES_PER_SECTION)) lines.push(`  ${displayValue(entry.path)}`)
        if (untracked.length > MAX_FILES_PER_SECTION) lines.push(`  … ${untracked.length - MAX_FILES_PER_SECTION} more`)
      }
    }
  } catch (error) {
    lines.push(`Git: error — ${redactText(describeError(error))}`)
  }
  return clamp(lines.join("\n").trimEnd())
}

export async function infoReport(state: WorkspaceState, repo: ResolvedRepository, deps: ReportDeps): Promise<string> {
  const lines = [`Repository: ${repo.name}`]
  if (repo.description) lines.push(`Description: ${repo.description}`)
  lines.push(`Path: ${repo.canonicalPath ?? repo.absolutePath}`)
  lines.push(`Configured path: ${repo.configuredPath}`)
  lines.push(
    `Workspace: ${state.workspaceName} (${repo.external ? "outside" : "inside"} the workspace root ${state.root})`,
  )
  if (repo.nestedIn) lines.push(`Nested inside: ${repo.nestedIn}`)
  if (!isAvailable(repo)) {
    lines.push(`Status: ${describeAvailability(repo.availability)}`)
    if (repo.availability.detail) lines.push(`Detail: ${repo.availability.detail}`)
    return lines.join("\n")
  }
  try {
    const [status, head, remotes, shallow, instructions] = await Promise.all([
      readStatus(deps.git, repo.canonicalPath, deps.signal),
      readHeadCommit(deps.git, repo.canonicalPath, deps.signal),
      readRemotes(deps.git, repo.canonicalPath, deps.signal),
      readIsShallow(deps.git, repo.canonicalPath, deps.signal),
      findInstructionFiles(repo.canonicalPath),
    ])
    lines.push(`Branch: ${branchLabel(status)}`)
    const tracking = trackingLabel(status)
    lines.push(`Upstream: ${tracking ?? "none"}`)
    lines.push(
      head
        ? `HEAD: ${head.shortHash} ${displayValue(head.subject)} (${displayValue(head.author)}, ${displayValue(head.date)})`
        : "HEAD: no commits yet",
    )
    lines.push(`Working tree: ${formatSummary(status.summary)}`)
    if (status.stash > 0) lines.push(`Stashes: ${status.stash}`)
    if (shallow) lines.push("Shallow clone: yes")
    if (remotes.length === 0) lines.push("Remotes: none")
    else {
      lines.push("Remotes:")
      for (const remote of remotes) {
        lines.push(
          `  ${displayValue(remote.name)}: ${displayValue(remote.fetch ?? "?")}${remote.push && remote.push !== remote.fetch ? ` (push: ${displayValue(remote.push)})` : ""}`,
        )
      }
    }
    if (instructions.length > 0) {
      lines.push(
        `Instruction files: ${instructions.map((file) => (file.kind === "symlink" ? `${file.name} (symlink, not read)` : file.name)).join(", ")}`,
      )
    }
  } catch (error) {
    lines.push(`Git: error — ${redactText(describeError(error))}`)
  }
  return lines.join("\n")
}
