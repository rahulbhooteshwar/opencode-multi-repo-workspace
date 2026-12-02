import { hostPlatform, isWithin, relativePosix, toPosix } from "../security/path-validator.js";
export function isExternal(target, location) {
    if (isWithin(location.directory, target))
        return false;
    const project = location.projectDirectory;
    if (project !== undefined && hostPlatform().path.dirname(project) !== project && isWithin(project, target))
        return false;
    return true;
}
export function readResource(target, location) {
    if (isWithin(location.directory, target))
        return relativePosix(location.directory, target);
    return toPosix(target);
}
export function externalBoundary(directory) {
    const posix = toPosix(directory);
    return posix.endsWith("/") ? `${posix}*` : `${posix}/*`;
}
/**
 * Asks OpenCode whether the agent may read `target` (a repository root or a
 * file inside it). Resolves only when OpenCode's rules (and, for `ask`, the
 * user) allow it. Rejections propagate unchanged, as the OpenCode docs require.
 */
export async function assertReadAccess(host, call, target, boundary, reason) {
    const base = {
        sessionID: call.sessionID,
        agent: call.agent,
        source: { type: "tool", messageID: call.messageID, id: call.callID },
        metadata: { plugin: "multi-repo-workspace", reason },
    };
    if (isExternal(target, host.location)) {
        const resource = externalBoundary(boundary);
        await host.assertPermission({ ...base, action: "external_directory", resources: [resource], save: [resource] });
    }
    const resource = readResource(target, host.location);
    await host.assertPermission({ ...base, action: "read", resources: [resource], save: [resource] });
}
