import { open as openDialog } from "@tauri-apps/plugin-dialog"
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, GitCompare, ImagePlus, Info, X } from "lucide-react"
import { useEffect, useMemo, useRef } from "react"
import { Button } from "@/components/ui/button"
import { editor } from "@/editor/controller"
import type { Diagnostic } from "@/lib/api"
import { popupPathMenu } from "@/lib/contextMenu"
import { wordCount } from "@/lib/latex"
import { basename, cn, relative } from "@/lib/utils"
import { set, useStore } from "@/store"
import { openFile } from "@/workspace"

function DiffBanner() {
  const mode = useStore((s) => s.diffMode)
  const root = useStore((s) => s.root)!
  const pending = useStore((s) => s.pending)
  const openPath = useStore((s) => s.openFile)
  if (!mode) return null

  const others = Object.keys(pending).filter((p) => p !== openPath)
  const n = mode.chunks
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3 text-sm">
      <span className={cn("h-1.5 w-1.5 rounded-full", mode.kind === "review" ? "bg-warning" : "bg-muted-foreground")} />
      <span className="truncate text-muted-foreground" title={mode.kind === "review" ? "This file was changed outside Aporia" : undefined}>
        {mode.kind === "review"
          ? `${n} external ${n === 1 ? "change" : "changes"}`
          : n === 0
            ? "no changes since last commit"
            : `${n} ${n === 1 ? "change" : "changes"} since commit`}
      </span>
      <div className="ml-auto flex items-center gap-1">
        {n > 0 && (
          <>
            <Button size="icon-sm" title="Previous change" onClick={() => editor.prevChunk()}>
              <ChevronUp />
            </Button>
            <Button size="icon-sm" title="Next change" onClick={() => editor.nextChunk()}>
              <ChevronDown />
            </Button>
          </>
        )}
        {mode.kind === "review" ? (
          <>
            <Button size="sm" onClick={() => editor.rejectAll()} className="hover:text-removed">
              undo all
            </Button>
            <Button size="sm" variant="outline" onClick={() => editor.acceptAll()}>
              keep all
            </Button>
            {others.length > 0 && (
              <Button size="sm" onClick={() => void openFile(others[0])} title={relative(root, others[0])}>
                next file
              </Button>
            )}
          </>
        ) : (
          <Button size="sm" variant="outline" onClick={() => editor.exitHeadDiff()}>
            done
          </Button>
        )}
      </div>
    </div>
  )
}

const ICON = {
  error: <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />,
  warning: <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />,
  info: <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />,
}

function Problems() {
  const diagnostics = useStore((s) => s.diagnostics)
  const root = useStore((s) => s.root)!
  const output = useStore((s) => s.compileOutput)
  const order = { error: 0, warning: 1, info: 2 }
  const sorted = [...diagnostics].sort((a, b) => order[a.severity] - order[b.severity])

  const go = (d: Diagnostic) => d.file && void openFile(d.file, d.line)

  return (
    <div className="flex h-44 shrink-0 flex-col border-t">
      <div className="flex h-8 shrink-0 items-center px-3">
        <span className="text-xs text-muted-foreground">problems</span>
        <Button size="icon-sm" className="ml-auto" onClick={() => set({ showProblems: false })} title="Close">
          <X className="!size-3.5" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {sorted.length === 0 && (
          <p className="px-3 text-xs text-muted-foreground/60">{output ? "no problems" : "not compiled yet"}</p>
        )}
        {sorted.map((d, i) => (
          <button
            key={i}
            onClick={() => go(d)}
            className={cn(
              "flex w-full items-start gap-2 px-3 py-1 text-left text-xs",
              d.file ? "hover:bg-accent" : "cursor-default",
            )}
          >
            {ICON[d.severity]}
            <span className="min-w-0 flex-1 break-words">{d.message}</span>
            {d.file && (
              <span className="shrink-0 text-muted-foreground/60">
                {relative(root, d.file)}
                {d.line ? `:${d.line}` : ""}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}

function StatusBar() {
  const root = useStore((s) => s.root)!
  const openPath = useStore((s) => s.openFile)
  const cursor = useStore((s) => s.cursor)
  const main = useStore((s) => s.mainFile)
  const texts = useStore((s) => s.texts)
  const diagnostics = useStore((s) => s.diagnostics)
  const words = useMemo(() => wordCount(main, texts), [main, texts])
  const errors = diagnostics.filter((d) => d.severity === "error").length
  const warnings = diagnostics.filter((d) => d.severity === "warning").length

  return (
    <div className="flex h-7 shrink-0 items-center gap-4 border-t px-3 text-[11px] text-muted-foreground/80">
      {openPath && (
        <span
          onContextMenu={(e) => {
            e.preventDefault()
            void popupPathMenu({ path: openPath, rel: relative(root, openPath), isMain: openPath === main })
          }}
          className="truncate"
        >
          {relative(root, openPath)}
        </span>
      )}
      {openPath && (
        <span>
          {cursor.line}:{cursor.col}
        </span>
      )}
      <span className="ml-auto">{words.toLocaleString()} words</span>
      <button onClick={() => set((s) => ({ showProblems: !s.showProblems }))} className="flex items-center gap-2 hover:text-foreground">
        <span className={cn(errors > 0 && "text-destructive")}>{errors} errors</span>
        <span className={cn(warnings > 0 && "text-warning")}>{warnings} warnings</span>
      </button>
    </div>
  )
}

async function pickImage() {
  const path = await openDialog({
    multiple: false,
    title: "Insert image",
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "pdf", "eps"] }],
  })
  if (typeof path === "string") set({ imageInsert: { source: { kind: "file", path }, pos: editor.cursorPos } })
}

export function EditorPane() {
  const host = useRef<HTMLDivElement>(null)
  const openPath = useStore((s) => s.openFile)
  const showProblems = useStore((s) => s.showProblems)
  const mode = useStore((s) => s.diffMode)
  const isRepo = useStore((s) => s.git?.isRepo)

  useEffect(() => {
    editor.attach(host.current!)
    return () => editor.detach()
  }, [])

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b pl-4 pr-2">
        <span className="min-w-0 flex-1 truncate text-sm">{openPath ? basename(openPath) : ""}</span>
        {openPath && (
          <>
            <Button size="icon-sm" onClick={() => void pickImage()} title="Insert image (or paste / drop one)">
              <ImagePlus className="!size-3.5" />
            </Button>
            {isRepo && (
              <Button
                size="icon-sm"
                active={mode?.kind === "head"}
                disabled={mode?.kind === "review"}
                onClick={() => (mode?.kind === "head" ? editor.exitHeadDiff() : void editor.showHeadDiff())}
                title="Changes since last commit"
              >
                <GitCompare className="!size-3.5" />
              </Button>
            )}
          </>
        )}
      </div>
      <DiffBanner />
      <div className="relative min-h-0 flex-1">
        <div ref={host} className="absolute inset-0" />
        {!openPath && (
          <div className="absolute inset-0 flex items-center justify-center bg-background text-sm text-muted-foreground/60">
            open a file from the sidebar
          </div>
        )}
      </div>
      {showProblems && <Problems />}
      <StatusBar />
    </div>
  )
}
