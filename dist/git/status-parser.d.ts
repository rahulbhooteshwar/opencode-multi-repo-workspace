/**
 * Parser for `git status --porcelain=v2 --branch -z [--show-stash]` output.
 * Pure function, no I/O. Paths are returned verbatim (porcelain -z output is
 * never quoted), so names containing spaces, quotes or shell metacharacters
 * are handled exactly.
 */
export type EntryKind = "changed" | "renamed" | "unmerged" | "untracked" | "ignored";
export interface StatusEntry {
    readonly kind: EntryKind;
    /** Index (staged) status letter, `.` when unchanged. */
    readonly index: string;
    /** Work-tree (unstaged) status letter, `.` when unchanged. */
    readonly worktree: string;
    readonly path: string;
    readonly originalPath?: string;
    readonly submodule: boolean;
}
export interface BranchInfo {
    readonly oid: string | undefined;
    readonly head: string | undefined;
    readonly upstream: string | undefined;
    readonly ahead: number | undefined;
    readonly behind: number | undefined;
    readonly detached: boolean;
    readonly unborn: boolean;
}
export interface StatusSummary {
    readonly staged: number;
    readonly modified: number;
    readonly deleted: number;
    readonly untracked: number;
    readonly conflicted: number;
    readonly renamed: number;
    readonly added: number;
    readonly clean: boolean;
}
export interface ParsedStatus {
    readonly branch: BranchInfo;
    readonly entries: readonly StatusEntry[];
    readonly stash: number;
    readonly summary: StatusSummary;
}
export declare function parsePorcelainV2(output: string): ParsedStatus;
export declare function summarize(entries: readonly StatusEntry[]): StatusSummary;
/** Human summary such as `clean` or `2 staged, 3 modified, 1 untracked`. */
export declare function formatSummary(summary: StatusSummary): string;
export interface NumstatEntry {
    readonly path: string;
    readonly originalPath?: string;
    /** `undefined` for binary files. */
    readonly added: number | undefined;
    readonly deleted: number | undefined;
}
/** Parses `git diff --numstat -z`. Renames appear as `a\td\t\0old\0new\0`. */
export declare function parseNumstat(output: string): NumstatEntry[];
