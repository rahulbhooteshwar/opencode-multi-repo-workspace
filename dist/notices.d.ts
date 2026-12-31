/**
 * Splits `/repo` output into session notices that every OpenCode client can show in full.
 *
 * The desktop and web apps draw a notice as a single line and cut off the rest: line breaks inside a notice are not
 * shown and it can't be expanded. So each line of output becomes its own notice, wrapped to a width that fits.
 */
/** Characters that fit on one notice line in the desktop app's session column. */
export declare const NOTICE_WIDTH = 100;
/** Upper bound on notices per command, so a large diff doesn't flood the session. */
export declare const MAX_NOTICES = 40;
/** Wraps at spaces, indenting continuation lines. Words longer than the width are split. */
export declare function wrapLine(line: string, width?: number): string[];
/**
 * The notices for one command: the first is headed by `label`. Output beyond `MAX_NOTICES` goes into the last notice,
 * which the terminal UI still shows completely.
 */
export declare function toNotices(label: string, text: string): string[];
