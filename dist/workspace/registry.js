/**
 * Repository registry: validation, registration, removal and resolution.
 *
 * Registering a repository records metadata only. It never changes OpenCode
 * permissions, never touches the repository's `.git` directory, and never
 * implies that the agent may access the repository's files.
 */
import { lstat } from "node:fs/promises";
import path from "node:path";
import { GitClient } from "../git/git-client.js";
import { detectRepositoryRoot } from "../git/repository.js";
import { assertSafePathInput, canonicalDirectory, canonicalize, expandHome, fileIdentity, hasControlCharacters, hostPlatform, isWithin, mapFsError, sameIdentity, samePath, } from "../security/path-validator.js";
import { WorkspaceError, describeError, errnoCode, isWorkspaceError } from "../utils/errors.js";
import { MAX_REPOSITORIES, validateDescription, validateRepositoryName, } from "./configuration.js";
export function isAvailable(repo) {
    return repo.availability.status === "ok" && repo.canonicalPath !== undefined;
}
export function describeAvailability(availability) {
    switch (availability.status) {
        case "ok":
            return "available";
        case "missing":
            return "missing (moved or deleted?)";
        case "inaccessible":
            return "not accessible (permission denied)";
        case "not-directory":
            return "not a directory";
        case "not-git":
            return "no longer a Git repository";
        case "not-root":
            return "no longer a repository root (moved or nested inside another repository?)";
        case "path-changed":
            return "path now resolves somewhere else (symbolic link changed?)";
        case "duplicate":
            return "duplicate of another registered repository";
        case "error":
            return "unavailable";
    }
}
const DERIVED_NAME_MAX = 63;
/** Derives a valid repository name from a directory name. */
export function deriveRepositoryName(directory) {
    const base = path.basename(directory);
    const cleaned = base
        .replace(/[^A-Za-z0-9._-]+/g, "-")
        .replace(/^[^A-Za-z0-9]+/, "")
        .slice(0, DERIVED_NAME_MAX)
        .replace(/[^A-Za-z0-9]+$/, "");
    return cleaned.length > 0 ? cleaned : "repo";
}
export class WorkspaceRegistry {
    root;
    store;
    #git;
    constructor(options) {
        this.root = options.root;
        this.store = options.store;
        this.#git = options.git ?? new GitClient();
    }
    get git() {
        return this.#git;
    }
    async state() {
        const snapshot = await this.store.read();
        return { root: this.root, snapshot, workspaceName: snapshot.config.workspace };
    }
    /** Resolves configured entries to paths and availability. `verifyGit` runs `git rev-parse` per repository. */
    async resolveAll(config, options) {
        const resolved = await Promise.all(config.repositories.map((entry) => this.#resolveEntry(entry, options.verifyGit)));
        // Detect entries that resolve to the same repository (e.g. after a directory was moved or replaced by a link).
        const identities = await Promise.all(resolved.map((repo) => (repo.canonicalPath ? fileIdentity(repo.canonicalPath) : Promise.resolve(undefined))));
        const result = resolved.map((repo, index) => {
            if (repo.availability.status !== "ok" || repo.canonicalPath === undefined)
                return repo;
            for (let earlier = 0; earlier < index; earlier++) {
                const other = resolved[earlier];
                if (!other?.canonicalPath || other.availability.status !== "ok")
                    continue;
                if (samePath(other.canonicalPath, repo.canonicalPath) || sameIdentity(identities[earlier], identities[index])) {
                    return { ...repo, availability: { status: "duplicate", detail: `same repository as ${other.name}` } };
                }
            }
            return repo;
        });
        // Nested repositories: the deepest containing registered repository.
        return result.map((repo) => {
            if (!repo.canonicalPath)
                return repo;
            let container;
            for (const other of result) {
                if (other === repo || !other.canonicalPath)
                    continue;
                if (samePath(other.canonicalPath, repo.canonicalPath))
                    continue;
                if (isWithin(other.canonicalPath, repo.canonicalPath)) {
                    if (!container?.canonicalPath || isWithin(container.canonicalPath, other.canonicalPath))
                        container = other;
                }
            }
            return container ? { ...repo, nestedIn: container.name } : repo;
        });
    }
    async #resolveEntry(entry, verifyGit) {
        const platform = hostPlatform();
        const absolutePath = platform.path.resolve(this.root, expandHome(entry.path));
        const base = {
            name: entry.name,
            description: entry.description,
            configuredPath: entry.path,
            absolutePath,
            external: !isWithin(this.root, absolutePath),
            nestedIn: undefined,
        };
        let canonicalPath;
        try {
            canonicalPath = await canonicalize(absolutePath);
        }
        catch (error) {
            const code = isWorkspaceError(error) ? error.code : undefined;
            const status = code === "PATH_NOT_FOUND" ? "missing" : code === "PATH_ACCESS_DENIED" ? "inaccessible" : "error";
            return { ...base, canonicalPath: undefined, availability: { status, detail: describeError(error) } };
        }
        const withCanonical = { ...base, canonicalPath, external: !isWithin(this.root, canonicalPath) };
        if (!samePath(canonicalPath, absolutePath)) {
            return {
                ...withCanonical,
                availability: { status: "path-changed", detail: `resolves to ${canonicalPath} through a symbolic link` },
            };
        }
        try {
            const info = await lstat(canonicalPath);
            if (!info.isDirectory())
                return { ...withCanonical, availability: { status: "not-directory" } };
        }
        catch (error) {
            return {
                ...withCanonical,
                availability: { status: "error", detail: describeError(mapFsError(error, canonicalPath)) },
            };
        }
        if (!verifyGit) {
            // Cheap check used on the hot path (agent context): a `.git` entry must exist.
            try {
                await lstat(path.join(canonicalPath, ".git"));
            }
            catch (error) {
                const status = errnoCode(error) === "ENOENT" ? "not-git" : "inaccessible";
                return { ...withCanonical, availability: { status } };
            }
            return { ...withCanonical, availability: { status: "ok" } };
        }
        try {
            await detectRepositoryRoot(this.#git, canonicalPath);
            return { ...withCanonical, availability: { status: "ok" } };
        }
        catch (error) {
            if (isWorkspaceError(error, "NOT_A_GIT_REPOSITORY") || isWorkspaceError(error, "BARE_REPOSITORY"))
                return { ...withCanonical, availability: { status: "not-git", detail: error.message } };
            if (isWorkspaceError(error, "NOT_REPOSITORY_ROOT"))
                return { ...withCanonical, availability: { status: "not-root", detail: error.message } };
            return { ...withCanonical, availability: { status: "error", detail: describeError(error) } };
        }
    }
    /** The registry and its resolved repositories. */
    async load(options) {
        const state = await this.state();
        return { state, repositories: await this.resolveAll(state.snapshot.config, options) };
    }
    async get(name, options) {
        const { repositories } = await this.load(options);
        const folded = name.toLowerCase();
        const repo = repositories.find((candidate) => candidate.name.toLowerCase() === folded);
        if (!repo) {
            const known = repositories.map((candidate) => candidate.name).join(", ") || "none";
            throw new WorkspaceError("UNKNOWN_REPOSITORY", `No registered repository named "${name}". Registered: ${known}.`);
        }
        return repo;
    }
    async add(request) {
        assertSafePathInput(request.path);
        const requestedName = request.name === undefined ? undefined : validateRepositoryName(request.name);
        const description = request.description === undefined ? undefined : validateDescription(request.description);
        const platform = hostPlatform();
        const input = request.path.trim();
        const expanded = expandHome(input);
        const absolute = platform.path.resolve(this.root, expanded);
        const canonical = await canonicalDirectory(absolute);
        const { root } = await detectRepositoryRoot(this.#git, canonical);
        if (hasControlCharacters(root))
            throw new WorkspaceError("INVALID_PATH", "The repository path contains control characters, which are not allowed.");
        const identity = await fileIdentity(root);
        const name = requestedName ?? deriveRepositoryName(root);
        // The registry is keyed by the workspace's absolute root, so repository paths are stored absolute and canonical.
        const storedPath = root;
        let result;
        await this.store.update(async (snapshot) => {
            const config = snapshot.config;
            const existing = await this.resolveAll(config, { verifyGit: false });
            for (const repo of existing) {
                if (!repo.canonicalPath)
                    continue;
                const otherIdentity = await fileIdentity(repo.canonicalPath);
                if (samePath(repo.canonicalPath, root) || sameIdentity(identity, otherIdentity)) {
                    const entry = config.repositories.find((candidate) => candidate.name === repo.name);
                    const sameDetails = (requestedName === undefined || requestedName === repo.name) &&
                        (description === undefined || description === repo.description);
                    if (entry && sameDetails && repo.availability.status === "ok") {
                        result = {
                            entry,
                            canonicalPath: repo.canonicalPath,
                            external: repo.external,
                            nestedIn: repo.nestedIn,
                            contains: [],
                            alreadyRegistered: true,
                        };
                        return undefined;
                    }
                    throw new WorkspaceError("DUPLICATE_REPOSITORY", `This project already has this repository as "${repo.name}" (${repo.canonicalPath}). ` +
                        `To change its name or description, or to repair it, run /repo remove ${repo.name} and add it again.`);
                }
            }
            if (config.repositories.length >= MAX_REPOSITORIES)
                throw new WorkspaceError("CONFIG_INVALID", `At most ${MAX_REPOSITORIES} repositories can be registered.`);
            const collision = config.repositories.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
            if (collision) {
                throw new WorkspaceError("NAME_COLLISION", `A repository named "${collision.name}" is already registered. Choose another name with --name <name>.`);
            }
            const containers = existing.filter((repo) => repo.canonicalPath && !samePath(repo.canonicalPath, root) && isWithin(repo.canonicalPath, root));
            const nestedIn = containers.sort((a, b) => (b.canonicalPath?.length ?? 0) - (a.canonicalPath?.length ?? 0))[0]
                ?.name;
            const contains = existing
                .filter((repo) => repo.canonicalPath && !samePath(repo.canonicalPath, root) && isWithin(root, repo.canonicalPath))
                .map((repo) => repo.name);
            const entry = description ? { name, path: storedPath, description } : { name, path: storedPath };
            result = {
                entry,
                canonicalPath: root,
                external: !isWithin(this.root, root),
                nestedIn,
                contains,
                alreadyRegistered: false,
            };
            return { ...config, repositories: [...config.repositories, entry] };
        });
        if (!result)
            throw new WorkspaceError("CONFIG_INVALID", "Repository was not registered.");
        return result;
    }
    async remove(name) {
        if (typeof name !== "string" || name.length === 0)
            throw new WorkspaceError("USAGE", "Repository name is required.");
        let removed;
        await this.store.update((snapshot) => {
            const folded = name.toLowerCase();
            removed = snapshot.config.repositories.find((entry) => entry.name.toLowerCase() === folded);
            if (!removed) {
                const known = snapshot.config.repositories.map((entry) => entry.name).join(", ") || "none";
                throw new WorkspaceError("UNKNOWN_REPOSITORY", `No registered repository named "${name}". Registered: ${known}.`);
            }
            return { ...snapshot.config, repositories: snapshot.config.repositories.filter((entry) => entry !== removed) };
        });
        if (!removed)
            throw new WorkspaceError("UNKNOWN_REPOSITORY", `No registered repository named "${name}".`);
        return removed;
    }
    /** The registered repository that contains `absolutePath` (deepest match), if any. */
    static findRepositoryForPath(repositories, canonicalTarget) {
        let best;
        for (const repo of repositories) {
            if (!isAvailable(repo))
                continue;
            if (!isWithin(repo.canonicalPath, canonicalTarget))
                continue;
            if (!best?.canonicalPath || isWithin(best.canonicalPath, repo.canonicalPath))
                best = repo;
        }
        return best;
    }
}
/**
 * Canonical form of a path that may not exist yet: the nearest existing
 * ancestor is canonicalized and the remaining segments are appended.
 */
export async function canonicalizeLoose(absolutePath) {
    const platform = hostPlatform();
    let current = platform.path.normalize(absolutePath);
    const rest = [];
    for (;;) {
        try {
            const canonical = await canonicalize(current);
            return rest.length > 0 ? platform.path.join(canonical, ...rest.reverse()) : canonical;
        }
        catch (error) {
            if (!isWorkspaceError(error, "PATH_NOT_FOUND"))
                throw error;
            const parent = platform.path.dirname(current);
            if (parent === current)
                throw error;
            rest.push(platform.path.basename(current));
            current = parent;
        }
    }
}
