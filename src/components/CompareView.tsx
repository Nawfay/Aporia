import { MergeView, unifiedMergeView } from "@codemirror/merge"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { Columns2, Rows2, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { editor } from "@/editor/controller"
import { readOnlyExtensions } from "@/editor/extensions"
import { api, type GitFile } from "@/lib/api"
import { cn, isText, relative } from "@/lib/utils"
import { set, useStore, type Compare } from "@/store"

const STATUS_CLS: Record<string, string> = { A: "text-added", D: "text-removed", M: "text-warning" }
const WORKTREE = "__worktree__"

function RevSelect({ value, onChange, allowWorktree }: { value: string | null; onChange: (v: string | null) => void; allowWorktree?: boolean }) {
  const log = useStore((s) => s.log)
  const current = value ?? WORKTREE
  const known = current === WORKTREE || log.some((c) => c.hash === current)
  const labelFor = (v: string) =>
    v.endsWith("^") ? `before ${v.slice(0, -1)}` : v === "HEAD" ? "last commit (HEAD)" : v
  return (
    <select
      value={current}
      onChange={(e) => onChange(e.target.value === WORKTREE ? null : e.target.value)}
      className="max-w-[11rem] truncate rounded-md border bg-background px-1.5 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
    >
      {allowWorktree && <option value={WORKTREE}>working copy</option>}
      {!known && <option value={current}>{labelFor(current)}</option>}
      {log.map((c) => (
        <option key={c.hash} value={c.hash}>
          {c.hash} · {c.subject.slice(0, 48)}
        </option>
      ))}
    </select>
  )
}

function DiffBody({ compare, file }: { compare: Compare; file: string }) {
  const root = useStore((s) => s.root)!
  const host = useRef<HTMLDivElement>(null)
  const [binary, setBinary] = useState(false)

  useEffect(() => {
    let destroyed = false
    let cleanup = () => {}
    if (!isText(file)) {
      setBinary(true)
      return
    }
    setBinary(false)
    void (async () => {
      const [a, b] = await Promise.all([
        api.gitShowFile(root, compare.from, file),
        compare.to
          ? api.gitShowFile(root, compare.to, file)
          : Promise.resolve(editor.liveText(file) ?? (await api.readText(file).catch(() => ""))),
      ])
      if (destroyed || !host.current) return
      const extensions = readOnlyExtensions(file)
      const collapse = { margin: 3, minSize: 6 }
      if (compare.split) {
        const view = new MergeView({
          a: { doc: a ?? "", extensions },
          b: { doc: b ?? "", extensions },
          parent: host.current,
          collapseUnchanged: collapse,
          gutter: true,
        })
        cleanup = () => view.destroy()
      } else {
        const view = new EditorView({
          parent: host.current,
          state: EditorState.create({
            doc: b ?? "",
            extensions: [extensions, unifiedMergeView({ original: a ?? "", mergeControls: false, gutter: true, collapseUnchanged: collapse })],
          }),
        })
        cleanup = () => view.destroy()
      }
    })()
    return () => {
      destroyed = true
      cleanup()
    }
  }, [root, compare.from, compare.to, compare.split, file])

  if (binary) return <p className="p-6 text-sm text-muted-foreground/60">binary file — no text diff</p>
  return <div ref={host} className="h-full [&>.cm-editor]:h-full" />
}

export function CompareView() {
  const compare = useStore((s) => s.compare)!
  const root = useStore((s) => s.root)!
  const [files, setFiles] = useState<GitFile[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const update = (patch: Partial<Compare>) => set({ compare: { ...compare, ...patch } })

  useEffect(() => {
    setFiles(null)
    setError(null)
    api
      .gitDiffFiles(root, compare.from, compare.to)
      .then((fs) => {
        setFiles(fs)
        const cur = useStore.getState().compare
        if (cur && (!cur.file || !fs.some((f) => f.path === cur.file))) {
          set({ compare: { ...cur, file: fs.find((f) => isText(f.path))?.path ?? fs[0]?.path ?? null } })
        }
      })
      .catch((e) => setError(String(e)))
  }, [root, compare.from, compare.to])

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <RevSelect value={compare.from} onChange={(v) => v && update({ from: v })} />
        <span className="text-xs text-muted-foreground">→</span>
        <RevSelect value={compare.to} onChange={(v) => update({ to: v })} allowWorktree />
        <div className="ml-auto flex items-center gap-0.5">
          <Button size="icon-sm" active={!compare.split} onClick={() => update({ split: false })} title="Unified">
            <Rows2 className="!size-3.5" />
          </Button>
          <Button size="icon-sm" active={compare.split} onClick={() => update({ split: true })} title="Side by side">
            <Columns2 className="!size-3.5" />
          </Button>
          <Button size="icon-sm" onClick={() => set({ compare: null })} title="Close comparison">
            <X className="!size-3.5" />
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="w-48 shrink-0 overflow-y-auto border-r py-1">
          {error && <p className="px-3 py-1 text-xs text-destructive">{error}</p>}
          {files === null && !error && <p className="px-3 py-1 text-xs text-muted-foreground/60">loading…</p>}
          {files?.length === 0 && <p className="px-3 py-1 text-xs text-muted-foreground/60">no differences</p>}
          {files?.map((f) => (
            <button
              key={f.path}
              onClick={() => update({ file: f.path })}
              className={cn(
                "flex w-full items-center gap-2 px-3 py-1 text-left text-xs",
                f.path === compare.file ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{relative(root, f.path)}</span>
              <span className={cn("font-mono text-[10px]", STATUS_CLS[f.status])}>{f.status}</span>
            </button>
          ))}
        </div>
        <div className="min-w-0 flex-1 overflow-hidden">
          {compare.file && files?.some((f) => f.path === compare.file) && (
            <DiffBody key={`${compare.file}|${compare.split}`} compare={compare} file={compare.file} />
          )}
        </div>
      </div>
    </div>
  )
}
