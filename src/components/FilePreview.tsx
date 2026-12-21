import { ImagePlus, Minus, PanelRight, Plus, SunMoon, X } from "lucide-react"
import * as pdfjs from "pdfjs-dist"
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist"
import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { editor } from "@/editor/controller"
import { api } from "@/lib/api"
import { popupPathMenu } from "@/lib/contextMenu"
import { basename, cn, ext, imageMime, isPdf, relative } from "@/lib/utils"
import { openInRightPane, set, useStore } from "@/store"
import { LATEX_IMAGE_EXT } from "@/workspace"

const GAP = 12
const PAD = 16

type Size = { w: number; h: number }
type LoadedPdf = { doc: PDFDocumentProxy; sizes: Size[] }

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function PdfPage({
  doc,
  index,
  size,
  scale,
  renderScale,
  root,
  invert,
}: {
  doc: PDFDocumentProxy
  index: number
  size: Size
  scale: number
  renderScale: number
  root: HTMLElement | null
  invert: boolean
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const canvasHost = useRef<HTMLDivElement>(null)
  const textHost = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { root, rootMargin: "1500px 0px" })
    io.observe(wrap.current!)
    return () => io.disconnect()
  }, [root])

  useEffect(() => {
    if (!visible) return
    let task: RenderTask | null = null
    let textLayer: pdfjs.TextLayer | null = null
    let cancelled = false
    void (async () => {
      const page = await doc.getPage(index + 1)
      if (cancelled) return
      const viewport = page.getViewport({ scale: renderScale * (window.devicePixelRatio || 1) })
      const canvas = document.createElement("canvas")
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      canvas.className = "block h-full w-full"
      task = page.render({ canvasContext: canvas.getContext("2d")!, viewport })
      await task.promise
      if (cancelled) return
      canvasHost.current?.replaceChildren(canvas)

      if (textHost.current) {
        const textContent = await page.getTextContent()
        if (cancelled || !textHost.current) return
        const layerEl = document.createElement("div")
        layerEl.className = "textLayer"
        textLayer = new pdfjs.TextLayer({
          textContentSource: textContent,
          container: layerEl,
          viewport: page.getViewport({ scale: renderScale }),
        })
        await textLayer.render()
        if (!cancelled && textHost.current) textHost.current.replaceChildren(layerEl)
      }
    })().catch(() => {})
    return () => {
      cancelled = true
      task?.cancel()
      textLayer?.cancel()
    }
  }, [doc, index, renderScale, visible])

  return (
    <div
      ref={wrap}
      className="relative shrink-0 bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12),0_0_0_1px_rgb(0_0_0/0.04)]"
      style={{ width: size.w * scale, height: size.h * scale, "--scale-factor": scale } as React.CSSProperties}
    >
      <div ref={canvasHost} className={cn("h-full w-full", invert && "[filter:invert(0.92)_hue-rotate(180deg)]")} />
      <div ref={textHost} className="absolute inset-0" />
    </div>
  )
}

function PdfFileView({ path, version }: { path: string; version: number }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null)
  const [loaded, setLoaded] = useState<LoadedPdf | null>(null)
  const [bytes, setBytes] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<number | "fit">("fit")
  const [invert, setInvert] = useState(false)
  const [width, setWidth] = useState(0)
  const [page, setPage] = useState(1)

  useEffect(() => {
    let cancelled = false
    setError(null)
    void (async () => {
      try {
        const buf = await api.readBinary(path)
        if (cancelled) return
        setBytes(buf.byteLength)
        const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise
        const sizes: Size[] = []
        for (let i = 1; i <= doc.numPages; i++) {
          const vp = (await doc.getPage(i)).getViewport({ scale: 1 })
          sizes.push({ w: vp.width, h: vp.height })
        }
        if (cancelled) return void doc.destroy()
        setLoaded({ doc, sizes })
      } catch (e) {
        if (!cancelled) setError(String(e))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [path, version])

  useEffect(() => () => void loaded?.doc.destroy(), [loaded])

  useEffect(() => {
    const el = scroller.current!
    setScrollEl(el)
    setWidth(el.clientWidth)
    let timer: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => setWidth(el.clientWidth), 90)
    })
    ro.observe(el)
    return () => {
      clearTimeout(timer)
      ro.disconnect()
    }
  }, [])

  const sizes = loaded?.sizes ?? []
  const maxW = sizes.length ? Math.max(...sizes.map((s) => s.w)) : 612
  const scale = zoom === "fit" ? Math.max(0.2, (width - PAD * 2) / maxW) : zoom

  const [renderScale, setRenderScale] = useState(scale)
  useEffect(() => {
    const t = setTimeout(() => setRenderScale(scale), 120)
    return () => clearTimeout(t)
  }, [scale])

  const tops = useMemo(() => {
    const out: number[] = []
    let y = PAD
    for (const s of sizes) {
      out.push(y)
      y += s.h * scale + GAP
    }
    return out
  }, [sizes, scale])

  useEffect(() => {
    const el = scroller.current!
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom((z) => {
        const cur = z === "fit" ? scale : z
        return Math.min(5, Math.max(0.25, cur * Math.exp(-e.deltaY * 0.01)))
      })
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [scale])

  const onScroll = () => {
    const el = scroller.current!
    const probe = el.scrollTop + el.clientHeight / 3
    let p = 1
    for (let i = 0; i < tops.length; i++) if (tops[i] <= probe) p = i + 1
    setPage(p)
  }

  const step = (dir: 1 | -1) => {
    const cur = zoom === "fit" ? scale : zoom
    setZoom(Math.min(5, Math.max(0.25, Math.round((cur + dir * 0.1) * 10) / 10)))
  }

  return {
    controls: (
      <>
        {loaded && (
          <span className="px-1.5 text-xs tabular-nums text-muted-foreground">
            {page} / {sizes.length}
          </span>
        )}
        <Button size="icon-sm" active={invert} onClick={() => setInvert((v) => !v)} title="Dark pages">
          <SunMoon className="!size-3.5" />
        </Button>
        <span className="mx-1 h-4 w-px bg-border" />
        <Button size="icon-sm" onClick={() => step(-1)} title="Zoom out">
          <Minus className="!size-3.5" />
        </Button>
        <button
          onClick={() => setZoom("fit")}
          title="Fit width"
          className={cn(
            "w-12 rounded-md py-0.5 text-center text-xs tabular-nums hover:bg-accent",
            zoom === "fit" ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {zoom === "fit" ? "fit" : `${Math.round(scale * 100)}%`}
        </button>
        <Button size="icon-sm" onClick={() => step(1)} title="Zoom in">
          <Plus className="!size-3.5" />
        </Button>
      </>
    ),
    body: (
      <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-auto bg-[hsl(var(--pdf-backdrop))]">
        {loaded ? (
          <div
            className="mx-auto flex flex-col items-center"
            style={{ gap: GAP, padding: PAD, width: Math.max(width, maxW * scale + PAD * 2) }}
          >
            {sizes.map((s, i) => (
              <PdfPage
                key={i}
                doc={loaded.doc}
                index={i}
                size={s}
                scale={scale}
                renderScale={renderScale}
                root={scrollEl}
                invert={invert}
              />
            ))}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground/60">
            {error ? `couldn't open pdf: ${error}` : "loading…"}
          </div>
        )}
      </div>
    ),
    meta: bytes !== null ? `${sizes.length ? `${sizes.length} ${sizes.length === 1 ? "page" : "pages"} · ` : ""}${formatBytes(bytes)}` : "",
  }
}

function ImageFileView({ path, version }: { path: string; version: number }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [bytes, setBytes] = useState<number | null>(null)
  const [dims, setDims] = useState<Size | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<number | "fit">("fit")

  useEffect(() => {
    let cancelled = false
    let objectUrl: string | null = null
    setError(null)
    setDims(null)
    void (async () => {
      try {
        const buf = await api.readBinary(path)
        if (cancelled) return
        setBytes(buf.byteLength)
        objectUrl = URL.createObjectURL(new Blob([buf], { type: imageMime(path) }))
        setUrl(objectUrl)
      } catch (e) {
        if (!cancelled) setError(String(e))
      }
    })()
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path, version])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      setZoom((z) => {
        const cur = z === "fit" ? 1 : z
        return Math.min(8, Math.max(0.1, cur * Math.exp(-e.deltaY * 0.01)))
      })
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [])

  const step = (dir: 1 | -1) => {
    const cur = zoom === "fit" ? 1 : zoom
    setZoom(Math.min(8, Math.max(0.1, Math.round((cur + dir * 0.25) * 100) / 100)))
  }

  return {
    controls: (
      <>
        <Button size="icon-sm" onClick={() => step(-1)} title="Zoom out">
          <Minus className="!size-3.5" />
        </Button>
        <button
          onClick={() => setZoom("fit")}
          title="Fit to pane"
          className={cn(
            "w-12 rounded-md py-0.5 text-center text-xs tabular-nums hover:bg-accent",
            zoom === "fit" ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {zoom === "fit" ? "fit" : `${Math.round(zoom * 100)}%`}
        </button>
        <Button size="icon-sm" onClick={() => step(1)} title="Zoom in">
          <Plus className="!size-3.5" />
        </Button>
      </>
    ),
    body: (
      <div
        ref={scroller}
        className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[hsl(var(--pdf-backdrop))] p-6"
      >
        {url ? (
          <img
            src={url}
            alt={basename(path)}
            draggable={false}
            onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            style={
              zoom === "fit"
                ? undefined
                : dims
                  ? { width: dims.w * zoom, height: dims.h * zoom, maxWidth: "none", maxHeight: "none" }
                  : { transform: `scale(${zoom})` }
            }
            className={cn(
              "select-none rounded-sm shadow-[0_1px_3px_rgb(0_0_0/0.12),0_0_0_1px_rgb(0_0_0/0.06)]",
              zoom === "fit" && "max-h-full max-w-full object-contain",
            )}
          />
        ) : (
          <span className="text-sm text-muted-foreground/60">{error ? `couldn't open image: ${error}` : "loading…"}</span>
        )}
      </div>
    ),
    meta: [dims && `${dims.w} × ${dims.h}`, bytes !== null && formatBytes(bytes)].filter(Boolean).join(" · "),
  }
}

function PdfPreviewInner({ path, version, inRightPane }: { path: string; version: number; inRightPane?: boolean }) {
  const view = PdfFileView({ path, version })
  return <PreviewShell path={path} inRightPane={inRightPane} {...view} />
}

function ImagePreviewInner({ path, version, inRightPane }: { path: string; version: number; inRightPane?: boolean }) {
  const view = ImageFileView({ path, version })
  return <PreviewShell path={path} inRightPane={inRightPane} {...view} />
}

function PreviewShell({
  path,
  inRightPane,
  controls,
  body,
  meta,
}: {
  path: string
  inRightPane?: boolean
  controls: React.ReactNode
  body: React.ReactNode
  meta: string
}) {
  const root = useStore((s) => s.root)!
  const openFile = useStore((s) => s.openFile)
  const canInsert = !!openFile && LATEX_IMAGE_EXT.includes(ext(path))
  const rel = relative(root, path)

  useEffect(() => {
    if (inRightPane) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") set({ previewFile: null })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [inRightPane])

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault()
    void popupPathMenu({ path, rel })
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b pl-4 pr-2">
        <span onContextMenu={onContext} title={rel} className="min-w-0 flex-1 truncate text-sm">
          {basename(path)}
        </span>
        <div className="flex items-center gap-0.5">
          {controls}
          {canInsert && (
            <>
              <span className="mx-1 h-4 w-px bg-border" />
              <Button
                size="icon-sm"
                title="Insert into current paper"
                onClick={() => {
                  set({
                    ...(inRightPane ? {} : { previewFile: null }),
                    imageInsert: { source: { kind: "file", path }, pos: editor.cursorPos },
                  })
                }}
              >
                <ImagePlus className="!size-3.5" />
              </Button>
            </>
          )}
          {!inRightPane && (
            <>
              <Button
                size="icon-sm"
                title="Open in right pane"
                onClick={() => {
                  openInRightPane(path)
                  set({ previewFile: null })
                }}
              >
                <PanelRight className="!size-3.5" />
              </Button>
              <Button size="icon-sm" onClick={() => set({ previewFile: null })} title="Back to editor (Esc)">
                <X className="!size-3.5" />
              </Button>
            </>
          )}
        </div>
      </div>

      {body}

      <div className="flex h-7 shrink-0 items-center gap-4 border-t px-3 text-[11px] text-muted-foreground/80">
        <span onContextMenu={onContext} className="truncate">
          {rel}
        </span>
        {meta && <span className="ml-auto shrink-0 tabular-nums">{meta}</span>}
      </div>
    </div>
  )
}

export function FilePreview({ path, inRightPane }: { path: string; inRightPane?: boolean }) {
  const version = useStore((s) => s.previewVersion)
  if (isPdf(path)) return <PdfPreviewInner key={path} path={path} version={version} inRightPane={inRightPane} />
  return <ImagePreviewInner key={path} path={path} version={version} inRightPane={inRightPane} />
}
