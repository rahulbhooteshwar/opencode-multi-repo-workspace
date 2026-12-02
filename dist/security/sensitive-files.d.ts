/**
 * Sensitive file detection.
 *
 * The plugin never reads, diffs, or names files that match these patterns. The
 * defaults are always applied; plugin options can only add patterns, never
 * remove defaults.
 *
 * Pattern forms (matched case-insensitively against `/`-separated paths):
 * - `name` or glob (`*.pem`, `id_rsa*`): matched against the file's base name.
 * - `dir/` (trailing slash): matches any path that has `dir` as a directory segment.
 * - `a/b` (contains a slash): matches when the path ends with those segments.
 * Supported wildcards: `*` (any run of characters within one segment) and `?`.
 */
export declare const DEFAULT_SENSITIVE_PATTERNS: readonly string[];
export declare const MAX_EXTRA_PATTERNS = 200;
export declare function validateSensitivePattern(pattern: unknown): string;
export declare class SensitiveFileMatcher {
    #private;
    constructor(extraPatterns?: readonly string[]);
    get patterns(): readonly string[];
    /** True when the path (absolute or relative, any separator) refers to a sensitive file or directory. */
    isSensitive(filePath: string): boolean;
}
