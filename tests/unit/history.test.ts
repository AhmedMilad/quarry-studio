import { describe, expect, it } from 'vitest'
import type { HistoryEntry } from '@shared/types'
import { highlightRanges, parseHistoryQuery, searchHistory } from '@shared/history'

let n = 0
const h = (sql: string, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: String(++n),
  sql,
  connectionName: 'local',
  database: 'shop',
  executedAt: 1000 - n,
  durationMs: 1,
  success: true,
  ...extra
})

const entries = [
  h('SELECT * FROM orders WHERE status = 1'),
  h('UPDATE customers SET tier = 2', { success: false, error: 'boom' }),
  h('SELECT * FROM orders WHERE status = 1'),
  h('select id from customers', { database: 'crm', connectionName: 'prod' }),
  h('DELETE FROM orders WHERE id = 5', { connectionName: 'prod' })
]

describe('parseHistoryQuery', () => {
  it('reads words, phrases and filters', () => {
    expect(parseHistoryQuery('orders "status = 1" db:shop conn:"my prod" is:failed')).toEqual({
      terms: ['orders', 'status = 1'],
      database: 'shop',
      connection: 'my prod',
      status: 'failed'
    })
  })
  it('treats unknown key:value as a search term', () => {
    expect(parseHistoryQuery("x::int").terms).toEqual(['x::int'])
  })
})

describe('searchHistory', () => {
  const sqls = (q: string, o = {}): string[] => searchHistory(entries, q, o).map((e) => e.sql)
  it('needs every word, in any order, case-insensitively', () => {
    expect(sqls('ORDERS select')).toEqual(['SELECT * FROM orders WHERE status = 1', 'SELECT * FROM orders WHERE status = 1'])
    expect(sqls('customers tier')).toEqual(['UPDATE customers SET tier = 2'])
  })
  it('filters by outcome, database and connection', () => {
    expect(sqls('is:failed')).toEqual(['UPDATE customers SET tier = 2'])
    expect(sqls('db:crm')).toEqual(['select id from customers'])
    expect(sqls('conn:prod orders')).toEqual(['DELETE FROM orders WHERE id = 5'])
  })
  it('limits to one connection, collapses repeats and caps the count', () => {
    expect(sqls('', { connectionName: 'prod' })).toHaveLength(2)
    expect(sqls('orders', { dedupe: true })).toEqual(['SELECT * FROM orders WHERE status = 1', 'DELETE FROM orders WHERE id = 5'])
    expect(sqls('', { limit: 2 })).toHaveLength(2)
  })
})

describe('highlightRanges', () => {
  it('marks every occurrence and merges overlaps', () => {
    expect(highlightRanges('select from orders order', 'order orders')).toEqual([[12, 18], [19, 24]])
  })
  it('ignores filters', () => {
    expect(highlightRanges('select 1', 'db:shop')).toEqual([])
  })
})
