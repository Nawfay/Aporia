<img src="src-tauri/icons/icon.svg" width="64" height="64" alt="Aporia" />

# Aporia

A standalone LaTeX editor for writing papers. Source on the left, live PDF on the right, built-in git, blurb drafts, and optional writing logs.

Built with Tauri 2 (Rust), React, CodeMirror 6, and pdf.js. Compiles with [Tectonic](https://tectonic-typesetting.github.io).

![Aporia editor and live PDF preview](docs/editor.png)

## Install

Download the latest `.dmg` from GitHub Releases and drag `Aporia.app` to `/Applications`.

Requires [Tectonic](https://tectonic-typesetting.github.io) to compile papers (`brew install tectonic`). If macOS blocks the unsigned app on first launch, run:

```sh
xattr -cr /Applications/Aporia.app
```

To open folders from your terminal (`aporia .`), run **Aporia › Install 'aporia' Command in PATH…** from the menu bar.

## Highlights

### Blurbs

Stash alternate drafts of any paragraph right in the editor gutter (`⇧⌘B` or right-click) without committing or cluttering your file.

- **Inline stacks** — click any gutter icon to compare (`diff`), copy, label, or non-destructively **swap** versions (swapping saves the replaced text back onto the stack).
- **Blurbs manager (`⌘4`)** — search and browse all line-anchored and scratch blurbs across your paper from the sidebar.
- **Git-synced** — stored in `.aporia/blurbs.json` so your saved drafts travel with your repo.
- **Save before agent rewrites** — click `blurb old` on any external diff banner to bucket your original wording before accepting changes.

![Inline blurbs and sidebar blurb manager](docs/blurbs.png)

### Writing Log (opt-in)

An optional, per-file authorship log (off by default in Settings → **Writing activity log**).

- **Provenance view** — breaks down and highlights what was **typed**, **pasted**, **swapped from a blurb**, **changed while paused**, or **edited by an external agent**.
- **Time-lapse replay** — scrub or play back how a file was written at `1×`–`50×` speed.
- **Hash-chained & local** — append-only SHA-256 chain (including pause/resume events) saved locally in `.aporia/logs/` (git-ignored), with one-click JSON export and wipe.

![Opt-in writing log showing provenance breakdown and SHA-256 verification](docs/log.png)

### Built for writing alongside agents

- **Agent terminal (`⌘J`)** — multi-tab PTY shell docked under the editor, full width, or under the PDF for Claude Code, Codex, or any CLI tool. Sessions stay alive when hidden; right-click the terminal icon to kill all.
- **External change review** — watches files on disk and shows inline diffs with per-hunk **Keep / Undo** buttons when another tool edits your `.tex` files, or turn on auto-accept in Settings.

![Agent terminal running Claude Code alongside inline diff review and live PDF](docs/agent.png)

## Everything else

- **Live PDF & SyncTeX** — cached PDF on open, autosave + compile on idle, selectable text, dark PDF pages, double-click PDF → source, `⇧⌘J` source → PDF.
- **Git & cloning** — clone repos from the home screen, commit, pull, push, history log, diff against `HEAD`, and side-by-side or unified commit comparison.
- **Files & folders** — create, rename, drag-and-drop move, and delete files or folders; open images/PDFs inline or in right-pane tabs alongside your paper (`⌥`+click); rendered Markdown preview with edit toggle.
- **Images, tables & export** — paste screenshots or spreadsheet tables directly into LaTeX; export PDF, arXiv `.zip` (with `.bbl`), or a flattened `.tex` file.
- **Editor & shortcuts** — `\cite`, `\ref`, command, and path autocomplete, outline, total & selected word count, light/dark mode, and customizable keybinds with per-keybind reset (`⌘,`).

## Shortcuts

| Shortcut | Action |
| --- | --- |
| `⌘S` / `⌘↵` | Save & compile / Compile |
| `⌘O` / `⇧⌘N` | Open paper / New paper |
| `⌘N` | New file |
| `⇧⌘B` | Save selection as blurb |
| `⌘J` | Toggle agent terminal |
| `⇧⌘J` | Show cursor in PDF |
| `⌘1` `⌘2` `⌘3` `⌘4` | Files / Outline / Git / Blurbs |
| `⌘\` | Toggle sidebar |
| `⌘,` | Settings & shortcuts |
| `⌘K` / `⇧⌘D` | Commit / Diff since last commit |
| `⌘E` | Export PDF |
| `⇧⌘I` / `⇧⌘M` | Insert image / Problems panel |
| `⌘F` | Find and replace |
| `⌘B` / `⌘I` | Bold / Italic |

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

## License

[MIT](LICENSE)
