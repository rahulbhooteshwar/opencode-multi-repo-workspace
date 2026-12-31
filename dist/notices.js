/**
 * Splits `/repo` output into session notices that every OpenCode client can show in full.
 *
 * The desktop and web apps draw a notice as a single line and cut off the rest: line breaks inside a notice are not
 * shown and it can't be expanded. So each line of output becomes its own notice, wrapped to a width that fits.
 */
/** Characters that fit on one notice line in the desktop app's session column. */
export const NOTICE_WIDTH = 100;
/** Upper bound on notices per command, so a large diff doesn't flood the session. */
export const MAX_NOTICES = 40;
/** Wraps at spaces, indenting continuation lines. Words longer than the width are split. */
export function wrapLine(line, width = NOTICE_WIDTH) {
    if (line.length <= width)
        return [line];
    const indent = " ".repeat(Math.min((/^ */.exec(line)?.[0].length ?? 0) + 2, 12));
    const lines = [];
    let rest = line;
    while (rest.length > width) {
        const space = rest.lastIndexOf(" ", width);
        // Only break at a space that leaves a reasonably full line (and never inside the indentation).
        const at = space > width / 3 ? space : width;
        lines.push(rest.slice(0, at).trimEnd());
        rest = indent + rest.slice(at).trimStart();
    }
    if (rest.trim().length > 0)
        lines.push(rest);
    return lines;
}
/**
 * The notices for one command: the first is headed by `label`. Output beyond `MAX_NOTICES` goes into the last notice,
 * which the terminal UI still shows completely.
 */
export function toNotices(label, text) {
    const lines = [];
    let fenced = false;
    for (const line of text.split("\n")) {
        if (line.startsWith("```"))
            fenced = !fenced;
        if (line.trim().length === 0)
            continue;
        // Patches are kept verbatim.
        if (fenced)
            lines.push(line);
        else
            lines.push(...wrapLine(lines.length === 0 ? `${label}: ${line}` : line));
    }
    if (lines.length === 0)
        return [label];
    if (lines.length <= MAX_NOTICES)
        return lines;
    const shown = lines.slice(0, MAX_NOTICES - 1);
    const rest = lines.slice(MAX_NOTICES - 1);
    return [...shown, [`… ${rest.length} more lines (shown in full in the terminal UI)`, ...rest].join("\n")];
}
