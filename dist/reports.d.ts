/**
 * Human-readable reports shared by `/repo` commands and agent tools.
 * Every report hides sensitive file names and never includes file contents
 * other than (non-sensitive) diff hunks the caller explicitly requested.
 */
import type { GitClient } from "./git/git-client.ts";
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
export declare function untrustedReport(state: WorkspaceState): string;
export declare function listReport(state: WorkspaceState, repositories: readonly ResolvedRepository[], deps: ReportDeps): Promise<string>;
export declare function statusReport(repo: ResolvedRepository, deps: ReportDeps): Promise<string>;
export interface DiffReportOptions {
    readonly staged?: boolean | undefined;
    readonly statOnly?: boolean | undefined;
    readonly paths?: readonly string[] | undefined;
}
export declare function diffReport(repo: ResolvedRepository, deps: ReportDeps, options?: DiffReportOptions): Promise<string>;
export declare function infoReport(state: WorkspaceState, repo: ResolvedRepository, deps: ReportDeps): Promise<string>;
