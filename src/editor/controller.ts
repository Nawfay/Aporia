import { setDiagnostics, type Diagnostic as LintDiagnostic } from "@codemirror/lint"
import { diff, getChunks, getOriginalDoc, goToNextChunk, goToPreviousChunk } from "@codemirror/merge"
import { openSearchPanel } from "@codemirror/search"
import { Annotation, Compartment, EditorSelection, EditorState, type ChangeSpec, type Extension } from "@codemirror/state"
import { EditorView, type ViewUpdate } from "@codemirror/view"
import { api } from "../lib/api"
import { addBlurb, getBlurbStack, onBlurbsChange, recordSwap } from "../lib/blurbs"
import { countWords } from "../lib/latex"
import { get, set, setPending, toast, useStore } from "../store"
import { refreshBlurbsEffect } from "./blurbs"
import { baseExtensions, headDiff, reviewDiff } from "./extensions"
import { historyTag } from "./history"

type Mode = "review" | "head"

const diffCompartment = new Compartment()
/** Marks transactions that mirror what's already on disk, so they aren't saved back. */
const fromDisk = Annotation.define<boolean>()

const SAVE_DELAY = 500

function changesBetween(from: string, to: string): ChangeSpec[] {
  return diff(from, to).map((c) => ({ from: c.fromA, to: c.toA, insert: to.slice(c.fromB, c.toB) }))
}

class EditorController {
  private view: EditorView | null = null
  private path: string | null = null
  private states = new Map<string, EditorState>()
  private modes = new Map<string, Mode>()
  /** Last known on-disk content of each text file. */
  private disk = new Map<string, string>()
  /** Content the user has accepted; external edits are diffed against this. */
  private baseline = new Map<string, string>()
  /** Review originals for changed files that aren't loaded in an editor. */
  private reviewOriginal = new Map<string, string>()
  private saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private textTimer: ReturnType<typeof setTimeout> | undefined
  onSaved: (path: string) => void = () => {}

  constructor() {
    onBlurbsChange(() => this.refreshBlurbs())
    useStore.subscribe((s, prev) => {
      if (s.openBlurbId !== prev.openBlurbId) {
        this.refreshBlurbs()
      }
    })
  }

  refreshBlurbs() {
    if (!this.view) return
    this.view.dispatch({ effects: refreshBlurbsEffect.of(Date.now()) })
  }

  getLinesText(fromLine: number, toLine: number): string {
    const view = this.view
    if (!view) return ""
    const doc = view.state.doc
    const from = Math.max(1, Math.min(fromLine, doc.lines))
    const to = Math.max(from, Math.min(toLine, doc.lines))
    return doc.sliceString(doc.line(from).from, doc.line(to).to)
  }

  hasSelection(): boolean {
    const view = this.view
    return !!view && !view.state.selection.main.empty
  }

  wrapSelection(cmd: "textbf" | "textit" | "texttt") {
    const view = this.view
    if (!view) return
    view.dispatch(
      view.state.changeByRange((range) => {
        const text = view.state.sliceDoc(range.from, range.to)
        const open = `\\${cmd}{`
        return {
          changes: { from: range.from, to: range.to, insert: `${open}${text}}` },
          range: range.empty
            ? EditorSelection.cursor(range.from + open.length)
            : EditorSelection.range(range.from + open.length, range.to + open.length),
        }
      }),
    )
    view.focus()
  }

  toggleComment() {
    const view = this.view
    if (!view) return
    const doc = view.state.doc
    const sel = view.state.selection.main
    const fromLine = doc.lineAt(sel.from).number
    const toPos = sel.to > sel.from && doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to
    const toLine = doc.lineAt(toPos).number
    const lines = []
    for (let l = fromLine; l <= toLine; l++) lines.push(doc.line(l))
    const allCommented = lines.every((line) => /^\s*%/.test(line.text))
    const changes: ChangeSpec[] = lines.map((line) => {
      if (allCommented) {
        const m = line.text.match(/^(\s*)%\s?/)
        if (!m) return { from: line.from, to: line.from, insert: "" }
        return { from: line.from + m[1].length, to: line.from + m[0].length, insert: "" }
      }
      return { from: line.from, to: line.from, insert: "% " }
    })
    view.dispatch({ changes })
    view.focus()
  }

  saveSelectionAsBlurb() {
    const view = this.view
    const root = get().root
    if (!view || !this.path || !root) return
    const sel = view.state.selection.main
    const doc = view.state.doc
    const fromLine = doc.lineAt(sel.from).number
    // If selection ends at column 0 of the next line, don't pull that trailing empty line into the group.
    const toPos = sel.to > sel.from && doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to
    const toLine = doc.lineAt(toPos).number
    const text = doc.sliceString(doc.line(fromLine).from, doc.line(toLine).to)
    if (!text.trim()) {
      toast("select some text to save as a blurb")
      return
    }
    const stack = addBlurb(root, this.path, fromLine, toLine, text)
    const range = stack.fromLine === stack.toLine ? `line ${stack.fromLine}` : `lines ${stack.fromLine}–${stack.toLine}`
    toast(`saved blurb (${range})`)
  }

  snapshotStack(stackId: string) {
    const root = get().root
    const stack = getBlurbStack(stackId)
    if (!root || !this.path || !stack) return
    const text = this.getLinesText(stack.fromLine, stack.toLine)
    if (!text.trim()) return
    addBlurb(root, this.path, stack.fromLine, stack.toLine, text)
    toast("saved new blurb version")
  }

  swapBlurb(stackId: string, itemId: string) {
    const view = this.view
    const stack = getBlurbStack(stackId)
    if (!view || !stack) return
    const item = stack.items.find((it) => it.id === itemId)
    if (!item) return
    const doc = view.state.doc
    const from = Math.max(1, Math.min(stack.fromLine, doc.lines))
    const to = Math.max(from, Math.min(stack.toLine, doc.lines))
    const startPos = doc.line(from).from
    const endPos = doc.line(to).to
    const currentText = doc.sliceString(startPos, endPos)
    if (currentText === item.text) return

    recordSwap(stackId, currentText, item.text)
    view.dispatch({
      changes: { from: startPos, to: endPos, insert: item.text },
      annotations: historyTag.of("b"),
    })
    toast("swapped blurb (previous version saved)")
  }

  /** Saves pre-external original text for a single review diff chunk onto a blurb stack. */
  blurbExternalChunk(chunkEl: HTMLElement) {
    const view = this.view
    const root = get().root
    if (!view || !this.path || !root || this.modes.get(this.path) !== "review") return
    const chunks = getChunks(view.state)?.chunks ?? []
    if (chunks.length === 0) return
    let pos: number
    try {
      pos = view.posAtDOM(chunkEl)
    } catch {
      return
    }
    const chunk =
      chunks.find((c) => c.fromB === pos) ??
      chunks.find((c) => pos >= c.fromB && pos <= c.toB) ??
      chunks.find((c) => Math.abs(c.fromB - pos) <= 2)
    if (!chunk) return
    const orig = getOriginalDoc(view.state)
    const oldText = orig.sliceString(chunk.fromA, chunk.toA).trim()
    if (!oldText) {
      toast("nothing removed in this change to blurb")
      return
    }
    const doc = view.state.doc
    const fromLine = doc.lineAt(Math.min(chunk.fromB, doc.length)).number
    const endPos =
      chunk.toB > chunk.fromB && doc.lineAt(Math.min(chunk.toB, doc.length)).from === chunk.toB
        ? chunk.toB - 1
        : chunk.toB
    const toLine = doc.lineAt(Math.min(endPos, doc.length)).number
    addBlurb(root, this.path, fromLine, toLine, oldText, "before external edit")
    const range = fromLine === toLine ? `line ${fromLine}` : `lines ${fromLine}–${toLine}`
    toast(`saved old version as blurb (${range})`)
  }

  /** Saves pre-AI original text for every review diff chunk onto blurb stacks at those lines. */
  blurbExternalDiff() {
    const view = this.view
    const root = get().root
    if (!view || !this.path || !root || this.modes.get(this.path) !== "review") return
    const chunks = getChunks(view.state)?.chunks ?? []
    if (chunks.length === 0) return
    const orig = getOriginalDoc(view.state)
    const doc = view.state.doc
    let count = 0
    for (const c of chunks) {
      const oldText = orig.sliceString(c.fromA, c.toA).trim()
      if (!oldText) continue
      const fromLine = doc.lineAt(Math.min(c.fromB, doc.length)).number
      const endPos = c.toB > c.fromB && doc.lineAt(Math.min(c.toB, doc.length)).from === c.toB ? c.toB - 1 : c.toB
      const toLine = doc.lineAt(Math.min(endPos, doc.length)).number
      addBlurb(root, this.path, fromLine, toLine, oldText, "before external edit")
      count++
    }
    if (count > 0) toast(`saved ${count} ${count === 1 ? "blurb" : "blurbs"} before accepting`)
  }

  attach(parent: HTMLElement) {
    this.view = new EditorView({ parent, state: this.path ? this.stateFor(this.path) : EditorState.create() })
    this.syncMode()
    this.applyDiagnostics()
  }

  detach() {
    if (this.view && this.path) this.states.set(this.path, this.view.state)
    this.view?.destroy()
    this.view = null
  }

  /** Called when a project is opened, with the disk content of every text file. */
  reset(texts: Record<string, string>) {
    for (const t of this.saveTimers.values()) clearTimeout(t)
    this.saveTimers.clear()
    this.states.clear()
    this.modes.clear()
    this.reviewOriginal.clear()
    this.disk = new Map(Object.entries(texts))
    this.baseline = new Map(Object.entries(texts))
    this.path = null
    this.view?.setState(EditorState.create())
  }

  get current() {
    return this.path
  }

  private stateFor(path: string): EditorState {
    return this.states.get(path) ?? EditorState.create()
  }

  private createState(path: string, doc: string, diffExt: Extension): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        baseExtensions(path),
        diffCompartment.of(diffExt),
        EditorView.updateListener.of((u) => this.onUpdate(path, u)),
      ],
    })
  }

  async open(path: string, line?: number) {
    if (this.path !== path) {
      if (this.path) {
        if (this.view) this.states.set(this.path, this.view.state)
        await this.flush(this.path)
      }
      let state = this.states.get(path)
      if (!state) {
        const doc = this.disk.get(path) ?? (await api.readText(path))
        this.disk.set(path, doc)
        if (!this.baseline.has(path)) this.baseline.set(path, doc)
        const original = this.reviewOriginal.get(path)
        this.reviewOriginal.delete(path)
        if (original !== undefined) this.modes.set(path, "review")
        state = this.createState(
          path,
          doc,
          original !== undefined ? reviewDiff(original, (el) => this.blurbExternalChunk(el)) : [],
        )
        this.states.set(path, state)
      }
      this.path = path
      this.view?.setState(state)
      set({ openFile: path, openBlurbId: null })
      this.syncMode()
      this.applyDiagnostics()
      this.reportCursor()
      this.refreshBlurbs()
    }
    if (line) this.gotoLine(line)
  }

  /** Forget a file that no longer exists. */
  close(path: string) {
    this.states.delete(path)
    this.modes.delete(path)
    this.disk.delete(path)
    this.baseline.delete(path)
    this.reviewOriginal.delete(path)
    setPending(path, false)
    if (this.path === path) {
      this.path = null
      this.view?.setState(EditorState.create())
      set({ openFile: null, diffMode: null, selectedWords: 0 })
    }
  }

  gotoLine(line: number) {
    const view = this.view
    if (!view) return
    const n = Math.max(1, Math.min(line, view.state.doc.lines))
    const pos = view.state.doc.line(n).from
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) })
    view.focus()
  }

  focus() {
    this.view?.focus()
  }

  find() {
    if (!this.view) return
    this.view.focus()
    openSearchPanel(this.view)
  }

  private onUpdate(path: string, u: ViewUpdate) {
    if (path !== this.path) return
    if (u.docChanged) {
      if (!u.transactions.some((tr) => tr.annotation(fromDisk))) this.scheduleSave(path)
      clearTimeout(this.textTimer)
      this.textTimer = setTimeout(() => this.publishText(path), 300)
    }
    if (u.docChanged || u.selectionSet) this.reportCursor()
    const mode = this.modes.get(path)
    if (mode && (u.docChanged || u.transactions.some((tr) => tr.effects.length > 0))) {
      const chunks = getChunks(u.state)?.chunks.length ?? 0
      if (mode === "review" && chunks === 0) queueMicrotask(() => this.finishReview(path))
      else set({ diffMode: { kind: mode, chunks } })
    }
  }

  private publishText(path: string) {
    const state = path === this.path ? this.view?.state : this.states.get(path)
    if (!state) return
    set({ texts: { ...get().texts, [path]: state.doc.toString() } })
  }

  private reportCursor() {
    const state = this.view?.state
    if (!state) return
    const head = state.selection.main.head
    const line = state.doc.lineAt(head)
    let selectedWords = 0
    for (const r of state.selection.ranges) {
      if (!r.empty) selectedWords += countWords(state.sliceDoc(r.from, r.to))
    }
    set({ cursor: { line: line.number, col: head - line.from + 1 }, selectedWords })
  }

  private scheduleSave(path: string) {
    clearTimeout(this.saveTimers.get(path))
    this.saveTimers.set(path, setTimeout(() => void this.save(path), SAVE_DELAY))
  }

  private async save(path: string) {
    clearTimeout(this.saveTimers.get(path))
    this.saveTimers.delete(path)
    const state = path === this.path && this.view ? this.view.state : this.states.get(path)
    if (!state) return
    const content = state.doc.toString()
    if (this.disk.get(path) === content) return
    this.disk.set(path, content) // set first so the watcher echo is recognized
    if (this.modes.get(path) !== "review") this.baseline.set(path, content)
    await api.writeText(path, content)
    set({ texts: { ...get().texts, [path]: content } })
    this.onSaved(path)
  }

  /** Writes any pending edits immediately. */
  async flush(path?: string) {
    const paths = path ? [path] : [...this.saveTimers.keys()]
    await Promise.all(paths.filter((p) => this.saveTimers.has(p)).map((p) => this.save(p)))
  }

  /**
   * Handles files changed on disk by someone else. `changes` maps a path to its
   * new content, or null if it was deleted. Returns true if anything really changed.
   */
  handleExternal(changes: Record<string, string | null>): boolean {
    let changed = false
    for (const [path, content] of Object.entries(changes)) {
      if (content === null) {
        if (this.disk.has(path)) {
          changed = true
          this.close(path)
        }
        continue
      }
      if (this.disk.get(path) === content) continue // our own write, or a touch
      changed = true
      this.disk.set(path, content)

      if (get().autoAcceptExternal) {
        this.baseline.set(path, content)
        this.reviewOriginal.delete(path)
        setPending(path, false)
        if (this.modes.get(path) === "review") this.modes.delete(path)
        if (path === this.path && this.view) {
          clearTimeout(this.saveTimers.get(path))
          this.saveTimers.delete(path)
          const current = this.view.state.doc.toString()
          const clearDiff = this.modes.get(path) ? [] : [diffCompartment.reconfigure([])]
          if (current !== content || clearDiff.length) {
            this.view.dispatch({
              changes: current === content ? undefined : changesBetween(current, content),
              effects: clearDiff,
              annotations: [fromDisk.of(true), historyTag.of("e")],
            })
          }
          this.syncMode()
        } else {
          this.states.delete(path)
        }
        continue
      }

      if (path === this.path && this.view) {
        const view = this.view
        const current = view.state.doc.toString()
        // Unsaved typing would otherwise overwrite the external edit.
        clearTimeout(this.saveTimers.get(path))
        this.saveTimers.delete(path)
        if (current === content) continue
        const effects =
          this.modes.get(path) === "review"
            ? []
            : [diffCompartment.reconfigure(reviewDiff(current, (el) => this.blurbExternalChunk(el)))]
        this.modes.set(path, "review")
        setPending(path, true)
        view.dispatch({
          changes: changesBetween(current, content),
          effects,
          annotations: [fromDisk.of(true), historyTag.of("e")],
        })
        continue
      }

      const cached = this.states.get(path)
      let original: string
      if (cached) {
        original =
          this.modes.get(path) === "review" ? getOriginalDoc(cached).toString() : cached.doc.toString()
        this.states.delete(path)
      } else {
        original = this.reviewOriginal.get(path) ?? this.baseline.get(path) ?? ""
      }
      if (original === content) {
        this.reviewOriginal.delete(path)
        this.modes.delete(path)
        this.baseline.set(path, content)
        setPending(path, false)
      } else {
        this.reviewOriginal.set(path, original)
        this.modes.set(path, "review")
        setPending(path, true)
      }
    }
    return changed
  }

  private finishReview(path: string) {
    if (this.modes.get(path) !== "review") return
    this.modes.delete(path)
    setPending(path, false)
    if (path === this.path && this.view) {
      this.view.dispatch({ effects: diffCompartment.reconfigure([]) })
      this.baseline.set(path, this.view.state.doc.toString())
    }
    this.syncMode()
    void this.flush(path)
  }

  /** Accepts every pending external change across all files (used when enabling Auto-Accept). */
  acceptAllExternal() {
    for (const path of Object.keys(get().pending)) {
      const latest = this.disk.get(path)
      if (latest !== undefined) this.baseline.set(path, latest)
      this.reviewOriginal.delete(path)
      setPending(path, false)
      if (path === this.path) {
        this.finishReview(path)
      } else if (this.modes.get(path) === "review") {
        this.modes.delete(path)
        this.states.delete(path)
      }
    }
  }

  acceptAll() {
    if (this.path) this.finishReview(this.path)
  }

  rejectAll() {
    const view = this.view
    if (!view || !this.path || this.modes.get(this.path) !== "review") return
    const original = getOriginalDoc(view.state).toString()
    const current = view.state.doc.toString()
    // A normal (non-disk) change, so the restored text gets saved.
    view.dispatch({ changes: changesBetween(current, original) })
    this.finishReview(this.path)
  }

  async showHeadDiff() {
    const path = this.path
    const root = get().root
    if (!path || !root || !this.view || this.modes.get(path) === "review") return
    const head = (await api.gitShowHead(root, path)) ?? ""
    if (this.path !== path || !this.view) return
    this.modes.set(path, "head")
    this.view.dispatch({ effects: diffCompartment.reconfigure(headDiff(head)) })
    this.syncMode()
  }

  exitHeadDiff() {
    if (!this.path || this.modes.get(this.path) !== "head") return
    this.modes.delete(this.path)
    this.view?.dispatch({ effects: diffCompartment.reconfigure([]) })
    this.syncMode()
  }

  nextChunk() {
    if (this.view) goToNextChunk(this.view)
  }

  prevChunk() {
    if (this.view) goToPreviousChunk(this.view)
  }

  private syncMode() {
    const mode = this.path ? this.modes.get(this.path) : undefined
    if (!mode || !this.view) {
      set({ diffMode: null })
      return
    }
    set({ diffMode: { kind: mode, chunks: getChunks(this.view.state)?.chunks.length ?? 0 } })
  }

  applyDiagnostics() {
    const view = this.view
    if (!view) return
    const doc = view.state.doc
    const diags: LintDiagnostic[] = get()
      .diagnostics.filter((d) => d.file === this.path && d.line && d.severity !== "info")
      .map((d) => {
        const line = doc.line(Math.max(1, Math.min(d.line!, doc.lines)))
        const indent = line.text.length - line.text.trimStart().length
        return {
          from: line.from + indent,
          to: line.to,
          severity: d.severity === "error" ? "error" : "warning",
          message: d.message,
        }
      })
    view.dispatch(setDiagnostics(view.state, diags))
  }

  /** Document position under a viewport point, if the editor is there. */
  posAtCoords(x: number, y: number): number | null {
    if (!this.view) return null
    const rect = this.view.dom.getBoundingClientRect()
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null
    return this.view.posAtCoords({ x, y }, false)
  }

  get cursorPos() {
    return this.view?.state.selection.main.head ?? null
  }

  /**
   * Inserts a block of text on its own line at `pos` (or the cursor) and places
   * the cursor at `cursorAt` within the inserted text.
   */
  insertBlock(text: string, pos: number | null, cursorAt = text.length) {
    const view = this.view
    if (!view) return
    const at = pos ?? view.state.selection.main.head
    const line = view.state.doc.lineAt(at)
    const before = line.text.slice(0, at - line.from).trim() ? "\n" : ""
    const after = line.text.slice(at - line.from).trim() ? "\n" : ""
    const insert = before + text + after
    view.dispatch({
      changes: { from: at, insert },
      selection: { anchor: at + before.length + cursorAt },
      scrollIntoView: true,
    })
    view.focus()
  }

  /** Applies a text transform to any file, whether or not it's open. */
  async applyEdit(path: string, transform: (text: string) => string) {
    if (path === this.path && this.view) {
      const current = this.view.state.doc.toString()
      const next = transform(current)
      if (next !== current) this.view.dispatch({ changes: changesBetween(current, next) })
      return
    }
    const cached = this.states.get(path)
    if (cached) {
      const current = cached.doc.toString()
      const next = transform(current)
      if (next !== current) {
        this.states.set(path, cached.update({ changes: changesBetween(current, next) }).state)
        this.scheduleSave(path)
      }
      return
    }
    const current = this.disk.get(path) ?? (await api.readText(path))
    const next = transform(current)
    if (next === current) return
    this.disk.set(path, next)
    this.baseline.set(path, next)
    await api.writeText(path, next)
    set({ texts: { ...get().texts, [path]: next } })
    this.onSaved(path)
  }

  /** Current text for files open in the editor (unsaved edits included). */
  liveText(path: string) {
    if (path === this.path && this.view) return this.view.state.doc.toString()
    return this.states.get(path)?.doc.toString()
  }
}

export const editor = new EditorController()
