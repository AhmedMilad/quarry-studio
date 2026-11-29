/**
 * RFC 4180-style CSV parsing: quoted fields may contain the delimiter, newlines and doubled quotes.
 * Accepts \n, \r\n and \r line endings and strips a leading UTF-8 BOM.
 */
export type CsvDelimiter = ',' | ';' | '\t' | '|'

export const CSV_DELIMITERS: { value: CsvDelimiter; label: string }[] = [
  { value: ',', label: 'Comma (,)' },
  { value: ';', label: 'Semicolon (;)' },
  { value: '\t', label: 'Tab' },
  { value: '|', label: 'Pipe (|)' }
]

export function parseCsv(text: string, delimiter: CsvDelimiter = ','): string[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let i = 0
  const n = text.length
  const endRow = (): void => {
    row.push(field)
    field = ''
    // a blank line is not a record (but a line with just a delimiter is: two empty fields)
    if (!(row.length === 1 && row[0] === '')) rows.push(row)
    row = []
  }
  while (i < n) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        quoted = false
        i++
        continue
      }
      field += ch
      i++
      continue
    }
    if (ch === '"' && field === '') {
      quoted = true
      i++
    } else if (ch === delimiter) {
      row.push(field)
      field = ''
      i++
    } else if (ch === '\n' || ch === '\r') {
      endRow()
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1
    } else {
      field += ch
      i++
    }
  }
  if (field !== '' || row.length) endRow()
  return rows
}

/** Pick the delimiter that splits the first few lines into the most consistent number of fields */
export function detectDelimiter(text: string): CsvDelimiter {
  const sample = text.slice(0, 64 * 1024)
  let best: CsvDelimiter = ','
  let bestScore = -1
  for (const { value } of CSV_DELIMITERS) {
    const rows = parseCsv(sample, value).slice(0, 20)
    if (rows.length > 1) rows.pop() // the sample may cut the last line short
    if (!rows.length) continue
    const width = rows[0].length
    if (width < 2) continue
    const consistent = rows.filter((r) => r.length === width).length / rows.length
    const score = consistent * 1000 + width
    if (score > bestScore) {
      bestScore = score
      best = value
    }
  }
  return best
}

/** Normalise a header so `First Name`, `first_name` and `firstName` all match the column `first_name` */
export function headerKey(s: string): string {
  return s
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

/**
 * For each table column, the index of the CSV column with the same (normalised) name, or -1.
 * Without a header row, columns are matched by position.
 */
export function autoMapColumns(tableColumns: string[], headers: string[] | null, csvWidth: number): number[] {
  if (!headers) return tableColumns.map((_, i) => (i < csvWidth ? i : -1))
  const keys = headers.map(headerKey)
  const used = new Set<number>()
  return tableColumns.map((c) => {
    const k = headerKey(c)
    const i = keys.findIndex((h, j) => h === k && !used.has(j))
    if (i >= 0) used.add(i)
    return i
  })
}
