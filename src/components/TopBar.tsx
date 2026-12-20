import { Loader2, PanelLeft, Play } from "lucide-react"
import logoHybrid from "@/assets/logo-hybrid.svg"
import { Button } from "@/components/ui/button"
import { closeProject, compile } from "@/workspace"
import { popupPathMenu } from "@/lib/contextMenu"
import { basename, cn, mod, relative } from "@/lib/utils"
import { set, useStore } from "@/store"

function CompileStatus() {
  const status = useStore((s) => s.compileStatus)
  const ms = useStore((s) => s.compileMs)
  const errors = useStore((s) => s.diagnostics.filter((d) => d.severity === "error").length)

  if (status === "running")
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" /> compiling
      </span>
    )
  if (status === "error")
    return (
      <button onClick={() => set({ showProblems: true })} className="text-xs text-destructive hover:underline">
        {errors === 1 ? "1 error" : errors > 1 ? `${errors} errors` : "failed"}
      </button>
    )
  if (status === "ok" && ms !== null)
    return <span className="text-xs text-muted-foreground/70">compiled in {(ms / 1000).toFixed(1)}s</span>
  return null
}

export function TopBar() {
  const root = useStore((s) => s.root)!
  const main = useStore((s) => s.mainFile)
  const sidebarOpen = useStore((s) => s.sidebarOpen)

  return (
    <header data-tauri-drag-region className="flex h-11 shrink-0 items-center gap-2 border-b pl-[78px] pr-2">
      <Button
        size="icon"
        onClick={() => set({ sidebarOpen: !sidebarOpen })}
        title={`${sidebarOpen ? "Hide" : "Show"} sidebar (${mod}\\)`}
        aria-label="Toggle sidebar"
        className={cn(!sidebarOpen && "text-foreground")}
      >
        <PanelLeft />
      </Button>
      <button
        onClick={closeProject}
        title={`Back to Aporia (⇧${mod}W)`}
        aria-label="Back to Aporia"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-opacity hover:opacity-80"
      >
        <img src={logoHybrid} alt="Aporia" draggable={false} className="h-[18px] w-[18px] select-none" />
      </button>
      <div
        data-tauri-drag-region
        onContextMenu={(e) => {
          e.preventDefault()
          void popupPathMenu({ path: root, isDir: true })
        }}
        className="flex min-w-0 items-baseline gap-2"
      >
        <h1 className="truncate text-sm font-medium">{basename(root)}</h1>
        {main && <span className="truncate text-xs text-muted-foreground/70">{relative(root, main)}</span>}
      </div>

      <div data-tauri-drag-region className="flex-1 self-stretch" />

      <CompileStatus />

      <Button size="icon" onClick={() => void compile()} title={`Compile (${mod}↵)`} aria-label="Compile">
        <Play />
      </Button>
    </header>
  )
}
