import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, FileUp, Loader2 } from 'lucide-react'
import type { ColumnInfo, TableRef } from '@shared/types'
import { autoMapColumns, CSV_DELIMITERS, type CsvDelimiter } from '@shared/csv'
import { api, type CsvPreview } from '../api'
import { useApp } from '../store'
import { runTabCommand } from '../commands'
import { Modal } from './Overlays'

const SKIP = -1

/** Import a CSV file into an existing table: pick the file, map its columns, preview, then insert in one transaction */
export function CsvImportModal({ sid, table, onClose }: { sid: string; table: TableRef; onClose: () => void }): JSX.Element {
  const toast = useApp((s) => s.toast)
  const readOnly = useApp((s) => s.sessions[sid]?.info.config.readOnly)
  const [columns, setColumns] = useState<ColumnInfo[] | null>(null)
  const [preview, setPreview] = useState<CsvPreview | null>(null)
  const [delimiter, setDelimiter] = useState<CsvDelimiter | 'auto'>('auto')
  const [header, setHeader] = useState(true)
  const [mapping, setMapping] = useState<number[]>([])
  const [emptyAsNull, setEmptyAsNull] = useState(true)
  const [nullText, setNullText] = useState('NULL')
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.listColumns(sid, table).then(setColumns).catch((e) => setError((e as Error).message))
  }, [sid, table])

  const headers = preview && header ? preview.rows[0] ?? [] : null
  const csvWidth = preview?.width ?? 0

  // re-map whenever the file, the header setting or the table columns change
  useEffect(() => {
    if (!preview || !columns) return
    setMapping(autoMapColumns(columns.map((c) => c.name), header ? preview.rows[0] ?? [] : null, preview.width))
  }, [preview, header, columns])

  const pick = async (): Promise<void> => {
    const path = await api.openFile({ title: 'Import CSV', filters: [{ name: 'CSV / TSV', extensions: ['csv', 'tsv', 'txt'] }, { name: 'All files', extensions: ['*'] }] })
    if (path) await read(path, delimiter)
  }

  const read = async (path: string, d: CsvDelimiter | 'auto'): Promise<void> => {
    setBusy('reading')
    setError(null)
    try {
      const p = await api.previewCsv(path, d === 'auto' ? undefined : d)
      setPreview(p)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const mapped = useMemo(
    () => (columns ?? []).map((c, i) => ({ column: c, csvIndex: mapping[i] ?? SKIP })).filter((m) => m.csvIndex !== SKIP),
    [columns, mapping]
  )
  const dataRows = preview ? preview.total - (header ? 1 : 0) : 0
  // required columns nobody feeds: NOT NULL, no default, not generated
  const missing = (columns ?? []).filter((c, i) => (mapping[i] ?? SKIP) === SKIP && !c.nullable && c.defaultValue === null && !c.autoIncrement)

  const cellValue = (v: string | undefined): { text: string; isNull: boolean } => {
    if (v === undefined || (emptyAsNull && v === '') || (nullText && v === nullText)) return { text: 'NULL', isNull: true }
    return { text: v, isNull: false }
  }

  const run = async (): Promise<void> => {
    if (!preview) return
    setBusy('importing')
    setError(null)
    setProgress({ done: 0, total: dataRows })
    const off = api.onProgress<{ done: number; total: number }>('import', setProgress)
    try {
      const n = await api.importCsv(sid, table, {
        path: preview.path,
        delimiter: preview.delimiter,
        header,
        mapping: mapped.map((m) => ({ column: m.column.name, csvIndex: m.csvIndex })),
        emptyAsNull,
        nullText
      })
      toast(`Imported ${n.toLocaleString()} row${n === 1 ? '' : 's'} into ${table.name}`, 'success')
      // reload any open tab of this table
      const s = useApp.getState().sessions[sid]
      s?.tabs.forEach((t) => {
        if (t.kind === 'table' && t.table.name === table.name && t.table.schema === table.schema) runTabCommand(t.id, 'refresh')
      })
      onClose()
    } catch (e) {
      setError(`${(e as Error).message}\nNothing was imported: the whole import was rolled back.`)
    } finally {
      off()
      setBusy(null)
      setProgress(null)
    }
  }

  const close = (): void => {
    if (busy !== 'importing') onClose()
  }

  return (
    <Modal
      title={`Import CSV into ${table.schema ? table.schema + '.' : ''}${table.name}`}
      onClose={close}
      wide
      actions={
        <>
          <button className="btn" onClick={close} disabled={busy === 'importing'}>
            Cancel
          </button>
          <button className="btn primary" disabled={!preview || !mapped.length || !dataRows || !!busy || readOnly} onClick={run}>
            {busy === 'importing' ? <Loader2 size={13} className="spin" /> : <FileUp size={13} />}
            {busy === 'importing' && progress
              ? `Importing ${progress.done.toLocaleString()} / ${progress.total.toLocaleString()}`
              : `Import ${dataRows ? dataRows.toLocaleString() + ' ' : ''}row${dataRows === 1 ? '' : 's'}`}
          </button>
        </>
      }
    >
      <div className="csv-import">
        <div className="csv-file">
          <button className="btn" onClick={pick} disabled={!!busy}>
            {busy === 'reading' ? <Loader2 size={13} className="spin" /> : <FileUp size={13} />} {preview ? 'Choose another file…' : 'Choose a CSV file…'}
          </button>
          {preview && (
            <span className="csv-file-name" title={preview.path}>
              {preview.name} · {formatSize(preview.size)} · {dataRows.toLocaleString()} data row{dataRows === 1 ? '' : 's'}
            </span>
          )}
        </div>

        {readOnly && <div className="csv-note danger">This connection is read-only, so nothing can be imported.</div>}

        {preview && (
          <>
            <div className="csv-options">
              <label>
                Delimiter
                <select
                  className="select sm"
                  value={delimiter}
                  onChange={(e) => {
                    const d = e.target.value as CsvDelimiter | 'auto'
                    setDelimiter(d)
                    void read(preview.path, d)
                  }}
                >
                  <option value="auto">Auto ({CSV_DELIMITERS.find((x) => x.value === preview.delimiter)?.label})</option>
                  {CSV_DELIMITERS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="checkbox">
                <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> First row is a header
              </label>
              <label className="checkbox">
                <input type="checkbox" checked={emptyAsNull} onChange={(e) => setEmptyAsNull(e.target.checked)} /> Empty fields are NULL
              </label>
              <label>
                NULL text
                <input className="q-input sm mono" style={{ width: 70 }} value={nullText} placeholder="off" onChange={(e) => setNullText(e.target.value)} />
              </label>
            </div>

            <div className="csv-section-title">Columns</div>
            <div className="csv-mapping">
              {(columns ?? []).map((c, i) => {
                const m = mapping[i] ?? SKIP
                const req = !c.nullable && c.defaultValue === null && !c.autoIncrement
                return (
                  <div key={c.name} className={`csv-map-row${m === SKIP ? ' skipped' : ''}`}>
                    <span className="csv-col" title={c.dataType}>
                      {c.name}
                      <span className="faint"> {c.dataType}</span>
                      {req && <span className="csv-req" title="NOT NULL without a default">required</span>}
                    </span>
                    <span className="faint">←</span>
                    <select
                      className="select sm"
                      value={m}
                      onChange={(e) => setMapping((prev) => prev.map((x, j) => (j === i ? Number(e.target.value) : x)))}
                    >
                      <option value={SKIP}>{c.autoIncrement ? 'skip (auto-generated)' : c.defaultValue !== null ? 'skip (use default)' : 'skip'}</option>
                      {Array.from({ length: csvWidth }, (_, j) => (
                        <option key={j} value={j}>
                          {headers?.[j] ? headers[j] : `Column ${j + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              })}
            </div>
            {missing.length > 0 && (
              <div className="csv-note">
                <AlertTriangle size={13} /> {missing.map((c) => c.name).join(', ')} {missing.length === 1 ? 'is' : 'are'} NOT NULL with no
                default; the import will fail unless {missing.length === 1 ? 'it is' : 'they are'} mapped.
              </div>
            )}

            {mapped.length > 0 && (
              <>
                <div className="csv-section-title">Preview</div>
                <div className="csv-preview">
                  <table>
                    <thead>
                      <tr>
                        {mapped.map((m) => (
                          <th key={m.column.name}>{m.column.name}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.slice(header ? 1 : 0, (header ? 1 : 0) + 8).map((r, ri) => (
                        <tr key={ri}>
                          {mapped.map((m) => {
                            const v = cellValue(r[m.csvIndex])
                            return (
                              <td key={m.column.name} className={v.isNull ? 'null' : undefined}>
                                {v.text}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )}
        {error && <div className="csv-note danger" style={{ whiteSpace: 'pre-wrap' }}>{error}</div>}
        {!preview && !error && (
          <div className="faint" style={{ fontSize: 12 }}>
            Rows are inserted in a single transaction: if any row fails, nothing is imported. Columns are matched to the
            header by name; you can change the mapping before importing.
          </div>
        )}
      </div>
    </Modal>
  )
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1048576).toFixed(1)} MB`
}
