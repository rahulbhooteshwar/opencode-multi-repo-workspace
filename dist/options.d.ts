export interface PluginOptions {
    /** Extra sensitive file patterns, added to the always-on defaults. */
    readonly sensitivePatterns: readonly string[];
    /** Escalate `allow` to `ask` for reads/edits of sensitive files inside registered repositories. */
    readonly guardSensitiveFiles: boolean;
    /** After `/repo add`, ask OpenCode for the agent's access to the new repository (OpenCode's prompt decides). */
    readonly requestAccessOnAdd: boolean;
    /** Maximum patch bytes returned by a diff. */
    readonly diffMaxBytes: number;
    /** Timeout for each Git invocation. */
    readonly gitTimeoutMs: number;
}
export declare const DEFAULT_OPTIONS: PluginOptions;
export declare function parseOptions(raw: Readonly<Record<string, unknown>> | undefined): PluginOptions;
