/**
 * Workspace configuration: `<workspace>/.opencode/multi-repo-workspace.json`.
 *
 * Security properties:
 * - Fixed location; no option or config value can point the plugin at another file.
 * - Strict schema: unknown fields, wrong types, duplicate names, control
 *   characters and oversized values are rejected (the whole file is refused).
 * - Values are data only. Nothing in the file is executed, interpreted as a
 *   command, or turned into a permission rule.
 * - Reads refuse symlinked `.opencode` directories and config files, open with
 *   O_NOFOLLOW where supported, verify a regular file, and cap the size.
 * - Writes are atomic (exclusive temp file + fsync + rename) with mode 0600,
 *   serialized across processes by an exclusive lock file.
 */
import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { O_NOFOLLOW, O_NONBLOCK, hasControlCharacters } from "../security/path-validator.js";
import { WorkspaceError, errnoCode } from "../utils/errors.js";
export const CONFIG_DIRECTORY = ".opencode";
export const CONFIG_FILENAME = "multi-repo-workspace.json";
export const CONFIG_VERSION = 1;
export const MAX_CONFIG_BYTES = 256 * 1024;
export const MAX_REPOSITORIES = 64;
export const MAX_DESCRIPTION_LENGTH = 300;
export const MAX_WORKSPACE_NAME_LENGTH = 64;
const MAX_REPOSITORY_PATH_LENGTH = 4096;
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;
const TOP_LEVEL_KEYS = new Set(["$schema", "version", "workspace", "repositories"]);
const REPOSITORY_KEYS = new Set(["name", "path", "description"]);
/** Validates a repository name. Names are identifiers: safe to print, to use in tool input, and to put in prompts. */
export function validateRepositoryName(name) {
    if (typeof name !== "string")
        throw new WorkspaceError("INVALID_NAME", "Repository name must be a string.");
    if (!NAME_PATTERN.test(name) || name === "." || name === "..") {
        throw new WorkspaceError("INVALID_NAME", `Invalid repository name ${JSON.stringify(name.slice(0, 80))}: use 1-63 letters, digits, '.', '_' or '-', starting with a letter or digit.`);
    }
    return name;
}
export function validateDescription(description) {
    if (typeof description !== "string")
        throw new WorkspaceError("INVALID_DESCRIPTION", "Repository description must be a string.");
    const trimmed = description.trim();
    if (trimmed.length > MAX_DESCRIPTION_LENGTH)
        throw new WorkspaceError("INVALID_DESCRIPTION", `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters.`);
    if (hasControlCharacters(trimmed))
        throw new WorkspaceError("INVALID_DESCRIPTION", "Description must be a single line without control characters.");
    return trimmed;
}
export function validateWorkspaceName(name) {
    if (typeof name !== "string")
        throw new WorkspaceError("CONFIG_INVALID", "`workspace` must be a string.");
    const trimmed = name.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_WORKSPACE_NAME_LENGTH || hasControlCharacters(trimmed)) {
        throw new WorkspaceError("CONFIG_INVALID", `\`workspace\` must be 1-${MAX_WORKSPACE_NAME_LENGTH} printable characters on one line.`);
    }
    return trimmed;
}
function validateRepositoryPath(value, index) {
    if (typeof value !== "string" || value.trim().length === 0)
        throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}].path must be a non-empty string.`);
    if (value.length > MAX_REPOSITORY_PATH_LENGTH || value.includes("\0") || hasControlCharacters(value))
        throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}].path is malformed.`);
    return value;
}
function isPlainObject(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value))
        return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}
/** Strictly validates parsed JSON and returns a fresh, frozen configuration object. */
export function validateConfig(raw) {
    if (!isPlainObject(raw))
        throw new WorkspaceError("CONFIG_INVALID", "Configuration must be a JSON object.");
    for (const key of Object.keys(raw)) {
        if (!TOP_LEVEL_KEYS.has(key))
            throw new WorkspaceError("CONFIG_INVALID", `Unexpected configuration field: ${JSON.stringify(key.slice(0, 64))}.`);
    }
    if (raw["version"] !== CONFIG_VERSION)
        throw new WorkspaceError("CONFIG_INVALID", `Unsupported configuration version (expected ${CONFIG_VERSION}).`);
    if (raw["$schema"] !== undefined && typeof raw["$schema"] !== "string")
        throw new WorkspaceError("CONFIG_INVALID", "`$schema` must be a string.");
    const workspace = validateWorkspaceName(raw["workspace"]);
    const list = raw["repositories"];
    if (!Array.isArray(list))
        throw new WorkspaceError("CONFIG_INVALID", "`repositories` must be an array.");
    if (list.length > MAX_REPOSITORIES)
        throw new WorkspaceError("CONFIG_INVALID", `At most ${MAX_REPOSITORIES} repositories are supported.`);
    const seen = new Set();
    const repositories = list.map((item, index) => {
        if (!isPlainObject(item))
            throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}] must be an object.`);
        for (const key of Object.keys(item)) {
            if (!REPOSITORY_KEYS.has(key))
                throw new WorkspaceError("CONFIG_INVALID", `Unexpected field in repositories[${index}]: ${JSON.stringify(key.slice(0, 64))}.`);
        }
        let name;
        try {
            name = validateRepositoryName(item["name"]);
        }
        catch (error) {
            throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}].name: ${error.message}`);
        }
        const folded = name.toLowerCase();
        if (seen.has(folded))
            throw new WorkspaceError("CONFIG_INVALID", `Duplicate repository name: ${name}.`);
        seen.add(folded);
        const repoPath = validateRepositoryPath(item["path"], index);
        if (item["description"] === undefined)
            return Object.freeze({ name, path: repoPath });
        let description;
        try {
            description = validateDescription(item["description"]);
        }
        catch (error) {
            throw new WorkspaceError("CONFIG_INVALID", `repositories[${index}].description: ${error.message}`);
        }
        return Object.freeze(description ? { name, path: repoPath, description } : { name, path: repoPath });
    });
    return Object.freeze({ version: CONFIG_VERSION, workspace, repositories: Object.freeze(repositories) });
}
export function serializeConfig(config) {
    const ordered = {
        version: config.version,
        workspace: config.workspace,
        repositories: config.repositories.map((entry) => entry.description
            ? { name: entry.name, path: entry.path, description: entry.description }
            : { name: entry.name, path: entry.path }),
    };
    return JSON.stringify(ordered, null, 2) + "\n";
}
export function fingerprint(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export class ConfigStore {
    root;
    directory;
    file;
    #lockFile;
    #lockTimeoutMs;
    #staleLockMs;
    /** In-process serialization in front of the cross-process lock file. */
    #queue = Promise.resolve();
    constructor(workspaceRoot, options = {}) {
        this.root = workspaceRoot;
        this.directory = path.join(workspaceRoot, CONFIG_DIRECTORY);
        this.file = path.join(this.directory, CONFIG_FILENAME);
        this.#lockFile = `${this.file}.lock`;
        this.#lockTimeoutMs = options.lockTimeoutMs ?? 5_000;
        this.#staleLockMs = options.staleLockMs ?? 30_000;
    }
    defaultConfig() {
        const name = path.basename(this.root).slice(0, MAX_WORKSPACE_NAME_LENGTH).trim();
        return Object.freeze({
            version: CONFIG_VERSION,
            workspace: name && !hasControlCharacters(name) ? name : "workspace",
            repositories: Object.freeze([]),
        });
    }
    /** Throws CONFIG_UNSAFE if `.opencode` exists but is not a real directory. Returns false when absent. */
    async #checkDirectory() {
        try {
            const info = await lstat(this.directory);
            if (info.isSymbolicLink())
                throw new WorkspaceError("CONFIG_UNSAFE", `${this.directory} is a symbolic link; refusing to use it for workspace configuration.`);
            if (!info.isDirectory())
                throw new WorkspaceError("CONFIG_UNSAFE", `${this.directory} is not a directory.`);
            return true;
        }
        catch (error) {
            if (errnoCode(error) === "ENOENT")
                return false;
            throw error;
        }
    }
    /** Reads and validates the configuration. A missing file yields the default (empty) configuration. */
    async read() {
        if (!(await this.#checkDirectory())) {
            return { exists: false, config: this.defaultConfig(), fingerprint: undefined, path: this.file };
        }
        let linkInfo;
        try {
            linkInfo = await lstat(this.file);
        }
        catch (error) {
            if (errnoCode(error) === "ENOENT")
                return { exists: false, config: this.defaultConfig(), fingerprint: undefined, path: this.file };
            throw new WorkspaceError("CONFIG_UNSAFE", `Cannot inspect ${this.file}.`, { cause: error });
        }
        if (linkInfo.isSymbolicLink())
            throw new WorkspaceError("CONFIG_UNSAFE", `${this.file} is a symbolic link; refusing to read it.`);
        if (!linkInfo.isFile())
            throw new WorkspaceError("CONFIG_UNSAFE", `${this.file} is not a regular file.`);
        let handle;
        try {
            handle = await open(this.file, fsConstants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
        }
        catch (error) {
            if (errnoCode(error) === "ELOOP")
                throw new WorkspaceError("CONFIG_UNSAFE", `${this.file} is a symbolic link; refusing to read it.`);
            throw new WorkspaceError("CONFIG_UNSAFE", `Cannot open ${this.file}.`, { cause: error });
        }
        let bytes;
        try {
            const info = await handle.stat();
            // The opened object must be the same regular file we inspected (TOCTOU check).
            if (!info.isFile() || info.ino !== linkInfo.ino || info.dev !== linkInfo.dev)
                throw new WorkspaceError("CONFIG_UNSAFE", `${this.file} changed while it was being opened.`);
            if (info.size > MAX_CONFIG_BYTES)
                throw new WorkspaceError("CONFIG_INVALID", `${this.file} is larger than ${MAX_CONFIG_BYTES} bytes.`);
            const buffer = Buffer.alloc(MAX_CONFIG_BYTES + 1);
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
            if (bytesRead > MAX_CONFIG_BYTES)
                throw new WorkspaceError("CONFIG_INVALID", `${this.file} is larger than ${MAX_CONFIG_BYTES} bytes.`);
            bytes = buffer.subarray(0, bytesRead);
        }
        finally {
            await handle.close();
        }
        let parsed;
        try {
            parsed = JSON.parse(bytes.toString("utf8"));
        }
        catch {
            throw new WorkspaceError("CONFIG_INVALID", `${this.file} is not valid JSON.`);
        }
        return { exists: true, config: validateConfig(parsed), fingerprint: fingerprint(bytes), path: this.file };
    }
    /**
     * Read-modify-write under the lock. `mutate` receives the current validated
     * snapshot and returns the new configuration (or `undefined` to abort
     * without writing). `guard` runs on the snapshot before mutation and may throw.
     */
    async update(mutate) {
        const run = async () => {
            await this.#ensureDirectory();
            const release = await this.#acquireLock();
            try {
                const before = await this.read();
                const next = await mutate(before);
                if (next === undefined)
                    return { before, after: undefined };
                const validated = validateConfig(JSON.parse(serializeConfig(next)));
                const text = serializeConfig(validated);
                await this.#atomicWrite(text);
                return {
                    before,
                    after: {
                        exists: true,
                        config: validated,
                        fingerprint: fingerprint(Buffer.from(text, "utf8")),
                        path: this.file,
                    },
                };
            }
            finally {
                await release();
            }
        };
        const result = this.#queue.then(run, run);
        this.#queue = result.catch(() => undefined);
        return result;
    }
    async #ensureDirectory() {
        if (await this.#checkDirectory())
            return;
        try {
            await mkdir(this.directory, { mode: 0o700 });
        }
        catch (error) {
            if (errnoCode(error) !== "EEXIST")
                throw new WorkspaceError("CONFIG_UNSAFE", `Cannot create ${this.directory}.`, { cause: error });
        }
        await this.#checkDirectory();
    }
    async #acquireLock() {
        const deadline = Date.now() + this.#lockTimeoutMs;
        const token = `${process.pid}:${randomBytes(8).toString("hex")}`;
        let delay = 10;
        for (;;) {
            try {
                const handle = await open(this.#lockFile, "wx", 0o600);
                try {
                    await handle.writeFile(token);
                }
                finally {
                    await handle.close();
                }
                return async () => {
                    try {
                        await unlink(this.#lockFile);
                    }
                    catch {
                        // Already removed (e.g. judged stale by another process).
                    }
                };
            }
            catch (error) {
                if (errnoCode(error) !== "EEXIST")
                    throw new WorkspaceError("CONFIG_UNSAFE", `Cannot create lock file ${this.#lockFile}.`, { cause: error });
            }
            try {
                const info = await lstat(this.#lockFile);
                if (Date.now() - info.mtimeMs > this.#staleLockMs) {
                    await unlink(this.#lockFile).catch(() => undefined);
                    continue;
                }
            }
            catch {
                continue; // Lock disappeared; retry immediately.
            }
            if (Date.now() >= deadline)
                throw new WorkspaceError("CONFIG_LOCKED", `Workspace configuration is locked by another process (${this.#lockFile}).`);
            await sleep(delay);
            delay = Math.min(delay * 2, 200);
        }
    }
    async #atomicWrite(text) {
        // Refuse to replace anything that is not a regular file (or absent).
        try {
            const info = await lstat(this.file);
            if (info.isSymbolicLink() || !info.isFile())
                throw new WorkspaceError("CONFIG_UNSAFE", `${this.file} is not a regular file; refusing to overwrite it.`);
        }
        catch (error) {
            if (errnoCode(error) !== "ENOENT")
                throw error;
        }
        const temp = path.join(this.directory, `.${CONFIG_FILENAME}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
        const handle = await open(temp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | O_NOFOLLOW, 0o600);
        try {
            await handle.writeFile(text, "utf8");
            await handle.sync();
        }
        catch (error) {
            await handle.close();
            await unlink(temp).catch(() => undefined);
            throw error;
        }
        await handle.close();
        try {
            await rename(temp, this.file);
        }
        catch (error) {
            await unlink(temp).catch(() => undefined);
            throw error;
        }
        if (process.platform !== "win32") {
            try {
                const dir = await open(this.directory, fsConstants.O_RDONLY);
                try {
                    await dir.sync();
                }
                finally {
                    await dir.close();
                }
            }
            catch {
                // Directory fsync is best effort.
            }
        }
    }
    /** Last-modified marker used for cheap cache invalidation. */
    async marker() {
        try {
            const info = await stat(this.file);
            return `${info.mtimeMs}:${info.size}:${info.ino}`;
        }
        catch {
            return "absent";
        }
    }
}
