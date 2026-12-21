import { Crosshair, Loader2, Minus, Plus, SunMoon } from "lucide-react"
import * as pdfjs from "pdfjs-dist"
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist"
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { formatAccelerator, useKeybinds } from "@/lib/keybinds"
import { cn, mod, storage } from "@/lib/utils"
import { set, useStore } from "@/store"
import { syncToPdf, syncToSource } from "@/workspace"

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const GAP = 12
const PAD = 16

type Size = { w: number; h: number }
type Loaded = { doc: PDFDocumentProxy; sizes: Size[] }
type Flash = { page: number; x: number; y: number; width: number; height: number; nonce: number }

function Page(props: {
  doc: PDFDocumentProxy
  index: number
  size: Size
  maxW: number
  fit: boolean
  scale: number
  renderScale: number
  root: HTMLElement | null
  invert: boolean
  flash: Flash | null
}) {
  const { doc, index, size, maxW, fit, scale, renderScale, root, invert, flash } = props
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
      // Render off-screen and swap in when done, so recompiles never flash blank.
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

  const onDoubleClick = (e: React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const liveScale = rect.width / size.w
    void syncToSource(index + 1, (e.clientX - rect.left) / liveScale, (e.clientY - rect.top) / liveScale)
  }

  const boxStyle: React.CSSProperties = fit
    ? {
        width: size.w === maxW ? "100%" : `${(size.w / maxW) * 100}%`,
        aspectRatio: `${size.w} / ${size.h}`,
        "--scale-factor": renderScale,
      } as React.CSSProperties
    : ({
        width: size.w * scale,
        height: size.h * scale,
        "--scale-factor": scale,
      } as React.CSSProperties)

  return (
    <div
      ref={wrap}
      data-page={index + 1}
      onDoubleClick={onDoubleClick}
      className="relative shrink-0 bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12),0_0_0_1px_rgb(0_0_0/0.04)]"
      style={boxStyle}
    >
      <div ref={canvasHost} className={cn("h-full w-full", invert && "[filter:invert(0.92)_hue-rotate(180deg)]")} />
      <div ref={textHost} className="absolute inset-0" />
      {flash && flash.page === index + 1 && (
        <div
          key={flash.nonce}
          className="sync-flash pointer-events-none absolute rounded-sm bg-amber-400/30 ring-1 ring-amber-500/50"
          style={{
            left: `${(flash.x / size.w) * 100}%`,
            top: `${(flash.y / size.h) * 100}%`,
            width: `${(flash.width / size.w) * 100}%`,
            height: `${(flash.height / size.h) * 100}%`,
          }}
        />
      )}
    </div>
  )
}

export function PdfViewer() {
  const pdfPath = useStore((s) => s.pdfPath)
  const pdfVersion = useStore((s) => s.pdfVersion)
  const status = useStore((s) => s.compileStatus)
  const syncTarget = useStore((s) => s.syncTarget)
  const invert = useStore((s) => s.pdfInvert)
  const keybinds = useKeybinds()
  const hasSynctex = useStore((s) => !!s.synctexPath)

  const scroller = useRef<HTMLDivElement>(null)
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [zoom, setZoom] = useState<number | "fit">(() => storage.get("aporia:zoom", "fit"))
  const [width, setWidth] = useState(0)
  const [page, setPage] = useState(1)
  const [flash, setFlash] = useState<Flash | null>(null)
  const anchor = useRef(0) // scroll position as a fraction, kept across zoom changes

  // load the PDF whenever a compile produces a new one
  useEffect(() => {
    if (!pdfPath) {
      setLoaded(null)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const bytes = await api.readBinary(pdfPath)
        const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise
        const sizes: Size[] = []
        for (let i = 1; i <= doc.numPages; i++) {
          const vp = (await doc.getPage(i)).getViewport({ scale: 1 })
          sizes.push({ w: vp.width, h: vp.height })
        }
        if (cancelled) return void doc.destroy()
        setLoadError(null)
        setLoaded({ doc, sizes })
      } catch (e) {
        if (!cancelled) setLoadError(String(e))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [pdfPath, pdfVersion])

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

  // Re-rasterize only once zooming settles; CSS stretches the old bitmap meanwhile.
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

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && el.scrollHeight > el.clientHeight) el.scrollTop = anchor.current * el.scrollHeight - el.clientHeight / 2
  }, [scale])

  const onScroll = () => {
    const el = scroller.current!
    anchor.current = (el.scrollTop + el.clientHeight / 2) / el.scrollHeight
    const probe = el.scrollTop + el.clientHeight / 3
    let p = 1
    for (let i = 0; i < tops.length; i++) if (tops[i] <= probe) p = i + 1
    setPage(p)
  }

  // pinch / ctrl-scroll zoom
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

  useEffect(() => {
    storage.set("aporia:zoom", zoom)
  }, [zoom])

  // forward sync: scroll to and flash the target
  useEffect(() => {
    if (!syncTarget || !loaded || !tops[syncTarget.page - 1]) return
    const el = scroller.current!
    const y = tops[syncTarget.page - 1] + syncTarget.y * scale
    el.scrollTo({ top: y - el.clientHeight / 3, behavior: "smooth" })
    setFlash({ ...syncTarget })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncTarget?.nonce, loaded])

  const step = (dir: 1 | -1) => {
    const cur = zoom === "fit" ? scale : zoom
    setZoom(Math.min(5, Math.max(0.25, Math.round((cur + dir * 0.1) * 10) / 10)))
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        <span className="px-2 text-xs tabular-nums text-muted-foreground">
          {loaded ? `${page} / ${sizes.length}` : ""}
        </span>
        {status === "running" && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
        <div className="ml-auto flex items-center gap-0.5">
          <Button size="icon-sm" onClick={() => void syncToPdf()} disabled={!hasSynctex} title={`Show cursor position in PDF (${formatAccelerator(keybinds.syncToPdf)})`}>
            <Crosshair className="!size-3.5" />
          </Button>
          <Button
            size="icon-sm"
            active={invert}
            onClick={() => {
              storage.set("aporia:pdfInvert", !invert)
              set({ pdfInvert: !invert })
            }}
            title="Dark pages"
          >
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
        </div>
      </div>

      <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-auto bg-[hsl(var(--pdf-backdrop))]">
        {loaded ? (
          <div
            className="mx-auto flex flex-col items-center"
            style={{
              gap: GAP,
              padding: PAD,
              width: zoom === "fit" ? "100%" : Math.max(width, maxW * scale + PAD * 2),
            }}
          >
            {sizes.map((s, i) => (
              <Page
                key={i}
                doc={loaded.doc}
                index={i}
                size={s}
                maxW={maxW}
                fit={zoom === "fit"}
                scale={scale}
                renderScale={renderScale}
                root={scrollEl}
                invert={invert}
                flash={flash}
              />
            ))}
          </div>
        ) : (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground/60">
            {loadError
              ? `couldn't open the pdf: ${loadError}`
              : status === "running"
                ? "compiling…"
                : status === "error"
                  ? "the last compile failed — see problems"
                  : `no pdf yet · ${mod}↵ to compile`}
          </div>
        )}
      </div>
    </div>
  )
}
