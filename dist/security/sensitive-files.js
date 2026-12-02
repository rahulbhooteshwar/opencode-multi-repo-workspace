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
export const DEFAULT_SENSITIVE_PATTERNS = Object.freeze([
    // Environment files
    ".env",
    ".env.*",
    "*.env",
    ".envrc",
    // Private keys and certificates with keys
    "*.pem",
    "*.key",
    "*.p8",
    "*.p12",
    "*.pfx",
    "*.jks",
    "*.keystore",
    "*.ppk",
    "*.der",
    "id_rsa*",
    "id_dsa*",
    "id_ecdsa*",
    "id_ed25519*",
    "*.gpg",
    "secring.*",
    "*.kdbx",
    // SSH material
    ".ssh/",
    "authorized_keys",
    "known_hosts",
    // Cloud and cluster credentials
    ".aws/",
    ".azure/",
    ".gcloud/",
    "gcloud/",
    ".kube/",
    "kubeconfig",
    "*.kubeconfig",
    "application_default_credentials.json",
    "credentials.json",
    "service-account*.json",
    "*-credentials.json",
    ".docker/config.json",
    // Git and package-manager credentials
    ".git-credentials",
    ".gitcredentials",
    ".netrc",
    "_netrc",
    ".npmrc",
    ".pypirc",
    ".gem/credentials",
    ".cargo/credentials",
    ".cargo/credentials.toml",
    ".git/",
    // Tokens and secret stores
    "*.token",
    ".vault-token",
    "token.json",
    "*.secret",
    "*.secrets",
    "secrets.*",
    ".secrets/",
    "*.tfstate",
    "*.tfstate.*",
    "*.tfvars",
    ".password-store/",
    // Password files
    ".htpasswd",
    ".pgpass",
    ".my.cnf",
    "*.password",
    "*.passwd",
    "shadow",
]);
export const MAX_EXTRA_PATTERNS = 200;
const MAX_PATTERN_LENGTH = 256;
function globToRegExp(glob) {
    let out = "^";
    for (const ch of glob) {
        if (ch === "*")
            out += "[^/]*";
        else if (ch === "?")
            out += "[^/]";
        else
            out += ch.replace(/[\\^$.|+(){}[\]]/g, "\\$&");
    }
    return new RegExp(out + "$", "i");
}
function compile(pattern) {
    const normalized = pattern.replace(/\\/g, "/");
    if (normalized.endsWith("/")) {
        const name = normalized.slice(0, -1);
        return { kind: "directory", segments: [globToRegExp(name)], source: pattern };
    }
    if (normalized.includes("/")) {
        const parts = normalized.split("/").filter((part) => part.length > 0);
        return { kind: "suffix", segments: parts.map(globToRegExp), source: pattern };
    }
    return { kind: "basename", segments: [globToRegExp(normalized)], source: pattern };
}
export function validateSensitivePattern(pattern) {
    if (typeof pattern !== "string")
        throw new TypeError("Sensitive file patterns must be strings.");
    const trimmed = pattern.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_PATTERN_LENGTH)
        throw new TypeError(`Sensitive file pattern must be 1-${MAX_PATTERN_LENGTH} characters.`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(trimmed))
        throw new TypeError("Sensitive file pattern contains control characters.");
    const segments = trimmed.replace(/\\/g, "/").split("/");
    if (segments.some((segment) => segment === ".." || segment === "**"))
        throw new TypeError(`Unsupported sensitive file pattern: ${trimmed}`);
    return trimmed;
}
export class SensitiveFileMatcher {
    #patterns;
    constructor(extraPatterns = []) {
        if (extraPatterns.length > MAX_EXTRA_PATTERNS)
            throw new TypeError(`At most ${MAX_EXTRA_PATTERNS} extra sensitive file patterns are allowed.`);
        const all = [...DEFAULT_SENSITIVE_PATTERNS, ...extraPatterns.map(validateSensitivePattern)];
        this.#patterns = [...new Set(all)].map(compile);
    }
    get patterns() {
        return this.#patterns.map((pattern) => pattern.source);
    }
    /** True when the path (absolute or relative, any separator) refers to a sensitive file or directory. */
    isSensitive(filePath) {
        const segments = filePath
            .replace(/\\/g, "/")
            .split("/")
            .filter((segment) => segment.length > 0 && segment !== ".");
        if (segments.length === 0)
            return false;
        const basename = segments[segments.length - 1] ?? "";
        for (const pattern of this.#patterns) {
            switch (pattern.kind) {
                case "basename":
                    if (pattern.segments[0]?.test(basename))
                        return true;
                    break;
                case "directory": {
                    const matcher = pattern.segments[0];
                    if (matcher && segments.some((segment) => matcher.test(segment)))
                        return true;
                    break;
                }
                case "suffix": {
                    const count = pattern.segments.length;
                    if (segments.length < count)
                        break;
                    const tail = segments.slice(segments.length - count);
                    if (pattern.segments.every((matcher, index) => matcher.test(tail[index] ?? "")))
                        return true;
                    // A suffix pattern also covers files inside a matching directory path.
                    for (let start = 0; start + count <= segments.length - 1; start++) {
                        const window = segments.slice(start, start + count);
                        if (pattern.segments.every((matcher, index) => matcher.test(window[index] ?? "")))
                            return true;
                    }
                    break;
                }
            }
        }
        return false;
    }
}
