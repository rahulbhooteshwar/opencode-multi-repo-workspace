import type { PluginHost, ToolDefinition } from "../host.ts";
import { type ReportDeps } from "../reports.ts";
import { WorkspaceRegistry } from "../workspace/registry.ts";
export declare const TOOL_NAMESPACE: {
    readonly name: "workspace";
    readonly description: "Read-only information about the independent Git repositories registered in this multi-repo workspace. These tools never modify repositories and are subject to OpenCode permission rules.";
};
export interface ToolDeps {
    readonly host: PluginHost;
    readonly registry: WorkspaceRegistry;
    readonly reportDeps: (signal: AbortSignal) => ReportDeps;
}
export declare function createAgentTools(deps: ToolDeps): ToolDefinition[];
