/**
 * Output sanitization. Everything the plugin shows ends up both in a terminal
 * and in the model's context, so control characters (terminal escape
 * sequences, carriage returns, embedded newlines in file names) are rendered
 * as visible escapes instead of being passed through.
 */

// eslint-disable-next-line no-control-regex
const ALL_CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g
// eslint-disable-next-line no-control-regex
const CONTROLS_EXCEPT_LAYOUT = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

function escape(ch: string): string {
  return `\\x${ch.charCodeAt(0).toString(16).padStart(2, "0")}`
}

/** For single-line values such as file names, branch names and commit subjects. */
export function displayValue(value: string): string {
  return value.replace(ALL_CONTROLS, escape)
}

/** For multi-line report text: keeps newlines and tabs, escapes every other control character. */
export function displayText(text: string): string {
  return text.replace(CONTROLS_EXCEPT_LAYOUT, escape)
}
