import type { CommandContext } from "./context.ts";
export declare const ACCESS_USAGE = "/repo access <name>";
export declare function repoAccess(context: CommandContext, tokens: readonly string[]): Promise<string>;
