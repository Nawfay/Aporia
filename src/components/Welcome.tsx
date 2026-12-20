import { FolderOpen, GitBranch, Loader2, Pencil, Settings, X } from "lucide-react"
import { useState } from "react"
import markWireframeDark from "@/assets/mark-wireframe-dark.svg"
import markWireframeLight from "@/assets/mark-wireframe-light.svg"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "./ThemeToggle"
import { forgetProject, openProject, pickFolder, recentProjects, renameProject } from "@/workspace"
import { api } from "@/lib/api"
import { popupPathMenu } from "@/lib/contextMenu"
import { formatAccelerator, useKeybinds } from "@/lib/keybinds"
import { refreshRecentMenu } from "@/menu"
import { basename, storage } from "@/lib/utils"
import { set, useStore } from "@/store"

function CloneDialog({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState("")
  const [parentDir, setParentDir] = useState(() => storage.get<string>("aporia:cloneDir", ""))
  const [cloning, setCloning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const chooseDir = async () => {
    const dir = await pickFolder("Choose folder to clone into")
    if (dir) {
      setParentDir(dir)
      storage.set("aporia:cloneDir", dir)
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!url.trim()) return setError("paste a git repository url")
    let dir = parentDir
    if (!dir) {
      const picked = await pickFolder("Choose folder to clone into")
      if (!picked) return
      dir = picked
      setParentDir(picked)
      storage.set("aporia:cloneDir", picked)
    }
    setCloning(true)
    setError(null)
    try {
      const cloned = await api.gitClone(url.trim(), dir)
      onClose()
      await openProject(cloned)
    } catch (err) {
      setError(String(err).replace(/^Error: /, ""))
    } finally {
      setCloning(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]" onMouseDown={onClose}>
      <form
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e) => e.key === "Escape" && !cloning && onClose()}
        className="w-full max-w-md space-y-4 rounded-xl border bg-background p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">Clone repository</h2>
          <Button type="button" size="icon-sm" disabled={cloning} onClick={onClose}>
            <X className="!size-3.5" />
          </Button>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs text-muted-foreground">repository url</span>
          <input
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/user/paper.git"
            disabled={cloning}
            className="w-full rounded-md border bg-transparent px-2.5 py-1.5 font-mono text-xs placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </label>

        <div className="space-y-1.5">
          <span className="text-xs text-muted-foreground">destination folder</span>
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1 truncate rounded-md border bg-muted/30 px-2.5 py-1.5 text-xs text-muted-foreground">
              {parentDir ? parentDir.replace(/^\/Users\/[^/]+/, "~") : "choose folder…"}
            </div>
            <Button type="button" size="sm" variant="outline" disabled={cloning} onClick={() => void chooseDir()}>
              <FolderOpen className="mr-1.5 !size-3.5" />
              browse
            </Button>
          </div>
        </div>

        {error && <p className="text-xs text-destructive">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" size="sm" disabled={cloning} onClick={onClose}>
            cancel
          </Button>
          <Button type="submit" size="sm" variant="default" disabled={cloning || !url.trim()}>
            {cloning ? (
              <span className="flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> cloning…
              </span>
            ) : (
              "clone"
            )}
          </Button>
        </div>
      </form>
    </div>
  )
}

export function Welcome() {
  const [recents, setRecents] = useState(recentProjects)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [showClone, setShowClone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const tectonicMissing = useStore((s) => s.tectonicMissing)
  const dark = useStore((s) => s.dark)
  const keybinds = useKeybinds()

  const run = async (fn: () => Promise<void>) => {
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(String(e))
    }
  }

  const open = () =>
    run(async () => {
      const dir = await pickFolder("Open a paper")
      if (dir) await openProject(dir)
    })

  const create = () =>
    run(async () => {
      const dir = await pickFolder("Choose a folder for the new paper")
      if (!dir) return
      await api.newProject(dir)
      await openProject(dir)
    })

  const startRename = (r: string) => {
    setError(null)
    setRenaming(r)
    setDraft(basename(r))
  }

  const commitRename = async (r: string) => {
    const next = draft.trim()
    setRenaming(null)
    if (!next || next === basename(r)) return
    await run(async () => {
      await renameProject(r, next)
      setRecents(recentProjects())
      void refreshRecentMenu()
    })
  }

  return (
    <div className="flex h-full flex-col">
      <div data-tauri-drag-region className="flex h-11 shrink-0 items-center justify-end gap-1 px-3">
        <Button
          size="icon"
          onClick={() => set({ showSettings: true })}
          title={`Settings & shortcuts (${formatAccelerator(keybinds.settings)})`}
          aria-label="Settings and shortcuts"
        >
          <Settings />
        </Button>
        <ThemeToggle />
      </div>

      <div className="flex flex-1 items-center justify-center px-6 pb-16">
        <div className="flex w-full max-w-md flex-col items-center text-center">
          <img
            src={dark ? markWireframeDark : markWireframeLight}
            alt="Aporia"
            draggable={false}
            className="mb-5 h-28 w-28 select-none opacity-95"
          />

          <h1 className="text-xl font-medium tracking-tight">Aporia</h1>
          <p className="mt-2.5 max-w-xs text-sm leading-relaxed text-muted-foreground">
            Open a LaTeX folder or start a new paper with git tracking and live PDF preview.
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={open}
              className="inline-flex items-center gap-2 rounded-lg border bg-muted/40 px-3.5 py-2 text-sm text-foreground transition-colors hover:bg-accent"
            >
              <span>Open folder</span>
              <kbd className="rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground/70">
                {formatAccelerator(keybinds.openPaper)}
              </kbd>
            </button>
            <button
              onClick={create}
              className="inline-flex items-center gap-2 rounded-lg border bg-muted/40 px-3.5 py-2 text-sm text-foreground transition-colors hover:bg-accent"
            >
              <span>New paper</span>
              <kbd className="rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground/70">
                {formatAccelerator(keybinds.newPaper)}
              </kbd>
            </button>
            <button
              onClick={() => setShowClone(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border bg-muted/40 px-3.5 py-2 text-sm text-foreground transition-colors hover:bg-accent"
            >
              <GitBranch className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Clone repo</span>
            </button>
          </div>

          {recents.length > 0 && (
            <div className="mt-8 w-full max-w-sm border-t pt-4 text-left">
              <p className="pb-1.5 text-[11px] uppercase tracking-wider text-muted-foreground/60">Recent</p>
              <div className="space-y-0.5">
                {recents.map((r) => (
                  <div
                    key={r}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      void popupPathMenu({ path: r, isDir: true, onRename: () => startRename(r) })
                    }}
                    className="group -mx-2 flex items-center rounded-md px-2 py-1.5 hover:bg-accent"
                  >
                    {renaming === r ? (
                      <input
                        autoFocus
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onBlur={() => void commitRename(r)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault()
                            void commitRename(r)
                          } else if (e.key === "Escape") {
                            e.preventDefault()
                            setRenaming(null)
                          }
                        }}
                        className="h-6 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    ) : (
                      <>
                        <button className="flex min-w-0 flex-1 items-baseline gap-2 text-left" onClick={() => run(() => openProject(r))}>
                          <span className="shrink-0 text-sm">{basename(r)}</span>
                          <span className="truncate text-xs text-muted-foreground/60">{r.replace(/^\/Users\/[^/]+/, "~")}</span>
                        </button>
                        <button
                          title="Rename paper"
                          className="invisible ml-2 text-muted-foreground/60 hover:text-foreground group-hover:visible"
                          onClick={() => startRename(r)}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          title="Remove from recents"
                          className="invisible ml-1.5 text-muted-foreground/60 hover:text-foreground group-hover:visible"
                          onClick={() => {
                            forgetProject(r)
                            setRecents(recentProjects())
                          }}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tectonicMissing && (
            <p className="mt-6 text-xs text-warning">
              Tectonic isn&apos;t installed, so papers can&apos;t compile. Run <code className="font-mono">brew install tectonic</code>.
            </p>
          )}
          {error && <p className="mt-4 text-xs text-destructive">{error}</p>}
        </div>
      </div>

      {showClone && <CloneDialog onClose={() => setShowClone(false)} />}
    </div>
  )
}
