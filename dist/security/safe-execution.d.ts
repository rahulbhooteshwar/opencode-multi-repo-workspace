export declare const ALLOWED_EXECUTABLES: ReadonlySet<string>;
export declare const DEFAULT_TIMEOUT_MS = 10000;
export declare const DEFAULT_MAX_OUTPUT_BYTES: number;
export interface RunOptions {
    readonly cwd: string;
    readonly timeoutMs?: number;
    readonly maxOutputBytes?: number;
    readonly env?: Readonly<Record<string, string>>;
    readonly signal?: AbortSignal;
}
export interface RunResult {
    readonly exitCode: number | null;
    readonly signal: NodeJS.Signals | null;
    readonly stdout: Buffer;
    readonly stderr: string;
    readonly truncated: boolean;
    readonly timedOut: boolean;
}
export declare function buildChildEnv(extra?: Readonly<Record<string, string>>, source?: NodeJS.ProcessEnv): Record<string, string>;
/**
 * Runs an allowlisted executable with an explicit argument vector.
 * Resolves with the result for any exit status; rejects only when the process
 * cannot be started or the request itself is invalid.
 */
export declare function runFixed(executable: string, args: readonly string[], options: RunOptions): Promise<RunResult>;
