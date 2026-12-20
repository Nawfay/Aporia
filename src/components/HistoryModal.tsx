import { ask, save as saveDialog } from "@tauri-apps/plugin-dialog"
import { Download, Pause, Play, RotateCcw, ShieldAlert, ShieldCheck, Trash2, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { editor } from "@/editor/controller"
import { api } from "@/lib/api"
import {
  analyzeHistory,
  clearFileHistory,
  flushFileHistory,
  replayAt,
  setFileHistoryEnabled,
  useFileHistoryStatus,
  type HistoryAnalysis,
  type OpSource,
} from "@/lib/history"
import { cn, relative } from "@/lib/utils"
import { set, toast, useStore } from "@/store"

function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

function formatBytes(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / (1024 * 1024)).toFixed(2)} MB`
}

function spanClass(src: OpSource): string {
  switch (src) {
    case "t":
      return "bg-added/15 text-foreground"
    case "p":
      return "bg-warning/20 text-foreground"
    case "e":
      return "bg-purple-500/20 text-foreground"
    case "b":
      return "bg-sky-500/15 text-foreground"
    case "g":
      return "bg-muted-foreground/25 text-foreground underline decoration-dotted decoration-muted-foreground/60"
    default:
      return "text-muted-foreground"
  }
}

const SPEEDS = [1, 5, 20, 50] as const

export function HistoryModal() {
  const open = useStore((s) => s.showHistory)
  const root = useStore((s) => s.root)
  const openPath = useStore((s) => s.openFile)
  const { enabled, hasLog } = useFileHistoryStatus(openPath)

  const [tab, setTab] = useState<"provenance" | "replay">("provenance")
  const [analysis, setAnalysis] = useState<HistoryAnalysis | null>(null)
  const [loading, setLoading] = useState(false)
  const [step, setStep] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(5)
  const playRef = useRef<number | null>(null)

  const rel = root && openPath ? relative(root, openPath) : ""

  const reload = async () => {
    if (!root || !openPath || !rel) return
    setLoading(true)
    try {
      await flushFileHistory(openPath)
      const data = await api.historyRead(root, rel)
      const analyzed = analyzeHistory(data)
      setAnalysis(analyzed)
      setStep(analyzed.flatOps.length)
    } catch {
      setAnalysis(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!open) {
      setPlaying(false)
      return
    }
    void reload()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        set({ showHistory: false })
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openPath])

  // Time-lapse playback loop (advances ops scaled by speed, capping long idle gaps).
  useEffect(() => {
    if (!playing || !analysis || analysis.flatOps.length === 0) return
    const total = analysis.flatOps.length
    let cur = step >= total ? 0 : step
    if (cur === 0 && step >= total) setStep(0)

    const tick = () => {
      if (cur >= total) {
        setPlaying(false)
        return
      }
      const opsPerTick = Math.max(1, Math.round(speed * 0.8))
      cur = Math.min(total, cur + opsPerTick)
      setStep(cur)
      if (cur < total) {
        const delay = speed === 1 ? 45 : speed === 5 ? 28 : 16
        playRef.current = window.setTimeout(tick, delay)
      } else {
        setPlaying(false)
      }
    }
    playRef.current = window.setTimeout(tick, 30)
    return () => {
      if (playRef.current !== null) clearTimeout(playRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed, analysis])

  const replayText = useMemo(() => {
    if (!analysis || tab !== "replay") return ""
    return replayAt(analysis.baseText, analysis.flatOps, step)
  }, [analysis, tab, step])

  if (!open || !root || !openPath) return null

  const toggleRecording = async () => {
    const baseline = editor.liveText(openPath) ?? ""
    try {
      await setFileHistoryEnabled(openPath, !enabled, baseline)
      toast(!enabled ? `writing log enabled for ${rel}` : `writing log paused for ${rel}`)
      await reload()
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""))
    }
  }

  const handleExport = async () => {
    const dest = await saveDialog({
      title: "Export writing log",
      defaultPath: `${rel.replace(/[^\w.-]+/g, "_")}.aporia-log.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    })
    if (!dest) return
    try {
      await flushFileHistory(openPath)
      await api.historyExport(root, rel, dest, Date.now())
      toast("exported writing log")
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""))
    }
  }

  const handleClear = async () => {
    const ok = await ask(`Delete the writing log for "${rel}"? This cannot be undone.`, {
      title: "Wipe Writing Log",
      kind: "warning",
      okLabel: "Wipe",
      cancelLabel: "Cancel",
    })
    if (!ok) return
    await clearFileHistory(openPath)
    setAnalysis(null)
    setStep(0)
    setPlaying(false)
    toast("wiped writing log")
  }

  const stats = analysis?.stats
  const denom = Math.max(1, (stats?.totalChars ?? 0) - (stats?.baseChars ?? 0))
  const hasNewEdits = (stats?.totalChars ?? 0) - (stats?.baseChars ?? 0) > 0
  const typedPct = hasNewEdits ? Math.round(((stats?.typedChars ?? 0) / denom) * 100) : 0
  const pastedPct = hasNewEdits ? Math.round(((stats?.pastedChars ?? 0) / denom) * 100) : 0
  const extPct = hasNewEdits ? Math.round(((stats?.externalChars ?? 0) / denom) * 100) : 0
  const blurbPct = hasNewEdits ? Math.round(((stats?.blurbChars ?? 0) / denom) * 100) : 0
  const gapPct = hasNewEdits ? Math.round(((stats?.gapChars ?? 0) / denom) * 100) : 0
  const pauseTooltip =
    analysis && analysis.events.length > 0
      ? analysis.events
          .map((ev) => `${ev.kind} at ${new Date(ev.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`)
          .join("\n")
      : undefined

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onMouseDown={() => set({ showHistory: false })}
    >
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[84vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border bg-background shadow-2xl"
      >
        <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b px-4">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="shrink-0 text-sm font-medium">Writing Log</h2>
            <span className="truncate font-mono text-xs text-muted-foreground">{rel}</span>
            {analysis && analysis.flatOps.length > 0 && (
              <span
                title={analysis.verified ? "SHA-256 hash chain intact" : "Hash chain verification failed"}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px]",
                  analysis.verified
                    ? "border-border bg-muted/40 text-muted-foreground"
                    : "border-destructive/40 bg-destructive/10 text-destructive",
                )}
              >
                {analysis.verified ? <ShieldCheck className="h-3 w-3" /> : <ShieldAlert className="h-3 w-3" />}
                {analysis.verified ? "verified" : "altered"}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <span>{enabled ? "Recording" : "Paused"}</span>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                onClick={() => void toggleRecording()}
                className={cn(
                  "relative h-5 w-9 shrink-0 rounded-full border transition-colors",
                  enabled ? "border-foreground bg-foreground" : "border-border bg-muted",
                )}
              >
                <span
                  className={cn(
                    "block h-3.5 w-3.5 rounded-full transition-transform",
                    enabled ? "translate-x-[18px] bg-background" : "translate-x-[2px] bg-muted-foreground/70",
                  )}
                />
              </button>
            </label>
            <Button size="icon-sm" onClick={() => set({ showHistory: false })} title="Close (Esc)">
              <X className="!size-3.5" />
            </Button>
          </div>
        </div>

        {!hasLog && !enabled ? (
          <div className="flex flex-col items-center justify-center px-8 py-14 text-center">
            <p className="text-sm font-medium text-foreground">Writing log is off for this file</p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted-foreground">
              Opt in to record an append-only, SHA-256 hash-chained log of typing, pastes, blurb swaps, and external agent
              edits locally in <span className="font-mono">.aporia/logs/</span> (excluded from git).
            </p>
            <button
              type="button"
              onClick={() => void toggleRecording()}
              className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-md border bg-foreground px-3.5 text-xs font-medium text-background transition-opacity hover:opacity-90"
            >
              Enable logging for {rel}
            </button>
          </div>
        ) : loading ? (
          <div className="py-16 text-center text-xs text-muted-foreground">loading log…</div>
        ) : !analysis || analysis.flatOps.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-8 py-14 text-center">
            <p className="text-sm text-foreground">No edits recorded yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Changes to <span className="font-mono">{rel}</span> will appear here as you write.
            </p>
          </div>
        ) : (
          <>
            <div className="shrink-0 space-y-2.5 border-b bg-muted/20 px-4 py-3">
              {hasNewEdits && (
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
                  {typedPct > 0 && <div style={{ width: `${typedPct}%` }} className="bg-added/80" title={`Typed ${typedPct}%`} />}
                  {pastedPct > 0 && <div style={{ width: `${pastedPct}%` }} className="bg-warning/85" title={`Pasted ${pastedPct}%`} />}
                  {extPct > 0 && <div style={{ width: `${extPct}%` }} className="bg-purple-500/80" title={`External / Agent ${extPct}%`} />}
                  {blurbPct > 0 && <div style={{ width: `${blurbPct}%` }} className="bg-sky-500/80" title={`Blurb ${blurbPct}%`} />}
                  {gapPct > 0 && <div style={{ width: `${gapPct}%` }} className="bg-muted-foreground/60" title={`While paused ${gapPct}%`} />}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-added/80" />
                  Typed {typedPct}%
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-warning/85" />
                  Pasted {pastedPct}% ({stats?.pastes ?? 0})
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-purple-500/80" />
                  External / Agent {extPct}% ({stats?.externalEdits ?? 0})
                </span>
                {(stats?.blurbChars ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-sky-500/80" />
                    Blurb {blurbPct}%
                  </span>
                )}
                {(stats?.gapChars ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-muted-foreground/60" />
                    While paused {gapPct}%
                  </span>
                )}
                {(stats?.pauses ?? 0) > 0 && (
                  <span title={pauseTooltip} className="cursor-help text-muted-foreground/80 underline decoration-dotted">
                    paused {stats?.pauses}×
                  </span>
                )}
                <span className="ml-auto tabular-nums text-muted-foreground/75">
                  {(stats?.keystrokes ?? 0).toLocaleString()} keys · {(stats?.deletions ?? 0).toLocaleString()} dels ·{" "}
                  {formatDuration(stats?.activeMs ?? 0)} · {formatBytes(analysis.sizeBytes)}
                </span>
              </div>

              <div className="flex items-center justify-between pt-0.5">
                <div className="inline-flex rounded-md border p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false)
                      setTab("provenance")
                    }}
                    className={cn(
                      "rounded px-2.5 py-0.5 transition-colors",
                      tab === "provenance" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Provenance
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab("replay")}
                    className={cn(
                      "rounded px-2.5 py-0.5 transition-colors",
                      tab === "replay" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Replay ({analysis.flatOps.length.toLocaleString()} ops)
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <Button size="sm" onClick={() => void handleExport()} className="h-7 gap-1 px-2 text-xs">
                    <Download className="!size-3" />
                    Export
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void handleClear()}
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="!size-3" />
                    Wipe
                  </Button>
                </div>
              </div>
            </div>

            {tab === "replay" && (
              <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2 text-xs">
                <Button
                  size="icon-sm"
                  onClick={() => setPlaying((p) => !p)}
                  title={playing ? "Pause" : "Play time-lapse"}
                >
                  {playing ? <Pause className="!size-3.5" /> : <Play className="!size-3.5" />}
                </Button>
                <Button
                  size="icon-sm"
                  onClick={() => {
                    setPlaying(false)
                    setStep(0)
                  }}
                  title="Restart"
                >
                  <RotateCcw className="!size-3.5" />
                </Button>
                <input
                  type="range"
                  min={0}
                  max={analysis.flatOps.length}
                  value={step}
                  onChange={(e) => {
                    setPlaying(false)
                    setStep(Number(e.target.value))
                  }}
                  className="h-1 flex-1 accent-foreground"
                />
                <span className="w-24 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                  {step} / {analysis.flatOps.length}
                </span>
                <div className="flex rounded border p-0.5 font-mono text-[10.5px]">
                  {SPEEDS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => setSpeed(sp)}
                      className={cn(
                        "rounded px-1.5 py-0.5 transition-colors",
                        speed === sp ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {sp}×
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {tab === "provenance" ? (
                <pre className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed select-text">
                  {analysis.spans.map((s, i) => (
                    <span key={i} className={spanClass(s.src)}>
                      {s.text}
                    </span>
                  ))}
                </pre>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-relaxed text-foreground/90 select-text">
                  {replayText}
                </pre>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
