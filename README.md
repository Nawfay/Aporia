<img src="src-tauri/icons/icon.svg" width="64" height="64" alt="Aporia" />

# Aporia

A standalone LaTeX editor for writing papers. Source on the left, live PDF on the right, built-in git and diffing.

Built with Tauri 2 (Rust), React, CodeMirror 6, and pdf.js. Compiles with [Tectonic](https://tectonic-typesetting.github.io).

![Aporia editor and live PDF preview](docs/editor.png)

## Install

Download the latest `.dmg` from GitHub Releases and drag `Aporia.app` to `/Applications`.

Requires [Tectonic](https://tectonic-typesetting.github.io) to compile papers (`brew install tectonic`). If macOS blocks the unsigned app on first launch, run:

```sh
xattr -cr /Applications/Aporia.app
```

To open folders from your terminal (`aporia .`), run **Aporia › Install 'aporia' Command in PATH…** from the menu bar.

## Development

```sh
npm install
npm run tauri dev
```

Open a folder directly on launch:

```sh
APORIA_PROJECT=~/path/to/paper npm run tauri dev
```

Build a release `.app` and `.dmg`:

```sh
npm run tauri build
```

## Features

- **Live PDF preview** — autosaves and recompiles on idle, continuous multipage scroll, zoom, and optional dark PDF pages.
- **SyncTeX** — double-click the PDF to jump to source; `⌘J` jumps from the cursor to the PDF.
- **External change review** — watches files on disk and shows an inline diff with per-hunk keep/undo when another tool edits your `.tex` files.
- **Git & version diff** — commit, pull, push, history log, diff against `HEAD`, and side-by-side or unified commit comparison.
- **Files & folders** — create files/folders in the sidebar, open images and PDFs inline, rename papers, set the main `.tex` file, and right-click any item for native OS copy-path and Finder actions.
- **Images & tables** — paste screenshots, drop images (saved to `figures/` with `\includegraphics` + `\usepackage{graphicx}`), or paste spreadsheet cells directly into a `tabular`.
- **Export** — PDF, arXiv source `.zip` (with `.bbl`), or a single flattened `.tex` file via `File › Export`.
- **Editor** — autocomplete for `\cite`, `\ref`, commands, environments, and paths, plus outline, word count, inline diagnostics, and `⌘B` / `⌘I`.

![Inline diff review when files change on disk](docs/diff.png)

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘S` | Save and compile |
| `⌘↵` | Compile |
| `⌘O` / `⇧⌘N` | Open paper / New paper |
| `⌘N` | New file |
| `⇧⌘W` | Close paper |
| `⌘E` | Export PDF |
| `⌘J` | Show cursor in PDF |
| `⌘\` | Toggle sidebar |
| `⌘1` `⌘2` `⌘3` | Files / Outline / Git |
| `⌘K` | Commit |
| `⇧⌘D` | Diff since last commit |
| `⇧⌘I` | Insert image |
| `⇧⌘M` | Problems panel |
| `⌘F` | Find and replace |
| `⌘B` / `⌘I` | Bold / Italic |

## License

[MIT](LICENSE)
