import type { HistoryEntry } from './types'

export interface HistoryQuery {
  /** words that must all appear in the SQL (any order, case-insensitive) */
  terms: string[]
  /** `db:` / `database:` */
  database?: string
  /** `conn:` / `connection:` */
  connection?: string
  /** `is:failed` / `is:ok` */
  status?: 'failed' | 'ok'
}

/**
 * Parse a history search: plain words must all appear in the SQL; `"quoted phrases"` match exactly;
 * `db:shop`, `conn:prod` narrow by database / connection; `is:failed` / `is:ok` by outcome.
 */
export function parseHistoryQuery(input: string): HistoryQuery {
  const q: HistoryQuery = { terms: [] }
  const re = /(\w+):("([^"]*)"|\S+)|"([^"]*)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(input))) {
    if (m[1]) {
      const key = m[1].toLowerCase()
      const val = (m[3] ?? m[2]).toLowerCase()
      if (key === 'db' || key === 'database') q.database = val
      else if (key === 'conn' || key === 'connection') q.connection = val
      else if (key === 'is' && (val === 'failed' || val === 'error' || val === 'err')) q.status = 'failed'
      else if (key === 'is' && (val === 'ok' || val === 'success')) q.status = 'ok'
      else q.terms.push(m[0].toLowerCase()) // not a filter we know: search for it literally (e.g. "a:b" in SQL)
    } else {
      const t = (m[4] ?? m[5]).toLowerCase()
      if (t) q.terms.push(t)
    }
  }
  return q
}

export function matchesHistory(e: HistoryEntry, q: HistoryQuery): boolean {
  if (q.status === 'failed' && e.success) return false
  if (q.status === 'ok' && !e.success) return false
  if (q.database && !(e.database ?? '').toLowerCase().includes(q.database)) return false
  if (q.connection && !e.connectionName.toLowerCase().includes(q.connection)) return false
  if (!q.terms.length) return true
  const sql = e.sql.toLowerCase()
  return q.terms.every((t) => sql.includes(t))
}

export interface HistoryFilterOptions {
  /** only entries run on this connection */
  connectionName?: string
  /** collapse repeated runs of the same SQL to the most recent one */
  dedupe?: boolean
  limit?: number
}

/** Search history (newest first, as stored) */
export function searchHistory(entries: HistoryEntry[], input: string, opts: HistoryFilterOptions = {}): HistoryEntry[] {
  const q = parseHistoryQuery(input)
  const out: HistoryEntry[] = []
  const seen = new Set<string>()
  for (const e of entries) {
    if (opts.connectionName && e.connectionName !== opts.connectionName) continue
    if (!matchesHistory(e, q)) continue
    if (opts.dedupe) {
      const key = e.sql.trim().replace(/\s+/g, ' ')
      if (seen.has(key)) continue
      seen.add(key)
    }
    out.push(e)
    if (opts.limit && out.length >= opts.limit) break
  }
  return out
}

/** Character ranges in `text` that match the query's terms, for highlighting */
export function highlightRanges(text: string, input: string): [number, number][] {
  const terms = parseHistoryQuery(input).terms.filter(Boolean)
  if (!terms.length) return []
  const lower = text.toLowerCase()
  const ranges: [number, number][] = []
  for (const t of terms) {
    let i = lower.indexOf(t)
    while (i >= 0) {
      ranges.push([i, i + t.length])
      i = lower.indexOf(t, i + t.length)
    }
  }
  ranges.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else merged.push([r[0], r[1]])
  }
  return merged
}
