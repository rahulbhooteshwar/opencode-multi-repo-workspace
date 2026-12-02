import type { CommandContext } from "./context.ts";
export type { CommandContext } from "./context.ts";
export interface CommandOutcome {
    readonly ok: boolean;
    readonly subcommand: string;
    readonly text: string;
}
export declare function runRepoCommand(context: CommandContext, argumentText: string): Promise<CommandOutcome>;
