import { diff } from "@codemirror/merge"
import { ArrowLeftRight, Check, Copy, GitCompare, Layers, Plus, Trash2, X } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { Button } from "@/components/ui/button"
import { getInlineSlot, onInlineSlotChange } from "@/editor/blurbs"
import { editor } from "@/editor/controller"
import { deleteBlurbItem, updateBlurbLabel, useBlurbStack, useSameLineBlurbs, type BlurbItem, type BlurbStack } from "@/lib/blurbs"
import { countWords } from "@/lib/latex"
import { cn, copyToClipboard } from "@/lib/utils"
import { set, toast, useStore } from "@/store"

function timeAgo(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (s < 45) return "now"
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

function InlineDiff({ saved, current }: { saved: string; current: string }) {
  const parts = useMemo(() => {
    const changes = diff(saved, current)
    const out: { kind: "eq" | "del" | "add"; text: string }[] = []
    let posA = 0
    for (const c of changes) {
      if (c.fromA > posA) out.push({ kind: "eq", text: saved.slice(posA, c.fromA) })
      if (c.toA > c.fromA) out.push({ kind: "del", text: saved.slice(c.fromA, c.toA) })
      if (c.toB > c.fromB) out.push({ kind: "add", text: current.slice(c.fromB, c.toB) })
      posA = c.toA
    }
    if (posA < saved.length) out.push({ kind: "eq", text: saved.slice(posA) })
    return out
  }, [saved, current])

  return (
    <div className="whitespace-pre-wrap break-words rounded-md border bg-muted/30 px-2.5 py-2 font-mono text-[12px] leading-relaxed select-text">
      {parts.map((p, i) =>
        p.kind === "eq" ? (
          <span key={i} className="text-muted-foreground">
            {p.text}
          </span>
        ) : p.kind === "del" ? (
          <span key={i} className="rounded-[2px] bg-removed/20 text-foreground">
            {p.text}
          </span>
        ) : (
          <span key={i} className="rounded-[2px] bg-added/20 text-foreground">
            {p.text}
          </span>
        ),
      )}
    </div>
  )
}

function BlurbRow({
  stack,
  item,
  index,
  total,
  currentText,
  onDeletedEmpty,
}: {
  stack: BlurbStack
  item: BlurbItem
  index: number
  total: number
  currentText: string
  onDeletedEmpty: () => void
}) {
  const [showDiff, setShowDiff] = useState(false)
  const [copied, setCopied] = useState(false)
  const [editingLabel, setEditingLabel] = useState(false)
  const [labelDraft, setLabelDraft] = useState(item.label ?? "")
  const words = useMemo(() => countWords(item.text), [item.text])
  const identical = item.text === currentText

  const commitLabel = () => {
    setEditingLabel(false)
    updateBlurbLabel(stack.id, item.id, labelDraft)
  }

  return (
    <div className="min-w-0 space-y-1.5 px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
        <span className="shrink-0 whitespace-nowrap font-mono text-muted-foreground/70">v{total - index}</span>
        {editingLabel ? (
          <input
            autoFocus
            value={labelDraft}
            onChange={(e) => setLabelDraft(e.target.value)}
            onBlur={commitLabel}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitLabel()
              if (e.key === "Escape") {
                setLabelDraft(item.label ?? "")
                setEditingLabel(false)
              }
            }}
            placeholder="label…"
            className="h-5 w-28 min-w-0 rounded border bg-background px-1.5 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
        ) : (
          <button
            onClick={() => {
              setLabelDraft(item.label ?? "")
              setEditingLabel(true)
            }}
            className={cn(
              "min-w-0 truncate rounded px-1 py-0.5 text-left transition-colors hover:bg-accent",
              item.label ? "text-foreground" : "text-muted-foreground/50 hover:text-muted-foreground",
            )}
          >
            {item.label ?? "add label"}
          </button>
        )}
        <span className="shrink-0 text-muted-foreground/40">·</span>
        <span className="shrink-0 whitespace-nowrap tabular-nums">{words}w</span>
        <span className="shrink-0 text-muted-foreground/40">·</span>
        <span className="shrink-0 whitespace-nowrap">{timeAgo(item.createdAt)}</span>

        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <Button
            size="sm"
            disabled={identical}
            title={identical ? "Matches current lines" : "Swap into editor (saves current text as a blurb)"}
            onClick={() => editor.swapBlurb(stack.id, item.id)}
            className="h-6 gap-1 whitespace-nowrap px-2 text-[11px]"
          >
            <ArrowLeftRight className="!size-3" />
            swap
          </Button>
          <Button
            size="icon-sm"
            active={showDiff}
            title="Compare with current lines"
            onClick={() => setShowDiff((v) => !v)}
          >
            <GitCompare className="!size-3" />
          </Button>
          <Button
            size="icon-sm"
            title="Copy blurb"
            onClick={() => {
              void copyToClipboard(item.text).then((ok) => {
                if (!ok) return
                setCopied(true)
                toast("copied blurb")
                setTimeout(() => setCopied(false), 1200)
              })
            }}
          >
            {copied ? <Check className="!size-3 text-foreground" /> : <Copy className="!size-3" />}
          </Button>
          <Button
            size="icon-sm"
            title="Delete blurb"
            onClick={() => {
              const empty = deleteBlurbItem(stack.id, item.id)
              if (empty) onDeletedEmpty()
            }}
          >
            <Trash2 className="!size-3" />
          </Button>
        </div>
      </div>

      {showDiff ? (
        <InlineDiff saved={item.text} current={currentText} />
      ) : (
        <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-muted/25 px-2.5 py-2 font-mono text-[12px] leading-relaxed text-foreground/90 select-text">
          {item.text}
        </pre>
      )}
    </div>
  )
}

export function BlurbOverlay() {
  const openId = useStore((s) => s.openBlurbId)
  const stack = useBlurbStack(openId)
  const siblings = useSameLineBlurbs(stack)
  const [slot, setSlot] = useState(getInlineSlot)

  useEffect(() => onInlineSlotChange(() => setSlot(getInlineSlot())), [])

  useEffect(() => {
    if (!openId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") set({ openBlurbId: null })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [openId])

  if (!openId || !stack || slot.id !== stack.id || !slot.el) return null

  const currentText = editor.getLinesText(stack.fromLine, stack.toLine)
  const formatRange = (s: BlurbStack) => (s.fromLine === s.toLine ? `line ${s.fromLine}` : `lines ${s.fromLine}–${s.toLine}`)
  const rangeLabel = formatRange(stack)

  return createPortal(
    <div
      onMouseDown={(e) => e.stopPropagation()}
      className="flex w-full min-w-0 flex-col overflow-hidden rounded-lg border bg-background font-sans text-foreground shadow-sm"
    >
      <div className="flex h-8 shrink-0 items-center gap-1.5 border-b bg-muted/30 px-2.5 text-xs">
        <Layers className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="shrink-0 whitespace-nowrap font-medium">Blurbs</span>
        {siblings.length > 1 ? (
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
            {siblings.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => set({ openBlurbId: s.id })}
                className={cn(
                  "shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[10.5px] transition-colors",
                  s.id === stack.id
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground/70 hover:bg-accent/50 hover:text-foreground",
                )}
              >
                {formatRange(s)} · {s.items.length}
              </button>
            ))}
          </div>
        ) : (
          <>
            <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-muted-foreground/70">{rangeLabel}</span>
            <span className="shrink-0 text-muted-foreground/40">·</span>
            <span className="shrink-0 whitespace-nowrap text-[11px] text-muted-foreground/70">{stack.items.length} saved</span>
          </>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <Button
            size="icon-sm"
            title="Save current lines as a new blurb"
            onClick={() => editor.snapshotStack(stack.id)}
          >
            <Plus className="!size-3.5" />
          </Button>
          <Button size="icon-sm" title="Close (Esc)" onClick={() => set({ openBlurbId: null })}>
            <X className="!size-3.5" />
          </Button>
        </div>
      </div>

      <div className="max-h-72 divide-y divide-border/60 overflow-y-auto">
        {stack.items.map((item, idx) => (
          <BlurbRow
            key={item.id}
            stack={stack}
            item={item}
            index={idx}
            total={stack.items.length}
            currentText={currentText}
            onDeletedEmpty={() => {
              const next = siblings.find((s) => s.id !== stack.id)
              set({ openBlurbId: next?.id ?? null })
            }}
          />
        ))}
      </div>
    </div>,
    slot.el,
  )
}
