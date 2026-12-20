import { BookOpen, ChevronRight, File, FileText, Folder, Image, Star } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import type { Entry } from "@/lib/api"
import { popupPathMenu } from "@/lib/contextMenu"
import { basename, cn, dirname, ext, isImage, isPdf, isPreviewable, isText } from "@/lib/utils"
import { openInRightPane, set, toast, useStore } from "@/store"
import { moveEntry, openFile, renameEntry, setMainFile } from "@/workspace"

type Node = Entry & { children: Node[] }
type DragItem = { path: string; isDir: boolean }
type ActiveDrag = DragItem & { x: number; y: number }

function buildTree(entries: Entry[]): Node[] {
  const roots: Node[] = []
  const byRel = new Map<string, Node>()
  for (const e of entries) {
    const node: Node = { ...e, children: [] }
    byRel.set(e.rel, node)
    const parent = e.rel.includes("/") ? byRel.get(e.rel.slice(0, e.rel.lastIndexOf("/"))) : undefined
    ;(parent ? parent.children : roots).push(node)
  }
  return roots
}

function FileIcon({ path }: { path: string }) {
  const e = ext(path)
  const cls = "h-3.5 w-3.5 shrink-0"
  if (e === "tex" || isPdf(path)) return <FileText className={cls} />
  if (e === "bib") return <BookOpen className={cls} />
  if (isImage(path)) return <Image className={cls} />
  return <File className={cls} />
}

const STATUS_LABEL: Record<string, string> = { M: "M", A: "A", D: "D", "?": "U", R: "R" }

function canDropInto(drag: DragItem | null, destDir: string): boolean {
  if (!drag) return false
  if (dirname(drag.path) === destDir) return false
  if (drag.path === destDir) return false
  if (drag.isDir && destDir.startsWith(drag.path + "/")) return false
  return true
}

function InlineRename({ node, onDone }: { node: Node; onDone: () => void }) {
  const initial = basename(node.path)
  const [draft, setDraft] = useState(initial)
  const inputRef = useRef<HTMLInputElement>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    const dot = !node.isDir ? initial.lastIndexOf(".") : -1
    el.setSelectionRange(0, dot > 0 ? dot : initial.length)
  }, [initial, node.isDir])

  const commit = async () => {
    if (doneRef.current) return
    doneRef.current = true
    const next = draft.trim()
    onDone()
    if (!next || next === initial) return
    try {
      await renameEntry(node.path, next, node.isDir)
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""))
    }
  }

  return (
    <input
      ref={inputRef}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === "Enter") {
          e.preventDefault()
          void commit()
        } else if (e.key === "Escape") {
          e.preventDefault()
          doneRef.current = true
          onDone()
        }
      }}
      className="h-5 min-w-0 flex-1 rounded border bg-background px-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
    />
  )
}

function Row({
  node,
  depth,
  collapsed,
  toggle,
  drag,
  dropDir,
  suppressClickRef,
  onStartDrag,
}: {
  node: Node
  depth: number
  collapsed: Set<string>
  toggle: (rel: string) => void
  drag: ActiveDrag | null
  dropDir: string | null
  suppressClickRef: React.MutableRefObject<boolean>
  onStartDrag: (e: React.PointerEvent, item: DragItem) => void
}) {
  const openPath = useStore((s) => s.openFile)
  const previewPath = useStore((s) => s.previewFile)
  const main = useStore((s) => s.mainFile)
  const pending = useStore((s) => s.pending[node.path])
  const renamingPath = useStore((s) => s.renamingPath)
  const gitStatus = useStore((s) => s.git?.files.find((f) => f.path === node.path)?.status)
  const isOpen = collapsed.has(node.rel) === false
  const isRenaming = renamingPath === node.path
  const isDraggingThis = drag?.path === node.path
  const pad = { paddingLeft: 8 + depth * 12 }

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    void popupPathMenu({ path: node.path, rel: node.rel, isDir: node.isDir, isMain: node.path === main })
  }

  if (node.isDir) {
    const isDropTarget = drag !== null && dropDir === node.path
    return (
      <>
        <div
          data-drop-dir={node.path}
          data-drop-rel={node.rel}
          onPointerDown={(e) => !isRenaming && onStartDrag(e, { path: node.path, isDir: true })}
          onClick={() => {
            if (suppressClickRef.current || isRenaming) return
            toggle(node.rel)
          }}
          onContextMenu={onContextMenu}
          style={pad}
          className={cn(
            "flex h-7 w-full cursor-pointer select-none items-center gap-1.5 rounded-md pr-2 text-left text-sm text-muted-foreground hover:bg-accent hover:text-foreground",
            isDraggingThis && "opacity-40",
            isDropTarget && "bg-accent text-foreground ring-1 ring-foreground/35",
          )}
        >
          <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 transition-transform", isOpen && "rotate-90")} />
          {isRenaming ? (
            <InlineRename node={node} onDone={() => set({ renamingPath: null })} />
          ) : (
            <span className="truncate">{basename(node.path)}</span>
          )}
        </div>
        {isOpen &&
          node.children.map((c) => (
            <Row
              key={c.path}
              node={c}
              depth={depth + 1}
              collapsed={collapsed}
              toggle={toggle}
              drag={drag}
              dropDir={dropDir}
              suppressClickRef={suppressClickRef}
              onStartDrag={onStartDrag}
            />
          ))}
      </>
    )
  }

  const text = isText(node.path)
  const preview = isPreviewable(node.path)
  const selectable = text || preview
  const isMain = node.path === main
  const active = node.path === (previewPath ?? openPath)
  const parentDir = dirname(node.path)

  const onOpen = (e: React.MouseEvent) => {
    if (suppressClickRef.current || isRenaming || !selectable) return
    if (e.altKey) {
      openInRightPane(node.path)
      return
    }
    if (text) void openFile(node.path)
    else if (preview) set({ previewFile: node.path, compare: null })
  }
  return (
    <div
      data-drop-dir={parentDir}
      onPointerDown={(e) => !isRenaming && onStartDrag(e, { path: node.path, isDir: false })}
      onClick={onOpen}
      onContextMenu={onContextMenu}
      style={{ paddingLeft: 8 + depth * 12 + 20 }}
      className={cn(
        "group flex h-7 select-none items-center gap-1.5 rounded-md pr-2 text-sm",
        selectable ? "cursor-pointer hover:bg-accent" : "text-muted-foreground/60",
        active ? "bg-accent text-foreground" : selectable && "text-muted-foreground hover:text-foreground",
        isDraggingThis && "opacity-40",
      )}
    >
      <FileIcon path={node.path} />
      {isRenaming ? (
        <InlineRename node={node} onDone={() => set({ renamingPath: null })} />
      ) : (
        <span className="min-w-0 flex-1 truncate">{basename(node.path)}</span>
      )}
      {!isRenaming && pending && (
        <span title="Changed outside Aporia — review" className="h-1.5 w-1.5 shrink-0 rounded-full bg-foreground" />
      )}
      {!isRenaming && ext(node.path) === "tex" && (
        <button
          title={isMain ? "Main file" : "Set as main file"}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            setMainFile(node.path)
          }}
          className={cn(
            "shrink-0",
            isMain ? "text-foreground" : "invisible text-muted-foreground/60 hover:text-foreground group-hover:visible",
          )}
        >
          <Star className={cn("h-3 w-3", isMain && "fill-current")} />
        </button>
      )}
      {!isRenaming && gitStatus && (
        <span className="w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground/70">
          {STATUS_LABEL[gitStatus] ?? gitStatus}
        </span>
      )}
    </div>
  )
}

export function FileTree() {
  const root = useStore((s) => s.root)!
  const entries = useStore((s) => s.tree)
  const tree = useMemo(() => buildTree(entries), [entries])
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [drag, setDrag] = useState<ActiveDrag | null>(null)
  const [dropDir, setDropDir] = useState<string | null>(null)
  const suppressClickRef = useRef(false)
  const expandTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const toggle = (rel: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(rel)) next.delete(rel)
      else next.add(rel)
      return next
    })

  const expandFolder = (rel: string) => {
    setCollapsed((prev) => {
      if (!prev.has(rel)) return prev
      const next = new Set(prev)
      next.delete(rel)
      return next
    })
  }

  // Pointer-based drag & drop (works reliably inside Tauri WKWebView where HTML5 draggable is intercepted).
  const startDrag = (e: React.PointerEvent, item: DragItem) => {
    if (e.button !== 0) return
    const startX = e.clientX
    const startY = e.clientY
    let dragging = false
    let currentDrop: string | null = null
    let currentDropRel: string | null = null

    const findTarget = (x: number, y: number): { dir: string | null; rel: string | null } => {
      const els = document.elementsFromPoint(x, y)
      for (const el of els) {
        const target = (el as HTMLElement).closest?.("[data-drop-dir]") as HTMLElement | null
        if (!target) continue
        const dir = target.dataset.dropDir ?? null
        const rel = target.dataset.dropRel ?? null
        if (dir && canDropInto(item, dir)) return { dir, rel }
        if (dir) return { dir: null, rel: null }
      }
      return { dir: null, rel: null }
    }

    const cleanup = () => {
      clearTimeout(expandTimer.current)
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onCancel)
      window.removeEventListener("keydown", onKey)
      document.body.style.userSelect = ""
      setDrag(null)
      setDropDir(null)
    }

    const onCancel = () => {
      cleanup()
      setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
    }

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onCancel()
    }

    const onMove = (ev: PointerEvent) => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return
        dragging = true
        suppressClickRef.current = true
        document.body.style.userSelect = "none"
      }
      setDrag({ ...item, x: ev.clientX, y: ev.clientY })
      const hit = findTarget(ev.clientX, ev.clientY)
      if (hit.dir !== currentDrop) {
        currentDrop = hit.dir
        currentDropRel = hit.rel
        setDropDir(hit.dir)
        clearTimeout(expandTimer.current)
        if (hit.rel) {
          const relToOpen = hit.rel
          expandTimer.current = setTimeout(() => expandFolder(relToOpen), 450)
        }
      }
    }

    const onUp = () => {
      const destDir = currentDrop
      const relToOpen = currentDropRel
      const wasDragging = dragging
      cleanup()
      if (wasDragging) {
        setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
      if (wasDragging && destDir && canDropInto(item, destDir)) {
        if (relToOpen) expandFolder(relToOpen)
        const dest = `${destDir}/${basename(item.path)}`
        void moveEntry(item.path, dest, item.isDir).catch((err) => toast(String(err).replace(/^Error: /, "")))
      }
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onCancel)
    window.addEventListener("keydown", onKey)
  }

  const onTreeContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    void popupPathMenu({ path: root, isDir: true })
  }

  return (
    <div
      data-drop-dir={root}
      onContextMenu={onTreeContextMenu}
      className={cn(
        "min-h-full px-2 py-1 transition-colors",
        drag && dropDir === root && "bg-accent/35 ring-1 ring-inset ring-foreground/25",
      )}
    >
      {tree.length === 0 ? (
        <p className="px-2 py-1 text-xs text-muted-foreground/60">empty folder</p>
      ) : (
        tree.map((n) => (
          <Row
            key={n.path}
            node={n}
            depth={0}
            collapsed={collapsed}
            toggle={toggle}
            drag={drag}
            dropDir={dropDir}
            suppressClickRef={suppressClickRef}
            onStartDrag={startDrag}
          />
        ))
      )}

      {drag && (
        <div
          style={{ left: drag.x + 12, top: drag.y + 10 }}
          className="pointer-events-none fixed z-50 flex items-center gap-1.5 rounded-md border bg-background/95 px-2 py-1 text-xs text-foreground shadow-lg"
        >
          {drag.isDir ? <Folder className="h-3.5 w-3.5 text-muted-foreground" /> : <FileIcon path={drag.path} />}
          <span>{basename(drag.path)}</span>
        </div>
      )}
    </div>
  )
}
