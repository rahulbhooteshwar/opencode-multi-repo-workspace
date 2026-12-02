import type { SensitiveFileMatcher } from "../security/sensitive-files.ts";
import { type GitClient } from "./git-client.ts";
import { type ParsedStatus } from "./status-parser.ts";
export declare const DEFAULT_DIFF_MAX_BYTES: number;
export interface RepositoryRoot {
    /** Canonical work-tree root. */
    readonly root: string;
}
/**
 * Determines the Git work-tree root for `canonicalDirectory`.
 * Throws NOT_A_GIT_REPOSITORY, BARE_REPOSITORY, or NOT_REPOSITORY_ROOT (the
 * directory is inside a repository but is not its root; the parent repository
 * is never silently substituted).
 */
export declare function detectRepositoryRoot(git: GitClient, canonicalDirectory: string): Promise<RepositoryRoot>;
export declare function readStatus(git: GitClient, root: string, signal?: AbortSignal): Promise<ParsedStatus & {
    truncated: boolean;
}>;
export interface DiffFileStat {
    readonly path: string;
    readonly originalPath?: string;
    readonly added: number | undefined;
    readonly deleted: number | undefined;
}
export interface DiffResult {
    readonly staged: boolean;
    readonly files: readonly DiffFileStat[];
    readonly hiddenSensitiveFiles: number;
    readonly insertions: number;
    readonly deletions: number;
    readonly patch: string;
    readonly patchTruncated: boolean;
    readonly patchOmittedFiles: number;
}
export interface DiffOptions {
    readonly staged: boolean;
    readonly matcher: SensitiveFileMatcher;
    readonly maxBytes?: number;
    readonly includePatch?: boolean;
    /** Repository-relative paths to restrict the diff to (already validated by the caller). */
    readonly paths?: readonly string[];
    readonly signal?: AbortSignal;
}
export declare function readDiff(git: GitClient, root: string, options: DiffOptions): Promise<DiffResult>;
export interface RemoteInfo {
    readonly name: string;
    readonly fetch: string | undefined;
    readonly push: string | undefined;
}
export declare function readRemotes(git: GitClient, root: string, signal?: AbortSignal): Promise<RemoteInfo[]>;
export interface CommitInfo {
    readonly hash: string;
    readonly shortHash: string;
    readonly subject: string;
    readonly author: string;
    readonly date: string;
}
export declare function readHeadCommit(git: GitClient, root: string, signal?: AbortSignal): Promise<CommitInfo | undefined>;
export declare function readIsShallow(git: GitClient, root: string, signal?: AbortSignal): Promise<boolean>;
