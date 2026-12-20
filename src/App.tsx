import { getCurrentWebview } from "@tauri-apps/api/webview"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { useEffect, useRef } from "react"
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels"
import { CompareView } from "./components/CompareView"
import { EditorPane } from "./components/EditorPane"
import { FilePreview } from "./components/FilePreview"
import { ImageDialog } from "./components/ImageDialog"
import { PdfViewer } from "./components/PdfViewer"
import { SidebarColumn } from "./components/Sidebar"
import { TopBar } from "./components/TopBar"
import { Toast } from "./components/Toast"
import { Welcome } from "./components/Welcome"
import { editor } from "./editor/controller"
import { api } from "./lib/api"
import { isImage } from "./lib/utils"
import { installMenu } from "./menu"
import { get, set, toast, useStore } from "./store"
import { checkForUpdates } from "./updater"
import { compile, openProject, syncToPdf } from "./workspace"

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return
      const inField = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement
      const key = e.key.toLowerCase()
      if (key === "s") {
        e.preventDefault()
        void editor.flush().then(() => compile())
      } else if (key === "enter" && !inField) {
        e.preventDefault()
        e.stopPropagation()
        void compile()
      } else if (key === "j") {
        e.preventDefault()
        void syncToPdf()
      } else if (key === "\\") {
        e.preventDefault()
        set((s) => ({ sidebarOpen: !s.sidebarOpen }))
      }
    }
    // Leaving the window (e.g. to run an AI CLI) writes everything to disk right away.
    const onBlur = () => void editor.flush()
    window.addEventListener("keydown", onKey, true)
    window.addEventListener("blur", onBlur)
    const unlisten = getCurrentWindow().onCloseRequested(() => editor.flush())
    return () => {
      window.removeEventListener("keydown", onKey, true)
      window.removeEventListener("blur", onBlur)
      void unlisten.then((f) => f())
    }
  }, [])
}

/** Dropping image files onto the window opens the insert-image dialog. */
function useImageDrop() {
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type !== "drop" || !get().root || !get().openFile) return
      const image = e.payload.paths.find(isImage)
      if (!image) {
        if (e.payload.paths.length) toast("only images can be dropped into the editor")
        return
      }
      const { x, y } = e.payload.position.toLogical(window.devicePixelRatio)
      set({ imageInsert: { source: { kind: "file", path: image }, pos: editor.posAtCoords(x, y) } })
    })
    return () => void unlisten.then((f) => f())
  }, [])
}

/** Collapses the sidebar to its rail while comparing commits, then restores it. */
function useCompareCollapse(comparing: boolean) {
  const reopen = useRef(false)
  useEffect(() => {
    if (comparing) {
      reopen.current = get().sidebarOpen
      set({ sidebarOpen: false })
    } else if (reopen.current) {
      reopen.current = false
      set({ sidebarOpen: true })
    }
  }, [comparing])
}

let initialChecked = false

export default function App() {
  const root = useStore((s) => s.root)
  const comparing = useStore((s) => s.compare !== null)
  const previewFile = useStore((s) => s.previewFile)
  useShortcuts()
  useImageDrop()
  useCompareCollapse(comparing)

  useEffect(() => {
    api.tectonicPath().then((p) => set({ tectonicMissing: !p }))
    void installMenu()
    if (!initialChecked) {
      initialChecked = true
      api.initialProject().then((p) => {
        if (p) void openProject(p)
      })
      setTimeout(() => void checkForUpdates(false), 3000)
    }
  }, [])

  if (!root)
    return (
      <>
        <Welcome />
        <Toast />
      </>
    )

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <SidebarColumn />
        <PanelGroup direction="horizontal" autoSaveId="aporia:panes" className="min-w-0 flex-1">
          <Panel defaultSize={52} minSize={25}>
            {comparing ? <CompareView /> : previewFile ? <FilePreview path={previewFile} /> : <EditorPane />}
          </Panel>
          <PanelResizeHandle />
          <Panel defaultSize={48} minSize={20}>
            <PdfViewer />
          </Panel>
        </PanelGroup>
      </div>
      <ImageDialog />
      <Toast />
    </div>
  )
}
