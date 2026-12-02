export class WorkspaceError extends Error {
    code;
    constructor(code, message, options) {
        super(message, options);
        this.name = "WorkspaceError";
        this.code = code;
    }
}
export function isWorkspaceError(error, code) {
    return error instanceof WorkspaceError && (code === undefined || error.code === code);
}
/** Node.js system error code (ENOENT, EACCES, ...) when present. */
export function errnoCode(error) {
    if (typeof error === "object" && error !== null && "code" in error) {
        const code = error.code;
        return typeof code === "string" ? code : undefined;
    }
    return undefined;
}
export function describeError(error) {
    if (error instanceof Error)
        return error.message;
    return String(error);
}
