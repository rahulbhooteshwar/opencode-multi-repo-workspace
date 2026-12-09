import type { CommandContext } from "./context.ts";
export declare const RESET_USAGE = "/repo reset --yes";
/** Deletes this workspace's registry from OpenCode's plugin storage. Repositories and saved approvals are untouched. */
export declare function repoReset(context: CommandContext, tokens: readonly string[]): Promise<string>;
