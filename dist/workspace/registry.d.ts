import { GitClient } from "../git/git-client.ts";
import { WorkspaceError } from "../utils/errors.ts";
import { type ConfigSnapshot, type ConfigStore, type RepositoryEntry, type WorkspaceConfig } from "./configuration.ts";
import { type TrustStore } from "./trust.ts";
export type AvailabilityStatus = "ok" | "missing" | "inaccessible" | "not-directory" | "not-git" | "not-root" | "path-changed" | "duplicate" | "error";
export interface Availability {
    readonly status: AvailabilityStatus;
    readonly detail?: string;
}
export interface ResolvedRepository {
    readonly name: string;
    readonly description: string | undefined;
    /** Path exactly as stored in the configuration. */
    readonly configuredPath: string;
    /** Absolute, lexically normalized path (resolved against the workspace root). */
    readonly absolutePath: string;
    /** Canonical path (symlinks resolved); present when the path exists. */
    readonly canonicalPath: string | undefined;
    readonly availability: Availability;
    /** True when the repository lies outside the workspace root. */
    readonly external: boolean;
    /** Name of another registered repository that contains this one, if any. */
    readonly nestedIn: string | undefined;
}
export declare function isAvailable(repo: ResolvedRepository): repo is ResolvedRepository & {
    canonicalPath: string;
};
export declare function describeAvailability(availability: Availability): string;
export interface WorkspaceState {
    readonly root: string;
    readonly snapshot: ConfigSnapshot;
    readonly trusted: boolean;
    readonly workspaceName: string;
}
export interface AddRequest {
    readonly path: string;
    readonly name?: string;
    readonly description?: string;
}
export interface AddResult {
    readonly entry: RepositoryEntry;
    readonly canonicalPath: string;
    readonly external: boolean;
    readonly nestedIn: string | undefined;
    readonly contains: readonly string[];
}
/** Derives a valid repository name from a directory name. */
export declare function deriveRepositoryName(directory: string): string;
export declare class WorkspaceRegistry {
    #private;
    readonly root: string;
    readonly store: ConfigStore;
    constructor(options: {
        root: string;
        store: ConfigStore;
        trust: TrustStore;
        git?: GitClient;
    });
    get git(): GitClient;
    state(): Promise<WorkspaceState>;
    /** Resolves configured entries to paths and availability. `verifyGit` runs `git rev-parse` per repository. */
    resolveAll(config: WorkspaceConfig, options: {
        verifyGit: boolean;
    }): Promise<ResolvedRepository[]>;
    /** Trusted configuration and its repositories, or CONFIG_UNTRUSTED. */
    trustedRepositories(options: {
        verifyGit: boolean;
    }): Promise<{
        state: WorkspaceState;
        repositories: ResolvedRepository[];
    }>;
    get(name: string, options: {
        verifyGit: boolean;
    }): Promise<ResolvedRepository>;
    add(request: AddRequest): Promise<AddResult>;
    remove(name: string): Promise<RepositoryEntry>;
    /**
     * Marks the current configuration as trusted, but only if its fingerprint
     * still starts with `prefix` (the value the user reviewed). This closes the
     * window between reviewing and trusting.
     */
    trust(prefix: string): Promise<WorkspaceState>;
    /** The registered repository that contains `absolutePath` (deepest match), if any. */
    static findRepositoryForPath(repositories: readonly ResolvedRepository[], canonicalTarget: string): ResolvedRepository | undefined;
}
export declare function untrustedError(state: WorkspaceState): WorkspaceError;
/**
 * Canonical form of a path that may not exist yet: the nearest existing
 * ancestor is canonicalized and the remaining segments are appended.
 */
export declare function canonicalizeLoose(absolutePath: string): Promise<string>;
