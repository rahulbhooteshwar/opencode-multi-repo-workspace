export declare const CONFIG_VERSION = 1;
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
