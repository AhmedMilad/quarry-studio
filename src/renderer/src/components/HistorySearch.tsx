import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, History, Search, X } from 'lucide-react'
import type { HistoryEntry } from '@shared/types'
import { highlightRanges, searchHistory } from '@shared/history'
import { api } from '../api'
import { useApp } from '../store'
import { monaco } from '../monaco'

/**
 * Ctrl+Shift+H: search everything you've run. Words match anywhere in the SQL (all of them, any order);
 * `db:`, `conn:` and `is:failed` narrow it down. Enter puts the SQL into the current query tab (or a new one).
 */
export function HistorySearch({ onClose }: { onClose: () => void }): JSX.Element {
  const sid = useApp((s) => s.activeSid)
  const session = useApp((s) => (s.activeSid ? s.sessions[s.activeSid] : undefined))
  const openQueryTab = useApp((s) => s.openQueryTab)
  const toast = useApp((s) => s.toast)
  const version = useApp((s) => s.historyVersion)
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [query, setQuery] = useState('')
  const [thisConnection, setThisConnection] = useState(true)
  const [sel, setSel] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null)
  const chosen = useRef(false)

  useEffect(() => {
    api.listHistory().then(setEntries).catch(() => setEntries([]))
  }, [version])

  // give the keyboard back to where it was unless an entry went into an editor
  useEffect(
    () => () => {
      const el = returnFocus.current
      if (!chosen.current && el?.isConnected) setTimeout(() => el.focus({ preventScroll: true }), 0)
    },
    []
  )

  const connectionName = session?.info.config.name
  const results = useMemo(
    () =>
      entries
        ? searchHistory(entries, query, { connectionName: thisConnection ? connectionName : undefined, dedupe: true, limit: 200 })
        : [],
    [entries, query, thisConnection, connectionName]
  )
  useEffect(() => setSel(0), [query, thisConnection])
  useEffect(() => {
    listRef.current?.querySelector('.palette-item.active')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const activeQueryTab = session?.tabs.find((t) => t.id === session.activeTabId && t.kind === 'query')

  const choose = (e: HistoryEntry | undefined, how: 'insert' | 'newTab' | 'copy'): void => {
    if (!e || !sid) return
    if (how === 'copy') {
      void navigator.clipboard.writeText(e.sql)
      toast('Copied to clipboard', 'success')
      onClose()
      return
    }
    chosen.current = true
    onClose()
    if (how === 'insert' && activeQueryTab) {
      const editor = monaco.editor.getEditors().find((ed) => ed.getModel()?.uri.path === `/${sid}/${activeQueryTab.id}.sql`)
      if (editor) {
        const model = editor.getModel()!
        const empty = model.getValue().trim() === ''
        const range = empty ? model.getFullModelRange() : editor.getSelection()!
        // on its own line(s), so it doesn't merge with the statement under the cursor
        const pos = range.getStartPosition()
        const lineText = model.getLineContent(pos.lineNumber)
        const before = !empty && lineText.slice(0, pos.column - 1).trim() ? '\n' : ''
        const after = !empty && lineText.slice(pos.column - 1).trim() ? '\n' : ''
        editor.executeEdits('history', [{ range, text: before + e.sql + after, forceMoveMarkers: true }])
        editor.pushUndoStop()
        setTimeout(() => editor.focus(), 0)
        return
      }
    }
    openQueryTab(sid, e.sql)
  }

  const current = results[sel]

  return (
    <div className="modal-backdrop" style={{ paddingTop: '8vh' }} onMouseDown={onClose}>
      <div className="palette history-search" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input">
          <History size={15} className="faint" />
          <input
            autoFocus
            placeholder="Search query history…  (db:name  conn:name  is:failed)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSel((s) => Math.min(results.length - 1, s + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((s) => Math.max(0, s - 1))
              } else if (e.key === 'PageDown') {
                e.preventDefault()
                setSel((s) => Math.min(results.length - 1, s + 10))
              } else if (e.key === 'PageUp') {
                e.preventDefault()
                setSel((s) => Math.max(0, s - 10))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                choose(current, e.shiftKey ? 'copy' : e.ctrlKey || e.metaKey ? 'newTab' : 'insert')
              } else if (e.key === 'Tab') {
                e.preventDefault()
                if (connectionName) setThisConnection((v) => !v)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              }
            }}
          />
          {connectionName && (
            <button
              className={`hs-scope${thisConnection ? ' on' : ''}`}
              title="Tab: switch between this connection and all connections"
              onClick={() => setThisConnection((v) => !v)}
            >
              {thisConnection ? connectionName : 'All connections'}
            </button>
          )}
        </div>
        <div className="palette-list" ref={listRef}>
          {entries === null && <div className="empty-note">Loading…</div>}
          {entries && results.length === 0 && (
            <div className="empty-note">
              {entries.length === 0 ? 'No queries run yet.' : thisConnection && connectionName ? 'No matches on this connection. Press Tab to search all connections.' : 'No matches'}
            </div>
          )}
          {results.map((h, i) => (
            <div
              key={h.id}
              className={`palette-item hs-item${i === sel ? ' active' : ''}`}
              onMouseMove={() => setSel(i)}
              onClick={(e) => choose(h, e.ctrlKey || e.metaKey ? 'newTab' : 'insert')}
            >
              {h.success ? <Check size={13} className="hs-ok" /> : <X size={13} className="hs-fail" />}
              <span className="lbl mono">
                <Highlighted text={h.sql.replace(/\s+/g, ' ').trim()} query={query} />
              </span>
              <span className="det">
                {[!thisConnection && h.connectionName, h.database, timeAgo(h.executedAt)].filter(Boolean).join(' · ')}
              </span>
            </div>
          ))}
        </div>
        {current && (
          <div className="hs-detail">
            <pre className="mono">
              <Highlighted text={current.sql.length > 4000 ? current.sql.slice(0, 4000) + '…' : current.sql} query={query} />
            </pre>
            <div className="hs-meta">
              <span>{new Date(current.executedAt).toLocaleString()}</span>
              <span>{current.durationMs} ms</span>
              <span>{current.connectionName}{current.database ? ` / ${current.database}` : ''}</span>
              {current.error && <span className="hs-fail" title={current.error}>{current.error}</span>}
            </div>
          </div>
        )}
        <div className="palette-foot">
          <span>
            <span className="kbd">Enter</span> {activeQueryTab ? 'insert into editor' : 'open in new tab'}
          </span>
          <span>
            <span className="kbd">Ctrl+Enter</span> new tab
          </span>
          <span>
            <Copy size={11} /> <span className="kbd">Shift+Enter</span> copy
          </span>
          {connectionName && (
            <span>
              <span className="kbd">Tab</span> this / all connections
            </span>
          )}
          <span style={{ marginLeft: 'auto' }}>
            <Search size={11} /> {results.length === 200 ? '200+' : results.length} match{results.length === 1 ? '' : 'es'}
          </span>
        </div>
      </div>
    </div>
  )
}

function Highlighted({ text, query }: { text: string; query: string }): JSX.Element {
  const ranges = highlightRanges(text, query)
  if (!ranges.length) return <>{text}</>
  const parts: JSX.Element[] = []
  let at = 0
  ranges.forEach(([a, b], i) => {
    if (a > at) parts.push(<span key={`t${i}`}>{text.slice(at, a)}</span>)
    parts.push(<mark key={`m${i}`}>{text.slice(a, b)}</mark>)
    at = b
  })
  if (at < text.length) parts.push(<span key="end">{text.slice(at)}</span>)
  return <>{parts}</>
}

function timeAgo(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`
  return new Date(ts).toLocaleDateString()
}
