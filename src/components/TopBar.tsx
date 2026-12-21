import { Loader2, PanelLeft, Play, Settings, TerminalSquare } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import logoHybrid from "@/assets/logo-hybrid.svg"
import { Button } from "@/components/ui/button"
import { closeProject, compile, renameProject } from "@/workspace"
import { popupPathMenu, popupTerminalMenu } from "@/lib/contextMenu"
import { formatAccelerator, useKeybinds } from "@/lib/keybinds"
import { basename, cn, relative } from "@/lib/utils"
import { get, set, toast, useStore } from "@/store"
import { getTermSnapshot, killAllTerms, onTermChange, spawnTerm } from "@/terminal/sessions"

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

function ProjectTitle({ root }: { root: string }) {
  const renaming = useStore((s) => s.renamingProject)
  const [draft, setDraft] = useState(() => basename(root))
  const inputRef = useRef<HTMLInputElement>(null)
  const saving = useRef(false)

  useEffect(() => {
    if (!renaming) return
    setDraft(basename(root))
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }, [renaming, root])

  const cancel = () => set({ renamingProject: false })

  const commit = async () => {
    if (saving.current) return
    const next = draft.trim()
    if (!next || next === basename(root)) return cancel()
    saving.current = true
    try {
      await renameProject(root, next)
      set({ renamingProject: false })
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""))
      set({ renamingProject: false })
    } finally {
      saving.current = false
    }
  }

  if (renaming) {
    return (
      <input
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            void commit()
          } else if (e.key === "Escape") {
            e.preventDefault()
            cancel()
          }
        }}
        className="h-6 w-44 rounded-md border bg-background px-1.5 text-sm font-medium focus:outline-none focus:ring-1 focus:ring-ring"
      />
    )
  }

  return (
    <h1
      onDoubleClick={() => set({ renamingProject: true })}
      title="Double-click to rename paper"
      className="cursor-text truncate text-sm font-medium"
    >
      {basename(root)}
    </h1>
  )
}

export function TopBar() {
  const root = useStore((s) => s.root)!
  const main = useStore((s) => s.mainFile)
  const sidebarOpen = useStore((s) => s.sidebarOpen)
  const terminalOpen = useStore((s) => s.terminalOpen)
  const dark = useStore((s) => s.dark)
  const keybinds = useKeybinds()
  const [termCount, setTermCount] = useState(() => getTermSnapshot().liveCount)

  useEffect(() => onTermChange(() => setTermCount(getTermSnapshot().liveCount)), [])

  return (
    <header data-tauri-drag-region className="flex h-11 shrink-0 items-center gap-2 border-b pl-[78px] pr-2">
      <Button
        size="icon"
        onClick={() => set({ sidebarOpen: !sidebarOpen })}
        title={`${sidebarOpen ? "Hide" : "Show"} sidebar (${formatAccelerator(keybinds.toggleSidebar)})`}
        aria-label="Toggle sidebar"
        className={cn(!sidebarOpen && "text-foreground")}
      >
        <PanelLeft />
      </Button>
      <button
        onClick={closeProject}
        title={`Back to Aporia (${formatAccelerator(keybinds.closePaper)})`}
        aria-label="Back to Aporia"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-opacity hover:opacity-80"
      >
        <img
          src={logoHybrid}
          alt="Aporia"
          draggable={false}
          className={cn("h-[18px] w-[18px] select-none", !dark && "invert")}
        />
      </button>
      <div
        data-tauri-drag-region
        onContextMenu={(e) => {
          e.preventDefault()
          void popupPathMenu({ path: root, isDir: true, onRename: () => set({ renamingProject: true }) })
        }}
        className="flex min-w-0 items-baseline gap-2"
      >
        <ProjectTitle root={root} />
        {main && <span className="truncate text-xs text-muted-foreground/70">{relative(root, main)}</span>}
      </div>

      <div data-tauri-drag-region className="flex-1 self-stretch" />

      <CompileStatus />

      <Button
        size="icon"
        active={terminalOpen}
        onClick={() => set((s) => ({ terminalOpen: !s.terminalOpen }))}
        onContextMenu={(e) => {
          e.preventDefault()
          void popupTerminalMenu({
            open: terminalOpen,
            count: termCount,
            onToggle: () => set((s) => ({ terminalOpen: !s.terminalOpen })),
            onNew: () => {
              set({ terminalOpen: true })
              void spawnTerm(root, get().dark)
            },
            onKillAll: () => {
              killAllTerms()
              set({ terminalOpen: false })
              toast("killed all terminals")
            },
          })
        }}
        title={`${terminalOpen ? "Hide" : "Show"} agent terminal${!terminalOpen && termCount > 0 ? ` (${termCount} running)` : ""} (${formatAccelerator(keybinds.toggleTerminal)})`}
        aria-label="Toggle terminal"
        className="relative"
      >
        <TerminalSquare />
        {!terminalOpen && termCount > 0 && (
          <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-added" />
        )}
      </Button>
      <Button
        size="icon"
        onClick={() => set({ showSettings: true })}
        title={`Settings & shortcuts (${formatAccelerator(keybinds.settings)})`}
        aria-label="Settings and shortcuts"
      >
        <Settings />
      </Button>
      <Button
        size="icon"
        onClick={() => void compile()}
        title={`Compile (${formatAccelerator(keybinds.compile)})`}
        aria-label="Compile"
      >
        <Play />
      </Button>
    </header>
  )
}
