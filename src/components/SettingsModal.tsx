import { RotateCcw, X } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { editor } from "@/editor/controller"
import {
  KEYBIND_DEFS,
  eventToAccelerator,
  formatAccelerator,
  resetAllKeybinds,
  resetKeybind,
  setKeybind,
  useKeybinds,
  type KeybindGroup,
  type KeybindId,
} from "@/lib/keybinds"
import { cn, storage } from "@/lib/utils"
import { set, setTheme, useStore, type TerminalDock } from "@/store"

const GROUPS: KeybindGroup[] = ["Paper", "Editor", "View", "Git"]

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <p className="text-sm text-foreground">{label}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full border transition-colors",
          checked ? "border-foreground bg-foreground" : "border-border bg-muted",
        )}
      >
        <span
          className={cn(
            "block h-3.5 w-3.5 rounded-full transition-transform",
            checked ? "translate-x-[18px] bg-background" : "translate-x-[2px] bg-muted-foreground/70",
          )}
        />
      </button>
    </div>
  )
}

export function SettingsModal() {
  const open = useStore((s) => s.showSettings)
  const autoAccept = useStore((s) => s.autoAcceptExternal)
  const collapseCompare = useStore((s) => s.collapseSidebarOnCompare)
  const writingLogEnabled = useStore((s) => s.writingLogEnabled)
  const mdPreviewDefault = useStore((s) => s.mdPreviewDefault)
  const autoCompile = useStore((s) => s.autoCompile)
  const pdfInvert = useStore((s) => s.pdfInvert)
  const dark = useStore((s) => s.dark)
  const terminalDock = useStore((s) => s.terminalDock)
  const keybinds = useKeybinds()
  const [recording, setRecording] = useState<KeybindId | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)

  const close = () => {
    setRecording(null)
    setConflict(null)
    set({ showSettings: false })
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (recording) {
        e.preventDefault()
        e.stopPropagation()
        if (e.key === "Escape") {
          setRecording(null)
          setConflict(null)
          return
        }
        const accel = eventToAccelerator(e)
        if (!accel) return
        const dupe = KEYBIND_DEFS.find((d) => d.id !== recording && keybinds[d.id].toLowerCase() === accel.toLowerCase())
        if (dupe) {
          setConflict(`${formatAccelerator(accel)} is already used by "${dupe.label}"`)
          return
        }
        setKeybind(recording, accel)
        setRecording(null)
        setConflict(null)
        return
      }
      if (e.key === "Escape") {
        e.preventDefault()
        close()
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [open, recording, keybinds])

  if (!open) return null

  const hasCustomKeybinds = KEYBIND_DEFS.some((d) => keybinds[d.id] !== d.defaultAccel)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]" onMouseDown={close}>
      <div
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border bg-background shadow-2xl"
      >
        <div className="flex h-11 shrink-0 items-center justify-between border-b px-4">
          <h2 className="text-sm font-medium">Settings &amp; Shortcuts</h2>
          <Button size="icon-sm" onClick={close} title="Close (Esc)">
            <X className="!size-3.5" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
          <section>
            <p className="pb-1 text-[11px] uppercase tracking-wider text-muted-foreground/70">Preferences</p>
            <div className="divide-y divide-border/60">
              <ToggleRow
                label="Auto-accept external edits"
                description="Load changes made by AI CLIs or other editors without manual diff review."
                checked={autoAccept}
                onChange={(next) => {
                  storage.set("aporia:autoAccept", next)
                  set({ autoAcceptExternal: next })
                  if (next) editor.acceptAllExternal()
                }}
              />
              <ToggleRow
                label="Collapse sidebar when comparing"
                description="Hide the sidebar automatically when inspecting git commits."
                checked={collapseCompare}
                onChange={(next) => {
                  storage.set("aporia:collapseCompare", next)
                  set({ collapseSidebarOnCompare: next })
                }}
              />
              <ToggleRow
                label="Writing activity log"
                description="Allow per-file opt-in logging of typing, pastes, and external edits for replay and authorship proof."
                checked={writingLogEnabled}
                onChange={(next) => {
                  storage.set("aporia:writingLog", next)
                  set({ writingLogEnabled: next })
                }}
              />
              <ToggleRow
                label="Render Markdown by default"
                description="Open .md files in rendered preview; switch to raw edit mode anytime."
                checked={mdPreviewDefault}
                onChange={(next) => {
                  storage.set("aporia:mdPreview", next)
                  set({ mdPreviewDefault: next })
                }}
              />
              <ToggleRow
                label="Compile automatically"
                description="Recompile the PDF after edits settle."
                checked={autoCompile}
                onChange={(next) => {
                  storage.set("aporia:autocompile", next)
                  set({ autoCompile: next })
                }}
              />
              <ToggleRow
                label="Dark mode"
                description="Switch between dark and light appearance."
                checked={dark}
                onChange={(next) => setTheme(next)}
              />
              <ToggleRow
                label="Dark PDF pages"
                description="Invert PDF page brightness for low-light reading."
                checked={pdfInvert}
                onChange={(next) => {
                  storage.set("aporia:pdfInvert", next)
                  set({ pdfInvert: next })
                }}
              />
              <div className="flex items-center justify-between gap-4 py-2">
                <div className="min-w-0">
                  <p className="text-sm text-foreground">Agent terminal position</p>
                  <p className="text-xs text-muted-foreground">Where the built-in CLI terminal docks when opened.</p>
                </div>
                <div className="flex shrink-0 rounded-md border p-0.5 text-xs">
                  {(
                    [
                      { value: "editor", label: "Editor" },
                      { value: "bottom", label: "Full" },
                      { value: "right", label: "PDF" },
                    ] as { value: TerminalDock; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        storage.set("aporia:termDock", opt.value)
                        set({ terminalDock: opt.value })
                      }}
                      className={cn(
                        "rounded px-2 py-0.5 transition-colors",
                        terminalDock === opt.value
                          ? "bg-accent text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section>
            <div className="flex items-center justify-between pb-2">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground/70">Keyboard Shortcuts</p>
              {hasCustomKeybinds && (
                <button
                  type="button"
                  onClick={() => {
                    resetAllKeybinds()
                    setConflict(null)
                  }}
                  className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset all
                </button>
              )}
            </div>
            <p className="pb-3 text-xs text-muted-foreground">
              Click any shortcut to rebind it (include a modifier like ⌘, Ctrl, or Alt).
            </p>
            {conflict && <p className="pb-2 text-xs text-destructive">{conflict}</p>}

            <div className="space-y-4">
              {GROUPS.map((group) => (
                <div key={group}>
                  <p className="pb-1 text-[11px] font-medium text-muted-foreground/70">{group}</p>
                  <div className="divide-y divide-border/50 rounded-lg border">
                    {KEYBIND_DEFS.filter((d) => d.group === group).map((def) => {
                      const accel = keybinds[def.id]
                      const isRec = recording === def.id
                      const modified = accel !== def.defaultAccel
                      return (
                        <div key={def.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                          <span className="truncate text-foreground/90">{def.label}</span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {modified && !isRec && (
                              <button
                                type="button"
                                title={`Reset to ${formatAccelerator(def.defaultAccel)}`}
                                onClick={() => {
                                  resetKeybind(def.id)
                                  setConflict(null)
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-border/70 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                                <span>reset</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setConflict(null)
                                setRecording(isRec ? null : def.id)
                              }}
                              className={cn(
                                "min-w-[64px] rounded-md border px-2 py-0.5 text-center font-mono text-[11px] transition-colors",
                                isRec
                                  ? "border-foreground bg-foreground text-background"
                                  : modified
                                    ? "border-foreground/30 bg-muted/60 text-foreground hover:border-foreground/50"
                                    : "bg-muted/40 text-muted-foreground hover:border-muted-foreground/50 hover:text-foreground",
                              )}
                            >
                              {isRec ? "press keys…" : formatAccelerator(accel)}
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
