import type { ColumnInfo, Dialect, ForeignKeyInfo, IndexInfo } from './types'
import { quoteId } from './export'

// ---------- snapshots ----------

export interface TableSnapshot {
  name: string
  schema?: string
  type: 'table' | 'view'
  columns: ColumnInfo[]
  indexes: IndexInfo[]
  foreignKeys: ForeignKeyInfo[]
}

export interface SchemaSnapshot {
  dialect: Dialect
  database: string
  schema?: string
  tables: TableSnapshot[]
}

/** A foreign key constraint with all its columns (drivers report one row per column) */
export interface ForeignKey {
  name: string
  columns: string[]
  refSchema?: string
  refTable: string
  refColumns: string[]
  onDelete?: string
  onUpdate?: string
}

export function groupForeignKeys(rows: ForeignKeyInfo[]): ForeignKey[] {
  const byName = new Map<string, ForeignKey>()
  for (const r of rows) {
    const fk = byName.get(r.name)
    if (fk) {
      fk.columns.push(r.column)
      fk.refColumns.push(r.refColumn)
    } else {
      byName.set(r.name, {
        name: r.name,
        columns: [r.column],
        refSchema: r.refSchema,
        refTable: r.refTable,
        refColumns: [r.refColumn],
        onDelete: r.onDelete,
        onUpdate: r.onUpdate
      })
    }
  }
  return [...byName.values()]
}

// ---------- diff ----------

export type ColumnChangeKind = 'type' | 'nullable' | 'default' | 'autoIncrement'

export interface ColumnChange {
  name: string
  /** what the target has now */
  before: ColumnInfo
  /** what the source has (the state the target should match) */
  after: ColumnInfo
  changes: ColumnChangeKind[]
}

export interface TableDiff {
  name: string
  type: 'table' | 'view'
  /** added: only in the source; removed: only in the target */
  status: 'added' | 'removed' | 'changed' | 'same'
  source?: TableSnapshot
  target?: TableSnapshot
  columnsAdded: ColumnInfo[]
  columnsRemoved: ColumnInfo[]
  columnsChanged: ColumnChange[]
  indexesAdded: IndexInfo[]
  indexesRemoved: IndexInfo[]
  fksAdded: ForeignKey[]
  fksRemoved: ForeignKey[]
  /** primary key columns, when they differ */
  pkChanged?: { before: string[]; after: string[] }
}

export interface SchemaDiff {
  tables: TableDiff[]
  added: number
  removed: number
  changed: number
  same: number
}

const lc = (s: string): string => s.toLowerCase()

/** Compare types loosely: case, spacing and integer display widths (MySQL 5's int(11)) don't count */
export function normalizeType(t: string): string {
  let s = t.toLowerCase().replace(/\s+/g, ' ').trim()
  if (!/^tinyint\(1\)/.test(s)) s = s.replace(/^((?:tiny|small|medium|big)?int)\(\d+\)/, '$1')
  return s.replace(/\s*([(),])\s*/g, '$1')
}

/** Compare defaults loosely: SQL Server wraps them in parentheses, MySQL reports NULL as null */
export function normalizeDefault(d: string | null | undefined): string | null {
  if (d === null || d === undefined) return null
  let s = d.trim()
  while (/^\(.*\)$/.test(s) && balanced(s.slice(1, -1))) s = s.slice(1, -1).trim()
  if (/^null$/i.test(s)) return null
  return s.toLowerCase()
}

function balanced(s: string): boolean {
  let depth = 0
  for (const ch of s) {
    if (ch === '(') depth++
    else if (ch === ')' && --depth < 0) return false
  }
  return depth === 0
}

const indexKey = (i: IndexInfo): string => `${i.unique ? 'u' : 'i'}:${i.columns.map(lc).join(',')}`
/** ON DELETE / ON UPDATE, normalised: SQL Server says NO_ACTION / SET_NULL; RESTRICT behaves like NO ACTION */
const action = (a?: string): string => {
  const s = (a ?? '').replace(/_/g, ' ').trim().toLowerCase()
  return !s || s === 'restrict' ? 'no action' : s
}
const fkKey = (f: ForeignKey): string =>
  `${f.columns.map(lc).join(',')}>${lc(f.refTable)}(${f.refColumns.map(lc).join(',')}) d:${action(f.onDelete)} u:${action(f.onUpdate)}`
const pkCols = (t: TableSnapshot): string[] =>
  t.columns.filter((c) => c.primaryKey).sort((a, b) => a.ordinal - b.ordinal).map((c) => c.name)

function diffColumns(a: ColumnInfo, b: ColumnInfo): ColumnChangeKind[] {
  const out: ColumnChangeKind[] = []
  if (normalizeType(a.dataType) !== normalizeType(b.dataType)) out.push('type')
  if (a.nullable !== b.nullable && !a.primaryKey) out.push('nullable')
  // auto-increment columns report their sequence / identity as a default; compare that separately
  if (!a.autoIncrement && !b.autoIncrement && normalizeDefault(a.defaultValue) !== normalizeDefault(b.defaultValue)) out.push('default')
  if (!!a.autoIncrement !== !!b.autoIncrement) out.push('autoIncrement')
  return out
}

/** What would have to change in `target` to make it look like `source` */
export function diffSchemas(source: SchemaSnapshot, target: SchemaSnapshot): SchemaDiff {
  const tMap = new Map(target.tables.map((t) => [lc(t.name), t]))
  const sMap = new Map(source.tables.map((t) => [lc(t.name), t]))
  const tables: TableDiff[] = []
  const empty = (): Omit<TableDiff, 'name' | 'type' | 'status'> => ({
    columnsAdded: [],
    columnsRemoved: [],
    columnsChanged: [],
    indexesAdded: [],
    indexesRemoved: [],
    fksAdded: [],
    fksRemoved: []
  })

  for (const s of source.tables) {
    const t = tMap.get(lc(s.name))
    if (!t) {
      tables.push({ name: s.name, type: s.type, status: 'added', source: s, ...empty() })
      continue
    }
    const d: TableDiff = { name: s.name, type: s.type, status: 'same', source: s, target: t, ...empty() }
    if (s.type === 'table' && t.type === 'table') {
      const tc = new Map(t.columns.map((c) => [lc(c.name), c]))
      const sc = new Map(s.columns.map((c) => [lc(c.name), c]))
      for (const c of s.columns) {
        const before = tc.get(lc(c.name))
        if (!before) d.columnsAdded.push(c)
        else {
          const changes = diffColumns(c, before)
          if (changes.length) d.columnsChanged.push({ name: c.name, before, after: c, changes })
        }
      }
      for (const c of t.columns) if (!sc.has(lc(c.name))) d.columnsRemoved.push(c)

      const si = s.indexes.filter((i) => !i.primary)
      const ti = t.indexes.filter((i) => !i.primary)
      const tiKeys = new Set(ti.map(indexKey))
      const siKeys = new Set(si.map(indexKey))
      d.indexesAdded = si.filter((i) => !tiKeys.has(indexKey(i)))
      d.indexesRemoved = ti.filter((i) => !siKeys.has(indexKey(i)))

      const sf = groupForeignKeys(s.foreignKeys)
      const tf = groupForeignKeys(t.foreignKeys)
      const tfKeys = new Set(tf.map(fkKey))
      const sfKeys = new Set(sf.map(fkKey))
      d.fksAdded = sf.filter((f) => !tfKeys.has(fkKey(f)))
      d.fksRemoved = tf.filter((f) => !sfKeys.has(fkKey(f)))

      const spk = pkCols(s)
      const tpk = pkCols(t)
      if (spk.map(lc).join(',') !== tpk.map(lc).join(',')) d.pkChanged = { before: tpk, after: spk }
    }
    const changed =
      s.type !== t.type ||
      d.columnsAdded.length + d.columnsRemoved.length + d.columnsChanged.length +
        d.indexesAdded.length + d.indexesRemoved.length + d.fksAdded.length + d.fksRemoved.length > 0 ||
      !!d.pkChanged
    if (changed) d.status = 'changed'
    tables.push(d)
  }
  for (const t of target.tables) {
    if (!sMap.has(lc(t.name))) tables.push({ name: t.name, type: t.type, status: 'removed', target: t, ...empty() })
  }
  const order = { changed: 0, added: 1, removed: 2, same: 3 }
  tables.sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name))
  return {
    tables,
    added: tables.filter((t) => t.status === 'added').length,
    removed: tables.filter((t) => t.status === 'removed').length,
    changed: tables.filter((t) => t.status === 'changed').length,
    same: tables.filter((t) => t.status === 'same').length
  }
}

// ---------- migration SQL ----------

export interface MigrationOptions {
  dialect: Dialect
  /** schema the target tables live in (PostgreSQL / SQL Server) */
  targetSchema?: string
}

/**
 * SQL that brings the target in line with the source. Anything that loses data (dropping tables or
 * columns) is written commented out, so running the script as-is never deletes anything; things a
 * dialect can't do in place (e.g. SQLite altering a column) are explained in comments.
 */
export function migrationSql(diff: SchemaDiff, opts: MigrationOptions): string {
  const { dialect } = opts
  const q = (id: string): string => quoteId(id, dialect)
  const tbl = (name: string): string => (opts.targetSchema && dialect !== 'mysql' && dialect !== 'sqlite' ? `${q(opts.targetSchema)}.${q(name)}` : q(name))
  const out: string[] = []
  const later: string[] = [] // foreign keys go last so the tables they point at exist
  const colDef = (c: ColumnInfo, forCreate: boolean): string => {
    let s = `${q(c.name)} ${columnType(c, dialect)}`
    if (c.autoIncrement) {
      if (dialect === 'mysql') s += ' NOT NULL AUTO_INCREMENT'
      else if (dialect === 'postgres') s += ' GENERATED BY DEFAULT AS IDENTITY'
      else if (dialect === 'mssql') s += ' IDENTITY(1,1) NOT NULL'
      else if (dialect === 'sqlite' && forCreate && c.primaryKey) return `${q(c.name)} INTEGER PRIMARY KEY` // a rowid alias: assigns ids by itself
    }
    if (!c.autoIncrement || dialect === 'sqlite' || dialect === 'postgres') {
      if (!c.nullable) s += ' NOT NULL'
      const def = defaultClause(c, dialect)
      if (def) s += ` DEFAULT ${def}`
    }
    return s
  }
  const indexName = (table: string, i: IndexInfo): string =>
    /^sqlite_/i.test(i.name) || !i.name ? `${i.unique ? 'ux' : 'ix'}_${table}_${i.columns.join('_')}` : i.name
  const createIndex = (table: string, i: IndexInfo): string =>
    `CREATE ${i.unique ? 'UNIQUE ' : ''}INDEX ${q(indexName(table, i))} ON ${tbl(table)} (${i.columns.map(q).join(', ')});`
  const dropIndex = (table: string, i: IndexInfo): string => {
    if (dialect === 'mysql' || dialect === 'mssql') return `DROP INDEX ${q(i.name)} ON ${tbl(table)};`
    if (dialect === 'postgres' && opts.targetSchema) return `DROP INDEX ${q(opts.targetSchema)}.${q(i.name)};`
    return `DROP INDEX ${q(i.name)};`
  }
  const fkClause = (f: ForeignKey): string => {
    let s = `FOREIGN KEY (${f.columns.map(q).join(', ')}) REFERENCES ${tbl(f.refTable)} (${f.refColumns.map(q).join(', ')})`
    if (action(f.onDelete) !== 'no action') s += ` ON DELETE ${action(f.onDelete).toUpperCase()}`
    if (action(f.onUpdate) !== 'no action') s += ` ON UPDATE ${action(f.onUpdate).toUpperCase()}`
    return s
  }

  for (const d of diff.tables) {
    if (d.status === 'same') continue
    if (d.type === 'view' || d.source?.type === 'view' || d.target?.type === 'view') {
      out.push(`-- ${d.name}: view ${d.status === 'added' ? 'only in the source' : d.status === 'removed' ? 'only in the target' : 'differs'}; copy its definition by hand (Copy DDL).`, '')
      continue
    }
    if (d.status === 'added' && d.source) {
      const s = d.source
      const pk = pkCols(s)
      const lines = s.columns.map((c) => '  ' + colDef(c, true))
      const sqliteInlinePk = dialect === 'sqlite' && s.columns.some((c) => c.autoIncrement && c.primaryKey)
      if (pk.length && !sqliteInlinePk) lines.push(`  PRIMARY KEY (${pk.map(q).join(', ')})`)
      const fks = groupForeignKeys(s.foreignKeys)
      // SQLite can only declare foreign keys when the table is created
      if (dialect === 'sqlite') for (const f of fks) lines.push(`  ${fkClause(f)}`)
      out.push(`-- new table ${d.name}`, `CREATE TABLE ${tbl(s.name)} (\n${lines.join(',\n')}\n);`)
      for (const i of s.indexes.filter((i) => !i.primary)) out.push(createIndex(s.name, i))
      if (dialect !== 'sqlite') for (const f of fks) later.push(`ALTER TABLE ${tbl(s.name)} ADD CONSTRAINT ${q(f.name)} ${fkClause(f)};`)
      out.push('')
      continue
    }
    if (d.status === 'removed') {
      out.push(`-- ${d.name} exists only in the target. Uncomment to drop it (this deletes its data):`, `-- DROP TABLE ${tbl(d.name)};`, '')
      continue
    }
    // changed
    out.push(`-- ${d.name}`)
    for (const f of d.fksRemoved) {
      if (dialect === 'sqlite') out.push(`-- SQLite can't drop the foreign key (${f.columns.join(', ')}) → ${f.refTable} in place; rebuild the table.`)
      else if (dialect === 'mysql') out.push(`ALTER TABLE ${tbl(d.name)} DROP FOREIGN KEY ${q(f.name)};`)
      else out.push(`ALTER TABLE ${tbl(d.name)} DROP CONSTRAINT ${q(f.name)};`)
    }
    for (const i of d.indexesRemoved) out.push(dropIndex(d.name, i))
    for (const c of d.columnsAdded) {
      const kw = dialect === 'mssql' ? 'ADD' : 'ADD COLUMN'
      const notNullNoDefault = !c.nullable && !defaultClause(c, dialect) && !c.autoIncrement
      out.push(`ALTER TABLE ${tbl(d.name)} ${kw} ${colDef(c, false)};${notNullNoDefault ? ' -- NOT NULL without a default fails if the table has rows' : ''}`)
    }
    for (const ch of d.columnsChanged) out.push(...alterColumn(d.name, ch))
    for (const c of d.columnsRemoved) {
      out.push(`-- column ${c.name} exists only in the target. Uncomment to drop it (this deletes its data):`)
      out.push(`-- ALTER TABLE ${tbl(d.name)} DROP COLUMN ${q(c.name)};`)
    }
    if (d.pkChanged) {
      out.push(`-- primary key differs: target (${d.pkChanged.before.join(', ') || 'none'}) vs source (${d.pkChanged.after.join(', ') || 'none'}); change it by hand.`)
    }
    for (const i of d.indexesAdded) out.push(createIndex(d.name, i))
    for (const f of d.fksAdded) {
      if (dialect === 'sqlite') out.push(`-- SQLite can't add the foreign key (${f.columns.join(', ')}) → ${f.refTable} to an existing table; rebuild the table.`)
      else later.push(`ALTER TABLE ${tbl(d.name)} ADD CONSTRAINT ${q(f.name)} ${fkClause(f)};`)
    }
    out.push('')
  }
  if (later.length) out.push('-- foreign keys', ...later, '')

  function alterColumn(table: string, ch: ColumnChange): string[] {
    const c = ch.after
    const t = tbl(table)
    const what = ch.changes.join(', ')
    if (dialect === 'sqlite') return [`-- SQLite can't alter column ${c.name} (${what}) in place; rebuild the table.`]
    if (dialect === 'mysql') return [`ALTER TABLE ${t} MODIFY COLUMN ${colDef(c, false)};`]
    if (dialect === 'postgres') {
      const r: string[] = []
      if (ch.changes.includes('type')) r.push(`ALTER TABLE ${t} ALTER COLUMN ${q(c.name)} TYPE ${c.dataType} USING ${q(c.name)}::${c.dataType};`)
      if (ch.changes.includes('nullable')) r.push(`ALTER TABLE ${t} ALTER COLUMN ${q(c.name)} ${c.nullable ? 'DROP' : 'SET'} NOT NULL;`)
      if (ch.changes.includes('default')) {
        const def = defaultClause(c, dialect)
        r.push(`ALTER TABLE ${t} ALTER COLUMN ${q(c.name)} ${def ? `SET DEFAULT ${def}` : 'DROP DEFAULT'};`)
      }
      if (ch.changes.includes('autoIncrement')) r.push(`-- ${c.name}: auto-increment differs; change it by hand.`)
      return r
    }
    // mssql
    const r: string[] = []
    if (ch.changes.includes('type') || ch.changes.includes('nullable')) {
      r.push(`ALTER TABLE ${t} ALTER COLUMN ${q(c.name)} ${columnType(c, dialect)} ${c.nullable ? 'NULL' : 'NOT NULL'};`)
    }
    if (ch.changes.includes('default')) r.push(`-- ${c.name}: default differs (${ch.before.defaultValue ?? 'none'} → ${c.defaultValue ?? 'none'}); SQL Server defaults are named constraints, change it by hand.`)
    if (ch.changes.includes('autoIncrement')) r.push(`-- ${c.name}: identity differs; SQL Server can't change it in place.`)
    return r
  }

  const body = out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return body ? body + '\n' : '-- The schemas match; nothing to do.\n'
}

function columnType(c: ColumnInfo, dialect: Dialect): string {
  // PostgreSQL identity columns are declared on a plain integer type
  if (dialect === 'postgres' && c.autoIncrement && /^(integer|int|int4|bigint|int8|smallint|int2)$/i.test(c.dataType)) return c.dataType
  if (dialect === 'sqlite' && !c.dataType) return 'ANY'
  return c.dataType
}

function defaultClause(c: ColumnInfo, dialect: Dialect): string | null {
  if (c.autoIncrement) return null
  const d = c.defaultValue
  if (d === null || d === undefined || /^null$/i.test(d.trim())) return null
  // MySQL's information_schema reports literal defaults unquoted (`free`, not `'free'`)
  if (dialect === 'mysql' && !/^-?\d+(\.\d+)?$/.test(d) && !/^(current_timestamp|now|localtime|curdate|uuid)\b/i.test(d) && !/^([('"]|[bx]')/i.test(d) && !d.includes('(')) {
    return `'${d.replace(/'/g, "''")}'`
  }
  return d
}
