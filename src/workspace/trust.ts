/**
 * Configuration trust.
 *
 * The workspace configuration lives inside the workspace, so it can be changed
 * by anything that writes there: a `git pull`, another tool, or a malicious
 * commit. The plugin therefore records the SHA-256 fingerprint of every
 * configuration it writes (or that the user explicitly approves) in OpenCode's
 * plugin storage, which lives outside the workspace. A configuration whose
 * fingerprint is not recorded is "untrusted": its repositories are shown to the
 * user for review but are not loaded into agent context or tools, and the
 * plugin refuses to modify it until the user runs `/repo trust <fingerprint>`.
 */
import { createHash } from "node:crypto"

/** Minimal key-value contract satisfied by OpenCode's `ctx.storage`. */
export interface KeyValueStore {
  get(key: string): Promise<unknown>
  set(key: string, value: string | number | boolean | null | { readonly [key: string]: string | number }): Promise<void>
  remove(key: string): Promise<void>
}

export class MemoryStore implements KeyValueStore {
  readonly #data = new Map<string, unknown>()
  get(key: string): Promise<unknown> {
    return Promise.resolve(this.#data.get(key))
  }
  set(key: string, value: unknown): Promise<void> {
    this.#data.set(key, JSON.parse(JSON.stringify(value)) as unknown)
    return Promise.resolve()
  }
  remove(key: string): Promise<void> {
    this.#data.delete(key)
    return Promise.resolve()
  }
}

const FINGERPRINT = /^[0-9a-f]{64}$/
export const MIN_FINGERPRINT_PREFIX = 12

export function shortFingerprint(value: string): string {
  return value.slice(0, MIN_FINGERPRINT_PREFIX)
}

export class TrustStore {
  readonly #store: KeyValueStore

  constructor(store: KeyValueStore) {
    this.#store = store
  }

  #key(configPath: string): string {
    return `trust/v1/${createHash("sha256").update(configPath).digest("hex").slice(0, 40)}`
  }

  async trustedFingerprint(configPath: string): Promise<string | undefined> {
    const value = await this.#store.get(this.#key(configPath))
    if (typeof value !== "object" || value === null) return undefined
    const fp = (value as { fingerprint?: unknown }).fingerprint
    return typeof fp === "string" && FINGERPRINT.test(fp) ? fp : undefined
  }

  async isTrusted(configPath: string, fingerprint: string | undefined): Promise<boolean> {
    if (fingerprint === undefined) return true // No file: nothing to trust.
    return (await this.trustedFingerprint(configPath)) === fingerprint
  }

  async trust(configPath: string, fingerprint: string): Promise<void> {
    if (!FINGERPRINT.test(fingerprint)) throw new TypeError("Invalid fingerprint.")
    await this.#store.set(this.#key(configPath), { fingerprint, trustedAt: new Date().toISOString() })
  }

  async forget(configPath: string): Promise<void> {
    await this.#store.remove(this.#key(configPath))
  }
}
