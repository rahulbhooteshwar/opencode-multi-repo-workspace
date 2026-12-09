import type { HostLocation, PluginHost } from "./host.ts";
export declare const PLUGIN_ID = "multi-repo-workspace";
/**
 * The workspace a registry belongs to: the OpenCode project root when the location is inside a project (so every
 * subdirectory of a repository shares one registry), otherwise the location directory itself.
 */
export declare function resolveWorkspaceRoot(location: HostLocation): Promise<string>;
export declare function setupWorkspacePlugin(host: PluginHost): Promise<() => Promise<void>>;
