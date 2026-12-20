import { diff } from "@codemirror/merge"
import { useEffect, useState } from "react"
import { api, type HistoryConfig, type HistoryData, type HistoryOp } from "./api"
import { relative } from "./utils"
import { get } from "@/store"

export type OpSource = "base" | "t" | "d" | "p" | "e" | "b" | "g" | "u" | "o"

let currentRoot: string | null = null
let enabled = new Set<string>()
let logged = new Set<string>()
const listeners = new Set<() => void>()

type Buffer = {
  rel: string
  ops: HistoryOp[]
  lastTs: number
  baseline: string | null
  timer: ReturnType<typeof setTimeout> | null
}

const buffers = new Map<string, Buffer>()

function emit() {
  for (const fn of listeners) fn()
}

function applyConfig(cfg: HistoryConfig) {
  enabled = new Set(cfg.enabled)
  logged = new Set(cfg.logged)
  emit()
}

export async function loadHistoryConfig(root: string) {
  await flushAllHistory()
  currentRoot = root
  try {
    applyConfig(await api.historyConfig(root))
  } catch {
    enabled = new Set()
    logged = new Set()
    emit()
  }
}

export async function clearHistorySession() {
  await flushAllHistory()
  currentRoot = null
  enabled = new Set()
  logged = new Set()
  emit()
}

export function onHistoryConfigChange(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export function isFileHistoryEnabled(absPath: string | null): boolean {
  if (!currentRoot || !absPath || !get().writingLogEnabled) return false
  return enabled.has(relative(currentRoot, absPath))
}

export function hasFileHistoryLog(absPath: string | null): boolean {
  if (!currentRoot || !absPath) return false
  return logged.has(relative(currentRoot, absPath))
}

export function useFileHistoryStatus(absPath: string | null): { enabled: boolean; hasLog: boolean } {
  const read = () => ({
    enabled: currentRoot && absPath ? enabled.has(relative(currentRoot, absPath)) : false,
    hasLog: currentRoot && absPath ? logged.has(relative(currentRoot, absPath)) : false,
  })
  const [st, setSt] = useState(read)
  useEffect(() => {
    setSt(read())
    return onHistoryConfigChange(() => setSt(read()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [absPath])
  return st
}

export async function setFileHistoryEnabled(absPath: string, next: boolean, baselineText: string) {
  if (!currentRoot) return
  const rel = relative(currentRoot, absPath)
  const hadLog = logged.has(rel)
  if (!next) await flushFileHistory(absPath)
  const now = Date.now()
  const cfg = await api.historySetEnabled(currentRoot, rel, next, baselineText, now)
  applyConfig(cfg)

  // If resuming an existing log and the file changed while paused, record the gap diff honestly.
  if (next && hadLog) {
    try {
      const data = await api.historyRead(currentRoot, rel)
      const prevText = analyzeHistory(data).finalText
      if (prevText !== baselineText) {
        const changes = diff(prevText, baselineText)
        let delta = 0
        const ops: HistoryOp[] = []
        for (const c of changes) {
          const insert = baselineText.slice(c.fromB, c.toB)
          const adjFrom = c.fromA + delta
          const adjTo = c.toA + delta
          ops.push([0, "g", adjFrom, adjTo, insert])
          delta += insert.length - (c.toA - c.fromA)
        }
        if (ops.length > 0) {
          await api.historyAppend(currentRoot, rel, Date.now(), ops, null)
        }
      }
    } catch {}
  }
}

export async function clearFileHistory(absPath: string) {
  if (!currentRoot) return
  const rel = relative(currentRoot, absPath)
  const buf = buffers.get(rel)
  if (buf?.timer) clearTimeout(buf.timer)
  buffers.delete(rel)
  const cfg = await api.historyClear(currentRoot, rel)
  applyConfig(cfg)
}

export function queueHistoryOps(
  absPath: string,
  changes: { src: Exclude<OpSource, "base">; from: number; to: number; insert: string }[],
  baselineIfMissing: string,
) {
  if (!currentRoot || !get().writingLogEnabled || changes.length === 0) return
  const rel = relative(currentRoot, absPath)
  if (!enabled.has(rel)) return

  const now = Date.now()
  let buf = buffers.get(rel)
  if (!buf) {
    buf = { rel, ops: [], lastTs: now, baseline: baselineIfMissing, timer: null }
    buffers.set(rel, buf)
  }

  for (const ch of changes) {
    const dt = Math.max(0, Math.min(600_000, now - buf.lastTs))
    buf.lastTs = now
    buf.ops.push([dt, ch.src, ch.from, ch.to, ch.insert])
  }

  if (buf.ops.length >= 250) {
    void flushBuffer(rel)
  } else if (!buf.timer) {
    buf.timer = setTimeout(() => void flushBuffer(rel), 4000)
  }
}

async function flushBuffer(rel: string) {
  const root = currentRoot
  const buf = buffers.get(rel)
  if (!root || !buf) return
  if (buf.timer) {
    clearTimeout(buf.timer)
    buf.timer = null
  }
  if (buf.ops.length === 0) return
  const ops = buf.ops
  const baseline = buf.baseline
  buf.ops = []
  buf.baseline = null
  try {
    await api.historyAppend(root, rel, Date.now(), ops, baseline)
    if (!logged.has(rel)) {
      logged.add(rel)
      emit()
    }
  } catch {
    // Re-queue on transient error
    buf.ops = [...ops, ...buf.ops]
  }
}

export async function flushFileHistory(absPath: string) {
  if (!currentRoot) return
  await flushBuffer(relative(currentRoot, absPath))
}

export async function flushAllHistory() {
  await Promise.all([...buffers.keys()].map((rel) => flushBuffer(rel)))
}

// ---------- replay & provenance analysis ----------

export type ProvenanceSpan = { src: OpSource; text: string }

export type FlatOp = {
  ts: number
  src: OpSource
  from: number
  to: number
  insert: string
}

export type HistoryAnalysis = {
  verified: boolean
  sizeBytes: number
  baseText: string
  baseTs: number
  endTs: number
  finalText: string
  spans: ProvenanceSpan[]
  flatOps: FlatOp[]
  stats: {
    totalChars: number
    typedChars: number
    pastedChars: number
    externalChars: number
    blurbChars: number
    gapChars: number
    baseChars: number
    otherChars: number
    keystrokes: number
    deletions: number
    pastes: number
    externalEdits: number
    pauses: number
    activeMs: number
  }
  events: { ts: number; kind: "pause" | "resume" }[]
}

const MAX_IDLE_GAP_MS = 15_000

function normalizeSrc(s: string): OpSource {
  if (s === "t" || s === "d" || s === "p" || s === "e" || s === "b" || s === "g" || s === "u") return s
  return "o"
}

/** Replays the hash-chained op log to build character-level provenance and replay ops. */
export function analyzeHistory(data: HistoryData): HistoryAnalysis {
  let baseText = ""
  let baseTs = 0
  let endTs = 0
  const flatOps: FlatOp[] = []
  const events: { ts: number; kind: "pause" | "resume" }[] = []

  let keystrokes = 0
  let deletions = 0
  let pastes = 0
  let externalEdits = 0
  let pauses = 0
  let activeMs = 0

  for (const rec of data.records) {
    if (rec.t === "base") {
      baseText = rec.text
      baseTs = rec.ts
      endTs = rec.ts
    } else if (rec.t === "event") {
      events.push({ ts: rec.ts, kind: rec.kind })
      if (rec.kind === "pause") pauses += 1
      endTs = Math.max(endTs, rec.ts)
    } else if (rec.t === "chunk") {
      let t = rec.ts
      // Reconstruct approximate op timestamps ending at chunk.ts
      const totalDt = rec.ops.reduce((sum, op) => sum + (Number(op[0]) || 0), 0)
      t = Math.max(endTs, rec.ts - totalDt)
      for (const raw of rec.ops) {
        const dt = Math.max(0, Number(raw[0]) || 0)
        const src = normalizeSrc(String(raw[1] ?? "o"))
        const from = Math.max(0, Number(raw[2]) || 0)
        const to = Math.max(from, Number(raw[3]) || 0)
        const insert = String(raw[4] ?? "")
        t += dt
        if (dt > 0) activeMs += Math.min(dt, MAX_IDLE_GAP_MS)
        if (src === "t") keystrokes += Math.max(1, insert.length)
        else if (src === "d") deletions += 1
        else if (src === "p") pastes += 1
        else if (src === "e") externalEdits += 1
        flatOps.push({ ts: t, src, from, to, insert })
      }
      endTs = Math.max(endTs, rec.ts)
    }
  }

  // Track in UTF-16 code units to match CodeMirror positions cleanly.
  let text = baseText
  const tagBuf: OpSource[] = new Array<OpSource>(text.length).fill("base")

  for (const op of flatOps) {
    const from = Math.max(0, Math.min(op.from, text.length))
    const to = Math.max(from, Math.min(op.to, text.length))
    text = text.slice(0, from) + op.insert + text.slice(to)
    const insertedTag: OpSource = op.src === "d" ? "t" : op.src
    const added = new Array<OpSource>(op.insert.length).fill(insertedTag)
    tagBuf.splice(from, to - from, ...added)
  }

  const spans: ProvenanceSpan[] = []
  let typedChars = 0
  let pastedChars = 0
  let externalChars = 0
  let blurbChars = 0
  let gapChars = 0
  let baseChars = 0
  let otherChars = 0

  for (let i = 0; i < text.length; ) {
    const src = tagBuf[i] ?? "o"
    let j = i + 1
    while (j < text.length && tagBuf[j] === src) j++
    const len = j - i
    spans.push({ src, text: text.slice(i, j) })
    if (src === "t") typedChars += len
    else if (src === "p") pastedChars += len
    else if (src === "e") externalChars += len
    else if (src === "b") blurbChars += len
    else if (src === "g") gapChars += len
    else if (src === "base") baseChars += len
    else otherChars += len
    i = j
  }

  return {
    verified: data.verified,
    sizeBytes: data.sizeBytes,
    baseText,
    baseTs,
    endTs,
    finalText: text,
    spans,
    flatOps,
    events,
    stats: {
      totalChars: text.length,
      typedChars,
      pastedChars,
      externalChars,
      blurbChars,
      gapChars,
      baseChars,
      otherChars,
      keystrokes,
      deletions,
      pastes,
      externalEdits,
      pauses,
      activeMs,
    },
  }
}

/** Reconstructs document text after applying the first `count` ops. */
export function replayAt(baseText: string, flatOps: FlatOp[], count: number): string {
  let text = baseText
  const limit = Math.max(0, Math.min(count, flatOps.length))
  for (let i = 0; i < limit; i++) {
    const op = flatOps[i]
    const from = Math.max(0, Math.min(op.from, text.length))
    const to = Math.max(from, Math.min(op.to, text.length))
    text = text.slice(0, from) + op.insert + text.slice(to)
  }
  return text
}
