/** Plain-text tables. Columns line up in monospaced clients; separators keep rows readable in proportional fonts. */

const SEPARATOR = " │ "
const MIN_CELL = 16

/** Shortens in the middle, keeping more of the end: the last part of a path or branch identifies it. */
export function shorten(value: string, max: number): string {
  if (value.length <= max) return value
  const head = Math.floor((max - 1) / 3)
  return `${value.slice(0, head)}…${value.slice(value.length - (max - 1 - head))}`
}

/**
 * Formats rows to at most `width` characters where possible: the last column is dropped when it doesn't fit, then the
 * widest cells are shortened.
 */
export function formatTable(header: readonly string[], rows: readonly (readonly string[])[], width: number): string[] {
  let table = [header, ...rows]
  const widths = (): number[] =>
    header.slice(0, table[0]?.length).map((_, column) => Math.max(...table.map((row) => row[column]?.length ?? 0)))
  const total = (columns: readonly number[]) =>
    columns.reduce((sum, value) => sum + value, 0) + SEPARATOR.length * (columns.length - 1)

  let columns = widths()
  if (total(columns) > width && columns.length > 2) {
    table = table.map((row) => row.slice(0, -1))
    columns = widths()
  }
  while (total(columns) > width) {
    const widest = Math.max(...columns)
    if (widest <= MIN_CELL) break
    columns[columns.indexOf(widest)] = widest - 1
  }
  return table.map((row) =>
    row
      .map((cell, column) => shorten(cell, columns[column] ?? 0).padEnd(columns[column] ?? 0))
      .join(SEPARATOR)
      .trimEnd(),
  )
}
