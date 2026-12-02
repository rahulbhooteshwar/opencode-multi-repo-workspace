import type { CommandContext } from "./context.ts";
export declare const LIST_USAGE = "/repo list";
export declare function repoList(context: CommandContext, tokens: readonly string[]): Promise<string>;
