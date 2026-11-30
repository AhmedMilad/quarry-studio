import { useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, Search } from 'lucide-react'
import { Modal } from './Overlays'

type Shortcut = [keys: string, action: string]

/** Every shortcut in the app, grouped by where it works. Keep in step with the README's table. */
export const SHORTCUT_GROUPS: {
  title: string
  column: 0 | 1
  items: Shortcut[]
}[] = [
  {
    title: 'General',
    column: 0,
    items: [
      ['Ctrl+Shift+/', 'Show this list of shortcuts'],
      ['Ctrl+P', 'Quick open: tables, views, saved queries, connections'],
      ['Ctrl+Shift+P', 'Switch database'],
      ['Ctrl+Shift+H', 'Search query history'],
      ['Ctrl+Shift+R', 'Refresh the sidebar table list'],
      ['Ctrl+N', 'New connection'],
      ['Ctrl+U / Ctrl+Shift+U', 'Next / previous connection'],
      ['Alt+1 … Alt+9', 'Jump to connection N'],
      ['Alt+0', 'Connection manager'],
      ['Ctrl+Q', 'Quit'],
      ['F12', 'Developer tools']
    ]
  },
  {
    title: 'Tabs',
    column: 0,
    items: [
      ['Ctrl+T', 'New query tab'],
      ['Ctrl+W', 'Close tab'],
      ['Ctrl+Shift+T', 'Reopen the last closed tab'],
      ['Ctrl+Tab / Ctrl+Shift+Tab', 'Next / previous tab'],
      ['Ctrl+Click / Middle-click', 'Open a sidebar table in a new tab']
    ]
  },
  {
    title: 'SQL editor',
    column: 0,
    items: [
      ['Ctrl+Enter', 'Run the current statement or selection'],
      ['Ctrl+Shift+Enter', 'Run all'],
      ['Ctrl+S', 'Save the query'],
      ['Ctrl+Shift+I / Ctrl+Shift+F', 'Format SQL'],
      ['Ctrl+F', 'Find in the editor'],
      ['Ctrl+] / Ctrl+[', 'Indent / outdent']
    ]
  },
  {
    title: 'Table data',
    column: 1,
    items: [
      ['F5 / Ctrl+R', 'Refresh the data'],
      ['Ctrl+] / Ctrl+[', 'Next / previous page'],
      ['Ctrl+F', 'Jump to the filter'],
      ['Ctrl+L / Ctrl+Shift+L', 'Add a filter line / remove one'],
      ['Esc', 'Leave filter → discard edits → clear filter → deselect rows'],
      ['Ctrl+S', 'Apply pending changes'],
      ['Ctrl+D', 'Add a new row'],
      ['Ctrl+Shift+D', 'Remove unsaved new rows, bottom up'],
      ['Delete', 'Mark the ticked rows for deletion'],
      ['Ctrl+Enter', 'On a foreign-key cell: show the referenced row']
    ]
  },
  {
    title: 'Selecting and editing cells',
    column: 1,
    items: [
      ['Drag / Shift+Click / Shift+Arrows', 'Select a range of cells'],
      ['Shift+Space', 'Tick the rows of the selected cells'],
      ['Ctrl+A', 'Select all rows on the page (again to clear)'],
      ['Ctrl+C', 'Copy the selected rows or cells as TSV'],
      ['Ctrl+V', 'Paste into a cell range'],
      ['Double-click', 'Edit a cell'],
      ['Ctrl+Shift+N', 'While editing a cell: set it to NULL'],
      ['Shift+Delete', 'Set the selected cells to NULL']
    ]
  }
]

/** Ctrl+Shift+/: a searchable list of every shortcut */
export function ShortcutsModal({ onClose }: { onClose: () => void }): JSX.Element {
  // give the keyboard back to whatever had it (a grid cell, the SQL editor…) when the list closes
  const returnFocus = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null)
  useEffect(
    () => () => {
      const el = returnFocus.current
      if (el?.isConnected) setTimeout(() => el.focus({ preventScroll: true }), 0)
    },
    []
  )
  const [q, setQ] = useState('')
  const groups = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return SHORTCUT_GROUPS
    return SHORTCUT_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(([k, a]) => {
        const text = `${k} ${a} ${g.title}`.toLowerCase()
        return words.every((w) => text.includes(w))
      })
    })).filter((g) => g.items.length)
  }, [q])

  return (
    <Modal
      title="Keyboard shortcuts"
      onClose={onClose}
      wide
      actions={
        <button className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="shortcuts-modal">
        <div className="shortcuts-search">
          <Search size={13} className="faint" />
          <input autoFocus className="q-input" placeholder="Filter shortcuts…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="shortcuts-groups">
          {[0, 1]
            .filter((col) => groups.some((g) => g.column === col))
            .map((col) => (
              <div key={col} className="shortcuts-col">
                {groups
                  .filter((g) => g.column === col)
                  .map((g) => (
                    <section key={g.title}>
                      <h3>{g.title}</h3>
                      {g.items.map(([k, a]) => (
                        <div key={k + a} className="shortcut-row">
                          <span className="shortcut-keys">
                            {k.split(' / ').map((part, i) => (
                              <span key={i} className="shortcut-key">
                                {i > 0 && <span className="faint">/ </span>}
                                <span className="kbd">{part}</span>
                              </span>
                            ))}
                          </span>
                          <span>{a}</span>
                        </div>
                      ))}
                    </section>
                  ))}
              </div>
            ))}
          {!groups.length && (
            <div className="faint" style={{ padding: 12 }}>
              <Keyboard size={13} /> No shortcuts match “{q}”.
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
