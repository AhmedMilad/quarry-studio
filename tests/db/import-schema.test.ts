import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { BaseDriver } from '../../src/main/drivers'
import { diffSchemas, migrationSql, type SchemaSnapshot, type TableSnapshot } from '@shared/schema'
import { rows, run, targets } from '../helpers/db'

const drop = (d: BaseDriver, t: string): string =>
  d.dialect === 'mssql' ? `IF OBJECT_ID('${t}') IS NOT NULL DROP TABLE ${t}` : `DROP TABLE IF EXISTS ${t}`

describe.each(targets())('CSV import: $name', (target) => {
  let d: BaseDriver
  const table = { name: 'qs_import' }
  beforeAll(async () => {
    d = await target.connect()
    if (d.defaultSchema) Object.assign(table, { schema: d.defaultSchema })
  })
  afterAll(async () => {
    await run(d, drop(d, 'qs_import'))
    await run(d, drop(d, 'qs_import_auto'))
    await d.disconnect()
  })

  const reset = async (): Promise<void> => {
    await run(d, drop(d, 'qs_import'))
    await run(d, 'CREATE TABLE qs_import (id INT NOT NULL PRIMARY KEY, name VARCHAR(50), n INT)')
  }

  it('inserts many rows across several batches, with NULLs', async () => {
    await reset()
    const data = Array.from({ length: 2500 }, (_, i) => [String(i + 1), i % 10 === 0 ? null : `row ${i + 1}`, String(i * 2)])
    const progress: number[] = []
    const n = await d.importRows({ table, columns: ['id', 'name', 'n'], rows: data }, (done) => progress.push(done))
    expect(n).toBe(2500)
    expect(progress.length).toBeGreaterThan(1) // really was split into batches
    expect(progress[progress.length - 1]).toBe(2500)
    const [[count, nulls, sum]] = await rows(d, 'SELECT COUNT(*), SUM(CASE WHEN name IS NULL THEN 1 ELSE 0 END), SUM(n) FROM qs_import')
    expect([Number(count), Number(nulls), Number(sum)]).toEqual([2500, 250, 2499 * 2500])
  })

  it('imports a subset of columns (the rest keep their defaults)', async () => {
    await reset()
    await d.importRows({ table, columns: ['name', 'id'], rows: [['Ann', '1'], ['Bob', '2']] })
    expect(await rows(d, 'SELECT id, name, n FROM qs_import ORDER BY id')).toEqual([
      [1, 'Ann', null],
      [2, 'Bob', null]
    ])
  })

  it('is all or nothing: a bad row in a later batch rolls everything back', async () => {
    await reset()
    const data = Array.from({ length: 1500 }, (_, i) => [String(i + 1), 'x', '0'])
    data.push(['7', 'duplicate id', '0'])
    await expect(d.importRows({ table, columns: ['id', 'name', 'n'], rows: data })).rejects.toThrow(/Import failed at rows? \d+/)
    expect(Number((await rows(d, 'SELECT COUNT(*) FROM qs_import'))[0][0])).toBe(0)
  })

  it('accepts explicit values for an auto-increment column, and new rows still get fresh ids', async () => {
    await run(d, drop(d, 'qs_import_auto'))
    const auto = {
      mysql: 'id INT AUTO_INCREMENT PRIMARY KEY',
      postgres: 'id SERIAL PRIMARY KEY',
      mssql: 'id INT IDENTITY(1,1) PRIMARY KEY',
      sqlite: 'id INTEGER PRIMARY KEY AUTOINCREMENT'
    }[d.dialect]
    await run(d, `CREATE TABLE qs_import_auto (${auto}, name VARCHAR(50))`)
    const t = { name: 'qs_import_auto', schema: d.defaultSchema }
    await d.importRows({ table: t, columns: ['id', 'name'], rows: [['10', 'ten'], ['20', 'twenty']] })
    // a normal insert afterwards must not collide with the imported ids (PostgreSQL sequences, SQL Server identity)
    await run(d, "INSERT INTO qs_import_auto (name) VALUES ('next')")
    const got = await rows(d, 'SELECT id, name FROM qs_import_auto ORDER BY id')
    expect(got.slice(0, 2)).toEqual([[10, 'ten'], [20, 'twenty']])
    expect(Number(got[2][0])).toBeGreaterThan(20)
  })

  it('refuses on a read-only connection', async () => {
    d.config.readOnly = true
    try {
      await expect(d.importRows({ table, columns: ['id'], rows: [['1']] })).rejects.toThrow(/read-only/)
    } finally {
      d.config.readOnly = false
    }
  })
})

/**
 * Schema diff, checked against reality: build a "source" and a "target" schema side by side (qs_s_* and
 * qs_t_*), generate the migration, run it on the target, then diff again. What's left must be only what
 * the script deliberately doesn't do (commented-out drops, things a dialect can't alter in place).
 */
describe.each(targets())('schema diff round trip: $name', (target) => {
  let d: BaseDriver
  const tables = ['qs_s_people', 'qs_s_teams', 'qs_s_fresh', 'qs_t_people', 'qs_t_teams', 'qs_t_old', 'qs_t_fresh']
  const cleanup = async (): Promise<void> => {
    for (const t of tables) await run(d, drop(d, t))
  }

  beforeAll(async () => {
    d = await target.connect()
    await cleanup()
    const engine = d.dialect === 'mysql' ? ' ENGINE=InnoDB' : ''
    await run(d, `CREATE TABLE qs_s_teams (id INT NOT NULL PRIMARY KEY, name VARCHAR(50) NOT NULL, region VARCHAR(20) DEFAULT 'east')${engine}`)
    await run(
      d,
      `CREATE TABLE qs_s_people (id INT NOT NULL PRIMARY KEY, team_id INT, email VARCHAR(100) NOT NULL, score INT DEFAULT 0, nick VARCHAR(30),
        CONSTRAINT fk_qs_s_people_team FOREIGN KEY (team_id) REFERENCES qs_s_teams (id))${engine}`
    )
    await run(d, 'CREATE UNIQUE INDEX ux_qs_s_people_email ON qs_s_people (email)')
    await run(d, `CREATE TABLE qs_s_fresh (id INT NOT NULL PRIMARY KEY, label VARCHAR(40))${engine}`)

    await run(d, `CREATE TABLE qs_t_teams (id INT NOT NULL PRIMARY KEY, name VARCHAR(30))${engine}`)
    await run(d, `CREATE TABLE qs_t_people (id INT NOT NULL PRIMARY KEY, team_id INT, email VARCHAR(100), legacy INT)${engine}`)
    await run(d, `CREATE TABLE qs_t_old (id INT NOT NULL PRIMARY KEY)${engine}`)
  })
  afterAll(async () => {
    await cleanup()
    await d.disconnect()
  })

  /** one side of the comparison, renamed to the target's names so the generated SQL points at qs_t_* */
  const side = (snap: SchemaSnapshot, prefix: 'qs_s_' | 'qs_t_'): SchemaSnapshot => {
    const ren = (s: string): string => s.replace(/qs_s_/gi, 'qs_t_')
    const pick = snap.tables.filter((t) => t.name.toLowerCase().startsWith(prefix))
    return {
      ...snap,
      tables: pick.map(
        (t): TableSnapshot => ({
          ...t,
          name: ren(t.name),
          indexes: t.indexes.map((i) => ({ ...i, name: ren(i.name) })),
          foreignKeys: t.foreignKeys.map((f) => ({ ...f, name: ren(f.name), refTable: ren(f.refTable) }))
        })
      )
    }
  }

  it('the migration makes the target match the source', async () => {
    const before = await d.schemaSnapshot(d.defaultSchema)
    const diff = diffSchemas(side(before, 'qs_s_'), side(before, 'qs_t_'))
    expect([diff.changed, diff.added, diff.removed]).toEqual([2, 1, 1])

    const sql = migrationSql(diff, { dialect: d.dialect, targetSchema: d.defaultSchema })
    // run each statement the script really executes (comments are skipped by the editor too)
    const statements = sql
      .split('\n')
      .filter((l) => l.trim() && !l.trim().startsWith('--'))
      .join('\n')
      .split(/;\s*(?:--[^\n]*)?\n/)
      .map((s) => s.trim().replace(/;$/, ''))
      .filter(Boolean)
    for (const s of statements) {
      try {
        await run(d, s)
      } catch (e) {
        throw new Error(`${(e as Error).message}\n--- while running:\n${s}\n--- full script:\n${sql}`)
      }
    }

    const after = await d.schemaSnapshot(d.defaultSchema)
    const left = diffSchemas(side(after, 'qs_s_'), side(after, 'qs_t_'))
    const byName = new Map(left.tables.map((t) => [t.name.toLowerCase(), t]))
    expect(byName.get('qs_t_fresh')?.status).toBe('same')
    expect(byName.get('qs_t_old')?.status).toBe('removed') // its DROP is commented out on purpose
    const people = byName.get('qs_t_people')!
    const teams = byName.get('qs_t_teams')!
    expect(people.columnsRemoved.map((c) => c.name)).toEqual(['legacy']) // likewise
    expect(people.columnsAdded).toEqual([])
    expect(teams.columnsAdded).toEqual([])
    expect(people.indexesAdded).toEqual([])
    if (d.dialect === 'sqlite') {
      // SQLite can't alter columns or add foreign keys to existing tables: the script says so instead
      expect(sql).toContain("SQLite can't")
    } else {
      expect(teams.status).toBe('same')
      expect(people.columnsChanged).toEqual([])
      expect(people.fksAdded).toEqual([])
      expect(people.status).toBe('changed') // only because of `legacy`
    }
  })

  it('a schema compared with itself has no differences', async () => {
    const snap = await d.schemaSnapshot(d.defaultSchema)
    const s = side(snap, 'qs_s_')
    const diff = diffSchemas(s, s)
    expect(diff.same).toBe(s.tables.length)
    expect(migrationSql(diff, { dialect: d.dialect })).toMatch(/nothing to do/)
  })
})
