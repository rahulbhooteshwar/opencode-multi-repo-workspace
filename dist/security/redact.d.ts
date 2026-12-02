/**
 * Redaction helpers for values that may embed credentials (remote URLs, Git
 * error output). Applied before anything is displayed, logged, or sent to the
 * model.
 */
/** Removes user-info (`user:token@`) from URL-style remotes. SCP-style `git@host:path` keeps its user. */
export declare function redactUrlCredentials(url: string): string;
/** Redacts credentials that may appear anywhere in free-form tool output (e.g. Git stderr). */
export declare function redactText(text: string): string;
