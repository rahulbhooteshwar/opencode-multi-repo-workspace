export declare const CONFIG_DIRECTORY = ".opencode";
export declare const CONFIG_FILENAME = "multi-repo-workspace.json";
export declare const CONFIG_VERSION = 1;
export declare const MAX_CONFIG_BYTES: number;
export declare const MAX_REPOSITORIES = 64;
export declare const MAX_DESCRIPTION_LENGTH = 300;
export declare const MAX_WORKSPACE_NAME_LENGTH = 64;
export interface RepositoryEntry {
    readonly name: string;
    readonly path: string;
    readonly description?: string;
}
export interface WorkspaceConfig {
    readonly version: 1;
    readonly workspace: string;
    readonly repositories: readonly RepositoryEntry[];
}
/** Validates a repository name. Names are identifiers: safe to print, to use in tool input, and to put in prompts. */
export declare function validateRepositoryName(name: unknown): string;
export declare function validateDescription(description: unknown): string;
export declare function validateWorkspaceName(name: unknown): string;
/** Strictly validates parsed JSON and returns a fresh, frozen configuration object. */
export declare function validateConfig(raw: unknown): WorkspaceConfig;
export declare function serializeConfig(config: WorkspaceConfig): string;
export declare function fingerprint(bytes: Buffer | string): string;
export interface ConfigSnapshot {
    readonly exists: boolean;
    readonly config: WorkspaceConfig;
    /** sha256 of the file bytes; `undefined` when the file does not exist. */
    readonly fingerprint: string | undefined;
    readonly path: string;
}
export interface ConfigStoreOptions {
    /** Lock acquisition timeout. */
    readonly lockTimeoutMs?: number;
    /** Locks older than this are considered abandoned. */
    readonly staleLockMs?: number;
}
export declare class ConfigStore {
    #private;
    readonly root: string;
    readonly directory: string;
    readonly file: string;
    constructor(workspaceRoot: string, options?: ConfigStoreOptions);
    defaultConfig(): WorkspaceConfig;
    /** Reads and validates the configuration. A missing file yields the default (empty) configuration. */
    read(): Promise<ConfigSnapshot>;
    /**
     * Read-modify-write under the lock. `mutate` receives the current validated
     * snapshot and returns the new configuration (or `undefined` to abort
     * without writing). `guard` runs on the snapshot before mutation and may throw.
     */
    update(mutate: (snapshot: ConfigSnapshot) => Promise<WorkspaceConfig | undefined> | WorkspaceConfig | undefined): Promise<{
        before: ConfigSnapshot;
        after: ConfigSnapshot | undefined;
    }>;
    /** Last-modified marker used for cheap cache invalidation. */
    marker(): Promise<string>;
}
