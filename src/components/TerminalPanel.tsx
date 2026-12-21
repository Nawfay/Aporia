import "@xterm/xterm/css/xterm.css"
import { ChevronDown, PanelBottom, PanelLeft, PanelRight, Plus, TerminalSquare, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { cn, storage } from "@/lib/utils"
import { set, useStore, type TerminalDock } from "@/store"
import {
  closeTerm,
  getTermSnapshot,
  mountTerm,
  onTermChange,
  setActiveTerm,
  setTermTheme,
  spawnTerm,
} from "@/terminal/sessions"

const DOCK_OPTIONS: { value: TerminalDock; label: string; Icon: typeof PanelLeft }[] = [
  { value: "editor", label: "Dock under editor", Icon: PanelLeft },
  { value: "bottom", label: "Dock full width", Icon: PanelBottom },
  { value: "right", label: "Dock under PDF", Icon: PanelRight },
]

export function TerminalPanel() {
  const root = useStore((s) => s.root)!
  const open = useStore((s) => s.terminalOpen)
  const dock = useStore((s) => s.terminalDock)
  const dark = useStore((s) => s.dark)
  const [height, setHeight] = useState(() => storage.get("aporia:termHeight", 240))
  const [snap, setSnap] = useState(getTermSnapshot)
  const hostRef = useRef<HTMLDivElement>(null)
  const spawning = useRef(false)

  useEffect(() => onTermChange(() => setSnap(getTermSnapshot())), [])

  useEffect(() => {
    setTermTheme(dark)
  }, [dark])

  // Auto-spawn first tab when opened with none alive.
  useEffect(() => {
    if (!open || snap.tabs.length > 0 || spawning.current) return
    spawning.current = true
    void spawnTerm(root, dark).finally(() => {
      spawning.current = false
    })
  }, [open, snap.tabs.length, root, dark])

  // Close panel automatically if the last tab exited.
  useEffect(() => {
    if (open && snap.tabs.length === 0 && !spawning.current) {
      // handled by auto-spawn on open; only close when explicitly closed below
    }
  }, [open, snap.tabs.length])

  // Mount the active live xterm DOM node into this container (survives dock moves with zero restart!).
  useEffect(() => {
    if (!open || !snap.activeId || !hostRef.current) return
    return mountTerm(snap.activeId, hostRef.current)
  }, [open, snap.activeId, dock])

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const startY = e.clientY
    const startH = height
    const parentH = el.parentElement?.parentElement?.clientHeight ?? window.innerHeight - 60
    const maxH = Math.max(200, parentH - 80)
    let latest = startH
    const move = (ev: PointerEvent) => {
      latest = Math.min(maxH, Math.max(100, startH + (startY - ev.clientY)))
      setHeight(latest)
    }
    const up = () => {
      storage.set("aporia:termHeight", latest)
      el.removeEventListener("pointermove", move)
      el.removeEventListener("pointerup", up)
    }
    el.addEventListener("pointermove", move)
    el.addEventListener("pointerup", up)
  }

  const setDock = (next: TerminalDock) => {
    storage.set("aporia:termDock", next)
    set({ terminalDock: next })
  }

  const handleCloseTab = (id: string) => {
    const remaining = snap.tabs.length - 1
    closeTerm(id)
    if (remaining <= 0) set({ terminalOpen: false })
  }

  if (!open) return null

  return (
    <div style={{ height, maxHeight: "calc(100% - 80px)" }} className="relative flex shrink-0 flex-col border-t bg-background">
      <div
        onPointerDown={startResize}
        className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize"
        title="Drag to resize"
      />
      <div className="flex h-8 shrink-0 items-center gap-1 border-b px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {snap.tabs.map((t) => (
            <div
              key={t.id}
              onClick={() => setActiveTerm(t.id)}
              className={cn(
                "group flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
                t.id === snap.activeId ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <TerminalSquare className="h-3 w-3 shrink-0" />
              <span>{t.title}</span>
              <button
                title="Close terminal"
                onClick={(e) => {
                  e.stopPropagation()
                  handleCloseTab(t.id)
                }}
                className="ml-0.5 rounded text-muted-foreground/60 hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          <Button size="icon-sm" onClick={() => void spawnTerm(root, dark)} title="New terminal tab">
            <Plus className="!size-3.5" />
          </Button>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {DOCK_OPTIONS.map(({ value, label, Icon }) => (
            <Button key={value} size="icon-sm" active={dock === value} onClick={() => setDock(value)} title={label}>
              <Icon className="!size-3.5" />
            </Button>
          ))}
          <span className="mx-1 h-3.5 w-px bg-border" />
          <Button size="icon-sm" onClick={() => set({ terminalOpen: false })} title="Hide terminal (keeps sessions running)">
            <ChevronDown className="!size-3.5" />
          </Button>
        </div>
      </div>

      <div ref={hostRef} className="min-h-0 flex-1 px-2.5 py-1.5" />
    </div>
  )
}
