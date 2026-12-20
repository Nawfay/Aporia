import { useMemo } from "react"
import { outline } from "@/lib/latex"
import { useStore } from "@/store"
import { openFile } from "@/workspace"

export function Outline() {
  const main = useStore((s) => s.mainFile)
  const texts = useStore((s) => s.texts)
  const headings = useMemo(() => outline(main, texts), [main, texts])

  if (headings.length === 0) return <p className="px-4 py-2 text-xs text-muted-foreground/60">no sections yet</p>
  const minLevel = Math.min(...headings.map((h) => h.level))
  return (
    <div className="px-2 py-1">
      {headings.map((h, i) => (
        <button
          key={i}
          onClick={() => void openFile(h.file, h.line)}
          style={{ paddingLeft: 8 + (h.level - minLevel) * 12 }}
          className={
            "flex w-full items-center rounded-md py-1 pr-2 text-left text-sm hover:bg-accent hover:text-foreground " +
            (h.level === minLevel ? "text-foreground" : "text-muted-foreground")
          }
        >
          <span className="truncate">{h.title || "untitled"}</span>
        </button>
      ))}
    </div>
  )
}
