import { Code, Eye, FileText, Pencil, X } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { FilePreview } from "./FilePreview"
import { MarkdownView } from "./MarkdownView"
import { PdfViewer } from "./PdfViewer"
import { popupPathMenu } from "@/lib/contextMenu"
import { basename, cn, ext, isPreviewable, relative } from "@/lib/utils"
import { closeRightTab, set, useStore } from "@/store"
import { openFile } from "@/workspace"

function TextReferenceView({ path }: { path: string }) {
  const root = useStore((s) => s.root)!
  const text = useStore((s) => s.texts[path] ?? "")
  const mdDefault = useStore((s) => s.mdPreviewDefault)
  const isMd = ext(path) === "md"
  const [mdPreview, setMdPreview] = useState(mdDefault)
  const rel = relative(root, path)

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault()
    void popupPathMenu({ path, rel })
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b pl-3 pr-2">
        <span onContextMenu={onContext} title={rel} className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {rel}
        </span>
        {isMd && (
          <Button
            size="icon-sm"
            active={mdPreview}
            onClick={() => setMdPreview((v) => !v)}
            title={mdPreview ? "View raw Markdown" : "Render Markdown"}
          >
            {mdPreview ? <Code className="!size-3.5" /> : <Eye className="!size-3.5" />}
          </Button>
        )}
        <Button
          size="icon-sm"
          title="Open in left editor"
          onClick={() => void openFile(path)}
        >
          <Pencil className="!size-3.5" />
        </Button>
      </div>
      <div className="relative min-h-0 flex-1">
        {isMd && mdPreview ? (
          <MarkdownView path={path} />
        ) : (
          <pre className="h-full overflow-auto bg-background p-4 font-mono text-[12.5px] leading-relaxed text-foreground/90 select-text whitespace-pre-wrap break-words">
            {text}
          </pre>
        )}
      </div>
    </div>
  )
}

export function RightPane() {
  const root = useStore((s) => s.root)!
  const tabs = useStore((s) => s.rightTabs)
  const active = useStore((s) => s.rightActive)
  const hasExtra = tabs.length > 0

  return (
    <div className="flex h-full flex-col">
      {hasExtra && (
        <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b px-2">
          <button
            onClick={() => set({ rightActive: "__paper__" })}
            className={cn(
              "flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
              active === "__paper__" ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <FileText className="h-3 w-3 shrink-0" />
            <span>Paper</span>
          </button>
          {tabs.map((path) => {
            const rel = relative(root, path)
            return (
              <div
                key={path}
                title={rel}
                onClick={() => set({ rightActive: path })}
                onContextMenu={(e) => {
                  e.preventDefault()
                  void popupPathMenu({ path, rel })
                }}
                className={cn(
                  "group flex h-6 max-w-[180px] shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
                  active === path ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="truncate">{basename(path)}</span>
                <button
                  title="Close tab"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeRightTab(path)
                  }}
                  className="shrink-0 rounded text-muted-foreground/60 hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )
          })}
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {/* Keep compiled Paper PDF mounted so scroll position and rendered pages persist across tab switches. */}
        <div className={cn("h-full w-full", active !== "__paper__" && "hidden")}>
          <PdfViewer />
        </div>
        {active !== "__paper__" &&
          (isPreviewable(active) ? (
            <FilePreview key={active} path={active} inRightPane />
          ) : (
            <TextReferenceView key={active} path={active} />
          ))}
      </div>
    </div>
  )
}
