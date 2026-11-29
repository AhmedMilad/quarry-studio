<p align="center">
  <img src="resources/icon.png" width="96" alt="Quarry Studio icon">
</p>

<h1 align="center">Quarry Studio</h1>

<p align="center">
  A fast, keyboard-first desktop SQL client for MySQL, PostgreSQL, SQL Server and SQLite,<br>
  with several database connections open side by side.
</p>

<p align="center">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-35-47848F?logo=electron&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-green">
  <img alt="Vibe coded" src="https://img.shields.io/badge/vibe-coded-ff69b4">
</p>

> [!NOTE]
> **This project is vibe coded.** It was built almost entirely by prompting an AI coding assistant
> (Claude Code), one feature request at a time. A human described the behaviour they wanted and
> tested the result; the AI wrote the code. Every feature was checked in the running app, but the
> code has not had a line-by-line human review. It has been used against real MySQL, PostgreSQL,
> SQL Server and SQLite databases, and has an automated test suite. Use it on production
> databases with care, and bug reports are welcome.

![Table data with filters](docs/screenshots/table-data.png)

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Supported databases](#supported-databases)
- [Install](#install)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Build from source](#build-from-source)
- [Project layout](#project-layout)
- [How it works](#how-it-works)
- [Known limitations](#known-limitations)
- [Contributing](#contributing)
- [License](#license)

## Features

### Connections

- Keep several connections open at once and switch between them from the left rail (`Ctrl+U` / `Ctrl+Shift+U`, `Alt+1…9`).
- Saved connections have a colour, shown as the background of each connection's badge, and the list is searchable.
- **Import from URL:** paste a URL such as `mysql://user:pass@host:3306/db`, `postgres://…`, `jdbc:…` or `sqlserver://…;database=…` and the form fills itself in.
- Connect over SSL/TLS or through an **SSH tunnel** using a password, private key or SSH agent.
- **Read-only mode** blocks every write on that connection.
- Saved passwords are encrypted with your OS keychain (Electron `safeStorage`).

### Query editor

- A Monaco editor (the editor from VS Code) with **context-aware autocomplete** for keywords, functions, snippets, tables, columns and aliases.
- `Ctrl+Enter` runs the statement under the cursor, or the selection. `Ctrl+Shift+Enter` runs the whole script, with one result tab per statement.
- You can cancel a running query (MySQL, PostgreSQL, SQL Server).
- Running `USE other_db` (MySQL, SQL Server) switches the whole connection to that database: the database selector, the table list and later queries all follow.
- `Ctrl+Shift+I` (or `Ctrl+Shift+F`) formats the SQL. Queries can be saved (`Ctrl+S`), and history is kept automatically.

### Confirmation before UPDATE and DELETE

Before a raw `UPDATE`, `DELETE`, `TRUNCATE` or `DROP` runs, Quarry Studio shows what it is about to do:

- **How many rows it affects**, out of how many in the table.
- A warning when the statement **affects every row** (for example, there is no `WHERE` clause).
- For `UPDATE`: how many rows will **actually change**, and a **before → after** preview of the first rows.
- **Foreign-key effects:** tables that reference the affected rows, the number of child rows involved, and their `ON DELETE` / `ON UPDATE` rules.
- Warnings such as setting a `NOT NULL` column to NULL, writing one value to a unique column on several rows, or changing a primary key.

Delete confirmations are red and update confirmations are light blue. **Cancel** has focus by default. The row count comes from rewriting the statement as a `SELECT COUNT(*)`, so nothing is executed before you confirm.

### Table data

- Paged rows with server-side sorting. When a table opens, its first cell is selected, so you can move around with the arrow keys straight away.
- **Filters:** use the builder, which matches **ALL (AND)** or **ANY (OR)** of its lines, or type a raw `WHERE` clause. Lines with an empty value are ignored. For `IS NULL` / `IS NOT NULL` the value field is disabled.
- **Inline editing** of cells, plus adding, cloning and deleting rows and setting values to NULL (the NULL button in the cell editor, `Ctrl+Shift+N`, or `Shift+Delete` on selected cells; an empty box saves an empty string, not NULL). Changes are highlighted and stay pending until you **apply them in one transaction** (`Ctrl+S`), or discard them (`Esc`).
- **Range selection:** drag, `Shift+click` or `Shift+arrows` to select cells. Copy them as TSV, paste a block (a single value fills the whole range), or set them all to NULL. A badge shows the count, sum, average, minimum and maximum.
- **Foreign keys are links:** values in a foreign-key column (marked with a link icon in the header) are clickable. Clicking one shows the referenced row: in the tab you already have open for that table (filtered to that row), or in a new tab if there isn't one. If that tab has unsaved edits, you're asked before they're discarded. Composite keys match on all their columns. Select a foreign-key cell and press `Ctrl+Enter` to do the same from the keyboard. To edit a foreign-key cell, double-click beside the value or press `Enter`.
- **Copy as INSERT:** right-click a row to copy it as an `INSERT` statement. With rows ticked or a multi-row cell range selected, it copies all of them ("Copy 3 rows as INSERT"). Query results get it too: a plain single-table `SELECT` uses that table's name, and anything else uses a `table_name` placeholder.
- You can open the same table in several tabs. `Ctrl+Shift+T` reopens a closed tab.
- The **Structure** view shows columns, indexes, foreign keys and the DDL.

### Import CSV

Right-click a table → **Import CSV…** (or the **Import** button under the grid). The delimiter is detected (comma, semicolon, tab or pipe) and CSV columns are matched to table columns by header name, ignoring case and spacing (`First Name` → `first_name`). Change any mapping, or skip a column to keep its default. A preview shows exactly what will be inserted, including which fields become NULL (empty fields and/or a text such as `NULL`). Required columns that aren't mapped are flagged.

Rows are inserted in **one transaction**, batched to each database's parameter limit: if any row fails, nothing is imported and the error says which rows. Explicit values for an auto-increment column work too (SQL Server's `IDENTITY_INSERT` is handled, and PostgreSQL sequences are moved past the imported ids).

### ER diagrams

The **ER diagram** button in the sidebar header draws the current database or schema: every table with its columns, primary keys and foreign keys, and an arrow for each relationship. Related tables are laid out in layers; tables without relationships are packed underneath.

- Drag to pan, scroll to zoom, drag a table to move it, click a table's title to open it.
- **Find a table** dims the rest (Enter zooms to the matches). Hovering a table highlights its relationships.
- **Keys only** hides the other columns, for big schemas.
- Right-click a table → **Show in ER diagram** to see just that table and the tables it's connected to.
- Export as **SVG** or **PNG**.

### Schema diff

The **Schema diff** button compares two databases or schemas: on the same server, on different connections, or on different servers. It compares tables, columns (type, nullability, default, auto-increment), indexes (by their columns, so different index names don't count), foreign keys (by what they reference and their actions) and primary keys.

When both sides are the same type of database, **Open migration SQL** writes a script that changes the target to match the source, in the right order (foreign keys last). Anything that would lose data, such as dropping a table or column, is written **commented out**, so running the script as-is never deletes anything. Things a database can't do in place, like altering a column in SQLite, are explained in comments.

### Query history

Every query you run is kept, with its connection, database, duration and any error. `Ctrl+Shift+H` searches it: words match anywhere in the SQL, in any order, and `db:name`, `conn:name` and `is:failed` narrow it down. Repeated runs show once. `Enter` inserts the query into the current editor, `Ctrl+Enter` opens it in a new tab, `Shift+Enter` copies it. `Tab` switches between this connection and all of them. The History panel in the sidebar uses the same search.

### Export

Export query results or whole tables (with your filters applied) as **CSV, JSON, SQL `INSERT`s, Markdown or Excel (.xlsx)**, to a file or the clipboard. Excel files get a bold frozen header, autofilter and sized columns. Numbers and dates are typed correctly, and leading zeros are kept.

### Everything else

- `Ctrl+P` is a command palette for tables, views, saved queries and connections.
- Dark and light themes, and resizable panes.
- Shortcuts work wherever the focus is, and with any keyboard layout (including Arabic).

## Screenshots

| Query editor | Table data with filters |
| --- | --- |
| ![Query editor](docs/screenshots/query-editor.png) | ![Table data](docs/screenshots/table-data.png) |

| Delete confirmation (with cascade) | Update confirmation (before → after) |
| --- | --- |
| ![Delete confirmation](docs/screenshots/delete-confirmation.png) | ![Update confirmation](docs/screenshots/update-confirmation.png) |

## Supported databases

| Database | Driver |
| --- | --- |
| MySQL, MariaDB | `mysql2` |
| PostgreSQL, CockroachDB, Amazon Redshift | `pg` |
| Microsoft SQL Server | `mssql` (tedious) |
| SQLite | `better-sqlite3` |

## Install

CI builds Quarry Studio for **Linux** (AppImage), **Windows** (installer) and **macOS** (dmg) on every push. Get them from the run's artifacts on the [Actions](https://github.com/AhmedMilad/quarry-studio/actions) tab, or from [Releases](https://github.com/AhmedMilad/quarry-studio/releases) for tagged versions (pushing a `v*` tag publishes one).

The Windows and macOS builds aren't code-signed. Windows SmartScreen will warn ("More info" → "Run anyway"). On macOS, right-click the app → Open the first time.

**Linux:** the AppImage needs FUSE 2 (on Ubuntu 24.04+, `sudo apt install libfuse2t64`):

```bash
chmod +x "Quarry Studio-1.0.0.AppImage"
"./Quarry Studio-1.0.0.AppImage"
```

Building it yourself (see [Build from source](#build-from-source)) also gives you an unpacked build you can run without FUSE: `./release/linux-unpacked/quarry-studio`.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Shift+/` | Show every keyboard shortcut in a searchable list |
| `Ctrl+P` | Quick open: connections when none is active, the server's databases when no database is selected yet, otherwise tables, views, saved queries and connections (`Shift+Enter` opens a table's structure, `Ctrl+Enter` opens it in a new tab) |
| `Ctrl+Shift+P` | Switch database: the connection's databases (current one first); type to filter, Enter to switch |
| `Ctrl+Enter` / `Ctrl+Shift+Enter` | Run the current statement or selection / run all |
| `Ctrl+S` | Save the query in a query tab; apply pending changes in a table tab |
| `Ctrl+Shift+I` / `Ctrl+Shift+F` | Format SQL |
| `F5` / `Ctrl+R` | Refresh table data |
| `Ctrl+Shift+H` | Search query history (`db:` `conn:` `is:failed` filters; Enter inserts, Ctrl+Enter opens in a new tab, Tab: this / all connections) |
| `Ctrl+Shift+R` | Refresh the sidebar's table list (also: the ↻ button on the Tables header, or right-click the list) |
| `Ctrl+F` | Table tab: jump to the filter (query tab: find in the editor) |
| `Esc` | Table tab, one step per press: leave the filter → discard unapplied edits → clear an active filter → deselect rows |
| `Ctrl+A` | Table tab: select all rows on the page (press again to clear) |
| `Ctrl+C` / `Ctrl+V` | Copy the selected rows or cell range as TSV / paste into a cell range |
| Drag / `Shift+Click` / `Shift+Arrows` | Select a range of cells |
| `Shift+Space` | Tick the rows of the selected cells (again to untick) |
| Double-click a cell | Edit it (the whole value is selected) |
| `Ctrl+Shift+N` (while editing) / **NULL** button | Set the cell to NULL (not available for NOT NULL columns) |
| `Shift+Delete` | Set the selected cell, or every cell in a selected range, to NULL. NOT NULL columns are skipped |
| `Delete` | Mark the ticked rows for deletion (applied with `Ctrl+S`, undone with `Esc`) |
| `Ctrl+D` / `Ctrl+Shift+D` | Add a new row / remove unsaved new rows one per press, bottom-up |
| `Ctrl+]` / `Ctrl+[` | Next / previous page of a table (in the SQL editor they still indent / outdent) |
| `Ctrl+L` / `Ctrl+Shift+L` | Add a filter line / remove the focused (or last) line |
| `Ctrl+N` | New connection |
| `Ctrl+T` / `Ctrl+W` | New query tab / close tab |
| `Ctrl+Shift+T` | Reopen the last closed tab (query tabs come back with their SQL) |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+Click` / middle-click a table | Open it in a new tab |
| `Ctrl+Enter` on a foreign-key cell | Show the referenced row, reusing an open tab of that table (same as clicking the link) |
| `Ctrl+U` / `Ctrl+Shift+U` | Next / previous connection |
| `Alt+1` … `Alt+9` / `Alt+0` | Jump to connection N / connection manager |
| `Ctrl+Q` | Quit |
| `F12` | Developer tools |

## Build from source

You need **Node.js 20+** and **pnpm 10**. On Linux you also need build tools for the native `better-sqlite3` module (`build-essential`, `python3`).

```bash
git clone https://github.com/AhmedMilad/quarry-studio.git
cd quarry-studio
pnpm install        # also rebuilds better-sqlite3 for Electron
pnpm dev            # run with hot reload
```

| Command | What it does |
| --- | --- |
| `pnpm dev` | Start the app in development mode with hot reload |
| `pnpm typecheck` | Type-check the main and renderer code, and the tests |
| `pnpm test` | Run the test suite (see below) |
| `pnpm build` | Production bundle in `out/` |
| `pnpm dist` | Linux AppImage and unpacked build in `release/` |
| `pnpm dist:win` / `pnpm dist:mac` | Windows installer / macOS dmg (run on that OS) |

> [!TIP]
> VS Code's integrated terminal sets `ELECTRON_RUN_AS_NODE`, which stops Electron from opening a
> window. If the app doesn't start, run `unset ELECTRON_RUN_AS_NODE` first.

### Tests

`pnpm test` runs [Vitest](https://vitest.dev) through Electron's Node, because the SQLite driver is compiled for Electron.

- `tests/unit/`: the SQL splitter and read-only check, the UPDATE/DELETE analysis, exports and Copy as INSERT, filters, CSV parsing and column mapping, history search, and schema diff / migration SQL.
- `tests/db/`: every driver against a real database. One set of checks covers browsing, foreign keys, filters, paging, applied edits and Copy as INSERT. Another compares each confirmation-dialog prediction with what really happens when the statement runs. CSV import is checked across batches, with rollback on a bad row and with auto-increment columns. Schema diff is checked end to end: generate a migration, run it, and diff again.

SQLite always runs. To include the servers, point these at **throwaway** databases. The tests create and drop their own `qs_` tables.

```bash
export QS_TEST_MYSQL=mysql://user:pass@127.0.0.1:3306/qs_test
export QS_TEST_POSTGRES=postgres://user:pass@127.0.0.1:5432/qs_test
export QS_TEST_MSSQL=mssql://sa:pass@127.0.0.1:1433/master
pnpm test
```

## Project layout

```
src/
├── main/                 Electron main process
│   ├── index.ts          window, menu, IPC handlers, sessions, export, destructive-query checks
│   ├── drivers/          one driver per database family, all extending BaseDriver
│   ├── destructive-check.ts  runs the read-only queries behind the UPDATE/DELETE confirmation
│   ├── csv-import.ts     reads CSV files for the import dialog and feeds the driver's bulk insert
│   ├── tunnel.ts         SSH tunnels (ssh2)
│   ├── store.ts          saved connections, queries, history, settings (JSON + safeStorage)
│   └── xlsx.ts           Excel export (ExcelJS)
├── preload/              contextBridge: exposes `invoke`, plus progress events (CSV import) to the renderer
├── shared/               code used by both sides
│   ├── types.ts          shared types
│   ├── sql.ts            statement splitter, read-only detection
│   ├── destructive.ts    parses UPDATE/DELETE/TRUNCATE/DROP for the confirmation dialog
│   ├── export.ts         CSV / JSON / SQL / Markdown / TSV formatters
│   ├── csv.ts            CSV parser, delimiter detection, header → column matching
│   ├── schema.ts         schema snapshots, diff, migration SQL
│   └── history.ts        query history search
└── renderer/src/         React UI
    ├── App.tsx           app-wide shortcuts and layout
    ├── store.ts          Zustand store: sessions, tabs, closed-tab history, toasts
    ├── commands.ts       command bus that routes shortcuts to the active tab
    ├── monaco.ts         editor themes and the SQL completion provider
    └── components/       Rail, Sidebar, Workspace, QueryTab, TableTab, DataTable, …
        └── table/        FilterBar, TableStructure, useForeignKeyLinks (pieces of the table tab)
tests/
├── unit/                 splitter, read-only check, UPDATE/DELETE analysis, exports, filters, CSV, history, schema diff
├── db/                   driver contract, confirmation-dialog predictions vs. reality, CSV import, migration round trip
└── helpers/              database targets and the shared fixture
```

## How it works

- **Process split.** The UI never talks to a database. It calls `window.bridge.invoke(channel, …)`. The main process owns the connections and returns `{ ok, data }` or `{ ok: false, error }`.
- **Drivers.** `BaseDriver` implements paging, filtering (parameterised), sorting, transactional apply-changes and export. Each database subclass handles quoting, placeholders, catalogue queries and foreign-key lookups.
- **Shortcuts.** One capture-phase key handler per scope matches on `KeyboardEvent.code`, so shortcuts work with any keyboard layout. It sends commands to the active tab through a small command bus.
- **Confirmations.** `shared/destructive.ts` splits a statement into its target table and `WHERE`/`SET` parts. The main process then runs `SELECT COUNT(*)` and preview queries, never the statement itself.

## Known limitations

- **Testing:** MySQL, PostgreSQL, SQL Server and SQLite have been checked by hand and are covered by the automated tests (see [Tests](#tests)). CockroachDB and Amazon Redshift, which use the PostgreSQL driver, haven't been tried.
- **Statement parsing:** the parser for the confirmation dialog handles common `UPDATE`/`DELETE` forms (CTEs, `USING`, `FROM`, `TOP`, `LIMIT`, `RETURNING`/`OUTPUT`). Unusual dialect-specific syntax may get an approximate count or none.
- **Platforms:** Windows and macOS builds come from CI and aren't code-signed. Day-to-day use has been on Linux.

## Contributing

Issues and pull requests are welcome. Since the code is AI-generated, reviews that find bugs or simplify things are especially useful. Before opening a PR, please run:

```bash
pnpm typecheck && pnpm build
```

## License

[MIT](LICENSE)
