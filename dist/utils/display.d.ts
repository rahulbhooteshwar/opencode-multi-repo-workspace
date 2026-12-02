/**
 * Output sanitization. Everything the plugin shows ends up both in a terminal
 * and in the model's context, so control characters (terminal escape
 * sequences, carriage returns, embedded newlines in file names) are rendered
 * as visible escapes instead of being passed through.
 */
/** For single-line values such as file names, branch names and commit subjects. */
export declare function displayValue(value: string): string;
/** For multi-line report text: keeps newlines and tabs, escapes every other control character. */
export declare function displayText(text: string): string;
