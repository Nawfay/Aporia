import { getCurrentWebview } from "@tauri-apps/api/webview"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { useEffect, useRef } from "react"
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels"
import { CompareView } from "./components/CompareView"
import { EditorPane } from "./components/EditorPane"
import { FilePreview } from "./components/FilePreview"
import { HistoryModal } from "./components/HistoryModal"
import { ImageDialog } from "./components/ImageDialog"
import { RightPane } from "./components/RightPane"
import { SettingsModal } from "./components/SettingsModal"
import { SidebarColumn } from "./components/Sidebar"
import { TerminalPanel } from "./components/TerminalPanel"
import { TopBar } from "./components/TopBar"
import { Toast } from "./components/Toast"
import { Welcome } from "./components/Welcome"
import { editor } from "./editor/controller"
import { api } from "./lib/api"
import { popupCopyMenu } from "./lib/contextMenu"
import { flushAllHistory } from "./lib/history"
import { getKeybind, matchesAccelerator } from "./lib/keybinds"
import { isImage } from "./lib/utils"
import { installMenu } from "./menu"
import { get, set, toast, useStore } from "./store"
import { checkForUpdates } from "./updater"
import { compile, openProject, syncToPdf } from "./workspace"

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (get().showSettings) return
      const inField = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement
      if (matchesAccelerator(e, getKeybind("settings"))) {
        e.preventDefault()
        set({ showSettings: true })
      } else if (matchesAccelerator(e, getKeybind("save"))) {
        e.preventDefault()
        void editor.flush().then(() => compile())
      } else if (!inField && matchesAccelerator(e, getKeybind("compile"))) {
        e.preventDefault()
        e.stopPropagation()
        void compile()
      } else if (matchesAccelerator(e, getKeybind("syncToPdf"))) {
        e.preventDefault()
        void syncToPdf()
      } else if (matchesAccelerator(e, getKeybind("toggleSidebar"))) {
        e.preventDefault()
        set((s) => ({ sidebarOpen: !s.sidebarOpen }))
      } else if (get().root && matchesAccelerator(e, getKeybind("toggleTerminal"))) {
        e.preventDefault()
        e.stopPropagation()
        set((s) => ({ terminalOpen: !s.terminalOpen }))
      } else if (get().root && matchesAccelerator(e, getKeybind("saveBlurb"))) {
        e.preventDefault()
        editor.saveSelectionAsBlurb()
      }
    }
    // Leaving the window (e.g. to run an AI CLI) writes everything to disk right away.
    const onBlur = () => {
      void editor.flush()
      void flushAllHistory()
    }
    window.addEventListener("keydown", onKey, true)
    window.addEventListener("blur", onBlur)
    const unlisten = getCurrentWindow().onCloseRequested(() => Promise.all([editor.flush(), flushAllHistory()]).then(() => {}))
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

/** Collapses the sidebar to its rail whenever a commit comparison is opened or switched, then restores it on close. */
function useCompareCollapse(compareKey: string | null) {
  const reopen = useRef(false)
  const prevKey = useRef<string | null>(null)
  useEffect(() => {
    if (compareKey) {
      if (get().collapseSidebarOnCompare) {
        if (!prevKey.current) reopen.current = get().sidebarOpen
        else if (get().sidebarOpen) reopen.current = true
        set({ sidebarOpen: false })
      }
    } else if (prevKey.current && reopen.current) {
      reopen.current = false
      set({ sidebarOpen: true })
    }
    prevKey.current = compareKey
  }, [compareKey])
}

let initialChecked = false

export default function App() {
  const root = useStore((s) => s.root)
  const compare = useStore((s) => s.compare)
  const comparing = compare !== null
  const compareKey = compare ? `${compare.from}->${compare.to ?? ""}` : null
  const previewFile = useStore((s) => s.previewFile)
  const terminalDock = useStore((s) => s.terminalDock)
  useShortcuts()
  useImageDrop()
  useCompareCollapse(compareKey)

  useEffect(() => {
    const onContext = (e: MouseEvent) => {
      if (e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
        return
      }
      e.preventDefault()
      const sel = window.getSelection()?.toString()
      if (sel && sel.trim().length > 0) {
        void popupCopyMenu(sel)
      }
    }
    window.addEventListener("contextmenu", onContext)
    return () => window.removeEventListener("contextmenu", onContext)
  }, [])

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
        <SettingsModal />
        <Toast />
      </>
    )

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <SidebarColumn />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <PanelGroup direction="horizontal" autoSaveId="aporia:panes" className="min-h-0 min-w-0 flex-1">
            <Panel defaultSize={52} minSize={25}>
              <div className="flex h-full flex-col">
                <div className="min-h-0 flex-1">
                  {comparing ? <CompareView /> : previewFile ? <FilePreview path={previewFile} /> : <EditorPane />}
                </div>
                {terminalDock === "editor" && <TerminalPanel />}
              </div>
            </Panel>
            <PanelResizeHandle />
            <Panel defaultSize={48} minSize={20}>
              <div className="flex h-full flex-col">
                <div className="min-h-0 flex-1">
                  <RightPane />
                </div>
                {terminalDock === "right" && <TerminalPanel />}
              </div>
            </Panel>
          </PanelGroup>
          {terminalDock === "bottom" && <TerminalPanel />}
        </div>
      </div>
      <ImageDialog />
      <HistoryModal />
      <SettingsModal />
      <Toast />
    </div>
  )
}
