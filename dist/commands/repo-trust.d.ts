import type { CommandContext } from "./context.ts";
export declare const TRUST_USAGE = "/repo trust [fingerprint]";
export declare function repoTrust(context: CommandContext, tokens: readonly string[]): Promise<string>;
