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
import { createHash } from "node:crypto"
import path from "node:path"

import { hasControlCharacters, samePath } from "../security/path-validator.ts"
import { WorkspaceError } from "../utils/errors.ts"
import {
  CONFIG_VERSION,
  MAX_WORKSPACE_NAME_LENGTH,
  serializeConfig,
  validateConfig,
  type WorkspaceConfig,
} from "./configuration.ts"

export type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json }

/** Minimal key-value contract satisfied by OpenCode's `ctx.storage`. */
export interface KeyValueStore {
  get(key: string): Promise<unknown>
  set(key: string, value: Json): Promise<void>
  remove(key: string): Promise<void>
}

/** In-memory store for tests. */
export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>()
  get(key: string): Promise<unknown> {
    return Promise.resolve(this.data.get(key))
  }
  set(key: string, value: Json): Promise<void> {
    this.data.set(key, JSON.parse(JSON.stringify(value)) as unknown)
    return Promise.resolve()
  }
  remove(key: string): Promise<void> {
    this.data.delete(key)
    return Promise.resolve()
  }
}

export const STORAGE_PREFIX = "workspace/v1/"

export function storageKey(root: string): string {
  return STORAGE_PREFIX + createHash("sha256").update(root).digest("hex").slice(0, 40)
}

export interface RegistrySnapshot {
  readonly exists: boolean
  readonly config: WorkspaceConfig
  /** Where the registry is kept, for display. */
  readonly location: string
}

const STORED_KEYS = new Set(["root", "updatedAt", "config"])

// Serializes updates per storage key within this process (one OpenCode server process serves a user's sessions).
const queues = new Map<string, Promise<unknown>>()

export class WorkspaceStore {
  readonly root: string
  readonly key: string
  readonly #kv: KeyValueStore
  #revision = 0

  constructor(root: string, kv: KeyValueStore) {
    this.root = root
    this.key = storageKey(root)
    this.#kv = kv
  }

  /** Human-readable description of where the registry lives. */
  get location(): string {
    return `OpenCode plugin storage (opencode.db), key ${this.key}`
  }

  /** Changes whenever this instance writes; used for cheap cache invalidation. */
  get revision(): number {
    return this.#revision
  }

  defaultConfig(): WorkspaceConfig {
    const name = path.basename(this.root).slice(0, MAX_WORKSPACE_NAME_LENGTH).trim()
    return Object.freeze({
      version: CONFIG_VERSION,
      workspace: name && !hasControlCharacters(name) ? name : "workspace",
      repositories: Object.freeze([]),
    })
  }

  async read(): Promise<RegistrySnapshot> {
    const raw = await this.#kv.get(this.key)
    if (raw === undefined || raw === null) {
      return { exists: false, config: this.defaultConfig(), location: this.location }
    }
    if (typeof raw !== "object" || Array.isArray(raw)) throw invalid("the stored value is not an object")
    const record = raw as Record<string, unknown>
    for (const key of Object.keys(record)) {
      if (!STORED_KEYS.has(key)) throw invalid(`unexpected field ${JSON.stringify(key.slice(0, 64))}`)
    }
    if (typeof record["root"] !== "string" || !samePath(record["root"], this.root)) {
      throw invalid("it belongs to a different workspace root")
    }
    let config: WorkspaceConfig
    try {
      config = validateConfig(record["config"])
    } catch (error) {
      throw invalid(error instanceof Error ? error.message : String(error))
    }
    return { exists: true, config, location: this.location }
  }

  /**
   * Read-modify-write, serialized per workspace. `mutate` returns the new configuration, or `undefined` to leave
   * the registry unchanged.
   */
  update(
    mutate: (snapshot: RegistrySnapshot) => Promise<WorkspaceConfig | undefined> | WorkspaceConfig | undefined,
  ): Promise<{ before: RegistrySnapshot; after: RegistrySnapshot | undefined }> {
    const run = async () => {
      const before = await this.read()
      const next = await mutate(before)
      if (next === undefined) return { before, after: undefined }
      const config = validateConfig(JSON.parse(serializeConfig(next)) as unknown)
      const value: Json = {
        root: this.root,
        updatedAt: new Date().toISOString(),
        config: JSON.parse(serializeConfig(config)) as Json,
      }
      await this.#kv.set(this.key, value)
      this.#revision++
      return { before, after: { exists: true, config, location: this.location } }
    }
    const previous = queues.get(this.key) ?? Promise.resolve()
    const result = previous.then(run, run)
    const settled = result.catch(() => undefined)
    queues.set(this.key, settled)
    void settled.then(() => {
      if (queues.get(this.key) === settled) queues.delete(this.key)
    })
    return result
  }

  /** Deletes this workspace's registry. */
  async clear(): Promise<void> {
    await this.#kv.remove(this.key)
    this.#revision++
  }
}

function invalid(reason: string): WorkspaceError {
  return new WorkspaceError(
    "CONFIG_INVALID",
    `The stored workspace registry is invalid (${reason}); refusing to use it. Run /repo reset to start over.`,
  )
}
