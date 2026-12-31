/** Plain-text tables. Columns line up in monospaced clients; separators keep rows readable in proportional fonts. */
/** Shortens in the middle, keeping more of the end: the last part of a path or branch identifies it. */
export declare function shorten(value: string, max: number): string;
/**
 * Formats rows to at most `width` characters where possible: the last column is dropped when it doesn't fit, then the
 * widest cells are shortened.
 */
export declare function formatTable(header: readonly string[], rows: readonly (readonly string[])[], width: number): string[];
