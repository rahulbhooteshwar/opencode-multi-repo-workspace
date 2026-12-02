/**
 * Typed, user-facing errors. Messages are written for humans and never include
 * file contents or secrets; they may include paths the user supplied.
 */
export type ErrorCode = "INVALID_PATH" | "PATH_NOT_FOUND" | "PATH_NOT_DIRECTORY" | "PATH_ACCESS_DENIED" | "PATH_OUTSIDE_BOUNDARY" | "SYMLINK_REJECTED" | "NOT_A_GIT_REPOSITORY" | "BARE_REPOSITORY" | "NOT_REPOSITORY_ROOT" | "DUPLICATE_REPOSITORY" | "NAME_COLLISION" | "INVALID_NAME" | "INVALID_DESCRIPTION" | "UNKNOWN_REPOSITORY" | "REPOSITORY_UNAVAILABLE" | "CONFIG_INVALID" | "CONFIG_UNSAFE" | "CONFIG_UNTRUSTED" | "CONFIG_LOCKED" | "CONFIG_FINGERPRINT_MISMATCH" | "SENSITIVE_PATH" | "GIT_FAILED" | "GIT_UNAVAILABLE" | "EXECUTION_REJECTED" | "USAGE";
export declare class WorkspaceError extends Error {
    readonly code: ErrorCode;
    constructor(code: ErrorCode, message: string, options?: {
        cause?: unknown;
    });
}
export declare function isWorkspaceError(error: unknown, code?: ErrorCode): error is WorkspaceError;
/** Node.js system error code (ENOENT, EACCES, ...) when present. */
export declare function errnoCode(error: unknown): string | undefined;
export declare function describeError(error: unknown): string;
