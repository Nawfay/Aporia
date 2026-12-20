import { ArrowLeftRight, Check, ChevronDown, ChevronRight, Copy, Layers, Plus, Search, Trash2, X } from "lucide-react"
import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { editor } from "@/editor/controller"
import {
  addScratchBlurb,
  deleteBlurbItem,
  deleteBlurbStack,
  useAllBlurbs,
  type BlurbStack,
} from "@/lib/blurbs"
import { countWords } from "@/lib/latex"
import { cn, copyToClipboard, relative } from "@/lib/utils"
import { get, set, toast, useStore } from "@/store"
import { openFile } from "@/workspace"

function timeAgo(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (s < 45) return "now"
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

function formatRange(s: BlurbStack): string {
  if (!s.file) return "scratch"
  return s.fromLine === s.toLine ? `L${s.fromLine}` : `L${s.fromLine}–${s.toLine}`
}

function ScratchComposer({ onDone }: { onDone: () => void }) {
  const [label, setLabel] = useState("")
  const [text, setText] = useState("")

  const save = () => {
    if (!text.trim()) return
    addScratchBlurb(text.trim(), label)
    toast("saved scratch blurb")
    onDone()
  }

  return (
    <div className="mx-2 mb-2 space-y-1.5 rounded-lg border bg-muted/20 p-2">
      <div className="flex items-center gap-1">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="label (optional)"
          className="h-6 min-w-0 flex-1 rounded border bg-background px-2 text-xs placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring"
        />
        <Button size="icon-sm" onClick={onDone} title="Cancel">
          <X className="!size-3" />
        </Button>
      </div>
      <textarea
        autoFocus
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onDone()
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            save()
          }
        }}
        placeholder="Stash a paragraph, phrasing, or idea…"
        className="w-full resize-none rounded border bg-background px-2 py-1.5 font-mono text-[11.5px] leading-relaxed placeholder:font-sans placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring"
      />
      <div className="flex items-center justify-between">
        <span className="text-[10px] text-muted-foreground/60">⌘↵ to save</span>
        <Button size="sm" disabled={!text.trim()} onClick={save} className="h-6 px-2.5 text-[11px]">
          Save
        </Button>
      </div>
    </div>
  )
}

function StackCard({
  stack,
  isCurrentFile,
  isOpen,
  onJump,
}: {
  stack: BlurbStack
  isCurrentFile: boolean
  isOpen: boolean
  onJump: (s: BlurbStack) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const latest = stack.items[0]
  const isScratch = !stack.file
  const canExpand = stack.items.length > 1 || isScratch

  const copy = (id: string, text: string) => {
    void copyToClipboard(text).then((ok) => {
      if (!ok) return
      setCopiedId(id)
      toast("copied blurb")
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1200)
    })
  }

  return (
    <div
      className={cn(
        "group rounded-md border transition-colors",
        isOpen ? "border-foreground/30 bg-accent/40" : "border-border/60 bg-background hover:border-border",
      )}
    >
      <div
        onClick={() => (isScratch ? setExpanded((v) => !v) : onJump(stack))}
        className="cursor-pointer px-2.5 py-2"
      >
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          {canExpand && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setExpanded((v) => !v)
              }}
              className="-ml-1 rounded p-0.5 text-muted-foreground/60 hover:bg-accent hover:text-foreground"
              title={expanded ? "Collapse" : "Show all versions"}
            >
              {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            </button>
          )}
          <span className="shrink-0 font-mono text-[10.5px] text-foreground/80">{formatRange(stack)}</span>
          {stack.items.length > 1 && (
            <span className="shrink-0 rounded bg-muted px-1 py-px font-mono text-[9.5px] text-muted-foreground">
              {stack.items.length}
            </span>
          )}
          {latest.label && <span className="min-w-0 truncate text-foreground/90">{latest.label}</span>}
          <span className="ml-auto shrink-0 text-[10px] text-muted-foreground/60">{timeAgo(latest.createdAt)}</span>

          <div
            className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              title="Copy latest"
              onClick={() => copy(latest.id, latest.text)}
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {copiedId === latest.id ? <Check className="h-3 w-3 text-foreground" /> : <Copy className="h-3 w-3" />}
            </button>
            <button
              type="button"
              title="Delete stack"
              onClick={() => {
                if (get().openBlurbId === stack.id) set({ openBlurbId: null })
                deleteBlurbStack(stack.id)
              }}
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-destructive"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>

        {!expanded && (
          <p className="mt-1 line-clamp-2 break-words font-mono text-[11px] leading-snug text-muted-foreground">
            {latest.text}
          </p>
        )}
      </div>

      {expanded && (
        <div className="divide-y divide-border/50 border-t border-border/50">
          {stack.items.map((item, idx) => (
            <div key={item.id} className="space-y-1 px-2.5 py-2">
              <div className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                <span className="font-mono text-muted-foreground/70">v{stack.items.length - idx}</span>
                {item.label && <span className="min-w-0 truncate text-foreground/90">{item.label}</span>}
                <span className="shrink-0 tabular-nums text-muted-foreground/60">{countWords(item.text)}w</span>
                <span className="shrink-0 text-muted-foreground/40">·</span>
                <span className="shrink-0 text-muted-foreground/60">{timeAgo(item.createdAt)}</span>
                <div className="ml-auto flex shrink-0 items-center gap-0.5">
                  {!isScratch && isCurrentFile && (
                    <button
                      type="button"
                      title="Swap into editor"
                      onClick={() => editor.swapBlurb(stack.id, item.id)}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="Copy"
                    onClick={() => copy(item.id, item.text)}
                    className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    {copiedId === item.id ? <Check className="h-3 w-3 text-foreground" /> : <Copy className="h-3 w-3" />}
                  </button>
                  <button
                    type="button"
                    title="Delete blurb"
                    onClick={() => {
                      const empty = deleteBlurbItem(stack.id, item.id)
                      if (empty && get().openBlurbId === stack.id) set({ openBlurbId: null })
                    }}
                    className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
              <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted/25 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-foreground/85 select-text">
                {item.text}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function BlurbsPanel() {
  const root = useStore((s) => s.root)!
  const openPath = useStore((s) => s.openFile)
  const openBlurbId = useStore((s) => s.openBlurbId)
  const allStacks = useAllBlurbs()

  const [query, setQuery] = useState("")
  const [scope, setScope] = useState<"all" | "file">("all")
  const [composing, setComposing] = useState(false)

  const currentRel = openPath ? relative(root, openPath) : ""

  const hasMultipleFiles = useMemo(() => {
    const files = new Set(allStacks.map((s) => s.file).filter(Boolean))
    return files.size > 1
  }, [allStacks])

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = allStacks.filter((s) => {
      if (scope === "file" && currentRel && s.file !== currentRel) return false
      if (!q) return true
      if (s.file.toLowerCase().includes(q)) return true
      return s.items.some((it) => it.text.toLowerCase().includes(q) || (it.label?.toLowerCase().includes(q) ?? false))
    })

    const map = new Map<string, BlurbStack[]>()
    for (const s of filtered) {
      const key = s.file
      const arr = map.get(key) ?? []
      arr.push(s)
      map.set(key, arr)
    }

    const keys = [...map.keys()].sort((a, b) => {
      if (a === "" && b !== "") return -1
      if (b === "" && a !== "") return 1
      if (a === currentRel && b !== currentRel) return -1
      if (b === currentRel && a !== currentRel) return 1
      return a.localeCompare(b)
    })

    return keys.map((file) => ({
      file,
      stacks: map.get(file)!.sort((a, b) => a.fromLine - b.fromLine || b.items[0].createdAt - a.items[0].createdAt),
    }))
  }, [allStacks, query, scope, currentRel])

  const jumpTo = async (stack: BlurbStack) => {
    if (!stack.file) return
    const abs = `${root}/${stack.file}`
    if (get().openFile !== abs) {
      await openFile(abs)
    }
    editor.gotoLine(stack.fromLine)
    set({ openBlurbId: stack.id })
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 px-2 pb-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground/60" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter blurbs…"
            className="h-7 w-full rounded-md border bg-background pl-6 pr-6 text-xs placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground/60 hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <Button
          size="icon-sm"
          active={composing}
          title="New scratch blurb"
          onClick={() => setComposing((v) => !v)}
        >
          <Plus className="!size-3.5" />
        </Button>
      </div>

      {hasMultipleFiles && currentRel && (
        <div className="flex items-center gap-1 px-2 pb-2 text-[11px]">
          <button
            type="button"
            onClick={() => setScope("all")}
            className={cn(
              "rounded px-1.5 py-0.5 transition-colors",
              scope === "all" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            All files
          </button>
          <button
            type="button"
            onClick={() => setScope("file")}
            className={cn(
              "rounded px-1.5 py-0.5 transition-colors",
              scope === "file" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            Current file
          </button>
        </div>
      )}

      {composing && <ScratchComposer onDone={() => setComposing(false)} />}

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {grouped.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-10 text-center">
            <Layers className="h-5 w-5 text-muted-foreground/40" />
            <p className="mt-2 text-xs text-muted-foreground">
              {allStacks.length === 0 ? "No blurbs yet" : "No matching blurbs"}
            </p>
            {allStacks.length === 0 && (
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground/60">
                Select text in the editor and press ⇧⌘B or right-click to save a blurb, or click + for a scratch note.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {grouped.map(({ file, stacks }) => (
              <div key={file || "__scratch__"} className="space-y-1.5">
                <div className="flex items-center justify-between px-0.5">
                  <span className="truncate font-mono text-[10.5px] text-muted-foreground/75">
                    {file || "Scratch"}
                  </span>
                  <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/50">
                    {stacks.reduce((n, s) => n + s.items.length, 0)}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {stacks.map((s) => (
                    <StackCard
                      key={s.id}
                      stack={s}
                      isCurrentFile={s.file === currentRel}
                      isOpen={openBlurbId === s.id}
                      onJump={(st) => void jumpTo(st)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
