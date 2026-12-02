/** Minimal key-value contract satisfied by OpenCode's `ctx.storage`. */
export interface KeyValueStore {
    get(key: string): Promise<unknown>;
    set(key: string, value: string | number | boolean | null | {
        readonly [key: string]: string | number;
    }): Promise<void>;
    remove(key: string): Promise<void>;
}
export declare class MemoryStore implements KeyValueStore {
    #private;
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
}
export declare const MIN_FINGERPRINT_PREFIX = 12;
export declare function shortFingerprint(value: string): string;
export declare class TrustStore {
    #private;
    constructor(store: KeyValueStore);
    trustedFingerprint(configPath: string): Promise<string | undefined>;
    isTrusted(configPath: string, fingerprint: string | undefined): Promise<boolean>;
    trust(configPath: string, fingerprint: string): Promise<void>;
    forget(configPath: string): Promise<void>;
}
