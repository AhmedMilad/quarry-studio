import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import dagre from '@dagrejs/dagre'
import { Download, KeyRound, Link2, Loader2, Maximize2, RefreshCw, Search, ZoomIn, ZoomOut } from 'lucide-react'
import type { ColumnInfo } from '@shared/types'
import { groupForeignKeys, type SchemaSnapshot, type TableSnapshot } from '@shared/schema'
import { api } from '../api'
import { useApp, type ErTabState } from '../store'

const ROW = 20
const HEAD = 28
const PAD_X = 10
const FONT = '12px "JetBrains Mono", "Fira Code", Menlo, Consolas, monospace'
const HEAD_FONT = '600 12.5px Inter, -apple-system, "Segoe UI", sans-serif'
const GAP = 40

interface Node {
  t: TableSnapshot
  cols: ColumnInfo[]
  hidden: number
  w: number
  h: number
  x: number
  y: number
}

interface Edge {
  key: string
  from: string
  to: string
  fromCols: string[]
  toCols: string[]
  name: string
}

let measureCtx: CanvasRenderingContext2D | null = null
function textW(s: string, font: string): number {
  measureCtx ??= document.createElement('canvas').getContext('2d')
  if (!measureCtx) return s.length * 7.5
  measureCtx.font = font
  return measureCtx.measureText(s).width
}

/** the colours of the current theme, as literals so an exported SVG looks the same outside the app */
function palette(): Record<string, string> {
  const cs = getComputedStyle(document.documentElement)
  const v = (n: string): string => cs.getPropertyValue(n).trim()
  return {
    bg: v('--bg'),
    card: v('--bg-2'),
    head: v('--bg-4'),
    border: v('--border-strong'),
    text: v('--text'),
    text2: v('--text-2'),
    text3: v('--text-3'),
    accent: v('--accent'),
    info: v('--info'),
    edge: v('--text-3'),
    hl: v('--accent-soft')
  }
}

export function ErTab({ sid, tab, active }: { sid: string; tab: ErTabState; active: boolean }): JSX.Element {
  const session = useApp((s) => s.sessions[sid])
  const openTableTab = useApp((s) => s.openTableTab)
  const toast = useApp((s) => s.toast)
  const theme = useApp((s) => s.settings.theme)
  const db = session?.info.currentDatabase
  const schema = session?.schema
  const [snap, setSnap] = useState<SchemaSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [keysOnly, setKeysOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [focus, setFocus] = useState<string | undefined>(tab.focus)
  const [hover, setHover] = useState<string | null>(null)
  const [view, setView] = useState({ x: 20, y: 20, k: 1 })
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({})
  const wrapRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const needFit = useRef(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setSnap(await api.schemaSnapshot(sid, { schema }))
      setMoved({})
      needFit.current = true
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [sid, schema])

  useEffect(() => {
    void load()
  }, [load, db])

  // opened again from a table's menu: centre on that table
  useEffect(() => {
    if (tab.focusSeq) {
      setFocus(tab.focus)
      needFit.current = true
    }
  }, [tab.focus, tab.focusSeq])

  const colors = useMemo(() => palette(), [theme]) // eslint-disable-line react-hooks/exhaustive-deps

  // which tables to draw: everything, or the focused table and its direct neighbours
  const { nodes, edges } = useMemo(() => {
    if (!snap) return { nodes: [] as Node[], edges: [] as Edge[] }
    const byName = new Map(snap.tables.map((t) => [t.name.toLowerCase(), t]))
    const allEdges: Edge[] = []
    for (const t of snap.tables) {
      for (const fk of groupForeignKeys(t.foreignKeys)) {
        const target = byName.get(fk.refTable.toLowerCase())
        if (!target) continue
        allEdges.push({ key: `${t.name}:${fk.name}`, from: t.name, to: target.name, fromCols: fk.columns, toCols: fk.refColumns, name: fk.name })
      }
    }
    let tables = snap.tables
    if (focus && byName.has(focus.toLowerCase())) {
      const f = byName.get(focus.toLowerCase())!.name
      const keep = new Set([f])
      for (const e of allEdges) {
        if (e.from === f) keep.add(e.to)
        if (e.to === f) keep.add(e.from)
      }
      tables = snap.tables.filter((t) => keep.has(t.name))
    }
    const shown = new Set(tables.map((t) => t.name))
    const edges = allEdges.filter((e) => shown.has(e.from) && shown.has(e.to))

    const fkCols = new Map<string, Set<string>>()
    for (const e of edges) {
      if (!fkCols.has(e.from)) fkCols.set(e.from, new Set())
      e.fromCols.forEach((c) => fkCols.get(e.from)!.add(c.toLowerCase()))
    }
    const nodes: Node[] = tables.map((t) => {
      const isKey = (c: ColumnInfo): boolean => c.primaryKey || !!fkCols.get(t.name)?.has(c.name.toLowerCase())
      const cols = keysOnly ? t.columns.filter(isKey) : t.columns
      const hidden = t.columns.length - cols.length
      let w = textW(t.name, HEAD_FONT) + PAD_X * 2 + 24
      for (const c of cols) w = Math.max(w, textW(c.name, FONT) + textW(shortType(c.dataType), FONT) + PAD_X * 2 + 34)
      const h = HEAD + Math.max(1, cols.length + (hidden ? 1 : 0)) * ROW + 6
      return { t, cols, hidden, w: Math.ceil(Math.min(w, 420)), h, x: 0, y: 0 }
    })

    // linked tables: layered layout, referenced tables to the right
    const linked = new Set(edges.flatMap((e) => [e.from, e.to]))
    const g = new dagre.graphlib.Graph({ multigraph: true })
    g.setGraph({ rankdir: 'LR', nodesep: 30, ranksep: 90, marginx: 0, marginy: 0 })
    g.setDefaultEdgeLabel(() => ({}))
    for (const n of nodes) if (linked.has(n.t.name)) g.setNode(n.t.name, { width: n.w, height: n.h })
    for (const e of edges) if (e.from !== e.to) g.setEdge(e.from, e.to, {}, e.key)
    let bottom = 0
    let right = 0
    if (linked.size) {
      dagre.layout(g)
      for (const n of nodes) {
        const p = g.node(n.t.name)
        if (!p) continue
        n.x = p.x - n.w / 2
        n.y = p.y - n.h / 2
        bottom = Math.max(bottom, n.y + n.h)
        right = Math.max(right, n.x + n.w)
      }
    }
    // tables with no relationships: packed in rows underneath
    const rowWidth = Math.max(right, 1400)
    let x = 0
    let y = linked.size ? bottom + GAP * 2 : 0
    let rowH = 0
    for (const n of nodes) {
      if (linked.has(n.t.name)) continue
      if (x > 0 && x + n.w > rowWidth) {
        x = 0
        y += rowH + GAP
        rowH = 0
      }
      n.x = x
      n.y = y
      x += n.w + GAP
      rowH = Math.max(rowH, n.h)
    }
    return { nodes, edges }
  }, [snap, focus, keysOnly])

  const placed = useMemo(() => nodes.map((n) => (moved[n.t.name] ? { ...n, ...moved[n.t.name] } : n)), [nodes, moved])
  const nodeMap = useMemo(() => new Map(placed.map((n) => [n.t.name, n])), [placed])

  const bounds = useCallback((ns: Node[]) => {
    if (!ns.length) return { x: 0, y: 0, w: 1, h: 1 }
    const x1 = Math.min(...ns.map((n) => n.x))
    const y1 = Math.min(...ns.map((n) => n.y))
    const x2 = Math.max(...ns.map((n) => n.x + n.w))
    const y2 = Math.max(...ns.map((n) => n.y + n.h))
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
  }, [])

  const fitTo = useCallback(
    (ns: Node[], maxK = 1) => {
      const el = wrapRef.current
      if (!el || !ns.length) return
      const b = bounds(ns)
      const W = el.clientWidth
      const H = el.clientHeight
      if (!W || !H) return
      const k = Math.max(0.1, Math.min(maxK, (W - 60) / b.w, (H - 60) / b.h))
      setView({ k, x: (W - b.w * k) / 2 - b.x * k, y: (H - b.h * k) / 2 - b.y * k })
    },
    [bounds]
  )

  // fit after a (re)load or a focus change, once the tab is visible and has a size
  useLayoutEffect(() => {
    if (!needFit.current || !active || !placed.length) return
    needFit.current = false
    fitTo(placed)
  }, [placed, active, fitTo])

  // ---------- pan / zoom / drag ----------
  const drag = useRef<{ kind: 'pan' | 'node'; name?: string; onTitle?: boolean; sx: number; sy: number; ox: number; oy: number; movedPx: number } | null>(null)

  const onWheel = (e: React.WheelEvent): void => {
    const el = wrapRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const mx = e.clientX - r.left
    const my = e.clientY - r.top
    const k = Math.max(0.1, Math.min(2.5, view.k * Math.exp(-e.deltaY * 0.0015)))
    setView({ k, x: mx - ((mx - view.x) * k) / view.k, y: my - ((my - view.y) * k) / view.k })
  }

  const onPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    const head = (e.target as Element).closest('[data-table]')
    const name = head?.getAttribute('data-table') ?? undefined
    const n = name ? nodeMap.get(name) : undefined
    drag.current = n
      ? { kind: 'node', name, onTitle: !!(e.target as Element).closest('.er-title'), sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, movedPx: 0 }
      : { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, movedPx: 0 }
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    d.movedPx = Math.max(d.movedPx, Math.abs(dx) + Math.abs(dy))
    if (d.kind === 'pan') setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }))
    else if (d.name) setMoved((m) => ({ ...m, [d.name!]: { x: d.ox + dx / view.k, y: d.oy + dy / view.k } }))
  }

  const onPointerUp = (e: React.PointerEvent): void => {
    const d = drag.current
    drag.current = null
    // a click (not a drag) on a table's title opens it
    if (d?.kind === 'node' && d.movedPx < 4 && d.name && d.onTitle) {
      const t = session?.tables.find((x) => x.name === d.name)
      if (t) openTableTab(sid, t, 'data', e.ctrlKey || e.metaKey)
    }
  }

  const zoomBy = (f: number): void => {
    const el = wrapRef.current
    if (!el) return
    const mx = el.clientWidth / 2
    const my = el.clientHeight / 2
    const k = Math.max(0.1, Math.min(2.5, view.k * f))
    setView({ k, x: mx - ((mx - view.x) * k) / view.k, y: my - ((my - view.y) * k) / view.k })
  }

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? new Set(placed.filter((n) => n.t.name.toLowerCase().includes(q)).map((n) => n.t.name)) : null
  }, [search, placed])

  const related = useMemo(() => {
    if (!hover) return null
    const s = new Set([hover])
    for (const e of edges) {
      if (e.from === hover) s.add(e.to)
      if (e.to === hover) s.add(e.from)
    }
    return s
  }, [hover, edges])

  // ---------- export ----------
  const exportAs = async (kind: 'svg' | 'png'): Promise<void> => {
    const svg = svgRef.current
    if (!svg || !placed.length) return
    const b = bounds(placed)
    const m = 24
    const clone = svg.cloneNode(true) as SVGSVGElement
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(Math.ceil(b.w + m * 2)))
    clone.setAttribute('height', String(Math.ceil(b.h + m * 2)))
    clone.setAttribute('viewBox', `${b.x - m} ${b.y - m} ${b.w + m * 2} ${b.h + m * 2}`)
    clone.querySelector('.er-viewport')?.removeAttribute('transform')
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bg.setAttribute('x', String(b.x - m))
    bg.setAttribute('y', String(b.y - m))
    bg.setAttribute('width', String(b.w + m * 2))
    bg.setAttribute('height', String(b.h + m * 2))
    bg.setAttribute('fill', colors.bg)
    clone.insertBefore(bg, clone.firstChild)
    const xml = new XMLSerializer().serializeToString(clone)
    const name = `${db || 'database'}${schema ? '-' + schema : ''}-er`
    try {
      let path: string | null
      if (kind === 'svg') {
        path = await api.saveFileContent({ defaultName: name, ext: 'svg', label: 'SVG image', data: xml })
      } else {
        const scale = Math.min(2, 16000 / Math.max(b.w, b.h))
        const img = new Image()
        const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }))
        await new Promise<void>((res, rej) => {
          img.onload = () => res()
          img.onerror = () => rej(new Error('Could not render the diagram'))
          img.src = url
        })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil((b.w + m * 2) * scale)
        canvas.height = Math.ceil((b.h + m * 2) * scale)
        const ctx = canvas.getContext('2d')!
        ctx.scale(scale, scale)
        ctx.drawImage(img, 0, 0)
        URL.revokeObjectURL(url)
        const data = canvas.toDataURL('image/png').split(',')[1]
        path = await api.saveFileContent({ defaultName: name, ext: 'png', label: 'PNG image', data, encoding: 'base64' })
      }
      if (path) toast(`Saved ${path}`, 'success')
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  // ---------- render ----------
  const rowY = (n: Node, col: string): number => {
    const i = n.cols.findIndex((c) => c.name.toLowerCase() === col.toLowerCase())
    return n.y + HEAD + (i < 0 ? 0 : i) * ROW + ROW / 2 + 3
  }
  const edgePath = (e: Edge): { d: string; end: { x: number; y: number; dir: number } } | null => {
    const a = nodeMap.get(e.from)
    const b = nodeMap.get(e.to)
    if (!a || !b) return null
    const ay = rowY(a, e.fromCols[0])
    const by = rowY(b, e.toCols[0])
    if (a === b) {
      // self reference: a loop on the right side
      const x = a.x + a.w
      return { d: `M ${x} ${ay} C ${x + 40} ${ay}, ${x + 40} ${by}, ${x} ${by}`, end: { x, y: by, dir: -1 } }
    }
    const aRight = a.x + a.w / 2 < b.x + b.w / 2
    const ax = aRight ? a.x + a.w : a.x
    const bx = aRight ? b.x : b.x + b.w
    const c = Math.max(40, Math.abs(bx - ax) / 2)
    const d = `M ${ax} ${ay} C ${ax + (aRight ? c : -c)} ${ay}, ${bx + (aRight ? -c : c)} ${by}, ${bx} ${by}`
    return { d, end: { x: bx, y: by, dir: aRight ? 1 : -1 } }
  }

  const tableCount = snap?.tables.length ?? 0

  return (
    <div className="er-tab">
      <div className="er-toolbar">
        <div className="er-search">
          <Search size={13} className="faint" />
          <input
            className="q-input sm"
            placeholder="Find a table…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches?.size) fitTo(placed.filter((n) => matches.has(n.t.name)), 1.2)
              if (e.key === 'Escape') setSearch('')
            }}
          />
        </div>
        {focus && (
          <span className="er-focus">
            {focus} and related tables
            <button className="btn sm" onClick={() => { setFocus(undefined); needFit.current = true }}>
              Show all {tableCount}
            </button>
          </span>
        )}
        <label className="checkbox" title="Only primary and foreign key columns">
          <input type="checkbox" checked={keysOnly} onChange={(e) => setKeysOnly(e.target.checked)} /> Keys only
        </label>
        <span className="spacer" />
        <span className="faint" style={{ fontSize: 12 }}>
          {placed.length} table{placed.length === 1 ? '' : 's'} · {edges.length} relationship{edges.length === 1 ? '' : 's'}
        </span>
        <button className="icon-btn" title="Zoom out" onClick={() => zoomBy(1 / 1.25)}>
          <ZoomOut size={14} />
        </button>
        <span className="er-zoom">{Math.round(view.k * 100)}%</span>
        <button className="icon-btn" title="Zoom in" onClick={() => zoomBy(1.25)}>
          <ZoomIn size={14} />
        </button>
        <button className="icon-btn" title="Fit to screen" onClick={() => fitTo(placed)}>
          <Maximize2 size={14} />
        </button>
        <button className="icon-btn" title="Reload the schema" onClick={() => void load()}>
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
        </button>
        <button className="btn sm" onClick={() => void exportAs('svg')} disabled={!placed.length}>
          <Download size={13} /> SVG
        </button>
        <button className="btn sm" onClick={() => void exportAs('png')} disabled={!placed.length}>
          <Download size={13} /> PNG
        </button>
      </div>
      <div
        ref={wrapRef}
        className="er-canvas"
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current = null)}
      >
        {loading && !snap && (
          <div className="er-empty">
            <Loader2 size={18} className="spin" /> Reading the schema…
          </div>
        )}
        {error && <div className="er-empty danger">{error}</div>}
        {snap && !placed.length && <div className="er-empty">No tables in {db || 'this database'}{schema ? ` / ${schema}` : ''}.</div>}
        <svg ref={svgRef} className="er-svg" width="100%" height="100%" fontFamily="Inter, sans-serif">
          <defs>
            <marker id={`er-arrow-${tab.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill={colors.edge} />
            </marker>
            <marker id={`er-arrow-hl-${tab.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill={colors.accent} />
            </marker>
          </defs>
          <g className="er-viewport" transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {edges.map((e) => {
              const p = edgePath(e)
              if (!p) return null
              const hl = !!hover && (e.from === hover || e.to === hover)
              const dim = (!!related && !hl) || (!!matches && !matches.has(e.from) && !matches.has(e.to))
              return (
                <g key={e.key} opacity={dim ? 0.15 : 1}>
                  <title>{`${e.from}(${e.fromCols.join(', ')}) → ${e.to}(${e.toCols.join(', ')})`}</title>
                  <path d={p.d} fill="none" stroke={hl ? colors.accent : colors.edge} strokeWidth={hl ? 2 : 1.3} markerEnd={`url(#er-arrow${hl ? '-hl' : ''}-${tab.id})`} />
                </g>
              )
            })}
            {placed.map((n) => {
              const dim = (!!related && !related.has(n.t.name)) || (!!matches && !matches.has(n.t.name))
              const hit = !!matches?.has(n.t.name) || n.t.name === focus
              const fk = new Set(edges.filter((e) => e.from === n.t.name).flatMap((e) => e.fromCols.map((c) => c.toLowerCase())))
              return (
                <g
                  key={n.t.name}
                  data-table={n.t.name}
                  transform={`translate(${n.x} ${n.y})`}
                  opacity={dim ? 0.3 : 1}
                  onPointerEnter={() => setHover(n.t.name)}
                  onPointerLeave={() => setHover((h) => (h === n.t.name ? null : h))}
                  style={{ cursor: 'grab' }}
                >
                  <rect width={n.w} height={n.h} rx={6} fill={colors.card} stroke={hit ? colors.accent : colors.border} strokeWidth={hit ? 2 : 1} />
                  <path d={`M 0 6 a 6 6 0 0 1 6 -6 h ${n.w - 12} a 6 6 0 0 1 6 6 v ${HEAD - 6} h ${-n.w} z`} fill={colors.head} />
                  <text className="er-title" x={PAD_X} y={HEAD / 2 + 4.5} fill={n.t.type === 'view' ? colors.info : colors.text} fontWeight={600} fontSize={12.5} style={{ cursor: 'pointer' }}>
                    {n.t.name}
                    <title>{`${n.t.type === 'view' ? 'View' : 'Table'} ${n.t.name}: click to open`}</title>
                  </text>
                  {n.cols.map((c, i) => {
                    const y = HEAD + i * ROW + ROW / 2 + 7
                    const isFk = fk.has(c.name.toLowerCase())
                    return (
                      <g key={c.name}>
                        {c.primaryKey ? (
                          <text x={PAD_X} y={y} fontSize={10} fill={colors.accent}>⚿</text>
                        ) : isFk ? (
                          <text x={PAD_X} y={y} fontSize={10} fill={colors.info}>↗</text>
                        ) : null}
                        <text x={PAD_X + 16} y={y} fontSize={12} fontFamily={FONT.split(' ').slice(1).join(' ')} fill={c.primaryKey ? colors.text : colors.text2} fontWeight={c.primaryKey ? 600 : 400}>
                          {c.name}
                        </text>
                        <text x={n.w - PAD_X} y={y} fontSize={11} textAnchor="end" fontFamily={FONT.split(' ').slice(1).join(' ')} fill={colors.text3}>
                          {shortType(c.dataType)}
                          {c.nullable ? '?' : ''}
                        </text>
                      </g>
                    )
                  })}
                  {n.hidden > 0 && (
                    <text x={PAD_X + 16} y={HEAD + n.cols.length * ROW + ROW / 2 + 7} fontSize={11} fill={colors.text3} fontStyle="italic">
                      +{n.hidden} more column{n.hidden === 1 ? '' : 's'}
                    </text>
                  )}
                </g>
              )
            })}
          </g>
        </svg>
        <div className="er-legend">
          <span><KeyRound size={11} color="var(--accent)" /> primary key</span>
          <span><Link2 size={11} color="var(--info)" /> foreign key → referenced table</span>
          <span>type? = nullable</span>
          <span>drag to move · wheel to zoom · click a title to open</span>
        </div>
      </div>
    </div>
  )
}

function shortType(t: string): string {
  return t
    .replace(/character varying/i, 'varchar')
    .replace(/timestamp(\(\d\))? without time zone/i, 'timestamp$1')
    .replace(/timestamp(\(\d\))? with time zone/i, 'timestamptz$1')
    .replace(/double precision/i, 'double')
    .replace(/ unsigned/i, ' unsig.')
    .slice(0, 28)
}
