import "@xterm/xterm/css/xterm.css"
import {
  ChevronDown,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Play,
  Plus,
  TerminalSquare,
  X,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { getAgent, useAgents } from "@/lib/agents"
import { api, type DiscoveredSession } from "@/lib/api"
import { popupTermTabMenu } from "@/lib/contextMenu"
import { basename, cn, storage } from "@/lib/utils"
import { set, toast, useStore, type TerminalDock } from "@/store"
import {
  closeTerm,
  getTermSnapshot,
  linkTermSession,
  mountTerm,
  onTermChange,
  renameTerm,
  setActiveTerm,
  setTermTheme,
  spawnTerm,
  wakeTerm,
  type TermTab,
} from "@/terminal/sessions"

const DOCK_OPTIONS: { value: TerminalDock; label: string; Icon: typeof PanelLeft }[] = [
  { value: "editor", label: "Dock under editor", Icon: PanelLeft },
  { value: "bottom", label: "Dock full width", Icon: PanelBottom },
  { value: "right", label: "Dock under PDF", Icon: PanelRight },
]

function timeAgo(ts: number): string {
  if (!ts) return ""
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return "now"
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

function LinkSessionBar({
  tab,
  onDone,
}: {
  tab: TermTab
  onDone: () => void
}) {
  const agents = useAgents()
  const [agentId, setAgentId] = useState(tab.agentId ?? agents[0]?.id ?? "")
  const [sid, setSid] = useState(tab.sessionId ?? "")

  const save = () => {
    linkTermSession(tab.id, agentId || undefined, sid)
    toast(sid.trim() ? "linked session id" : "cleared session id")
    onDone()
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b bg-muted/25 px-2.5 py-1.5 text-xs">
      <span className="shrink-0 text-muted-foreground">Session:</span>
      <select
        value={agentId}
        onChange={(e) => setAgentId(e.target.value)}
        className="h-6 rounded border bg-background px-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
      >
        <option value="">Shell</option>
        {agents.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      <input
        autoFocus
        value={sid}
        onChange={(e) => setSid(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") save()
          if (e.key === "Escape") onDone()
        }}
        placeholder="session id (paste or leave blank)"
        className="h-6 min-w-0 flex-1 rounded border bg-background px-2 font-mono text-[11px] placeholder:font-sans placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring"
      />
      <Button size="sm" onClick={save} className="h-6 px-2 text-[11px]">
        Save
      </Button>
      <Button size="icon-sm" onClick={onDone} title="Cancel">
        <X className="!size-3" />
      </Button>
    </div>
  )
}

export function TerminalPanel() {
  const root = useStore((s) => s.root)!
  const open = useStore((s) => s.terminalOpen)
  const dock = useStore((s) => s.terminalDock)
  const dark = useStore((s) => s.dark)
  const agents = useAgents()

  const [height, setHeight] = useState(() => storage.get("aporia:termHeight", 240))
  const [snap, setSnap] = useState(getTermSnapshot)
  const [menuOpen, setMenuOpen] = useState(false)
  const [discovered, setDiscovered] = useState<DiscoveredSession[]>([])
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState("")
  const [linkingId, setLinkingId] = useState<string | null>(null)

  const hostRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const plusBtnRef = useRef<HTMLDivElement>(null)
  const spawning = useRef(false)

  useEffect(() => onTermChange(() => setSnap(getTermSnapshot())), [])

  useEffect(() => {
    setTermTheme(dark)
  }, [dark])

  // Auto-spawn a fresh shell tab only when opened with zero tabs (neither live nor sleeping).
  useEffect(() => {
    if (!open || snap.tabs.length > 0 || spawning.current) return
    spawning.current = true
    void spawnTerm(root, dark).finally(() => {
      spawning.current = false
    })
  }, [open, snap.tabs.length, root, dark])

  const activeTab = snap.tabs.find((t) => t.id === snap.activeId) ?? null
  const activeLive = activeTab?.live ?? false

  // Mount the active live xterm DOM node into this container (survives dock moves with zero restart!).
  useEffect(() => {
    if (!open || !snap.activeId || !activeLive || !hostRef.current) return
    return mountTerm(snap.activeId, hostRef.current)
  }, [open, snap.activeId, activeLive, dock])

  // Close launcher menu on outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (menuRef.current?.contains(target) || plusBtnRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false)
    }
    window.addEventListener("mousedown", onDown)
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("mousedown", onDown)
      window.removeEventListener("keydown", onKey)
    }
  }, [menuOpen])

  const refreshDiscovered = async () => {
    setLoadingSessions(true)
    try {
      setDiscovered(await api.discoverAgentSessions(root))
    } catch {
      setDiscovered([])
    } finally {
      setLoadingSessions(false)
    }
  }

  const toggleMenu = () => {
    const next = !menuOpen
    setMenuOpen(next)
    if (next) void refreshDiscovered()
  }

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
    if (linkingId === id) setLinkingId(null)
    if (remaining <= 0) set({ terminalOpen: false })
  }

  const startRename = (t: TermTab) => {
    setRenamingId(t.id)
    setRenameDraft(t.title)
  }

  const commitRename = () => {
    if (renamingId && renameDraft.trim()) renameTerm(renamingId, renameDraft)
    setRenamingId(null)
  }

  const launchAgent = (agentId?: string) => {
    setMenuOpen(false)
    void spawnTerm(root, dark, agentId ? { agentId } : undefined)
  }

  const resumeDiscovered = (s: DiscoveredSession) => {
    setMenuOpen(false)
    const profile = agents.find((a) => a.discover === s.agent) ?? agents.find((a) => a.id === s.agent)
    const title = s.title.length > 22 ? `${s.title.slice(0, 21)}…` : s.title
    void spawnTerm(root, dark, {
      agentId: profile?.id ?? s.agent,
      sessionId: s.sessionId,
      title,
      cwd: s.cwd,
      isResume: true,
    })
  }

  if (!open) return null

  const linkingTab = linkingId ? snap.tabs.find((t) => t.id === linkingId) ?? null : null
  const activeAgent = getAgent(activeTab?.agentId)

  return (
    <div style={{ height, maxHeight: "calc(100% - 80px)" }} className="relative flex shrink-0 flex-col border-t bg-background">
      <div
        onPointerDown={startResize}
        className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize"
        title="Drag to resize"
      />
      <div className="flex h-8 shrink-0 items-center gap-1 border-b px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {snap.tabs.map((t) => {
            const isActive = t.id === snap.activeId
            const isRenaming = renamingId === t.id
            const agent = getAgent(t.agentId)
            const tip = [
              t.title,
              agent ? agent.name : "Shell",
              t.sessionId ? `id: ${t.sessionId.slice(0, 8)}…` : null,
              !t.live ? "(sleeping — click to resume)" : null,
            ]
              .filter(Boolean)
              .join(" · ")
            return (
              <div
                key={t.id}
                title={tip}
                onClick={() => setActiveTerm(t.id)}
                onDoubleClick={(e) => {
                  e.stopPropagation()
                  startRename(t)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  void popupTermTabMenu({
                    sessionId: t.sessionId,
                    onRename: () => startRename(t),
                    onLinkSession: () => setLinkingId(t.id),
                    onClose: () => handleCloseTab(t.id),
                  })
                }}
                className={cn(
                  "group flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
                  isActive ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                  !t.live && "opacity-65",
                )}
              >
                <TerminalSquare className="h-3 w-3 shrink-0" />
                {isRenaming ? (
                  <input
                    autoFocus
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      e.stopPropagation()
                      if (e.key === "Enter") commitRename()
                      if (e.key === "Escape") setRenamingId(null)
                    }}
                    className="h-4 w-24 rounded border bg-background px-1 text-xs text-foreground focus:outline-none"
                  />
                ) : (
                  <span className="max-w-[140px] truncate">{t.title}</span>
                )}
                <button
                  title="Close tab"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleCloseTab(t.id)
                  }}
                  className="ml-0.5 rounded text-muted-foreground/60 hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )
          })}

          <div ref={plusBtnRef} className="shrink-0">
            <Button
              size="icon-sm"
              active={menuOpen}
              title="New terminal or resume agent session"
              onClick={toggleMenu}
            >
              <Plus className="!size-3.5" />
            </Button>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5 border-l pl-1">
          {DOCK_OPTIONS.map(({ value, label, Icon }) => (
            <Button
              key={value}
              size="icon-sm"
              active={dock === value}
              title={label}
              onClick={() => setDock(value)}
            >
              <Icon className="!size-3.5" />
            </Button>
          ))}
          <Button
            size="icon-sm"
            onClick={() => set({ terminalOpen: false })}
            title="Hide terminal (keeps sessions running)"
          >
            <ChevronDown className="!size-3.5" />
          </Button>
        </div>
      </div>

      {menuOpen && (
        <div
          ref={menuRef}
          className="absolute left-2 top-9 z-40 flex max-h-52 w-72 flex-col overflow-hidden rounded-lg border bg-background py-1 shadow-xl"
        >
          <div className="flex shrink-0 flex-wrap items-center gap-0.5 px-1.5 pb-1">
            <button
              type="button"
              onClick={() => launchAgent(undefined)}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <TerminalSquare className="h-3 w-3 shrink-0" />
              <span>Shell</span>
            </button>
            {agents.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => launchAgent(a.id)}
                className="rounded px-2 py-1 text-xs text-foreground/90 transition-colors hover:bg-accent"
              >
                {a.name.replace(" Code", "")}
              </button>
            ))}
          </div>

          <div className="border-t border-border/60" />

          <div className="min-h-0 flex-1 overflow-y-auto px-1 pt-1">
            {loadingSessions && discovered.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground/60">loading…</p>
            ) : discovered.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground/60">no past agent sessions</p>
            ) : (
              discovered.map((s) => {
                const fromParent = s.cwd && s.cwd !== root
                return (
                  <button
                    key={`${s.agent}:${s.sessionId}`}
                    type="button"
                    title={`${s.title}\n${s.cwd}`}
                    onClick={() => resumeDiscovered(s)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent"
                  >
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{s.agent}</span>
                    <span className="min-w-0 flex-1 truncate text-foreground/90">{s.title}</span>
                    {fromParent && (
                      <span className="shrink-0 font-mono text-[9.5px] text-muted-foreground/50">
                        ../{basename(s.cwd)}
                      </span>
                    )}
                    <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/50">
                      {timeAgo(s.updatedAt)}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}

      {linkingTab && <LinkSessionBar tab={linkingTab} onDone={() => setLinkingId(null)} />}

      {activeTab && !activeTab.live ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
          <p className="text-xs text-muted-foreground">
            {activeTab.title}
            {activeAgent && <span className="ml-1 text-muted-foreground/60">· {activeAgent.name}</span>}
          </p>
          <button
            type="button"
            onClick={() => void wakeTerm(activeTab.id, root, dark)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-foreground px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
          >
            <Play className="h-3 w-3 fill-current" />
            Resume
          </button>
        </div>
      ) : (
        <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden px-2 py-1.5" />
      )}
    </div>
  )
}
