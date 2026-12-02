/**
 * User-initiated access requests for a registered repository (`/repo add`, `/repo access`).
 *
 * The plugin asks OpenCode, through `permission.assert`, for the same permissions the agent's built-in tools would
 * need: `external_directory` (outside the workspace), then `read` and `edit`, each for `<repository>/*`. OpenCode
 * evaluates the user's rules and, where they say `ask`, shows its own prompt. If the user picks "Always allow",
 * OpenCode stores `<repository>/*` as a project-scoped approval; the plugin never stores, edits, or answers anything.
 * Configured `deny` rules always win, and saved approvals never override them.
 */
import type { PermissionDecision, PluginHost } from "../host.ts";
export interface AccessTarget {
    readonly name: string;
    readonly root: string;
}
export interface AccessStep {
    readonly action: "external_directory" | "read" | "edit";
    readonly resource: string;
    readonly granted: boolean;
    readonly decision: PermissionDecision;
    readonly message?: string;
}
/** Requests access step by step and stops at the first refusal. */
export declare function requestRepositoryAccess(host: PluginHost, sessionID: string, target: AccessTarget, reason: string): Promise<AccessStep[]>;
export declare function formatAccessReport(target: AccessTarget, steps: readonly AccessStep[]): string;
