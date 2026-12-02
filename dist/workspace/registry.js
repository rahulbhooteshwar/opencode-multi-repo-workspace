/**
 * Repository registry: validation, registration, removal, resolution and trust.
 *
 * Registering a repository records metadata only. It never changes OpenCode
 * permissions, never touches the repository's `.git` directory, and never
 * implies that the agent may access the repository's files.
 */
import { lstat } from "node:fs/promises";
import path from "node:path";
import { GitClient } from "../git/git-client.js";
import { detectRepositoryRoot } from "../git/repository.js";
import { assertSafePathInput, canonicalDirectory, canonicalize, expandHome, fileIdentity, hasControlCharacters, hostPlatform, isWithin, mapFsError, relativePosix, sameIdentity, samePath, } from "../security/path-validator.js";
import { WorkspaceError, describeError, errnoCode, isWorkspaceError } from "../utils/errors.js";
import { MAX_REPOSITORIES, validateDescription, validateRepositoryName, } from "./configuration.js";
import { MIN_FINGERPRINT_PREFIX, shortFingerprint } from "./trust.js";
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
    #trust;
    #git;
    constructor(options) {
        this.root = options.root;
        this.store = options.store;
        this.#trust = options.trust;
        this.#git = options.git ?? new GitClient();
    }
    get git() {
        return this.#git;
    }
    async state() {
        const snapshot = await this.store.read();
        const trusted = await this.#trust.isTrusted(snapshot.path, snapshot.fingerprint);
        return { root: this.root, snapshot, trusted, workspaceName: snapshot.config.workspace };
    }
    /** Resolves configured entries to paths and availability. `verifyGit` runs `git rev-parse` per repository. */
    async resolveAll(config, options) {
        const resolved = await Promise.all(config.repositories.map((entry) => this.#resolveEntry(entry, options.verifyGit)));
        // Detect entries that resolve to the same repository (e.g. a hand-edited config).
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
    /** Trusted configuration and its repositories, or CONFIG_UNTRUSTED. */
    async trustedRepositories(options) {
        const state = await this.state();
        if (!state.trusted)
            throw untrustedError(state);
        return { state, repositories: await this.resolveAll(state.snapshot.config, options) };
    }
    async get(name, options) {
        const { repositories } = await this.trustedRepositories(options);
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
        const storedPath = platform.path.isAbsolute(expanded) ? root : relativePosix(this.root, root);
        let result;
        await this.store
            .update(async (snapshot) => {
            await this.#assertMutable(snapshot);
            const config = snapshot.config;
            if (config.repositories.length >= MAX_REPOSITORIES)
                throw new WorkspaceError("CONFIG_INVALID", `At most ${MAX_REPOSITORIES} repositories can be registered.`);
            const existing = await this.resolveAll(config, { verifyGit: false });
            for (const repo of existing) {
                if (!repo.canonicalPath)
                    continue;
                const otherIdentity = await fileIdentity(repo.canonicalPath);
                if (samePath(repo.canonicalPath, root) || sameIdentity(identity, otherIdentity)) {
                    throw new WorkspaceError("DUPLICATE_REPOSITORY", `This repository is already registered as "${repo.name}" (${repo.canonicalPath}).`);
                }
            }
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
            const entry = description
                ? { name, path: storedPath, description }
                : { name, path: storedPath };
            result = { entry, canonicalPath: root, external: !isWithin(this.root, root), nestedIn, contains };
            return { ...config, repositories: [...config.repositories, entry] };
        })
            .then(async ({ after }) => {
            if (after?.fingerprint)
                await this.#trust.trust(after.path, after.fingerprint);
        });
        if (!result)
            throw new WorkspaceError("CONFIG_INVALID", "Repository was not registered.");
        return result;
    }
    async remove(name) {
        if (typeof name !== "string" || name.length === 0)
            throw new WorkspaceError("USAGE", "Repository name is required.");
        let removed;
        const { after } = await this.store.update(async (snapshot) => {
            await this.#assertMutable(snapshot);
            const folded = name.toLowerCase();
            removed = snapshot.config.repositories.find((entry) => entry.name.toLowerCase() === folded);
            if (!removed) {
                const known = snapshot.config.repositories.map((entry) => entry.name).join(", ") || "none";
                throw new WorkspaceError("UNKNOWN_REPOSITORY", `No registered repository named "${name}". Registered: ${known}.`);
            }
            return { ...snapshot.config, repositories: snapshot.config.repositories.filter((entry) => entry !== removed) };
        });
        if (after?.fingerprint)
            await this.#trust.trust(after.path, after.fingerprint);
        if (!removed)
            throw new WorkspaceError("UNKNOWN_REPOSITORY", `No registered repository named "${name}".`);
        return removed;
    }
    /**
     * Marks the current configuration as trusted, but only if its fingerprint
     * still starts with `prefix` (the value the user reviewed). This closes the
     * window between reviewing and trusting.
     */
    async trust(prefix) {
        const normalized = prefix.trim().toLowerCase();
        if (!/^[0-9a-f]+$/.test(normalized) || normalized.length < MIN_FINGERPRINT_PREFIX) {
            throw new WorkspaceError("USAGE", `Provide at least the first ${MIN_FINGERPRINT_PREFIX} characters of the fingerprint shown by /repo trust.`);
        }
        const state = await this.state();
        if (!state.snapshot.fingerprint)
            throw new WorkspaceError("USAGE", "There is no workspace configuration file to trust.");
        if (!state.snapshot.fingerprint.startsWith(normalized)) {
            throw new WorkspaceError("CONFIG_FINGERPRINT_MISMATCH", `The configuration changed since it was reviewed (current fingerprint ${shortFingerprint(state.snapshot.fingerprint)}). Review it again with /repo trust.`);
        }
        await this.#trust.trust(state.snapshot.path, state.snapshot.fingerprint);
        return { ...state, trusted: true };
    }
    async #assertMutable(snapshot) {
        if (!snapshot.exists)
            return;
        if (!(await this.#trust.isTrusted(snapshot.path, snapshot.fingerprint))) {
            throw untrustedError({ root: this.root, snapshot, trusted: false, workspaceName: snapshot.config.workspace });
        }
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
export function untrustedError(state) {
    const fp = state.snapshot.fingerprint ? shortFingerprint(state.snapshot.fingerprint) : "unknown";
    return new WorkspaceError("CONFIG_UNTRUSTED", `The workspace configuration (${state.snapshot.path}) was created or changed outside this plugin and is not trusted yet ` +
        `(fingerprint ${fp}). Review it with /repo trust, then accept it with /repo trust ${fp}.`);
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
