import { undo } from "@codemirror/commands"
import { EditorView } from "@codemirror/view"
import { set, toast } from "../store"

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "image/webp": "webp",
  "image/tiff": "tiff",
  "application/pdf": "pdf",
}

function toBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function clipboardImage(data: DataTransfer): File | null {
  for (const f of Array.from(data.files)) if (MIME_EXT[f.type]) return f
  for (const item of Array.from(data.items)) {
    if (item.kind === "file" && MIME_EXT[item.type]) return item.getAsFile()
  }
  return null
}

/** Cells copied from a spreadsheet arrive as tab-separated lines. */
function parseTable(text: string): string[][] | null {
  const lines = text.replace(/\r/g, "").replace(/\n+$/, "").split("\n")
  if (lines.length < 2) return null
  const rows = lines.map((l) => l.split("\t"))
  const cols = rows[0].length
  if (cols < 2 || rows.some((r) => r.length !== cols)) return null
  return rows
}

const escapeLatex = (s: string) =>
  s
    .trim()
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")

const isNumeric = (s: string) => /^[-+]?[\d.,]+%?$/.test(s.trim())

function tableLatex(rows: string[][]) {
  const cols = rows[0].length
  // right-align columns whose body cells are all numbers
  const align = Array.from({ length: cols }, (_, c) =>
    rows.slice(1).every((r) => isNumeric(r[c]) || !r[c].trim()) ? "r" : "l",
  ).join("")
  const body = rows.map((r) => `    ${r.map(escapeLatex).join(" & ")} \\\\`)
  const head = `\\begin{table}[t]\n  \\centering\n  \\caption{`
  const text = [
    `${head}}`,
    `  \\label{tab:}`,
    `  \\begin{tabular}{${align}}`,
    `    \\hline`,
    body[0],
    `    \\hline`,
    ...body.slice(1),
    `    \\hline`,
    `  \\end{tabular}`,
    `\\end{table}`,
  ].join("\n")
  return { text, cursor: head.length }
}

/** Paste helpers: images open the insert-image dialog, spreadsheet cells become a table. */
export const pasteHelpers = EditorView.domEventHandlers({
  paste(event, view) {
    const data = event.clipboardData
    if (!data) return false

    const image = clipboardImage(data)
    if (image) {
      event.preventDefault()
      const pos = view.state.selection.main.head
      void toBase64(image).then((b64) =>
        set({
          imageInsert: {
            source: { kind: "bytes", data: b64, ext: MIME_EXT[image.type], name: image.name },
            pos,
          },
        }),
      )
      return true
    }

    const plain = data.getData("text/plain")
    const rows = parseTable(plain)
    if (rows) {
      event.preventDefault()
      const { text, cursor } = tableLatex(rows)
      const from = view.state.selection.main.from
      view.dispatch(view.state.replaceSelection(text))
      view.dispatch({ selection: { anchor: from + cursor } })
      toast(`pasted ${rows.length}×${rows[0].length} cells as a table`, {
        label: "paste as text",
        run: () => {
          undo(view)
          view.dispatch(view.state.replaceSelection(plain))
        },
      })
      return true
    }
    return false
  },
})
