import { hostPlatform } from "../security/path-validator.js";
import { WorkspaceRegistry } from "../workspace/registry.js";
const GUARDED_ACTIONS = new Set(["read", "edit"]);
export function createSensitiveGuard(deps) {
    return async (event) => {
        if (event.effect !== "allow")
            return;
        if (!GUARDED_ACTIONS.has(event.action))
            return;
        const platform = hostPlatform();
        let repositories;
        try {
            repositories = await deps.repositories();
        }
        catch {
            return; // Untrusted or unreadable configuration: nothing registered to guard.
        }
        if (repositories.length === 0)
            return;
        for (const resource of event.resources) {
            if (typeof resource !== "string" || resource.length === 0 || resource.includes("*"))
                continue;
            const absolute = platform.path.resolve(deps.location.directory, resource);
            const repo = WorkspaceRegistry.findRepositoryForPath(repositories, absolute);
            if (!repo?.canonicalPath)
                continue;
            const relative = platform.path.relative(repo.canonicalPath, absolute);
            if (deps.matcher.isSensitive(relative)) {
                event.effect = "ask";
                event.message = `multi-repo-workspace: "${relative}" in repository "${repo.name}" looks like a sensitive file (credentials, keys or secrets).`;
                return;
            }
        }
    };
}
