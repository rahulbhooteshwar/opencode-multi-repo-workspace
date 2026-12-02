export declare const INSTRUCTION_FILES: readonly string[];
export declare const MAX_INSTRUCTION_BYTES: number;
export interface InstructionFileInfo {
    readonly name: string;
    readonly path: string;
    /** `symlink` files are reported but never read. */
    readonly kind: "file" | "symlink";
}
export declare function findInstructionFiles(root: string): Promise<InstructionFileInfo[]>;
export interface InstructionContent {
    readonly name: string;
    readonly path: string;
    readonly content: string;
    readonly truncated: boolean;
}
export declare function readInstructionFile(root: string, name: string): Promise<InstructionContent>;
