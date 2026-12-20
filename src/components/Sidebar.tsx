import { FilePlus, Files, FolderPlus, GitBranch, ListTree, PanelLeftOpen, type LucideIcon } from "lucide-react"
import { useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { FileTree } from "./FileTree"
import { GitPanel } from "./GitPanel"
import { Outline } from "./Outline"
import { cn, relative, storage } from "@/lib/utils"
import { set, useStore, type CreatingEntry, type SidebarTab } from "@/store"
import { createFile, createFolder, openFile } from "@/workspace"

const TABS: SidebarTab[] = ["files", "outline", "git"]

function NewEntryInput({ target, onDone }: { target: NonNullable<CreatingEntry>; onDone: () => void }) {
  const root = useStore((s) => s.root)!
  const baseDir = target.dir ?? root
  const prefix = baseDir === root ? "" : `${relative(root, baseDir)}/`
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const rel = name.trim().replace(/^\/+|\/+$/g, "")
    if (!rel) return onDone()
    try {
      if (target.kind === "folder") {
        await createFolder(`${baseDir}/${rel}`)
      } else {
        const finalName = rel.includes(".") ? rel : `${rel}.tex`
        await createFile(`${baseDir}/${finalName}`)
      }
      onDone()
    } catch (e) {
      setError(String(e))
    }
  }

  return (
    <div className="px-3 pb-2">
      {prefix && <p className="truncate pb-1 font-mono text-[10px] text-muted-foreground/70">{prefix}</p>}
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => !name && onDone()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void submit()
          if (e.key === "Escape") onDone()
        }}
        placeholder={target.kind === "folder" ? "sections" : "sections/intro.tex"}
        className="w-full rounded-md border bg-background px-2 py-1 text-sm placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring"
      />
      {error && <p className="pt-1 text-xs text-destructive">{error}</p>}
    </div>
  )
}

function PendingBanner() {
  const pending = useStore((s) => s.pending)
  const root = useStore((s) => s.root)!
  const paths = Object.keys(pending)
  if (paths.length === 0) return null
  return (
    <div className="mx-2 mb-2 rounded-lg border px-3 py-2">
      <p className="text-xs text-muted-foreground">
        {paths.length === 1 ? "1 file" : `${paths.length} files`} changed outside Aporia
      </p>
      {paths.map((p) => (
        <button
          key={p}
          onClick={() => void openFile(p)}
          className="block w-full truncate pt-1 text-left text-sm hover:underline"
        >
          {relative(root, p)}
        </button>
      ))}
    </div>
  )
}

export function Sidebar() {
  const tab = useStore((s) => s.sidebarTab)
  const changes = useStore((s) => s.git?.files.length ?? 0)
  const creating = useStore((s) => s.creating)
  const setCreating = (creating: CreatingEntry) => set({ creating })

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 px-2">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => set({ sidebarTab: t })}
            className={cn(
              "rounded-md px-2 py-1 text-xs transition-colors",
              tab === t ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t}
            {t === "git" && changes > 0 && <span className="ml-1 text-muted-foreground/70">{changes}</span>}
          </button>
        ))}
        {tab === "files" && (
          <div className="ml-auto flex items-center gap-0.5">
            <Button size="icon-sm" title="New file" onClick={() => setCreating({ kind: "file" })}>
              <FilePlus className="!size-3.5" />
            </Button>
            <Button size="icon-sm" title="New folder" onClick={() => setCreating({ kind: "folder" })}>
              <FolderPlus className="!size-3.5" />
            </Button>
          </div>
        )}
      </div>
      <PendingBanner />
      {tab === "files" && creating && (
        <NewEntryInput key={`${creating.kind}:${creating.dir ?? ""}`} target={creating} onDone={() => setCreating(null)} />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "files" && <FileTree />}
        {tab === "outline" && <Outline />}
        {tab === "git" && <GitPanel />}
      </div>
    </div>
  )
}

const RAIL_ICONS: Record<SidebarTab, LucideIcon> = { files: Files, outline: ListTree, git: GitBranch }

/** What stays visible when the sidebar is collapsed: one icon per tab. */
function SidebarRail() {
  const tab = useStore((s) => s.sidebarTab)
  const pending = useStore((s) => Object.keys(s.pending).length)
  const changes = useStore((s) => s.git?.files.length ?? 0)
  return (
    <div className="flex h-full w-full flex-col items-center gap-1 py-2">
      {TABS.map((t) => {
        const Icon = RAIL_ICONS[t]
        const badge = t === "git" && changes > 0 ? String(changes) : null
        return (
          <button
            key={t}
            title={t}
            onClick={() => set({ sidebarTab: t, sidebarOpen: true })}
            className={cn(
              "relative flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-accent hover:text-foreground",
              tab === t ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <Icon className="h-4 w-4" />
            {t === "files" && pending > 0 && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-warning" />}
            {badge && (
              <span className="absolute -right-0.5 -top-0.5 min-w-[14px] rounded-full bg-accent px-1 text-center text-[9px] leading-[14px] text-foreground">
                {badge}
              </span>
            )}
          </button>
        )
      })}
      <button
        title="Expand sidebar"
        onClick={() => set({ sidebarOpen: true })}
        className="mt-auto flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
      >
        <PanelLeftOpen className="h-4 w-4" />
      </button>
    </div>
  )
}

const RAIL = 44
const MIN_W = 180
const MAX_W = 440

/**
 * The left column. Collapsing slides it down to an icon rail instead of
 * hiding it, so the tabs and change badges stay in view.
 */
export function SidebarColumn() {
  const open = useStore((s) => s.sidebarOpen)
  const [width, setWidth] = useState(() => storage.get("aporia:sidebarWidth", 240))
  const [dragging, setDragging] = useState(false)
  const aside = useRef<HTMLElement>(null)

  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault()
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    setDragging(true)
    const left = aside.current!.getBoundingClientRect().left
    let latest = width
    const move = (ev: PointerEvent) => {
      latest = Math.min(MAX_W, Math.max(MIN_W, ev.clientX - left))
      setWidth(latest)
    }
    const up = () => {
      setDragging(false)
      storage.set("aporia:sidebarWidth", latest)
      el.removeEventListener("pointermove", move)
      el.removeEventListener("pointerup", up)
    }
    el.addEventListener("pointermove", move)
    el.addEventListener("pointerup", up)
  }

  return (
    <aside
      ref={aside}
      style={{ width: open ? width : RAIL }}
      className={cn("relative h-full shrink-0 overflow-hidden border-r", !dragging && "transition-[width] duration-200 ease-out")}
    >
      <div
        style={{ width }}
        className={cn(
          "absolute inset-y-0 left-0 transition-opacity duration-150",
          open ? "opacity-100 delay-75" : "pointer-events-none opacity-0",
        )}
        aria-hidden={!open}
      >
        <Sidebar />
      </div>
      <div
        style={{ width: RAIL }}
        className={cn(
          "absolute inset-y-0 left-0 transition-opacity duration-150",
          open ? "pointer-events-none opacity-0" : "opacity-100 delay-75",
        )}
        aria-hidden={open}
      >
        <SidebarRail />
      </div>
      {open && (
        <div
          onPointerDown={startDrag}
          className={cn(
            "absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize transition-colors hover:bg-muted-foreground/25",
            dragging && "bg-muted-foreground/40",
          )}
        />
      )}
    </aside>
  )
}
