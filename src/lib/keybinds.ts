import { useEffect, useState } from "react"
import { isMac, storage } from "./utils"

export type KeybindGroup = "Paper" | "Editor" | "View" | "Git"

export const KEYBIND_DEFS = [
  { id: "save", label: "Save and compile", group: "Paper", defaultAccel: "CmdOrCtrl+S" },
  { id: "compile", label: "Compile paper", group: "Paper", defaultAccel: "CmdOrCtrl+Enter" },
  { id: "openPaper", label: "Open paper…", group: "Paper", defaultAccel: "CmdOrCtrl+O" },
  { id: "newPaper", label: "New paper…", group: "Paper", defaultAccel: "CmdOrCtrl+Shift+N" },
  { id: "newFile", label: "New file…", group: "Paper", defaultAccel: "CmdOrCtrl+N" },
  { id: "closePaper", label: "Close paper", group: "Paper", defaultAccel: "CmdOrCtrl+Shift+W" },
  { id: "exportPdf", label: "Export PDF…", group: "Paper", defaultAccel: "CmdOrCtrl+E" },

  { id: "find", label: "Find and replace", group: "Editor", defaultAccel: "CmdOrCtrl+F" },
  { id: "saveBlurb", label: "Save selection as blurb", group: "Editor", defaultAccel: "CmdOrCtrl+Shift+B" },
  { id: "insertImage", label: "Insert image…", group: "Editor", defaultAccel: "CmdOrCtrl+Shift+I" },
  { id: "syncToPdf", label: "Show cursor in PDF", group: "Editor", defaultAccel: "CmdOrCtrl+Shift+J" },

  { id: "toggleSidebar", label: "Toggle sidebar", group: "View", defaultAccel: "CmdOrCtrl+\\" },
  { id: "tabFiles", label: "Show files", group: "View", defaultAccel: "CmdOrCtrl+1" },
  { id: "tabOutline", label: "Show outline", group: "View", defaultAccel: "CmdOrCtrl+2" },
  { id: "tabGit", label: "Show git", group: "View", defaultAccel: "CmdOrCtrl+3" },
  { id: "tabBlurbs", label: "Show blurbs", group: "View", defaultAccel: "CmdOrCtrl+4" },
  { id: "problems", label: "Toggle problems", group: "View", defaultAccel: "CmdOrCtrl+Shift+M" },
  { id: "toggleTerminal", label: "Toggle agent terminal", group: "View", defaultAccel: "CmdOrCtrl+J" },
  { id: "settings", label: "Settings & shortcuts", group: "View", defaultAccel: "CmdOrCtrl+," },

  { id: "commit", label: "Commit changes", group: "Git", defaultAccel: "CmdOrCtrl+K" },
  { id: "headDiff", label: "Diff since last commit", group: "Git", defaultAccel: "CmdOrCtrl+Shift+D" },
] as const

export type KeybindId = (typeof KEYBIND_DEFS)[number]["id"]
export type KeybindMap = Record<KeybindId, string>

const STORAGE_KEY = "aporia:keybinds"

const DEFAULTS: KeybindMap = Object.fromEntries(KEYBIND_DEFS.map((d) => [d.id, d.defaultAccel])) as KeybindMap

let current: KeybindMap = { ...DEFAULTS, ...storage.get<Partial<KeybindMap>>(STORAGE_KEY, {}) }
const listeners = new Set<() => void>()

function emit() {
  for (const fn of listeners) fn()
}

export function getKeybinds(): KeybindMap {
  return current
}

export function getKeybind(id: KeybindId): string {
  return current[id]
}

export function setKeybind(id: KeybindId, accel: string) {
  current = { ...current, [id]: accel }
  persist()
}

export function resetKeybind(id: KeybindId) {
  current = { ...current, [id]: DEFAULTS[id] }
  persist()
}

export function resetAllKeybinds() {
  current = { ...DEFAULTS }
  storage.set(STORAGE_KEY, {})
  emit()
}

function persist() {
  const overrides: Partial<KeybindMap> = {}
  for (const d of KEYBIND_DEFS) {
    if (current[d.id] !== d.defaultAccel) overrides[d.id] = current[d.id]
  }
  storage.set(STORAGE_KEY, overrides)
  emit()
}

export function onKeybindsChange(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function useKeybinds(): KeybindMap {
  const [map, setMap] = useState(current)
  useEffect(() => onKeybindsChange(() => setMap(current)), [])
  return map
}

/** Formats a Tauri accelerator like `CmdOrCtrl+Shift+N` for display (`⇧⌘N` on macOS). */
export function formatAccelerator(accel: string): string {
  const parts = accel.split("+")
  const key = parts[parts.length - 1] ?? ""
  const mods = new Set(parts.slice(0, -1))
  const prettyKey =
    key === "Enter"
      ? "↵"
      : key === "Backspace"
        ? "⌫"
        : key === "Escape"
          ? "Esc"
          : key === "Space"
            ? "Space"
            : key.length === 1
              ? key.toUpperCase()
              : key

  if (isMac) {
    let out = ""
    if (mods.has("Control")) out += "⌃"
    if (mods.has("Alt")) out += "⌥"
    if (mods.has("Shift")) out += "⇧"
    if (mods.has("CmdOrCtrl") || mods.has("Command")) out += "⌘"
    return out + prettyKey
  }

  const list: string[] = []
  if (mods.has("CmdOrCtrl") || mods.has("Control")) list.push("Ctrl")
  if (mods.has("Alt")) list.push("Alt")
  if (mods.has("Shift")) list.push("Shift")
  list.push(prettyKey)
  return list.join("+")
}

const IGNORE_KEYS = new Set(["Meta", "Control", "Alt", "Shift", "CapsLock", "Tab"])

function normalizeKey(e: KeyboardEvent): string | null {
  if (IGNORE_KEYS.has(e.key)) return null
  if (e.key === "Enter") return "Enter"
  if (e.key === "Backspace") return "Backspace"
  if (e.key === " ") return "Space"
  if (/^F([1-9]|1[0-2])$/.test(e.key)) return e.key
  // Use e.code for shifted digits/letters so Cmd+Shift+1 doesn't become "!"
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3)
  if (/^Digit[0-9]$/.test(e.code)) return e.code.slice(5)
  const punct: Record<string, string> = {
    Backslash: "\\",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Semicolon: ";",
    Quote: "'",
    BracketLeft: "[",
    BracketRight: "]",
    Minus: "-",
    Equal: "=",
    Backquote: "`",
  }
  if (e.code in punct) return punct[e.code]
  if (e.key.length === 1) return e.key.toUpperCase()
  return null
}

/** Converts a KeyboardEvent into a Tauri accelerator string (requires Cmd/Ctrl/Control/Alt). */
export function eventToAccelerator(e: KeyboardEvent): string | null {
  const key = normalizeKey(e)
  if (!key) return null
  const primary = isMac ? e.metaKey : e.ctrlKey
  const macCtrl = isMac && e.ctrlKey
  if (!primary && !e.altKey && !macCtrl) return null
  const parts: string[] = []
  if (primary) parts.push("CmdOrCtrl")
  if (macCtrl) parts.push("Control")
  if (e.altKey) parts.push("Alt")
  if (e.shiftKey) parts.push("Shift")
  parts.push(key)
  return parts.join("+")
}

export function matchesAccelerator(e: KeyboardEvent, accel: string): boolean {
  const actual = eventToAccelerator(e)
  return actual !== null && actual.toLowerCase() === accel.toLowerCase()
}
