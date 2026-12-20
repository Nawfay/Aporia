import { BookOpen, ChevronRight, File, FileText, Image, Star } from "lucide-react"
import { useMemo, useState } from "react"
import type { Entry } from "@/lib/api"
import { popupPathMenu } from "@/lib/contextMenu"
import { basename, cn, ext, isImage, isPdf, isPreviewable, isText } from "@/lib/utils"
import { openInRightPane, set, useStore } from "@/store"
import { openFile, setMainFile } from "@/workspace"

type Node = Entry & { children: Node[] }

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

function Row({ node, depth, collapsed, toggle }: { node: Node; depth: number; collapsed: Set<string>; toggle: (rel: string) => void }) {
  const openPath = useStore((s) => s.openFile)
  const previewPath = useStore((s) => s.previewFile)
  const main = useStore((s) => s.mainFile)
  const pending = useStore((s) => s.pending[node.path])
  const gitStatus = useStore((s) => s.git?.files.find((f) => f.path === node.path)?.status)
  const isOpen = collapsed.has(node.rel) === false
  const pad = { paddingLeft: 8 + depth * 12 }

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    void popupPathMenu({ path: node.path, rel: node.rel, isDir: node.isDir, isMain: node.path === main })
  }

  if (node.isDir) {
    return (
      <>
        <button
          onClick={() => toggle(node.rel)}
          onContextMenu={onContextMenu}
          style={pad}
          className="flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 transition-transform", isOpen && "rotate-90")} />
          <span className="truncate">{basename(node.path)}</span>
        </button>
        {isOpen && node.children.map((c) => <Row key={c.path} node={c} depth={depth + 1} collapsed={collapsed} toggle={toggle} />)}
      </>
    )
  }

  const text = isText(node.path)
  const preview = isPreviewable(node.path)
  const selectable = text || preview
  const isMain = node.path === main
  const active = node.path === (previewPath ?? openPath)
  const onOpen = (e: React.MouseEvent) => {
    if (!selectable) return
    if (e.altKey) {
      openInRightPane(node.path)
      return
    }
    if (text) void openFile(node.path)
    else if (preview) set({ previewFile: node.path, compare: null })
  }
  return (
    <div
      onClick={onOpen}
      onContextMenu={onContextMenu}
      style={{ paddingLeft: 8 + depth * 12 + 20 }}
      className={cn(
        "group flex h-7 items-center gap-1.5 rounded-md pr-2 text-sm",
        selectable ? "cursor-pointer hover:bg-accent" : "text-muted-foreground/60",
        active ? "bg-accent text-foreground" : selectable && "text-muted-foreground hover:text-foreground",
      )}
    >
      <FileIcon path={node.path} />
      <span className="min-w-0 flex-1 truncate">{basename(node.path)}</span>
      {pending && <span title="Changed outside Aporia — review" className="h-1.5 w-1.5 shrink-0 rounded-full bg-foreground" />}
      {ext(node.path) === "tex" && (
        <button
          title={isMain ? "Main file" : "Set as main file"}
          onClick={(e) => {
            e.stopPropagation()
            setMainFile(node.path)
          }}
          className={cn("shrink-0", isMain ? "text-foreground" : "invisible text-muted-foreground/60 hover:text-foreground group-hover:visible")}
        >
          <Star className={cn("h-3 w-3", isMain && "fill-current")} />
        </button>
      )}
      {gitStatus && (
        <span className="w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground/70">{STATUS_LABEL[gitStatus] ?? gitStatus}</span>
      )}
    </div>
  )
}

export function FileTree() {
  const root = useStore((s) => s.root)!
  const entries = useStore((s) => s.tree)
  const tree = useMemo(() => buildTree(entries), [entries])
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const toggle = (rel: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(rel)) next.delete(rel)
      else next.add(rel)
      return next
    })

  const onTreeContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    void popupPathMenu({ path: root, isDir: true })
  }

  return (
    <div onContextMenu={onTreeContextMenu} className="min-h-full px-2 py-1">
      {tree.length === 0 ? (
        <p className="px-2 py-1 text-xs text-muted-foreground/60">empty folder</p>
      ) : (
        tree.map((n) => <Row key={n.path} node={n} depth={0} collapsed={collapsed} toggle={toggle} />)
      )}
    </div>
  )
}
