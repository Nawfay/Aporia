import { useEffect, useState } from "react"
import { api } from "./api"
import { debounce, relative } from "./utils"

export type BlurbItem = {
  id: string
  text: string
  label?: string
  createdAt: number
}

export type BlurbStack = {
  id: string
  /** Relative path from project root (portable across machines via git). */
  file: string
  fromLine: number
  toLine: number
  items: BlurbItem[]
}

type BlurbsFile = {
  version: 1
  stacks: BlurbStack[]
}

const FILE_REL = ".aporia/blurbs.json"

let currentRoot: string | null = null
let stacks: BlurbStack[] = []
const listeners = new Set<() => void>()

function emit() {
  for (const fn of listeners) fn()
}

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

const persistSoon = debounce(() => {
  const root = currentRoot
  if (!root) return
  const payload: BlurbsFile = { version: 1, stacks }
  void api.writeText(`${root}/${FILE_REL}`, JSON.stringify(payload, null, 2) + "\n").catch(() => {})
}, 350)

export async function loadBlurbs(root: string) {
  currentRoot = root
  try {
    const raw = await api.readText(`${root}/${FILE_REL}`)
    const parsed = JSON.parse(raw) as Partial<BlurbsFile>
    stacks = Array.isArray(parsed.stacks)
      ? parsed.stacks.filter((s) => s && typeof s.id === "string" && typeof s.file === "string" && Array.isArray(s.items) && s.items.length > 0)
      : []
  } catch {
    stacks = []
  }
  emit()
}

export function clearBlurbs() {
  currentRoot = null
  stacks = []
  emit()
}

export function getBlurbStacks(): BlurbStack[] {
  return stacks
}

export function getFileBlurbs(root: string | null, absPath: string | null): BlurbStack[] {
  if (!root || !absPath) return []
  const rel = relative(root, absPath)
  if (!rel) return []
  return stacks.filter((s) => s.file === rel).sort((a, b) => a.fromLine - b.fromLine)
}

export function getBlurbStack(id: string | null): BlurbStack | null {
  if (!id) return null
  return stacks.find((s) => s.id === id) ?? null
}

export function onBlurbsChange(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function useAllBlurbs(): BlurbStack[] {
  const [list, setList] = useState<BlurbStack[]>(() => stacks)
  useEffect(() => {
    setList(stacks)
    return onBlurbsChange(() => setList(stacks))
  }, [])
  return list
}

export function useBlurbStack(id: string | null): BlurbStack | null {
  const [stack, setStack] = useState<BlurbStack | null>(() => getBlurbStack(id))
  useEffect(() => {
    setStack(getBlurbStack(id))
    return onBlurbsChange(() => setStack(getBlurbStack(id)))
  }, [id])
  return stack
}

/** All blurb stacks in the same file that start on the same line as `stack`. */
export function useSameLineBlurbs(stack: BlurbStack | null): BlurbStack[] {
  const read = () => {
    if (!stack) return []
    return stacks
      .filter((s) => s.file === stack.file && s.fromLine === stack.fromLine)
      .sort((a, b) => a.toLine - b.toLine)
  }
  const [list, setList] = useState<BlurbStack[]>(read)
  useEffect(() => {
    setList(read())
    return onBlurbsChange(() => setList(read()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stack?.id, stack?.file, stack?.fromLine])
  return list
}

/**
 * Adds a blurb for `[fromLine, toLine]` in `absPath`.
 * Stacks onto an existing blurb only when the line range matches exactly;
 * selecting a sub-range creates its own independent blurb stack.
 */
export function addBlurb(
  root: string,
  absPath: string,
  fromLine: number,
  toLine: number,
  text: string,
  label?: string,
): BlurbStack {
  const rel = relative(root, absPath)
  const start = Math.min(fromLine, toLine)
  const end = Math.max(fromLine, toLine)
  const existing = stacks.find((s) => s.file === rel && s.fromLine === start && s.toLine === end)

  const item: BlurbItem = {
    id: uid(),
    text,
    ...(label ? { label } : {}),
    createdAt: Date.now(),
  }

  if (existing) {
    // Avoid duplicating exact same text right on top of the stack.
    const dup = existing.items.find((it) => it.text === text)
    const nextItems = dup ? [dup, ...existing.items.filter((it) => it.id !== dup.id)] : [item, ...existing.items]
    const updated: BlurbStack = {
      ...existing,
      fromLine: Math.min(existing.fromLine, start),
      toLine: Math.max(existing.toLine, end),
      items: nextItems,
    }
    stacks = stacks.map((s) => (s.id === existing.id ? updated : s))
    persistSoon()
    emit()
    return updated
  }

  const created: BlurbStack = {
    id: uid(),
    file: rel,
    fromLine: start,
    toLine: end,
    items: [item],
  }
  stacks = [...stacks, created]
  persistSoon()
  emit()
  return created
}

/**
 * Records the replaced editor text as a new blurb on the same stack (non-destructive swap)
 * and adjusts `toLine` to match the incoming blurb's line count.
 */
export function recordSwap(stackId: string, currentText: string, incomingText: string) {
  const target = stacks.find((s) => s.id === stackId)
  if (!target) return
  const lineCount = Math.max(1, incomingText.split("\n").length)
  const nextToLine = target.fromLine + lineCount - 1
  const alreadySaved = target.items.some((it) => it.text === currentText)
  const nextItems =
    currentText.trim().length > 0 && !alreadySaved
      ? [{ id: uid(), text: currentText, createdAt: Date.now() }, ...target.items]
      : target.items

  stacks = stacks.map((s) => (s.id === stackId ? { ...s, toLine: nextToLine, items: nextItems } : s))
  persistSoon()
  emit()
}

export function updateBlurbLabel(stackId: string, itemId: string, label: string) {
  const clean = label.trim()
  stacks = stacks.map((s) =>
    s.id !== stackId
      ? s
      : {
          ...s,
          items: s.items.map((it) => (it.id === itemId ? { ...it, label: clean || undefined } : it)),
        },
  )
  persistSoon()
  emit()
}

export function addScratchBlurb(text: string, label?: string): BlurbStack {
  const item: BlurbItem = {
    id: uid(),
    text,
    ...(label?.trim() ? { label: label.trim() } : {}),
    createdAt: Date.now(),
  }
  const created: BlurbStack = {
    id: uid(),
    file: "",
    fromLine: 0,
    toLine: 0,
    items: [item],
  }
  stacks = [created, ...stacks]
  persistSoon()
  emit()
  return created
}

export function deleteBlurbStack(stackId: string) {
  stacks = stacks.filter((s) => s.id !== stackId)
  persistSoon()
  emit()
}

export function renameBlurbPaths(root: string, oldAbs: string, newAbs: string, isDir: boolean) {
  const oldRel = relative(root, oldAbs)
  const newRel = relative(root, newAbs)
  if (!oldRel || !newRel || oldRel === newRel) return
  const prefix = `${oldRel}/`
  let changed = false
  stacks = stacks.map((s) => {
    if (s.file === oldRel) {
      changed = true
      return { ...s, file: newRel }
    }
    if (isDir && s.file.startsWith(prefix)) {
      changed = true
      return { ...s, file: `${newRel}/${s.file.slice(prefix.length)}` }
    }
    return s
  })
  if (changed) {
    persistSoon()
    emit()
  }
}

export function removeBlurbPaths(root: string, abs: string, isDir: boolean) {
  const rel = relative(root, abs)
  if (!rel) return
  const prefix = `${rel}/`
  const before = stacks.length
  stacks = stacks.filter((s) => !(s.file === rel || (isDir && s.file.startsWith(prefix))))
  if (stacks.length !== before) {
    persistSoon()
    emit()
  }
}

export function deleteBlurbItem(stackId: string, itemId: string): boolean {
  let removedStack = false
  stacks = stacks.flatMap((s) => {
    if (s.id !== stackId) return [s]
    const remaining = s.items.filter((it) => it.id !== itemId)
    if (remaining.length === 0) {
      removedStack = true
      return []
    }
    return [{ ...s, items: remaining }]
  })
  persistSoon()
  emit()
  return removedStack
}

/** Updates stored line ranges after CodeMirror maps document edits. */
export function remapFileBlurbs(updates: { id: string; fromLine: number; toLine: number }[]) {
  if (updates.length === 0) return
  const byId = new Map(updates.map((u) => [u.id, u]))
  let changed = false
  stacks = stacks.map((s) => {
    const u = byId.get(s.id)
    if (!u || (u.fromLine === s.fromLine && u.toLine === s.toLine)) return s
    changed = true
    return { ...s, fromLine: u.fromLine, toLine: u.toLine }
  })
  if (changed) {
    persistSoon()
    emit()
  }
}
