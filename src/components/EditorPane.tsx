import { open as openDialog } from "@tauri-apps/plugin-dialog"
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp, Code, Eye, GitCompare, History, ImagePlus, Info, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { BlurbOverlay } from "./BlurbCard"
import { MarkdownView } from "./MarkdownView"
import { editor } from "@/editor/controller"
import type { Diagnostic } from "@/lib/api"
import { popupEditorMenu, popupPathMenu } from "@/lib/contextMenu"
import { useFileHistoryStatus } from "@/lib/history"
import { wordCount } from "@/lib/latex"
import { basename, cn, ext, relative, storage } from "@/lib/utils"
import { set, useStore } from "@/store"
import { openFile, syncToPdf } from "@/workspace"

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
            {n > 1 && (
              <Button
                size="sm"
                title="Save pre-change text for all changes as blurbs in the gutter"
                onClick={() => editor.blurbExternalDiff()}
              >
                blurb all
              </Button>
            )}
            <Button
              size="sm"
              title="Enable auto-accept for future external edits"
              onClick={() => {
                storage.set("aporia:autoAccept", true)
                set({ autoAcceptExternal: true })
                editor.acceptAllExternal()
              }}
            >
              auto
            </Button>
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
  const [height, setHeight] = useState(() => storage.get("aporia:problemsHeight", 112))
  const [minimized, setMinimized] = useState(false)
  const [errorsOnly, setErrorsOnly] = useState(false)

  const order = { error: 0, warning: 1, info: 2 }
  const sorted = [...diagnostics]
    .filter((d) => !errorsOnly || d.severity === "error")
    .sort((a, b) => order[a.severity] - order[b.severity])
  const errCount = diagnostics.filter((d) => d.severity === "error").length
  const warnCount = diagnostics.filter((d) => d.severity === "warning").length

  const go = (d: Diagnostic) => d.file && void openFile(d.file, d.line)

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const startY = e.clientY
    const startH = height
    let latest = startH
    const move = (ev: PointerEvent) => {
      latest = Math.min(320, Math.max(64, startH + (startY - ev.clientY)))
      setHeight(latest)
    }
    const up = () => {
      storage.set("aporia:problemsHeight", latest)
      el.removeEventListener("pointermove", move)
      el.removeEventListener("pointerup", up)
    }
    el.addEventListener("pointermove", move)
    el.addEventListener("pointerup", up)
  }

  return (
    <div style={{ height: minimized ? 28 : height }} className="relative flex shrink-0 flex-col border-t">
      {!minimized && (
        <div
          onPointerDown={startResize}
          className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize"
          title="Drag to resize"
        />
      )}
      <div className="flex h-7 shrink-0 items-center gap-2 px-3">
        <span className="text-xs text-muted-foreground">problems</span>
        {minimized && (
          <span className="text-[11px] text-muted-foreground/60">
            {errCount} {errCount === 1 ? "error" : "errors"} · {warnCount} {warnCount === 1 ? "warning" : "warnings"}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {!minimized && warnCount > 0 && (
            <button
              onClick={() => setErrorsOnly((v) => !v)}
              className={cn(
                "rounded px-1.5 py-0.5 text-[11px] transition-colors hover:bg-accent",
                errorsOnly ? "text-foreground" : "text-muted-foreground/60 hover:text-foreground",
              )}
            >
              {errorsOnly ? "errors only" : "all"}
            </button>
          )}
          <Button
            size="icon-sm"
            onClick={() => setMinimized((m) => !m)}
            title={minimized ? "Expand problems" : "Minimize problems"}
          >
            {minimized ? <ChevronUp className="!size-3.5" /> : <ChevronDown className="!size-3.5" />}
          </Button>
          <Button size="icon-sm" onClick={() => set({ showProblems: false })} title="Close">
            <X className="!size-3.5" />
          </Button>
        </div>
      </div>
      {!minimized && (
        <div className="min-h-0 flex-1 overflow-y-auto pb-1.5">
          {sorted.length === 0 && (
            <p className="px-3 text-xs text-muted-foreground/60">
              {errorsOnly && warnCount > 0 ? "no errors" : output ? "no problems" : "not compiled yet"}
            </p>
          )}
          {sorted.map((d, i) => (
            <button
              key={i}
              onClick={() => go(d)}
              className={cn(
                "flex w-full items-start gap-2 px-3 py-0.5 text-left text-xs",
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
      )}
    </div>
  )
}

function StatusBar() {
  const root = useStore((s) => s.root)!
  const openPath = useStore((s) => s.openFile)
  const cursor = useStore((s) => s.cursor)
  const selectedWords = useStore((s) => s.selectedWords)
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
      <span className="ml-auto tabular-nums">
        {words.toLocaleString()}
        {selectedWords > 0 && ` (${selectedWords.toLocaleString()})`} words
      </span>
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
  const hasSynctex = useStore((s) => !!s.synctexPath)
  const mdPreviewDefault = useStore((s) => s.mdPreviewDefault)
  const writingLogEnabled = useStore((s) => s.writingLogEnabled)
  const fileLog = useFileHistoryStatus(openPath)
  const [mdPreview, setMdPreview] = useState(mdPreviewDefault)

  const isMd = openPath ? ext(openPath) === "md" : false
  const isTex = openPath ? ["tex", "sty", "cls", "ltx"].includes(ext(openPath)) : false
  const showingMdPreview = isMd && mdPreview && !mode

  useEffect(() => {
    setMdPreview(mdPreviewDefault)
  }, [openPath, mdPreviewDefault])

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
            {isMd ? (
              <Button
                size="icon-sm"
                active={showingMdPreview}
                disabled={!!mode}
                onClick={() => setMdPreview((v) => !v)}
                title={showingMdPreview ? "Edit Markdown" : "Render Markdown"}
              >
                {showingMdPreview ? <Code className="!size-3.5" /> : <Eye className="!size-3.5" />}
              </Button>
            ) : (
              <Button size="icon-sm" onClick={() => void pickImage()} title="Insert image (or paste / drop one)">
                <ImagePlus className="!size-3.5" />
              </Button>
            )}
            {writingLogEnabled && (
              <Button
                size="icon-sm"
                onClick={() => set({ showHistory: true })}
                title={
                  fileLog.enabled
                    ? "Writing log active for this file — click to inspect or pause"
                    : fileLog.hasLog
                      ? "View writing log for this file (paused)"
                      : "Enable writing log for this file"
                }
                className="relative"
              >
                <History className="!size-3.5" />
                {fileLog.enabled && (
                  <span className="absolute right-1 top-1 h-1 w-1 rounded-full bg-foreground/80" />
                )}
              </Button>
            )}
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
        <div
          ref={host}
          onContextMenu={(e) => {
            if (!openPath || showingMdPreview) return
            e.preventDefault()
            void popupEditorMenu({
              hasSelection: editor.hasSelection(),
              isTex,
              hasSynctex,
              onSaveBlurb: () => editor.saveSelectionAsBlurb(),
              onWrap: (cmd) => editor.wrapSelection(cmd),
              onToggleComment: () => editor.toggleComment(),
              onFind: () => editor.find(),
              onSyncToPdf: () => void syncToPdf(),
            })
          }}
          className="absolute inset-0"
        />
        <BlurbOverlay />
        {showingMdPreview && openPath && <MarkdownView path={openPath} />}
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
