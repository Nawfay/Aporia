import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import { bracketMatching, HighlightStyle, indentOnInput, StreamLanguage, syntaxHighlighting } from "@codemirror/language"
import { stex } from "@codemirror/legacy-modes/mode/stex"
import { lintGutter } from "@codemirror/lint"
import { unifiedMergeView } from "@codemirror/merge"
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search"
import { EditorSelection, EditorState, type Extension } from "@codemirror/state"
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view"
import { tags as t } from "@lezer/highlight"
import { ext } from "../lib/utils"
import { blurbsExtension } from "./blurbs"
import { latexCompletions } from "./completions"
import { historyExtension } from "./history"
import { pasteHelpers } from "./paste"

const latex = StreamLanguage.define(stex)

const highlight = HighlightStyle.define([
  { tag: t.tagName, color: "hsl(var(--syn-command))" },
  { tag: [t.atom, t.number], color: "hsl(var(--syn-arg))" },
  { tag: t.keyword, color: "hsl(var(--syn-math))", fontWeight: "500" },
  { tag: t.bracket, color: "hsl(var(--muted-foreground))" },
  { tag: t.comment, color: "hsl(var(--muted-foreground))", fontStyle: "italic" },
  { tag: [t.string, t.standard(t.variableName)], color: "hsl(var(--syn-arg))" },
  { tag: t.invalid, color: "hsl(var(--destructive))" },
])

const theme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "13.5px",
    color: "hsl(var(--foreground))",
    backgroundColor: "hsl(var(--background))",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace',
    lineHeight: "1.7",
    overflowX: "hidden",
  },
  ".cm-content": {
    padding: "20px 0 40vh",
    caretColor: "hsl(var(--foreground))",
    minWidth: "0",
    maxWidth: "100%",
    flexShrink: "1",
  },
  ".cm-line": { padding: "0 20px 0 2px" },
  ".cm-gutters": {
    backgroundColor: "hsl(var(--background))",
    color: "hsl(var(--muted-foreground) / 0.5)",
    border: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 5px 0 16px", fontSize: "11.5px" },
  ".cm-gutter-lint": { width: "6px" },
  ".cm-activeLine": { backgroundColor: "hsl(var(--muted) / 0.45)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "hsl(var(--foreground))" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "hsl(var(--foreground))", borderLeftWidth: "1.5px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "hsl(var(--syn-command) / 0.2) !important" },
  ".cm-selectionMatch": { backgroundColor: "hsl(var(--syn-command) / 0.1)" },
  "&.cm-focused .cm-matchingBracket": {
    backgroundColor: "hsl(var(--muted))",
    outline: "1px solid hsl(var(--border))",
  },
  ".cm-searchMatch": { backgroundColor: "hsl(var(--warning) / 0.25)", borderRadius: "2px" },
  ".cm-searchMatch-selected": { backgroundColor: "hsl(var(--warning) / 0.5)" },
  ".cm-tooltip": {
    border: "1px solid hsl(var(--border))",
    backgroundColor: "hsl(var(--background))",
    color: "hsl(var(--foreground))",
    borderRadius: "8px",
    boxShadow: "0 8px 24px -8px rgb(0 0 0 / 0.18)",
    overflow: "hidden",
  },
  ".cm-tooltip-autocomplete > ul": {
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: "12.5px",
    maxHeight: "16em",
  },
  ".cm-tooltip-autocomplete > ul > li": { padding: "3px 10px !important", lineHeight: "1.5" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "hsl(var(--accent))",
    color: "hsl(var(--foreground))",
  },
  ".cm-completionDetail": { color: "hsl(var(--muted-foreground))", fontStyle: "normal", marginLeft: "12px" },
  ".cm-completionInfo": { padding: "6px 10px", maxWidth: "320px", fontSize: "12px" },
  ".cm-completionIcon": { display: "none" },
  ".cm-panels": {
    backgroundColor: "hsl(var(--background))",
    color: "hsl(var(--foreground))",
  },
  ".cm-panels-top": { borderBottom: "1px solid hsl(var(--border))" },
  ".cm-search": { fontFamily: "-apple-system, BlinkMacSystemFont, sans-serif", fontSize: "12px", padding: "6px 10px" },
  ".cm-search input, .cm-search button, .cm-search label": { fontSize: "12px" },
  ".cm-textfield": {
    border: "1px solid hsl(var(--border))",
    borderRadius: "6px",
    backgroundColor: "hsl(var(--background))",
    padding: "3px 6px",
  },
  ".cm-button": {
    backgroundImage: "none",
    backgroundColor: "hsl(var(--muted))",
    border: "1px solid hsl(var(--border))",
    borderRadius: "6px",
    padding: "2px 8px",
  },
  ".cm-lint-marker": { width: "0.65em", height: "0.65em" },
  ".cm-diagnostic": { padding: "4px 8px", fontSize: "12px", fontFamily: "-apple-system, sans-serif" },
  ".cm-diagnostic-error": { borderLeft: "3px solid hsl(var(--destructive))" },
  ".cm-diagnostic-warning": { borderLeft: "3px solid hsl(var(--warning))" },
  ".cm-lintRange-error": {
    backgroundImage: "none",
    textDecoration: "underline wavy hsl(var(--destructive))",
    textUnderlineOffset: "3px",
  },
  ".cm-lintRange-warning": {
    backgroundImage: "none",
    textDecoration: "underline wavy hsl(var(--warning) / 0.7)",
    textUnderlineOffset: "3px",
  },
})

/** Wraps each selection in `\cmd{…}`, or inserts an empty one at the cursor. */
function wrapWith(cmd: string) {
  return (view: EditorView) => {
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
    return true
  }
}

export function baseExtensions(path: string): Extension[] {
  const e = ext(path)
  const isTex = e === "tex" || e === "sty" || e === "cls" || e === "bib" || e === "ltx"
  return [
    lineNumbers(),
    blurbsExtension(path),
    historyExtension(path),
    highlightActiveLineGutter(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ["(", "[", "{"] } }]),
    rectangularSelection(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    lintGutter(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "off", autocapitalize: "off" }),
    isTex ? latex : [],
    syntaxHighlighting(highlight),
    isTex ? autocompletion({ override: [latexCompletions], icons: false }) : [],
    isTex ? pasteHelpers : [],
    keymap.of([
      ...(isTex
        ? [
            { key: "Mod-b", run: wrapWith("textbf") },
            { key: "Mod-i", run: wrapWith("textit") },
          ]
        : []),
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...completionKeymap,
      indentWithTab,
    ]),
    theme,
  ]
}

function chunkButton(label: string, kind: "accept" | "reject" | "blurb") {
  return (action: (e: MouseEvent) => void) => {
    const b = document.createElement("button")
    b.type = "button"
    b.className = "chunk-btn"
    b.dataset.kind = kind
    b.textContent = label
    b.onmousedown = action
    return b
  }
}

const reviewAccept = chunkButton("keep", "accept")
const reviewReject = chunkButton("undo", "reject")
const reviewBlurb = chunkButton("blurb old", "blurb")
const headRevert = chunkButton("revert", "reject")

/** Inline diff of external edits with blurb old / undo / keep per change. */
export function reviewDiff(original: string, onBlurbChunk?: (chunkEl: HTMLElement) => void): Extension {
  return unifiedMergeView({
    original,
    gutter: true,
    mergeControls: (type, action) => {
      if (type === "accept") return reviewAccept(action)
      if (!onBlurbChunk) return reviewReject(action)
      const group = document.createElement("span")
      group.className = "cm-chunk-secondary"
      group.appendChild(reviewReject(action))
      const blurbBtn = reviewBlurb((e) => {
        e.preventDefault()
        e.stopPropagation()
        const chunkEl = blurbBtn.closest(".cm-deletedChunk") as HTMLElement | null
        if (chunkEl) onBlurbChunk(chunkEl)
      })
      group.appendChild(blurbBtn)
      return group
    },
  })
}

/** Inline diff against the last commit; each change can be reverted. */
export function headDiff(original: string): Extension {
  return unifiedMergeView({
    original,
    gutter: true,
    collapseUnchanged: { margin: 3, minSize: 6 },
    mergeControls: (type, action) => (type === "accept" ? document.createElement("span") : headRevert(action)),
  })
}

/** Syntax-highlighted, non-editable setup for viewing old revisions. */
export function readOnlyExtensions(path: string): Extension[] {
  const e = ext(path)
  const isTex = e === "tex" || e === "sty" || e === "cls" || e === "bib" || e === "ltx"
  return [
    lineNumbers(),
    EditorView.lineWrapping,
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    isTex ? latex : [],
    syntaxHighlighting(highlight),
    highlightSelectionMatches(),
    search({ top: true }),
    keymap.of(searchKeymap),
    theme,
  ]
}
