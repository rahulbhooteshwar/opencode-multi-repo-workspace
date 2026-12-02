import type { HostLocation, PluginHost } from "./host.ts";
export declare const PLUGIN_ID = "multi-repo-workspace";
/**
 * The workspace root is the nearest directory, from the OpenCode location up
 * to (at most) its project root, that already holds the workspace config;
 * otherwise the location directory itself.
 */
export declare function resolveWorkspaceRoot(location: HostLocation): Promise<string>;
export declare function setupWorkspacePlugin(host: PluginHost): Promise<() => Promise<void>>;
