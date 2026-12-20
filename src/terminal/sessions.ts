import { FitAddon } from "@xterm/addon-fit"
import { Terminal } from "@xterm/xterm"
import { api } from "@/lib/api"

export type TermTab = { id: string; title: string }

type LiveSession = {
  id: string
  title: string
  term: Terminal
  fit: FitAddon
  el: HTMLDivElement
  dispose: () => void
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

const sessions = new Map<string, LiveSession>()
const listeners = new Set<() => void>()
let activeId: string | null = null
let currentRoot: string | null = null
let counter = 1
let wiredEvents = false

function emit() {
  for (const fn of listeners) fn()
}

function ensureEvents() {
  if (wiredEvents) return
  wiredEvents = true
  void api.onTermData((p) => {
    sessions.get(p.id)?.term.write(decodeBase64(p.data))
  })
  void api.onTermExit(({ id }) => {
    destroyLocal(id)
  })
}

function destroyLocal(id: string) {
  const s = sessions.get(id)
  if (!s) return
  sessions.delete(id)
  s.dispose()
  if (activeId === id) {
    const keys = [...sessions.keys()]
    activeId = keys[keys.length - 1] ?? null
  }
  emit()
}

export function getTermSnapshot(): { tabs: TermTab[]; activeId: string | null } {
  const tabs: TermTab[] = []
  for (const s of sessions.values()) tabs.push({ id: s.id, title: s.title })
  return { tabs, activeId }
}

export function onTermChange(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function setActiveTerm(id: string) {
  if (!sessions.has(id)) return
  activeId = id
  emit()
}

export function setTermTheme(dark: boolean) {
  const theme = themeFor(dark)
  for (const s of sessions.values()) s.term.options.theme = theme
}

export function syncTermRoot(root: string | null) {
  if (root === currentRoot) return
  currentRoot = root
  killAllTerms()
  counter = 1
}

export async function spawnTerm(cwd: string, dark: boolean): Promise<string> {
  ensureEvents()
  currentRoot = cwd
  const id = await api.termSpawn(cwd, 100, 18)
  const title = `agent ${counter++}`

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

  const onData = term.onData((data) => void api.termWrite(id, data))
  sessions.set(id, {
    id,
    title,
    term,
    fit,
    el,
    dispose: () => {
      onData.dispose()
      term.dispose()
      el.remove()
    },
  })
  activeId = id
  emit()
  return id
}

export function closeTerm(id: string) {
  void api.termKill(id)
  destroyLocal(id)
}

export function killAllTerms() {
  for (const id of [...sessions.keys()]) {
    void api.termKill(id)
    destroyLocal(id)
  }
}

export function mountTerm(id: string, host: HTMLElement): () => void {
  const s = sessions.get(id)
  if (!s) return () => {}
  host.replaceChildren(s.el)

  const doFit = () => {
    if (host.clientWidth < 40 || host.clientHeight < 20) return
    s.fit.fit()
    void api.termResize(id, s.term.cols, s.term.rows)
  }
  requestAnimationFrame(() => {
    doFit()
    s.term.focus()
  })

  const ro = new ResizeObserver(() => requestAnimationFrame(doFit))
  ro.observe(host)
  return () => {
    ro.disconnect()
  }
}
