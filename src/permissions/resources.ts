/**
 * Mapping filesystem targets to OpenCode permission resources, mirroring the
 * built-in tools (see https://opencode.ai/docs/permissions/):
 * - `read`: location-relative path for internal files, canonical absolute path otherwise;
 * - `external_directory`: canonical directory boundary ending in `/*`.
 */
import type { HostLocation, PermissionAssertion, PluginHost, ToolCallContext } from "../host.ts"
import { hostPlatform, isWithin, relativePosix, toPosix } from "../security/path-validator.ts"

export function isExternal(target: string, location: HostLocation): boolean {
  if (isWithin(location.directory, target)) return false
  const project = location.projectDirectory
  if (project !== undefined && hostPlatform().path.dirname(project) !== project && isWithin(project, target))
    return false
  return true
}

export function readResource(target: string, location: HostLocation): string {
  if (isWithin(location.directory, target)) return relativePosix(location.directory, target)
  return toPosix(target)
}

export function externalBoundary(directory: string): string {
  const posix = toPosix(directory)
  return posix.endsWith("/") ? `${posix}*` : `${posix}/*`
}

/**
 * Asks OpenCode whether the agent may read `target` (a repository root or a
 * file inside it). Resolves only when OpenCode's rules (and, for `ask`, the
 * user) allow it. Rejections propagate unchanged, as the OpenCode docs require.
 */
export async function assertReadAccess(
  host: PluginHost,
  call: ToolCallContext,
  target: string,
  boundary: string,
  reason: string,
): Promise<void> {
  const base: Omit<PermissionAssertion, "action" | "resources" | "save"> = {
    sessionID: call.sessionID,
    agent: call.agent,
    source: { type: "tool", messageID: call.messageID, id: call.callID },
    metadata: { plugin: "multi-repo-workspace", reason },
  }
  if (isExternal(target, host.location)) {
    const resource = externalBoundary(boundary)
    await host.assertPermission({ ...base, action: "external_directory", resources: [resource], save: [resource] })
  }
  const resource = readResource(target, host.location)
  await host.assertPermission({ ...base, action: "read", resources: [resource], save: [resource] })
}
