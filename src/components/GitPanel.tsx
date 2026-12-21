import { ArrowDown, ArrowUp, GitBranch, GitCompare, Loader2, RefreshCw, Undo2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { editor } from "@/editor/controller"
import { cn, mod, relative } from "@/lib/utils"
import { toast, useStore } from "@/store"
import { compareCommit, compareWorkingTree, discardAllGitChanges, discardGitFile, gitAction, openFile, refreshGit } from "@/workspace"

const STATUS: Record<string, { label: string; cls: string }> = {
  M: { label: "M", cls: "text-warning" },
  A: { label: "A", cls: "text-added" },
  "?": { label: "U", cls: "text-added" },
  D: { label: "D", cls: "text-removed" },
  R: { label: "R", cls: "text-warning" },
}

export function GitPanel() {
  const root = useStore((s) => s.root)!
  const git = useStore((s) => s.git)
  const log = useStore((s) => s.log)
  const comparing = useStore((s) => s.compare)
  const focusCommit = useStore((s) => s.focusCommit)
  const messageBox = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (focusCommit) messageBox.current?.focus()
  }, [focusCommit])
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: "commit" | "push" | "pull" | "init") => {
    setBusy(action)
    setError(null)
    try {
      await gitAction(action, message.trim())
      if (action === "commit") setMessage("")
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(null)
    }
  }

  if (!git) return <p className="px-4 py-2 text-xs text-muted-foreground/60">loading…</p>

  if (!git.isRepo)
    return (
      <div className="space-y-3 px-4 py-2">
        <p className="text-sm text-muted-foreground">This folder isn&apos;t a git repository yet.</p>
        <Button variant="outline" size="sm" onClick={() => run("init")} disabled={!!busy}>
          initialize repository
        </Button>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    )

  const canCommit = message.trim().length > 0 && git.files.length > 0 && !busy

  const showDiff = async (path: string, status: string) => {
    if (status === "D") return
    await openFile(path)
    await editor.showHeadDiff()
  }

  return (
    <div className="flex flex-col gap-4 px-2 py-1">
      <div className="flex items-center gap-1 px-2">
        <GitBranch className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="truncate text-sm font-medium">{git.branch ?? "detached"}</span>
        {git.ahead > 0 && <span className="text-xs text-muted-foreground">↑{git.ahead}</span>}
        {git.behind > 0 && <span className="text-xs text-muted-foreground">↓{git.behind}</span>}
        <div className="ml-auto flex">
          {git.hasRemote && (
            <>
              <Button size="icon-sm" title="Pull" onClick={() => run("pull")} disabled={!!busy}>
                {busy === "pull" ? <Loader2 className="animate-spin" /> : <ArrowDown />}
              </Button>
              <Button size="icon-sm" title="Push" onClick={() => run("push")} disabled={!!busy}>
                {busy === "push" ? <Loader2 className="animate-spin" /> : <ArrowUp />}
              </Button>
            </>
          )}
          <Button size="icon-sm" title="Refresh" onClick={() => void refreshGit()}>
            <RefreshCw />
          </Button>
        </div>
      </div>

      <div className="space-y-2 px-2">
        <textarea
          ref={messageBox}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canCommit) {
              e.preventDefault()
              void run("commit")
            }
          }}
          placeholder="commit message"
          rows={2}
          className="w-full resize-none rounded-md border bg-background px-2.5 py-2 text-sm placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring"
        />
        <Button variant="default" size="sm" className="w-full" onClick={() => run("commit")} disabled={!canCommit} title={`Commit all changes (${mod}↵)`}>
          {busy === "commit" ? <Loader2 className="animate-spin" /> : null}
          commit {git.files.length > 0 ? `${git.files.length} ${git.files.length === 1 ? "file" : "files"}` : ""}
        </Button>
        {error && <p className="whitespace-pre-wrap break-words text-xs text-destructive">{error}</p>}
      </div>

      <div>
        <div className="flex items-center px-2 pb-1">
          <p className="text-xs text-muted-foreground/60">changes</p>
          {git.files.length > 0 && (
            <button
              type="button"
              onClick={() => void discardAllGitChanges().catch((e) => toast(String(e).replace(/^Error: /, "")))}
              title="Discard all uncommitted changes"
              className="ml-auto flex items-center gap-1 text-xs text-muted-foreground/70 transition-colors hover:text-destructive"
            >
              <Undo2 className="h-3 w-3" /> discard all
            </button>
          )}
        </div>
        {git.files.length === 0 ? (
          <p className="px-2 text-xs text-muted-foreground/60">working tree clean</p>
        ) : (
          git.files.map((f) => {
            const s = STATUS[f.status] ?? { label: f.status, cls: "text-muted-foreground" }
            return (
              <div
                key={f.path}
                onClick={() => void showDiff(f.path, f.status)}
                title="Show changes since last commit"
                className="group flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-2 text-left text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <span className="min-w-0 flex-1 truncate">{relative(root, f.path)}</span>
                <button
                  type="button"
                  title={f.status === "?" ? "Delete untracked file" : "Discard changes"}
                  onClick={(e) => {
                    e.stopPropagation()
                    void discardGitFile(f.path, f.status).catch((err) => toast(String(err).replace(/^Error: /, "")))
                  }}
                  className="invisible shrink-0 rounded p-0.5 text-muted-foreground/70 transition-colors hover:bg-background/60 hover:text-destructive group-hover:visible"
                >
                  <Undo2 className="h-3 w-3" />
                </button>
                <span className={cn("w-3 shrink-0 text-center font-mono text-[11px]", s.cls)}>{s.label}</span>
              </div>
            )
          })
        )}
      </div>

      {log.length > 0 && (
        <div className="pb-4">
          <div className="flex items-center px-2 pb-1">
            <p className="text-xs text-muted-foreground/60">history</p>
            <button
              onClick={compareWorkingTree}
              title="Compare any two versions"
              className="ml-auto flex items-center gap-1 text-xs text-muted-foreground/70 hover:text-foreground"
            >
              <GitCompare className="h-3 w-3" /> compare
            </button>
          </div>
          {log.map((c) => (
            <button
              key={c.hash}
              onClick={() => compareCommit(c.hash)}
              title={`${c.author} · click to see what this commit changed`}
              className={cn(
                "block w-full rounded-md px-2 py-1.5 text-left hover:bg-accent",
                comparing?.to === c.hash && comparing.from === `${c.hash}^` && "bg-accent",
              )}
            >
              <p className="truncate text-sm">{c.subject}</p>
              <p className="text-xs text-muted-foreground/60">
                <span className="font-mono">{c.hash}</span> · {c.when}
              </p>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
