import type { ReportDeps } from "../reports.ts";
import type { WorkspaceRegistry } from "../workspace/registry.ts";
/** Everything a `/repo` subcommand needs. */
export interface CommandContext {
    readonly registry: WorkspaceRegistry;
    readonly deps: ReportDeps;
}
