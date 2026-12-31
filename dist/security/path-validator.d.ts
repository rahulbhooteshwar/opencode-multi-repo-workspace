import path from "node:path";
import { WorkspaceError } from "../utils/errors.ts";
export declare const MAX_PATH_LENGTH = 4096;
export interface PathPlatform {
    readonly caseInsensitive: boolean;
    readonly path: path.PlatformPath;
}
export declare function hostPlatform(): PathPlatform;
/** Throws INVALID_PATH unless `input` is a plausible path string. */
export declare function assertSafePathInput(input: unknown, label?: string): asserts input is string;
/** True when the string contains characters that are unsafe to display or inject into prompts. */
export declare function hasControlCharacters(value: string): boolean;
/** Expands a leading `~` or `~/` (and `~\` on Windows) to the user's home directory. */
export declare function expandHome(input: string, home?: string, platform?: PathPlatform): string;
/** The inverse of `expandHome`, for display: paths in the home directory start with `~`. */
export declare function abbreviateHome(p: string, home?: string, platform?: PathPlatform): string;
/**
 * Resolves a user-supplied path against `base` without touching the file
 * system. The result is absolute and lexically normalized (no `.`/`..`).
 */
export declare function resolveUserPath(input: string, base: string, platform?: PathPlatform): string;
/**
 * Segment-aware containment: true when `child` equals `parent` or lies inside
 * it. Both arguments must be absolute. Never uses string prefixes.
 */
export declare function isWithin(parent: string, child: string, platform?: PathPlatform): boolean;
/** Lexical equality of two absolute paths, honoring platform case rules. */
export declare function samePath(a: string, b: string, platform?: PathPlatform): boolean;
/** Path of `child` relative to `parent`, using `/` separators (for display and config). */
export declare function relativePosix(parent: string, child: string, platform?: PathPlatform): string;
export declare function toPosix(p: string, platform?: PathPlatform): string;
/** Maps file-system errors to typed, human-readable errors. */
export declare function mapFsError(error: unknown, target: string): WorkspaceError;
/** Canonical absolute path with every symlink resolved. Throws typed errors. */
export declare function canonicalize(absolutePath: string): Promise<string>;
/** Canonicalizes and requires the target to be a directory. */
export declare function canonicalDirectory(absolutePath: string): Promise<string>;
/** File identity (device + inode). Two paths with the same identity are the same object. */
export interface FileIdentity {
    readonly dev: number;
    readonly ino: number;
}
export declare function fileIdentity(p: string): Promise<FileIdentity | undefined>;
export declare function sameIdentity(a: FileIdentity | undefined, b: FileIdentity | undefined): boolean;
/** True when `p` itself (not its target) is a symbolic link. */
export declare function isSymlink(p: string): Promise<boolean>;
/**
 * Resolves `relativeInside` beneath `root` and guarantees the canonical result
 * stays within the canonical `root` (symlinks are followed, then checked).
 * Rejects absolute inputs and traversal that escapes the boundary.
 */
export declare function resolveWithinBoundary(root: string, relativeInside: string, platform?: PathPlatform): Promise<string>;
/** `O_NOFOLLOW` where supported (not on Windows). */
export declare const O_NOFOLLOW: number;
/** `O_NONBLOCK` keeps opening a FIFO from blocking forever. */
export declare const O_NONBLOCK: number;
