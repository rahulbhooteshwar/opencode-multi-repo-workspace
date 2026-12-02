import type { CommandContext } from "./context.ts";
export declare const DIFF_USAGE = "/repo diff <name> [--staged | --unstaged] [--stat]";
export declare function repoDiff(context: CommandContext, tokens: readonly string[]): Promise<string>;
