/**
 * Workspace registry persistence in OpenCode's own plugin storage (`ctx.storage`).
 *
 * OpenCode keeps plugin storage in its database (`opencode.db`, next to its project and session records), scoped to
 * this plugin. Each workspace gets one entry, keyed by a hash of the workspace's canonical root directory. Nothing is
 * written into the project, so there is no file a commit, a `git pull` or another tool could change.
 *
 * Defense in depth: the stored value is still validated strictly on every read (unknown fields, wrong types and
 * malformed entries are refused), it must name the same root it is stored under, and values are only data. Nothing
 * in it is executed or turned into a permission rule.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { hasControlCharacters, samePath } from "../security/path-validator.js";
import { WorkspaceError } from "../utils/errors.js";
import { CONFIG_VERSION, MAX_WORKSPACE_NAME_LENGTH, serializeConfig, validateConfig, } from "./configuration.js";
/** In-memory store for tests. */
export class MemoryStore {
    data = new Map();
    get(key) {
        return Promise.resolve(this.data.get(key));
    }
    set(key, value) {
        this.data.set(key, JSON.parse(JSON.stringify(value)));
        return Promise.resolve();
    }
    remove(key) {
        this.data.delete(key);
        return Promise.resolve();
    }
}
export const STORAGE_PREFIX = "workspace/v1/";
export function storageKey(root) {
    return STORAGE_PREFIX + createHash("sha256").update(root).digest("hex").slice(0, 40);
}
const STORED_KEYS = new Set(["root", "updatedAt", "config"]);
// Serializes updates per storage key within this process (one OpenCode server process serves a user's sessions).
const queues = new Map();
export class WorkspaceStore {
    root;
    key;
    #kv;
    #revision = 0;
    constructor(root, kv) {
        this.root = root;
        this.key = storageKey(root);
        this.#kv = kv;
    }
    /** Human-readable description of where the registry lives. */
    get location() {
        return `OpenCode plugin storage (opencode.db), key ${this.key}`;
    }
    /** Changes whenever this instance writes; used for cheap cache invalidation. */
    get revision() {
        return this.#revision;
    }
    defaultConfig() {
        const name = path.basename(this.root).slice(0, MAX_WORKSPACE_NAME_LENGTH).trim();
        return Object.freeze({
            version: CONFIG_VERSION,
            workspace: name && !hasControlCharacters(name) ? name : "workspace",
            repositories: Object.freeze([]),
        });
    }
    async read() {
        const raw = await this.#kv.get(this.key);
        if (raw === undefined || raw === null) {
            return { exists: false, config: this.defaultConfig(), location: this.location };
        }
        if (typeof raw !== "object" || Array.isArray(raw))
            throw invalid("the stored value is not an object");
        const record = raw;
        for (const key of Object.keys(record)) {
            if (!STORED_KEYS.has(key))
                throw invalid(`unexpected field ${JSON.stringify(key.slice(0, 64))}`);
        }
        if (typeof record["root"] !== "string" || !samePath(record["root"], this.root)) {
            throw invalid("it belongs to a different workspace root");
        }
        let config;
        try {
            config = validateConfig(record["config"]);
        }
        catch (error) {
            throw invalid(error instanceof Error ? error.message : String(error));
        }
        return { exists: true, config, location: this.location };
    }
    /**
     * Read-modify-write, serialized per workspace. `mutate` returns the new configuration, or `undefined` to leave
     * the registry unchanged.
     */
    update(mutate) {
        const run = async () => {
            const before = await this.read();
            const next = await mutate(before);
            if (next === undefined)
                return { before, after: undefined };
            const config = validateConfig(JSON.parse(serializeConfig(next)));
            const value = {
                root: this.root,
                updatedAt: new Date().toISOString(),
                config: JSON.parse(serializeConfig(config)),
            };
            await this.#kv.set(this.key, value);
            this.#revision++;
            return { before, after: { exists: true, config, location: this.location } };
        };
        const previous = queues.get(this.key) ?? Promise.resolve();
        const result = previous.then(run, run);
        const settled = result.catch(() => undefined);
        queues.set(this.key, settled);
        void settled.then(() => {
            if (queues.get(this.key) === settled)
                queues.delete(this.key);
        });
        return result;
    }
    /** Deletes this workspace's registry. */
    async clear() {
        await this.#kv.remove(this.key);
        this.#revision++;
    }
}
function invalid(reason) {
    return new WorkspaceError("CONFIG_INVALID", `The stored workspace registry is invalid (${reason}); refusing to use it. Run /repo reset to start over.`);
}
