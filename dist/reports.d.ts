/**
 * Human-readable reports shared by `/repo` commands and agent tools.
 * Every report hides sensitive file names and never includes file contents
 * other than (non-sensitive) diff hunks the caller explicitly requested.
 */
import { type GitClient } from "./git/git-client.ts";
import type { SensitiveFileMatcher } from "./security/sensitive-files.ts";
import { type ResolvedRepository, type WorkspaceState } from "./workspace/registry.ts";
export declare const MAX_REPORT_CHARS: number;
export interface ReportDeps {
    readonly git: GitClient;
    readonly matcher: SensitiveFileMatcher;
    readonly diffMaxBytes: number;
    readonly signal?: AbortSignal;
}
/** Sanitizes control characters and bounds the size of a report. */
export declare function clamp(text: string, max?: number): string;
/** `owner/repo` for a remote URL (`git@host:owner/repo.git`, `https://host/owner/repo`), or the URL itself. */
export declare function shortRemote(url: string): string;
/** One line of the repository overview. */
export interface OverviewRow {
    /** The registered repository; absent for a project root that isn't registered itself. */
    readonly repo: ResolvedRepository | undefined;
    readonly name: string;
    readonly isRoot: boolean;
    readonly branch: string;
    readonly changed: boolean;
    readonly folder: string;
    readonly remote?: string;
}
/** The project root first, then every added repository. */
export declare function readOverview(state: WorkspaceState, repositories: readonly ResolvedRepository[], deps: ReportDeps): Promise<OverviewRow[]>;
export declare function overviewTitle(state: WorkspaceState, rows: readonly OverviewRow[]): string;
/** The overview as a text table, followed by notes for what doesn't fit a cell. */
export declare function listReport(state: WorkspaceState, repositories: readonly ResolvedRepository[], deps: ReportDeps): Promise<string>;
export declare function statusReport(repo: ResolvedRepository, deps: ReportDeps): Promise<string>;
export interface DiffReportOptions {
    readonly staged?: boolean | undefined;
    readonly statOnly?: boolean | undefined;
    readonly paths?: readonly string[] | undefined;
}
export declare function diffReport(repo: ResolvedRepository, deps: ReportDeps, options?: DiffReportOptions): Promise<string>;
export declare function infoReport(state: WorkspaceState, repo: ResolvedRepository, deps: ReportDeps): Promise<string>;
