import DOMPurify from "dompurify"
import { marked } from "marked"
import { useMemo } from "react"
import { useStore } from "@/store"

marked.setOptions({ gfm: true, breaks: false })

export function MarkdownView({ path }: { path: string }) {
  const text = useStore((s) => s.texts[path] ?? "")

  const html = useMemo(() => {
    const raw = marked.parse(text, { async: false }) as string
    return DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } })
  }, [text])

  return (
    <div className="absolute inset-0 overflow-y-auto bg-background px-8 py-7">
      <article
        className="md-prose mx-auto max-w-2xl"
        onClick={(e) => {
          const anchor = (e.target as HTMLElement).closest("a")
          if (anchor) e.preventDefault()
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  )
}
