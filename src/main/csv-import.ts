import { readFile, stat } from 'fs/promises'
import { basename } from 'path'
import type { CellValue, TableRef } from '@shared/types'
import { detectDelimiter, parseCsv, type CsvDelimiter } from '@shared/csv'
import type { BaseDriver } from './drivers'

export interface CsvPreview {
  path: string
  name: string
  size: number
  delimiter: CsvDelimiter
  /** the first rows of the file, header included */
  rows: string[][]
  /** all records in the file, header included */
  total: number
  /** the widest record (records can be ragged) */
  width: number
}

export interface CsvImportOptions {
  path: string
  delimiter: CsvDelimiter
  header: boolean
  /** target column name → index of the CSV column that feeds it (columns left out keep their defaults) */
  mapping: { column: string; csvIndex: number }[]
  /** empty fields become NULL (otherwise an empty string) */
  emptyAsNull: boolean
  /** fields with exactly this text become NULL (e.g. "NULL" or "\N"); empty = off */
  nullText: string
}

const MAX_BYTES = 512 * 1024 * 1024

// The last file parsed, so the import doesn't parse it again right after the preview
let cache: { key: string; rows: string[][] } | null = null

async function load(path: string, delimiter?: CsvDelimiter): Promise<{ rows: string[][]; delimiter: CsvDelimiter; size: number }> {
  const info = await stat(path)
  if (!info.isFile()) throw new Error('Not a file')
  if (info.size > MAX_BYTES) throw new Error(`The file is ${(info.size / 1048576).toFixed(0)} MB; the import limit is 512 MB.`)
  const text = await readFile(path, 'utf8')
  const d = delimiter ?? detectDelimiter(text)
  const key = `${path}|${info.size}|${info.mtimeMs}|${d}`
  if (cache?.key === key) return { rows: cache.rows, delimiter: d, size: info.size }
  const rows = parseCsv(text, d)
  cache = { key, rows }
  return { rows, delimiter: d, size: info.size }
}

export async function previewCsv(path: string, delimiter?: CsvDelimiter): Promise<CsvPreview> {
  const { rows, delimiter: d, size } = await load(path, delimiter)
  let width = 0
  for (const r of rows) if (r.length > width) width = r.length
  return { path, name: basename(path), size, delimiter: d, rows: rows.slice(0, 51), total: rows.length, width }
}

/** Turn CSV records into rows for the chosen columns, applying the NULL rules */
export function buildRows(records: string[][], opts: Pick<CsvImportOptions, 'header' | 'mapping' | 'emptyAsNull' | 'nullText'>): CellValue[][] {
  const data = opts.header ? records.slice(1) : records
  return data.map((r) =>
    opts.mapping.map(({ csvIndex }) => {
      const v = r[csvIndex]
      if (v === undefined) return null // ragged record: a missing field is NULL
      if (opts.emptyAsNull && v === '') return null
      if (opts.nullText && v === opts.nullText) return null
      return v
    })
  )
}

export async function importCsv(
  driver: BaseDriver,
  table: TableRef,
  opts: CsvImportOptions,
  onProgress: (done: number, total: number) => void
): Promise<number> {
  const { rows: records } = await load(opts.path, opts.delimiter)
  const rows = buildRows(records, opts)
  if (!rows.length) throw new Error('The file has no data rows.')
  const n = await driver.importRows({ table, columns: opts.mapping.map((m) => m.column), rows }, (done) => onProgress(done, rows.length))
  cache = null
  return n
}
