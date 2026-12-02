/**
 * Mapping filesystem targets to OpenCode permission resources, mirroring the
 * built-in tools (see https://opencode.ai/docs/permissions/):
 * - `read`: location-relative path for internal files, canonical absolute path otherwise;
 * - `external_directory`: canonical directory boundary ending in `/*`.
 */
import type { HostLocation, PluginHost, ToolCallContext } from "../host.ts";
export declare function isExternal(target: string, location: HostLocation): boolean;
export declare function readResource(target: string, location: HostLocation): string;
export declare function externalBoundary(directory: string): string;
/**
 * Asks OpenCode whether the agent may read `target` (a repository root or a
 * file inside it). Resolves only when OpenCode's rules (and, for `ask`, the
 * user) allow it. Rejections propagate unchanged, as the OpenCode docs require.
 */
export declare function assertReadAccess(host: PluginHost, call: ToolCallContext, target: string, boundary: string, reason: string): Promise<void>;
