import { type RunResult } from "../security/safe-execution.ts";
import { WorkspaceError } from "../utils/errors.ts";
export declare const GIT_TIMEOUT_MS = 10000;
export declare const GIT_ENV: Readonly<Record<string, string>>;
export interface GitRunOptions {
    readonly maxOutputBytes?: number;
    readonly timeoutMs?: number;
    readonly signal?: AbortSignal;
    /** Exit codes treated as success (default: [0]). */
    readonly okExitCodes?: readonly number[];
    /** Skip enumerating filter drivers (only for commands that never read file contents). */
    readonly skipFilterNeutralization?: boolean;
}
export declare class GitError extends WorkspaceError {
    readonly exitCode: number | null;
    readonly stderr: string;
    constructor(message: string, exitCode: number | null, stderr: string);
}
export declare class GitClient {
    #private;
    constructor(options?: {
        timeoutMs?: number;
    });
    /** Runs `git` against `root`, throwing GitError on unexpected exit codes. */
    run(root: string, args: readonly string[], options?: GitRunOptions): Promise<RunResult>;
}
