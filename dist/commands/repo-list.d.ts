import type { CommandContext } from "./context.ts";
export declare const LIST_USAGE = "/repo list";
/** Shows the overview as a card where OpenCode supports it (returning no text), otherwise as a text table. */
export declare function repoList(context: CommandContext, tokens: readonly string[]): Promise<string>;
