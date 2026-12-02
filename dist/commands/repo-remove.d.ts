import type { CommandContext } from "./context.ts";
export declare const REMOVE_USAGE = "/repo remove <name>";
export declare function repoRemove(context: CommandContext, tokens: readonly string[]): Promise<string>;
