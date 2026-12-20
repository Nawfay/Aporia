import { RangeSetBuilder, StateEffect, StateField, type Extension } from "@codemirror/state"
import { Decoration, type DecorationSet, EditorView, GutterMarker, WidgetType, gutter } from "@codemirror/view"
import { getFileBlurbs, remapFileBlurbs, type BlurbStack } from "@/lib/blurbs"
import { get, set } from "@/store"

export const refreshBlurbsEffect = StateEffect.define<number>()
const hoverBlurbsEffect = StateEffect.define<string[]>()

let inlineSlotEl: HTMLElement | null = null
let inlineSlotId: string | null = null
const slotListeners = new Set<() => void>()

export function getInlineSlot(): { id: string | null; el: HTMLElement | null } {
  return { id: inlineSlotId, el: inlineSlotEl }
}

export function onInlineSlotChange(fn: () => void) {
  slotListeners.add(fn)
  return () => {
    slotListeners.delete(fn)
  }
}

function setInlineSlot(id: string | null, el: HTMLElement | null) {
  if (inlineSlotId === id && inlineSlotEl === el) return
  inlineSlotId = id
  inlineSlotEl = el
  for (const fn of slotListeners) fn()
}

type RailKind = "start" | "mid" | "end" | "single"

type LineSlot = {
  starts: BlurbStack[]
  depth: number
  railKind: RailKind
  highlighted: boolean
  active: boolean
}

class BlurbLineMarker extends GutterMarker {
  constructor(
    readonly slot: LineSlot,
    readonly sig: string,
    readonly onHover: (ids: string[]) => void,
  ) {
    super()
  }

  eq(other: BlurbLineMarker) {
    return this.sig === other.sig
  }

  toDOM() {
    const cell = document.createElement("div")
    cell.className = "cm-blurb-cell"

    // Single centered rail whose opacity stacks cleanly with overlap depth
    const rail = document.createElement("div")
    rail.className = `cm-blurb-rail is-${this.slot.railKind}${this.slot.highlighted ? " is-active" : ""}`
    if (!this.slot.highlighted) {
      // 1 blurb -> 0.22, 2 overlapping -> 0.44, 3+ -> 0.66
      const alpha = Math.min(0.68, 0.22 * this.slot.depth)
      rail.style.setProperty("--rail-alpha", alpha.toFixed(2))
    }
    cell.appendChild(rail)

    if (this.slot.starts.length > 0) {
      const stacks = this.slot.starts
      const ids = stacks.map((s) => s.id)
      const totalItems = stacks.reduce((sum, s) => sum + s.items.length, 0)
      const isMultiple = totalItems > 1 || stacks.length > 1

      const btn = document.createElement("button")
      btn.type = "button"
      btn.className = `cm-blurb-btn${this.slot.active ? " is-active" : ""}`

      const rangeSummary = stacks
        .map((s) => (s.fromLine === s.toLine ? `line ${s.fromLine}` : `lines ${s.fromLine}–${s.toLine}`))
        .join(", ")
      btn.title = `${totalItems} ${totalItems === 1 ? "blurb" : "blurbs"} (${rangeSummary})`

      btn.innerHTML = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2 14 5.5 8 9 2 5.5 8 2Z"/><path d="m2 9 6 3.5L14 9"/>${
        isMultiple ? '<path d="m2 12 6 3.5L14 12" opacity="0.55"/>' : ""
      }</svg>${totalItems > 1 ? `<span class="cm-blurb-count">${totalItems}</span>` : ""}`

      btn.onmouseenter = () => this.onHover(ids)
      btn.onmouseleave = () => this.onHover([])
      btn.onmousedown = (e) => {
        e.preventDefault()
        e.stopPropagation()
        const cur = get().openBlurbId
        set({ openBlurbId: cur && ids.includes(cur) ? null : stacks[0].id })
      }
      cell.appendChild(btn)
    }

    return cell
  }
}

class InlineBlurbWidget extends WidgetType {
  constructor(readonly stackId: string) {
    super()
  }

  eq(other: InlineBlurbWidget) {
    return this.stackId === other.stackId
  }

  toDOM() {
    const wrap = document.createElement("div")
    wrap.className = "cm-blurb-inline-slot"
    wrap.onmousedown = (e) => e.stopPropagation()
    setInlineSlot(this.stackId, wrap)
    return wrap
  }

  destroy(dom: HTMLElement) {
    if (inlineSlotEl === dom) setInlineSlot(null, null)
  }

  ignoreEvent() {
    return true
  }
}

function buildDecorations(doc: EditorView["state"]["doc"], absPath: string, hoveredIds: string[]): DecorationSet {
  const openId = get().openBlurbId
  const root = get().root
  if (!root) return Decoration.none

  const fileStacks = getFileBlurbs(root, absPath)
  if (fileStacks.length === 0) return Decoration.none

  const openStack = openId ? fileStacks.find((s) => s.id === openId) : undefined
  const hoverStacks = hoveredIds.length > 0 ? fileStacks.filter((s) => hoveredIds.includes(s.id)) : []
  if (!openStack && hoverStacks.length === 0) return Decoration.none

  const maxLine = doc.lines
  const lineClasses = new Map<number, string>()

  for (const hs of hoverStacks) {
    const from = Math.max(1, Math.min(hs.fromLine, maxLine))
    const to = Math.max(from, Math.min(hs.toLine, maxLine))
    for (let l = from; l <= to; l++) lineClasses.set(l, "cm-blurb-hover-line")
  }

  let openEnd = -1
  if (openStack) {
    const from = Math.max(1, Math.min(openStack.fromLine, maxLine))
    const to = Math.max(from, Math.min(openStack.toLine, maxLine))
    openEnd = to
    for (let l = from; l <= to; l++) lineClasses.set(l, "cm-blurb-active-line")
  }

  const builder = new RangeSetBuilder<Decoration>()
  const lineNums = [...lineClasses.keys()].sort((a, b) => a - b)
  for (const l of lineNums) {
    const line = doc.line(l)
    builder.add(line.from, line.from, Decoration.line({ class: lineClasses.get(l)! }))
    if (openStack && l === openEnd) {
      builder.add(
        line.to,
        line.to,
        Decoration.widget({
          widget: new InlineBlurbWidget(openStack.id),
          block: true,
          side: 1,
        }),
      )
    }
  }
  return builder.finish()
}

export function blurbsExtension(absPath: string): Extension {
  const hoveredField = StateField.define<string[]>({
    create: () => [],
    update(val, tr) {
      for (const e of tr.effects) {
        if (e.is(hoverBlurbsEffect)) return e.value
      }
      return val
    },
  })

  const decoField = StateField.define<DecorationSet>({
    create(state) {
      return buildDecorations(state.doc, absPath, state.field(hoveredField))
    },
    update(decos, tr) {
      if (
        tr.docChanged ||
        tr.effects.some((e) => e.is(refreshBlurbsEffect) || e.is(hoverBlurbsEffect))
      ) {
        return buildDecorations(tr.state.doc, absPath, tr.state.field(hoveredField))
      }
      return decos
    },
    provide: (f) => EditorView.decorations.from(f),
  })

  const blurbGutter = gutter({
    class: "cm-blurb-gutter",
    markers(view) {
      const root = get().root
      const fileStacks = getFileBlurbs(root, absPath)
      if (fileStacks.length === 0) return new RangeSetBuilder<GutterMarker>().finish()

      const openId = get().openBlurbId
      const hoveredIds = view.state.field(hoveredField)
      const highlightSet = new Set<string>(hoveredIds)
      if (openId) highlightSet.add(openId)

      const maxLine = view.state.doc.lines
      const onHover = (ids: string[]) => {
        view.dispatch({ effects: hoverBlurbsEffect.of(ids) })
      }

      type Accum = {
        starts: BlurbStack[]
        depth: number
        above: boolean
        below: boolean
        highlighted: boolean
        active: boolean
      }
      const byLine = new Map<number, Accum>()
      const accumFor = (lineNum: number) => {
        let a = byLine.get(lineNum)
        if (!a) {
          a = { starts: [], depth: 0, above: false, below: false, highlighted: false, active: false }
          byLine.set(lineNum, a)
        }
        return a
      }

      for (const stack of fileStacks) {
        const from = Math.max(1, Math.min(stack.fromLine, maxLine))
        const to = Math.max(from, Math.min(stack.toLine, maxLine))
        const isHl = highlightSet.has(stack.id)
        const isOpen = stack.id === openId

        const startAcc = accumFor(from)
        startAcc.starts.push(stack)
        if (isOpen) startAcc.active = true

        for (let l = from; l <= to; l++) {
          const acc = accumFor(l)
          acc.depth += 1
          if (l > from) acc.above = true
          if (l < to) acc.below = true
          if (isHl) acc.highlighted = true
        }
      }

      const builder = new RangeSetBuilder<GutterMarker>()
      const lineNums = [...byLine.keys()].sort((a, b) => a - b)
      for (const lineNum of lineNums) {
        const acc = byLine.get(lineNum)!
        // Sort same-line stacks shortest-first so clicking defaults cleanly & switcher reads left-to-right
        acc.starts.sort((a, b) => a.toLine - b.toLine)
        const railKind: RailKind =
          acc.above && acc.below ? "mid" : acc.above ? "end" : acc.below ? "start" : "single"
        const slot: LineSlot = {
          starts: acc.starts,
          depth: acc.depth,
          railKind,
          highlighted: acc.highlighted,
          active: acc.active,
        }
        const sig =
          acc.starts.map((s) => `${s.id}:${s.items.length}:${s.toLine}`).join(",") +
          `|${acc.depth}|${railKind}|${acc.highlighted ? 1 : 0}|${acc.active ? 1 : 0}`
        const pos = view.state.doc.line(lineNum).from
        builder.add(pos, pos, new BlurbLineMarker(slot, sig, onHover))
      }
      return builder.finish()
    },
    lineMarkerChange(update) {
      return (
        update.docChanged ||
        update.transactions.some((tr) =>
          tr.effects.some((e) => e.is(refreshBlurbsEffect) || e.is(hoverBlurbsEffect)),
        )
      )
    },
  })

  // Track document edits so blurb line ranges stay anchored to the right paragraphs.
  const tracker = EditorView.updateListener.of((u) => {
    if (!u.docChanged) return
    const root = get().root
    const fileStacks = getFileBlurbs(root, absPath)
    if (fileStacks.length === 0) return

    const oldDoc = u.startState.doc
    const newDoc = u.state.doc
    const updates: { id: string; fromLine: number; toLine: number }[] = []

    for (const s of fileStacks) {
      const oldFrom = Math.max(1, Math.min(s.fromLine, oldDoc.lines))
      const oldTo = Math.max(oldFrom, Math.min(s.toLine, oldDoc.lines))
      const newFromPos = u.changes.mapPos(oldDoc.line(oldFrom).from, 1)
      const newToPos = u.changes.mapPos(oldDoc.line(oldTo).to, -1)
      const nextFrom = newDoc.lineAt(Math.max(0, Math.min(newFromPos, newDoc.length))).number
      const nextTo = Math.max(nextFrom, newDoc.lineAt(Math.max(0, Math.min(newToPos, newDoc.length))).number)
      if (nextFrom !== s.fromLine || nextTo !== s.toLine) {
        updates.push({ id: s.id, fromLine: nextFrom, toLine: nextTo })
      }
    }
    if (updates.length > 0) remapFileBlurbs(updates)
  })

  return [hoveredField, blurbGutter, decoField, tracker]
}
