/**
 * Escalation-only permission hook.
 *
 * OpenCode runs `permission.hook("evaluate")` for decisions that resolved to
 * `allow` or `ask` (explicit `deny` rules are final and never reach hooks).
 * This guard can only make a decision stricter: when the agent reads or edits
 * a sensitive file (per the plugin's sensitive-file patterns) inside a
 * registered repository and the rules said `allow`, it changes the effect to
 * `ask` so the user decides.
 *
 * Invariant (tested): the guard never assigns `allow`, and never changes `ask`
 * or `deny`.
 */
import type { HostLocation, PermissionEvaluationEvent } from "../host.ts"
import { hostPlatform } from "../security/path-validator.ts"
import type { SensitiveFileMatcher } from "../security/sensitive-files.ts"
import { WorkspaceRegistry, type ResolvedRepository } from "../workspace/registry.ts"

const GUARDED_ACTIONS = new Set(["read", "edit"])

export function createSensitiveGuard(deps: {
  readonly location: HostLocation
  readonly matcher: SensitiveFileMatcher
  readonly repositories: () => Promise<readonly ResolvedRepository[]>
}): (event: PermissionEvaluationEvent) => Promise<void> {
  return async (event) => {
    if (event.effect !== "allow") return
    if (!GUARDED_ACTIONS.has(event.action)) return
    const platform = hostPlatform()
    let repositories: readonly ResolvedRepository[]
    try {
      repositories = await deps.repositories()
    } catch {
      return // Untrusted or unreadable configuration: nothing registered to guard.
    }
    if (repositories.length === 0) return
    for (const resource of event.resources) {
      if (typeof resource !== "string" || resource.length === 0 || resource.includes("*")) continue
      const absolute = platform.path.resolve(deps.location.directory, resource)
      const repo = WorkspaceRegistry.findRepositoryForPath(repositories, absolute)
      if (!repo?.canonicalPath) continue
      const relative = platform.path.relative(repo.canonicalPath, absolute)
      if (deps.matcher.isSensitive(relative)) {
        event.effect = "ask"
        event.message = `multi-repo-workspace: "${relative}" in repository "${repo.name}" looks like a sensitive file (credentials, keys or secrets).`
        return
      }
    }
  }
}
