import type { CommandContext } from "./context.ts";
export declare const ADD_USAGE = "/repo add <path> [--name <name>] [--description <text>] [--no-access]";
export declare function repoAdd(context: CommandContext, tokens: readonly string[]): Promise<string>;
