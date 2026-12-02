import type { CommandContext } from "./context.ts";
export declare const STATUS_USAGE = "/repo status [name]";
export declare function repoStatus(context: CommandContext, tokens: readonly string[]): Promise<string>;
