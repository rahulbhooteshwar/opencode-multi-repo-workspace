import { type WorkspaceConfig } from "./configuration.ts";
export type Json = string | number | boolean | null | readonly Json[] | {
    readonly [key: string]: Json;
};
/** Minimal key-value contract satisfied by OpenCode's `ctx.storage`. */
export interface KeyValueStore {
    get(key: string): Promise<unknown>;
    set(key: string, value: Json): Promise<void>;
    remove(key: string): Promise<void>;
}
/** In-memory store for tests. */
export declare class MemoryStore implements KeyValueStore {
    readonly data: Map<string, unknown>;
    get(key: string): Promise<unknown>;
    set(key: string, value: Json): Promise<void>;
    remove(key: string): Promise<void>;
}
export declare const STORAGE_PREFIX = "workspace/v1/";
export declare function storageKey(root: string): string;
export interface RegistrySnapshot {
    readonly exists: boolean;
    readonly config: WorkspaceConfig;
    /** Where the registry is kept, for display. */
    readonly location: string;
}
export declare class WorkspaceStore {
    #private;
    readonly root: string;
    readonly key: string;
    constructor(root: string, kv: KeyValueStore);
    /** Human-readable description of where the registry lives. */
    get location(): string;
    /** Changes whenever this instance writes; used for cheap cache invalidation. */
    get revision(): number;
    defaultConfig(): WorkspaceConfig;
    read(): Promise<RegistrySnapshot>;
    /**
     * Read-modify-write, serialized per workspace. `mutate` returns the new configuration, or `undefined` to leave
     * the registry unchanged.
     */
    update(mutate: (snapshot: RegistrySnapshot) => Promise<WorkspaceConfig | undefined> | WorkspaceConfig | undefined): Promise<{
        before: RegistrySnapshot;
        after: RegistrySnapshot | undefined;
    }>;
    /** Deletes this workspace's registry. */
    clear(): Promise<void>;
}
