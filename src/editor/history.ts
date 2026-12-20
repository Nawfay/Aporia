import { Annotation, Transaction, type Extension } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { isFileHistoryEnabled, queueHistoryOps, type OpSource } from "@/lib/history"

export const historyTag = Annotation.define<Exclude<OpSource, "base">>()

function classifyTransaction(tr: Transaction): Exclude<OpSource, "base"> {
  const explicit = tr.annotation(historyTag)
  if (explicit) return explicit
  if (tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop")) return "p"
  if (tr.isUserEvent("input.type") || tr.isUserEvent("input.complete")) return "t"
  if (tr.isUserEvent("delete")) return "d"
  if (tr.isUserEvent("undo") || tr.isUserEvent("redo")) return "u"
  if (tr.isUserEvent("input")) return "t"
  return "o"
}

export function historyExtension(absPath: string): Extension {
  return EditorView.updateListener.of((u) => {
    if (!u.docChanged || !isFileHistoryEnabled(absPath)) return

    const baseline = u.startState.doc.toString()
    const batch: { src: Exclude<OpSource, "base">; from: number; to: number; insert: string }[] = []

    for (const tr of u.transactions) {
      if (!tr.docChanged) continue
      const src = classifyTransaction(tr)
      // Track offset shift across multiple changes within the same ChangeSet so sequential replay is exact.
      let delta = 0
      tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        const text = inserted.toString()
        const adjFrom = fromA + delta
        const adjTo = toA + delta
        batch.push({ src, from: adjFrom, to: adjTo, insert: text })
        delta += text.length - (toA - fromA)
      })
    }

    if (batch.length > 0) {
      queueHistoryOps(absPath, batch, baseline)
    }
  })
}
