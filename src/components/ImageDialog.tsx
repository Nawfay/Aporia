import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { cn, relative } from "@/lib/utils"
import { set, useStore, type ImageSource } from "@/store"
import { figuresDir, imageExt, insertImage, LATEX_IMAGE_EXT, suggestImageName } from "@/workspace"

const WIDTHS = [
  { value: "1", label: "full" },
  { value: "0.75", label: "¾" },
  { value: "0.5", label: "½" },
  { value: "0.33", label: "⅓" },
]

function usePreview(source: ImageSource) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const e = imageExt(source)
    if (e === "pdf" || e === "eps") return
    if (source.kind === "bytes") {
      setUrl(`data:image/${e === "svg" ? "svg+xml" : e};base64,${source.data}`)
      return
    }
    let objectUrl: string | null = null
    api.readBinary(source.path).then((buf) => {
      objectUrl = URL.createObjectURL(new Blob([buf]))
      setUrl(objectUrl)
    })
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [source])
  return url
}

function Dialog({ source, pos }: { source: ImageSource; pos: number | null }) {
  const root = useStore((s) => s.root)!
  const [name, setName] = useState(() => suggestImageName(source))
  const [caption, setCaption] = useState("")
  const [width, setWidth] = useState("1")
  const [asFigure, setAsFigure] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const preview = usePreview(source)
  const extension = imageExt(source)
  const supported = LATEX_IMAGE_EXT.includes(extension)
  const inProject = source.kind === "file" && source.path.startsWith(root + "/")
  const close = () => set({ imageInsert: null })

  const submit = async () => {
    const clean = name.trim().replace(/[^a-zA-Z0-9_-]+/g, "-")
    if (!clean) return setError("give the image a name")
    try {
      await insertImage({ source, pos, name: clean, caption: caption.trim(), width, asFigure })
      close()
    } catch (e) {
      setError(String(e))
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25" onMouseDown={close}>
      <form
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        onKeyDown={(e) => e.key === "Escape" && close()}
        className="w-[400px] space-y-4 rounded-lg border bg-background p-5 shadow-xl"
      >
        <h2 className="text-sm font-medium">Insert image</h2>

        {preview && (
          <div className="flex h-36 items-center justify-center overflow-hidden rounded-md border bg-muted/40">
            <img src={preview} alt="" className="max-h-full max-w-full object-contain" />
          </div>
        )}

        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">file</span>
          {inProject ? (
            <p className="text-sm">{relative(root, source.path)}</p>
          ) : (
            <div className="flex items-center rounded-md border text-sm focus-within:ring-1 focus-within:ring-ring">
              <span className="pl-2.5 text-muted-foreground/60">{relative(root, figuresDir())}/</span>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="min-w-0 flex-1 bg-transparent py-1.5 focus:outline-none"
              />
              <span className="pr-2.5 text-muted-foreground/60">.{extension}</span>
            </div>
          )}
        </label>

        {asFigure && (
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">caption</span>
            <input
              autoFocus={inProject}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="optional"
              className="w-full rounded-md border bg-transparent px-2.5 py-1.5 text-sm placeholder:text-muted-foreground/50 focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </label>
        )}

        <div className="flex items-center gap-4">
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">width</span>
            <div className="flex rounded-md border p-0.5">
              {WIDTHS.map((w) => (
                <button
                  type="button"
                  key={w.value}
                  onClick={() => setWidth(w.value)}
                  className={cn(
                    "rounded px-2.5 py-0.5 text-xs",
                    width === w.value ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>
          <label className="mt-5 flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={asFigure} onChange={(e) => setAsFigure(e.target.checked)} className="accent-foreground" />
            figure with caption &amp; label
          </label>
        </div>

        {!supported && (
          <p className="text-xs text-warning">
            LaTeX can&apos;t include .{extension} files directly. Convert it to PNG or PDF first.
          </p>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" size="sm" onClick={close}>
            cancel
          </Button>
          <Button type="submit" size="sm" variant="default" disabled={!supported}>
            insert
          </Button>
        </div>
      </form>
    </div>
  )
}

export function ImageDialog() {
  const req = useStore((s) => s.imageInsert)
  if (!req) return null
  return <Dialog key={JSON.stringify(req.source).slice(0, 200)} source={req.source} pos={req.pos} />
}
