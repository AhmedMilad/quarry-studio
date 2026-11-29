import { describe, expect, it } from 'vitest'
import type { ColumnInfo } from '@shared/types'
import { diffSchemas, migrationSql, normalizeDefault, normalizeType, type SchemaSnapshot, type TableSnapshot } from '@shared/schema'

let ord = 0
const col = (name: string, dataType: string, o: Partial<ColumnInfo> = {}): ColumnInfo => ({
  name,
  dataType,
  nullable: true,
  defaultValue: null,
  primaryKey: false,
  ordinal: ++ord,
  ...o
})
const id = (): ColumnInfo => col('id', 'int', { primaryKey: true, nullable: false })
const table = (name: string, columns: ColumnInfo[], extra: Partial<TableSnapshot> = {}): TableSnapshot => ({
  name,
  type: 'table',
  columns,
  indexes: [{ name: 'PRIMARY', columns: ['id'], unique: true, primary: true }],
  foreignKeys: [],
  ...extra
})
const snap = (tables: TableSnapshot[], dialect: SchemaSnapshot['dialect'] = 'mysql'): SchemaSnapshot => ({ dialect, database: 'x', tables })

const source = snap([
  table('teams', [id(), col('name', 'varchar(50)', { nullable: false }), col('region', 'varchar(20)', { defaultValue: 'east' })]),
  table('people', [id(), col('team_id', 'int'), col('email', 'varchar(100)', { nullable: false })], {
    indexes: [
      { name: 'PRIMARY', columns: ['id'], unique: true, primary: true },
      { name: 'ux_people_email', columns: ['email'], unique: true, primary: false }
    ],
    foreignKeys: [{ name: 'fk_people_team', column: 'team_id', refTable: 'teams', refColumn: 'id', onDelete: 'CASCADE', onUpdate: 'NO ACTION' }]
  }),
  table('fresh', [id(), col('label', 'varchar(40)')])
])
const target = snap([
  table('teams', [id(), col('name', 'varchar(30)')]),
  table('people', [id(), col('team_id', 'int'), col('email', 'varchar(100)'), col('legacy', 'int')]),
  table('old', [id()])
])

describe('normalisation', () => {
  it('ignores case, spacing and integer display width (but not tinyint(1))', () => {
    expect(normalizeType('INT(11)')).toBe(normalizeType('int'))
    expect(normalizeType('bigint(20) unsigned')).toBe('bigint unsigned')
    expect(normalizeType('tinyint(1)')).not.toBe(normalizeType('tinyint'))
    expect(normalizeType('decimal(10, 2)')).toBe('decimal(10,2)')
  })
  it('strips SQL Server parentheses and treats NULL defaults as none', () => {
    expect(normalizeDefault('((0))')).toBe('0')
    expect(normalizeDefault("('east')")).toBe("'east'")
    expect(normalizeDefault('NULL')).toBeNull()
    expect(normalizeDefault('(a) + (b)')).toBe('(a) + (b)')
  })
})

describe('diffSchemas', () => {
  const d = diffSchemas(source, target)
  const t = (name: string) => d.tables.find((x) => x.name === name)!

  it('classifies tables', () => {
    expect([d.changed, d.added, d.removed, d.same]).toEqual([2, 1, 1, 0])
    expect(t('fresh').status).toBe('added')
    expect(t('old').status).toBe('removed')
  })
  it('finds column additions, removals and changes', () => {
    expect(t('teams').columnsAdded.map((c) => c.name)).toEqual(['region'])
    expect(t('teams').columnsChanged).toEqual([expect.objectContaining({ name: 'name', changes: ['type', 'nullable'] })])
    expect(t('people').columnsRemoved.map((c) => c.name)).toEqual(['legacy'])
    expect(t('people').columnsChanged.map((c) => [c.name, c.changes])).toEqual([['email', ['nullable']]])
  })
  it('finds missing indexes and foreign keys', () => {
    expect(t('people').indexesAdded.map((i) => i.name)).toEqual(['ux_people_email'])
    expect(t('people').fksAdded).toEqual([expect.objectContaining({ columns: ['team_id'], refTable: 'teams', refColumns: ['id'] })])
  })
  it('matches indexes by columns and foreign keys by meaning, not by name', () => {
    const a = snap([table('t', [id(), col('x', 'int')], { indexes: [{ name: 'idx_a', columns: ['x'], unique: false, primary: false }] })])
    const b = snap([table('t', [id(), col('x', 'int')], { indexes: [{ name: 'other_name', columns: ['X'], unique: false, primary: false }] })])
    expect(diffSchemas(a, b).same).toBe(1)
  })
  it('treats RESTRICT and NO_ACTION as the same foreign key action', () => {
    const fk = (onDelete: string) => [{ name: 'f', column: 'p', refTable: 't', refColumn: 'id', onDelete, onUpdate: 'NO_ACTION' }]
    const a = snap([table('t', [id(), col('p', 'int')], { foreignKeys: fk('RESTRICT') })])
    const b = snap([table('t', [id(), col('p', 'int')], { foreignKeys: fk('NO ACTION') })])
    expect(diffSchemas(a, b).same).toBe(1)
  })
  it('reports identical schemas', () => {
    expect(diffSchemas(source, source).same).toBe(3)
  })
})

describe('migrationSql', () => {
  const d = diffSchemas(source, target)
  it('MySQL: creates, alters and comments out drops', () => {
    const sql = migrationSql(d, { dialect: 'mysql' })
    expect(sql).toContain('CREATE TABLE `fresh` (')
    expect(sql).toContain("ALTER TABLE `teams` ADD COLUMN `region` varchar(20) DEFAULT 'east';")
    expect(sql).toContain('ALTER TABLE `teams` MODIFY COLUMN `name` varchar(50) NOT NULL;')
    expect(sql).toContain('CREATE UNIQUE INDEX `ux_people_email` ON `people` (`email`);')
    expect(sql).toContain('ALTER TABLE `people` ADD CONSTRAINT `fk_people_team` FOREIGN KEY (`team_id`) REFERENCES `teams` (`id`) ON DELETE CASCADE;')
    expect(sql).toContain('-- DROP TABLE `old`;')
    expect(sql).toContain('-- ALTER TABLE `people` DROP COLUMN `legacy`;')
    // nothing destructive runs
    expect(sql.split('\n').filter((l) => /^\s*(DROP|ALTER TABLE .* DROP COLUMN)/i.test(l))).toEqual([])
  })
  it('foreign keys come after the tables they need', () => {
    const sql = migrationSql(d, { dialect: 'postgres', targetSchema: 'public' })
    expect(sql.indexOf('FOREIGN KEY')).toBeGreaterThan(sql.indexOf('CREATE TABLE "public"."fresh"'))
    expect(sql).toContain('ALTER TABLE "public"."teams" ALTER COLUMN "name" TYPE varchar(50) USING "name"::varchar(50);')
    expect(sql).toContain('ALTER TABLE "public"."teams" ALTER COLUMN "name" SET NOT NULL;')
  })
  it('SQL Server uses ADD / ALTER COLUMN and bracket quoting', () => {
    const sql = migrationSql(d, { dialect: 'mssql', targetSchema: 'dbo' })
    expect(sql).toContain('ALTER TABLE [dbo].[teams] ADD [region] varchar(20)')
    expect(sql).toContain('ALTER TABLE [dbo].[teams] ALTER COLUMN [name] varchar(50) NOT NULL;')
  })
  it('SQLite explains what it cannot do in place', () => {
    const sql = migrationSql(d, { dialect: 'sqlite' })
    expect(sql).toContain("-- SQLite can't alter column name")
    expect(sql).toContain("-- SQLite can't add the foreign key (team_id) → teams")
    expect(sql).toContain('ALTER TABLE "teams" ADD COLUMN "region"')
  })
  it('says so when there is nothing to do', () => {
    expect(migrationSql(diffSchemas(source, source), { dialect: 'mysql' })).toMatch(/nothing to do/)
  })
})
