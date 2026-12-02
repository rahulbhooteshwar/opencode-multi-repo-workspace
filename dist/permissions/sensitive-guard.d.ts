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
import type { HostLocation, PermissionEvaluationEvent } from "../host.ts";
import type { SensitiveFileMatcher } from "../security/sensitive-files.ts";
import { type ResolvedRepository } from "../workspace/registry.ts";
export declare function createSensitiveGuard(deps: {
    readonly location: HostLocation;
    readonly matcher: SensitiveFileMatcher;
    readonly repositories: () => Promise<readonly ResolvedRepository[]>;
}): (event: PermissionEvaluationEvent) => Promise<void>;
