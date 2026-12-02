export declare function tokenize(text: string): string[];
export interface FlagSpec {
    readonly [flag: string]: "string" | "boolean";
}
export interface ParsedArgs {
    readonly positionals: readonly string[];
    readonly flags: Readonly<Record<string, string | boolean>>;
}
export declare function parseArgs(tokens: readonly string[], spec: FlagSpec): ParsedArgs;
export declare function stringFlag(args: ParsedArgs, name: string): string | undefined;
export declare function booleanFlag(args: ParsedArgs, name: string): boolean;
export declare function expectPositionals(args: ParsedArgs, min: number, max: number, usage: string): void;
