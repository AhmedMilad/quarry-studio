import { describe, expect, it } from 'vitest'
import { autoMapColumns, detectDelimiter, headerKey, parseCsv } from '@shared/csv'
import { buildRows } from '../../src/main/csv-import'

describe('parseCsv', () => {
  it('splits plain records', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([['a', 'b', 'c'], ['1', '2', '3']])
  })
  it('handles quotes, embedded delimiters, newlines and doubled quotes', () => {
    expect(parseCsv('name,note\n"Smith, J","said ""hi""\nthen left"\n')).toEqual([
      ['name', 'note'],
      ['Smith, J', 'said "hi"\nthen left']
    ])
  })
  it('accepts CRLF and CR line endings and strips a BOM', () => {
    expect(parseCsv('﻿a,b\r\n1,2\r3,4')).toEqual([['a', 'b'], ['1', '2'], ['3', '4']])
  })
  it('keeps empty fields, skips blank lines', () => {
    expect(parseCsv('a,,c\n\n,,\n')).toEqual([['a', '', 'c'], ['', '', '']])
  })
  it('handles a last line without a newline and a trailing empty field', () => {
    expect(parseCsv('a,b\n1,')).toEqual([['a', 'b'], ['1', '']])
  })
  it('uses other delimiters', () => {
    expect(parseCsv('a;b\n"x;y";2', ';')).toEqual([['a', 'b'], ['x;y', '2']])
    expect(parseCsv('a\tb\n1\t2', '\t')).toEqual([['a', 'b'], ['1', '2']])
  })
})

describe('detectDelimiter', () => {
  it.each([
    ['id,name,tier\n1,Ann,pro\n2,Bob,free\n', ','],
    ['id;name;credit\n1;Ann;1,5\n2;Bob;2,5\n', ';'],
    ['id\tname\n1\tAnn, Jr\n', '\t'],
    ['id|name\n1|Ann\n', '|']
  ])('%j → %j', (text, d) => expect(detectDelimiter(text)).toBe(d))
})

describe('column mapping', () => {
  it('normalises headers', () => {
    expect(headerKey('First Name')).toBe(headerKey('first_name'))
    expect(headerKey('firstName')).toBe(headerKey('first_name'))
  })
  it('maps by header name, ignoring case and order', () => {
    expect(autoMapColumns(['id', 'first_name', 'email', 'tier'], ['Email', 'First Name', 'ID'], 3)).toEqual([2, 1, 0, -1])
  })
  it('maps by position without a header', () => {
    expect(autoMapColumns(['a', 'b', 'c'], null, 2)).toEqual([0, 1, -1])
  })
})

describe('buildRows', () => {
  const records = [['id', 'name', 'email'], ['1', 'Ann', ''], ['2', 'NULL', 'b@x.io'], ['3']]
  it('skips the header, picks mapped columns and applies NULL rules', () => {
    const rows = buildRows(records, { header: true, mapping: [{ column: 'email', csvIndex: 2 }, { column: 'id', csvIndex: 0 }], emptyAsNull: true, nullText: 'NULL' })
    expect(rows).toEqual([[null, '1'], ['b@x.io', '2'], [null, '3']])
  })
  it('keeps empty strings and the NULL text when those rules are off', () => {
    const rows = buildRows(records, { header: true, mapping: [{ column: 'name', csvIndex: 1 }, { column: 'email', csvIndex: 2 }], emptyAsNull: false, nullText: '' })
    expect(rows).toEqual([['Ann', ''], ['NULL', 'b@x.io'], [null, null]])
  })
})
