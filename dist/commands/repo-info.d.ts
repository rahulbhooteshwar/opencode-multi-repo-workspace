import type { CommandContext } from "./context.ts";
export declare const INFO_USAGE = "/repo info <name>";
export declare function repoInfo(context: CommandContext, tokens: readonly string[]): Promise<string>;
