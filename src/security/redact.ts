/**
 * Redaction helpers for values that may embed credentials (remote URLs, Git
 * error output). Applied before anything is displayed, logged, or sent to the
 * model.
 */

/** Removes user-info (`user:token@`) from URL-style remotes. SCP-style `git@host:path` keeps its user. */
export function redactUrlCredentials(url: string): string {
  // scheme://userinfo@host/...
  const redacted = url.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/i, (_match, scheme: string) => `${scheme}***@`)
  // Query-string tokens such as ?access_token=... or ?private_token=...
  return redacted.replace(/([?&](?:access_token|private_token|token|auth|password|key)=)[^&#\s]*/gi, "$1***")
}

/** Redacts credentials that may appear anywhere in free-form tool output (e.g. Git stderr). */
export function redactText(text: string): string {
  return text
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1***@")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g, "***")
    .replace(/\b(github_pat_[A-Za-z0-9_]{20,})\b/g, "***")
    .replace(/\b(glpat-[A-Za-z0-9_-]{20,})\b/g, "***")
    .replace(/\b(AKIA[0-9A-Z]{16})\b/g, "***")
}
