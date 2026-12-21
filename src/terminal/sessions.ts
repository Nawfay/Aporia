import { FitAddon } from "@xterm/addon-fit"
import { Terminal } from "@xterm/xterm"
import { buildAgentCommand, getAgent } from "@/lib/agents"
import { api } from "@/lib/api"
import { storage } from "@/lib/utils"

export type TermTab = {
  id: string
  title: string
  agentId?: string
  sessionId?: string
  cwd?: string
  live: boolean
}

type SavedTab = {
  id: string
  title: string
  agentId?: string
  sessionId?: string
  cwd?: string
}

type LiveSession = {
  ptyId: string
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  dispose: () => void
}

type TabRecord = {
  id: string
  title: string
  agentId?: string
  sessionId?: string
  cwd?: string
  live: LiveSession | null
}

function themeFor(dark: boolean) {
  return dark
    ? {
        background: "#0a0a0a",
        foreground: "#fafafa",
        cursor: "#fafafa",
        cursorAccent: "#0a0a0a",
        selectionBackground: "rgba(255, 255, 255, 0.2)",
        black: "#171717",
        brightBlack: "#525252",
        red: "#f87171",
        brightRed: "#fca5a5",
        green: "#4ade80",
        brightGreen: "#86efac",
        yellow: "#facc15",
        brightYellow: "#fde047",
        blue: "#60a5fa",
        brightBlue: "#93c5fd",
        magenta: "#c084fc",
        brightMagenta: "#d8b4fe",
        cyan: "#2dd4bf",
        brightCyan: "#5eead4",
        white: "#e5e5e5",
        brightWhite: "#fafafa",
      }
    : {
        background: "#ffffff",
        foreground: "#0a0a0a",
        cursor: "#0a0a0a",
        cursorAccent: "#ffffff",
        selectionBackground: "rgba(0, 0, 0, 0.14)",
        black: "#0a0a0a",
        brightBlack: "#737373",
        red: "#dc2626",
        brightRed: "#ef4444",
        green: "#16a34a",
        brightGreen: "#22c55e",
        yellow: "#ca8a04",
        brightYellow: "#eab308",
        blue: "#2563eb",
        brightBlue: "#3b82f6",
        magenta: "#9333ea",
        brightMagenta: "#a855f7",
        cyan: "#0d9488",
        brightCyan: "#14b8a6",
        white: "#d4d4d4",
        brightWhite: "#fafafa",
      }
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const tabs = new Map<string, TabRecord>()
const ptyToTab = new Map<string, string>()
const listeners = new Set<() => void>()
let activeId: string | null = null
let currentRoot: string | null = null
let counter = 1
let wiredEvents = false

function storageKey(root: string) {
  return `aporia:termTabs:${root}`
}

function emit() {
  for (const fn of listeners) fn()
}

function persistTabs() {
  if (!currentRoot) return
  const saved: SavedTab[] = []
  for (const t of tabs.values()) {
    // Persist agent tabs (and any tab explicitly linked to a session ID) across restarts.
    if (t.agentId || t.sessionId) {
      saved.push({ id: t.id, title: t.title, agentId: t.agentId, sessionId: t.sessionId, cwd: t.cwd })
    }
  }
  storage.set(storageKey(currentRoot), saved)
}

function loadSavedTabs(root: string): SavedTab[] {
  const list = storage.get<SavedTab[]>(storageKey(root), [])
  if (!Array.isArray(list)) return []
  return list.filter((t) => t && typeof t.id === "string" && typeof t.title === "string")
}

function ensureEvents() {
  if (wiredEvents) return
  wiredEvents = true
  void api.onTermData((p) => {
    const tabId = ptyToTab.get(p.id)
    if (!tabId) return
    tabs.get(tabId)?.live?.term.write(decodeBase64(p.data))
  })
  void api.onTermExit(({ id: ptyId }) => {
    const tabId = ptyToTab.get(ptyId)
    if (!tabId) return
    ptyToTab.delete(ptyId)
    const rec = tabs.get(tabId)
    if (!rec) return
    rec.live?.dispose()
    rec.live = null
    // If it was a remembered agent tab, let it go back to sleeping; if plain shell, remove it.
    if (!rec.agentId && !rec.sessionId) {
      tabs.delete(tabId)
      if (activeId === tabId) {
        const keys = [...tabs.keys()]
        activeId = keys[keys.length - 1] ?? null
      }
    }
    emit()
  })
}

export function getTermSnapshot(): { tabs: TermTab[]; activeId: string | null; liveCount: number } {
  const list: TermTab[] = []
  let liveCount = 0
  for (const t of tabs.values()) {
    if (t.live) liveCount++
    list.push({
      id: t.id,
      title: t.title,
      agentId: t.agentId,
      sessionId: t.sessionId,
      cwd: t.cwd,
      live: t.live !== null,
    })
  }
  return { tabs: list, activeId, liveCount }
}

export function onTermChange(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function setActiveTerm(id: string) {
  if (!tabs.has(id)) return
  activeId = id
  emit()
}

export function setTermTheme(dark: boolean) {
  const theme = themeFor(dark)
  for (const t of tabs.values()) {
    if (t.live) t.live.term.options.theme = theme
  }
}

export function syncTermRoot(root: string | null) {
  if (root === currentRoot) return
  // Kill live PTYs from the previous project without deleting its saved tabs.
  for (const t of tabs.values()) {
    if (t.live) {
      void api.termKill(t.live.ptyId)
      ptyToTab.delete(t.live.ptyId)
      t.live.dispose()
    }
  }
  tabs.clear()
  activeId = null
  currentRoot = root
  counter = 1

  if (root) {
    const saved = loadSavedTabs(root)
    for (const s of saved) {
      tabs.set(s.id, { ...s, live: null })
    }
    if (saved.length > 0) activeId = saved[0].id
  }
  emit()
}

async function attachLivePty(rec: TabRecord, cwd: string, dark: boolean, initialCmd?: string) {
  ensureEvents()
  const ptyId = await api.termSpawn(cwd, 100, 18)
  const el = document.createElement("div")
  el.className = "h-full w-full"

  const term = new Terminal({
    fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
    fontSize: 12.5,
    lineHeight: 1.35,
    cursorBlink: true,
    scrollback: 5000,
    theme: themeFor(dark),
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(el)

  const onData = term.onData((data) => void api.termWrite(ptyId, data))
  rec.live = {
    ptyId,
    term,
    fit,
    el,
    dispose: () => {
      onData.dispose()
      term.dispose()
      el.remove()
    },
  }
  ptyToTab.set(ptyId, rec.id)
  emit()

  if (initialCmd) {
    // Brief pause so the login shell prompt initializes before sending the launch/resume command.
    setTimeout(() => {
      if (rec.live?.ptyId === ptyId) {
        void api.termWrite(ptyId, `${initialCmd}\r`)
      }
    }, 350)
  }
}

/** Auto-detects a newly created Codex/AGY/Claude session ID for a tab launched without a pre-assigned UUID. */
function captureSessionIdLater(tabId: string, cwd: string, discover: "claude" | "codex" | "agy", beforeIds: Set<string>) {
  const attempt = async (triesLeft: number) => {
    const rec = tabs.get(tabId)
    if (!rec || rec.sessionId || !rec.live) return
    try {
      const list = await api.discoverAgentSessions(cwd)
      const hit = list.find((s) => s.agent === discover && !beforeIds.has(s.sessionId))
      if (hit) {
        rec.sessionId = hit.sessionId
        persistTabs()
        emit()
        return
      }
    } catch {}
    if (triesLeft > 1) {
      setTimeout(() => void attempt(triesLeft - 1), 4000)
    }
  }
  setTimeout(() => void attempt(8), 4000)
}

export async function spawnTerm(
  projectRoot: string,
  dark: boolean,
  opts?: { agentId?: string; sessionId?: string; title?: string; cwd?: string; isResume?: boolean },
): Promise<string> {
  currentRoot = projectRoot
  const runCwd = opts?.cwd || projectRoot
  const agent = getAgent(opts?.agentId)

  // If resuming a session already in our tab bar, just activate & wake it instead of duplicating.
  if (opts?.sessionId) {
    for (const existing of tabs.values()) {
      if (existing.sessionId === opts.sessionId && existing.agentId === opts.agentId) {
        activeId = existing.id
        if (!existing.live) {
          await wakeTerm(existing.id, projectRoot, dark)
        } else {
          emit()
        }
        return existing.id
      }
    }
  }

  let sessionId = opts?.sessionId
  const isResume = Boolean(opts?.isResume && sessionId)

  // Pre-generate UUID for agents that accept one up front (like Claude Code's `--session-id {id}`).
  if (!isResume && !sessionId && agent?.newWithIdCommand && typeof crypto !== "undefined" && crypto.randomUUID) {
    sessionId = crypto.randomUUID()
  }

  let beforeIds: Set<string> | null = null
  if (!isResume && !sessionId && agent && agent.discover !== "none") {
    try {
      const cur = await api.discoverAgentSessions(projectRoot)
      beforeIds = new Set(cur.filter((s) => s.agent === agent.discover).map((s) => s.sessionId))
    } catch {
      beforeIds = new Set()
    }
  }

  const tabId = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const defaultTitle = agent ? agent.name.toLowerCase() : `shell ${counter++}`
  const rec: TabRecord = {
    id: tabId,
    title: opts?.title?.trim() || defaultTitle,
    agentId: agent?.id,
    sessionId,
    cwd: runCwd !== projectRoot ? runCwd : undefined,
    live: null,
  }
  tabs.set(tabId, rec)
  activeId = tabId
  persistTabs()

  const cmd = agent ? buildAgentCommand(agent, { sessionId, isResume }) : undefined
  await attachLivePty(rec, runCwd, dark, cmd)

  if (beforeIds && agent && agent.discover !== "none") {
    captureSessionIdLater(tabId, projectRoot, agent.discover, beforeIds)
  }
  return tabId
}

export async function wakeTerm(tabId: string, projectRoot: string, dark: boolean) {
  const rec = tabs.get(tabId)
  if (!rec) return
  activeId = tabId
  if (rec.live) {
    emit()
    return
  }
  const agent = getAgent(rec.agentId)
  const cmd = agent ? buildAgentCommand(agent, { sessionId: rec.sessionId, isResume: true }) : undefined
  await attachLivePty(rec, rec.cwd || projectRoot, dark, cmd)
}

export function renameTerm(tabId: string, title: string) {
  const rec = tabs.get(tabId)
  const clean = title.trim()
  if (!rec || !clean) return
  rec.title = clean
  persistTabs()
  emit()
}

export function linkTermSession(tabId: string, agentId: string | undefined, sessionId: string | undefined) {
  const rec = tabs.get(tabId)
  if (!rec) return
  rec.agentId = agentId || undefined
  rec.sessionId = sessionId?.trim() || undefined
  persistTabs()
  emit()
}

export function closeTerm(tabId: string) {
  const rec = tabs.get(tabId)
  if (!rec) return
  if (rec.live) {
    void api.termKill(rec.live.ptyId)
    ptyToTab.delete(rec.live.ptyId)
    rec.live.dispose()
  }
  tabs.delete(tabId)
  if (activeId === tabId) {
    const keys = [...tabs.keys()]
    activeId = keys[keys.length - 1] ?? null
  }
  persistTabs()
  emit()
}

/** Kills all running PTY processes (keeps remembered agent tabs sleeping so you can resume them later). */
export function killAllTerms() {
  for (const rec of [...tabs.values()]) {
    if (rec.live) {
      void api.termKill(rec.live.ptyId)
      ptyToTab.delete(rec.live.ptyId)
      rec.live.dispose()
      rec.live = null
    }
    if (!rec.agentId && !rec.sessionId) {
      tabs.delete(rec.id)
    }
  }
  if (activeId && !tabs.has(activeId)) {
    const keys = [...tabs.keys()]
    activeId = keys[keys.length - 1] ?? null
  }
  emit()
}

export function mountTerm(tabId: string, host: HTMLElement): () => void {
  const rec = tabs.get(tabId)
  if (!rec?.live) return () => {}
  const live = rec.live
  host.replaceChildren(live.el)

  const doFit = () => {
    if (host.clientWidth < 40 || host.clientHeight < 20) return
    live.fit.fit()
    void api.termResize(live.ptyId, live.term.cols, live.term.rows)
  }
  requestAnimationFrame(() => {
    doFit()
    live.term.focus()
  })

  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  const ro = new ResizeObserver(() => {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => requestAnimationFrame(doFit), 80)
  })
  ro.observe(host)
  return () => {
    clearTimeout(resizeTimer)
    ro.disconnect()
  }
}
