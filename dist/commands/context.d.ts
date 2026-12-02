import type { AccessTarget } from "../permissions/access.ts";
import type { ReportDeps } from "../reports.ts";
import type { WorkspaceRegistry } from "../workspace/registry.ts";
/** Everything a `/repo` subcommand needs. */
export interface CommandContext {
    readonly registry: WorkspaceRegistry;
    readonly deps: ReportDeps;
    /**
     * Asks OpenCode (and, where its rules say `ask`, the user) for the agent's access to a repository and returns a
     * report. Absent when commands run without a session.
     */
    readonly requestAccess?: (target: AccessTarget, reason: string) => Promise<string>;
    /** Whether `/repo add` requests access by default (plugin option `requestAccessOnAdd`). */
    readonly requestAccessOnAdd?: boolean;
}
