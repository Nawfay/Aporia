import { getVersion } from "@tauri-apps/api/app"
import { CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu } from "@tauri-apps/api/menu"
import { editor } from "./editor/controller"
import { api } from "./lib/api"
import { getKeybind, onKeybindsChange, type KeybindId } from "./lib/keybinds"
import { basename, storage } from "./lib/utils"
import { get, set, setTheme, toast, useStore, type SidebarTab } from "./store"
import { checkForUpdates } from "./updater"
import {
  closeProject,
  compareWorkingTree,
  compile,
  exportFlatTex,
  exportOptions,
  exportPdf,
  exportSourceZip,
  gitAction,
  openProject,
  pickFolder,
  recentProjects,
  setExportOptions,
  setMainFile,
  syncToPdf,
} from "./workspace"
import { open as openDialog } from "@tauri-apps/plugin-dialog"

const sep = () => PredefinedMenuItem.new({ item: "Separator" })

/** Runs a menu action, surfacing failures as a toast instead of an unhandled rejection. */
const safely = (fn: () => unknown) => () => {
  void (async () => {
    try {
      await fn()
    } catch (e) {
      toast(String(e).replace(/^Error: /, ""))
    }
  })()
}

export async function newPaper() {
  const dir = await pickFolder("Choose a folder for the new paper")
  if (!dir) return
  await api.newProject(dir)
  await openProject(dir)
}

export async function openFolder() {
  const dir = await pickFolder("Open a paper")
  if (dir) await openProject(dir)
}

async function insertImageFromDisk() {
  const path = await openDialog({
    multiple: false,
    title: "Insert image",
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "pdf", "eps"] }],
  })
  if (typeof path === "string") set({ imageInsert: { source: { kind: "file", path }, pos: editor.cursorPos } })
}

const SNIPPETS = {
  figure: {
    text: "\\begin{figure}[t]\n  \\centering\n  \\includegraphics[width=\\linewidth]{}\n  \\caption{}\n  \\label{fig:}\n\\end{figure}",
    cursor: "\\begin{figure}[t]\n  \\centering\n  \\includegraphics[width=\\linewidth]{".length,
  },
  table: {
    text: "\\begin{table}[t]\n  \\centering\n  \\caption{}\n  \\label{tab:}\n  \\begin{tabular}{ll}\n    \\hline\n    A & B \\\\\n    \\hline\n    1 & 2 \\\\\n    \\hline\n  \\end{tabular}\n\\end{table}",
    cursor: "\\begin{table}[t]\n  \\centering\n  \\caption{".length,
  },
  equation: {
    text: "\\begin{equation}\n  \n  \\label{eq:}\n\\end{equation}",
    cursor: "\\begin{equation}\n  ".length,
  },
}

function showTab(tab: SidebarTab) {
  set({ sidebarTab: tab, sidebarOpen: true })
}

let recentMenu: Submenu | null = null

/** Rebuilds File › Open Recent from the stored list. */
export async function refreshRecentMenu() {
  if (!recentMenu) return
  for (const item of await recentMenu.items()) await recentMenu.remove(item)
  const recents = recentProjects()
  if (recents.length === 0) {
    await recentMenu.append(await MenuItem.new({ text: "No Recent Papers", enabled: false }))
    return
  }
  for (const root of recents) {
    await recentMenu.append(
      await MenuItem.new({ text: `${basename(root)} — ${root.replace(/^\/Users\/[^/]+/, "~")}`, action: safely(() => openProject(root)) }),
    )
  }
}

let installed = false

export async function installMenu() {
  if (installed) return
  installed = true

  const opts = exportOptions()
  const exportHash = await CheckMenuItem.new({
    text: "Add Commit ID to File Name",
    checked: opts.withHash,
    action: () => {
      const o = { ...exportOptions(), withHash: !exportOptions().withHash }
      setExportOptions(o)
      void exportHash.setChecked(o.withHash)
    },
  })
  const exportReveal = await CheckMenuItem.new({
    text: "Show in Finder After Export",
    checked: opts.reveal,
    action: () => {
      const o = { ...exportOptions(), reveal: !exportOptions().reveal }
      setExportOptions(o)
      void exportReveal.setChecked(o.reveal)
    },
  })

  // Items whose accelerators track user-customized keybinds.
  const accelItems: Partial<Record<KeybindId, MenuItem | CheckMenuItem>> = {}
  const bind = <T extends MenuItem | CheckMenuItem>(id: KeybindId, item: T) => {
    accelItems[id] = item
    return item
  }

  const sidebarItem = bind(
    "toggleSidebar",
    await CheckMenuItem.new({
      text: "Sidebar",
      accelerator: getKeybind("toggleSidebar"),
      action: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
    }),
  )
  const problemsItem = bind(
    "problems",
    await CheckMenuItem.new({
      text: "Problems",
      accelerator: getKeybind("problems"),
      action: () => set((s) => ({ showProblems: !s.showProblems })),
    }),
  )
  const terminalItem = bind(
    "toggleTerminal",
    await CheckMenuItem.new({
      text: "Agent Terminal",
      accelerator: getKeybind("toggleTerminal"),
      action: () => {
        if (get().root) set((s) => ({ terminalOpen: !s.terminalOpen }))
      },
    }),
  )
  const darkItem = await CheckMenuItem.new({ text: "Dark Mode", action: () => setTheme(!get().dark) })
  const darkPdfItem = await CheckMenuItem.new({
    text: "Dark PDF Pages",
    action: () => {
      storage.set("aporia:pdfInvert", !get().pdfInvert)
      set({ pdfInvert: !get().pdfInvert })
    },
  })
  const mdPreviewItem = await CheckMenuItem.new({
    text: "Render Markdown by Default",
    action: () => {
      const next = !get().mdPreviewDefault
      storage.set("aporia:mdPreview", next)
      set({ mdPreviewDefault: next })
    },
  })
  const autoAcceptItem = await CheckMenuItem.new({
    text: "Auto-Accept External Edits",
    action: () => {
      const next = !get().autoAcceptExternal
      storage.set("aporia:autoAccept", next)
      set({ autoAcceptExternal: next })
      if (next) editor.acceptAllExternal()
    },
  })
  const autoItem = await CheckMenuItem.new({
    text: "Compile Automatically",
    action: () => {
      storage.set("aporia:autocompile", !get().autoCompile)
      set({ autoCompile: !get().autoCompile })
    },
  })

  recentMenu = await Submenu.new({ text: "Open Recent", items: [] })
  await refreshRecentMenu()

  // Items that need an open project.
  const projectItems: (MenuItem | CheckMenuItem | Submenu)[] = []
  const p = <T extends MenuItem | CheckMenuItem | Submenu>(item: T) => {
    projectItems.push(item)
    return item
  }

  const version = await getVersion().catch(() => "0.1.1")
  const menu = await Menu.new({
    items: [
      await Submenu.new({
        text: "Aporia",
        items: [
          await PredefinedMenuItem.new({ item: { About: { name: "Aporia", version } } }),
          await MenuItem.new({
            text: "Check for Updates…",
            action: safely(() => checkForUpdates(true)),
          }),
          bind(
            "settings",
            await MenuItem.new({
              text: "Settings & Shortcuts…",
              accelerator: getKeybind("settings"),
              action: () => set((s) => ({ showSettings: !s.showSettings })),
            }),
          ),
          await sep(),
          await MenuItem.new({
            text: "Install 'aporia' Command in PATH…",
            action: safely(async () => {
              const path = await api.installCli()
              toast(`installed at ${path}`)
            }),
          }),
          await sep(),
          await PredefinedMenuItem.new({ item: "Services" }),
          await sep(),
          await PredefinedMenuItem.new({ item: "Hide" }),
          await PredefinedMenuItem.new({ item: "HideOthers" }),
          await PredefinedMenuItem.new({ item: "ShowAll" }),
          await sep(),
          await PredefinedMenuItem.new({ item: "Quit" }),
        ],
      }),
      await Submenu.new({
        text: "File",
        items: [
          bind("newPaper", await MenuItem.new({ text: "New Paper…", accelerator: getKeybind("newPaper"), action: safely(newPaper) })),
          p(
            bind(
              "newFile",
              await MenuItem.new({
                text: "New File…",
                accelerator: getKeybind("newFile"),
                action: () => set({ sidebarTab: "files", sidebarOpen: true, creating: { kind: "file" } }),
              }),
            ),
          ),
          p(
            await MenuItem.new({
              text: "New Folder…",
              action: () => set({ sidebarTab: "files", sidebarOpen: true, creating: { kind: "folder" } }),
            }),
          ),
          bind("openPaper", await MenuItem.new({ text: "Open…", accelerator: getKeybind("openPaper"), action: safely(openFolder) })),
          recentMenu,
          await sep(),
          p(
            bind(
              "save",
              await MenuItem.new({
                text: "Save",
                accelerator: getKeybind("save"),
                action: safely(async () => {
                  await editor.flush()
                  await compile()
                }),
              }),
            ),
          ),
          await sep(),
          p(
            await Submenu.new({
              text: "Export",
              items: [
                bind("exportPdf", await MenuItem.new({ text: "PDF…", accelerator: getKeybind("exportPdf"), action: safely(exportPdf) })),
                await MenuItem.new({ text: "Source .zip for arXiv…", action: safely(exportSourceZip) }),
                await MenuItem.new({ text: "Single .tex File…", action: safely(exportFlatTex) }),
                await sep(),
                exportHash,
                exportReveal,
              ],
            }),
          ),
          await sep(),
          p(await MenuItem.new({ text: "Rename Paper…", action: () => set({ renamingProject: true }) })),
          p(bind("closePaper", await MenuItem.new({ text: "Close Paper", accelerator: getKeybind("closePaper"), action: closeProject }))),
          await PredefinedMenuItem.new({ item: "CloseWindow" }),
        ],
      }),
      await Submenu.new({
        text: "Edit",
        items: [
          await PredefinedMenuItem.new({ item: "Undo" }),
          await PredefinedMenuItem.new({ item: "Redo" }),
          await sep(),
          await PredefinedMenuItem.new({ item: "Cut" }),
          await PredefinedMenuItem.new({ item: "Copy" }),
          await PredefinedMenuItem.new({ item: "Paste" }),
          await PredefinedMenuItem.new({ item: "SelectAll" }),
          await sep(),
          p(bind("find", await MenuItem.new({ text: "Find and Replace…", accelerator: getKeybind("find"), action: () => editor.find() }))),
          p(
            bind(
              "saveBlurb",
              await MenuItem.new({
                text: "Save Selection as Blurb",
                accelerator: getKeybind("saveBlurb"),
                action: () => editor.saveSelectionAsBlurb(),
              }),
            ),
          ),
        ],
      }),
      p(
        await Submenu.new({
          text: "Insert",
          items: [
            bind(
              "insertImage",
              await MenuItem.new({ text: "Image…", accelerator: getKeybind("insertImage"), action: safely(insertImageFromDisk) }),
            ),
            await MenuItem.new({
              text: "Figure",
              action: () => editor.insertBlock(SNIPPETS.figure.text, null, SNIPPETS.figure.cursor),
            }),
            await MenuItem.new({
              text: "Table",
              action: () => editor.insertBlock(SNIPPETS.table.text, null, SNIPPETS.table.cursor),
            }),
            await MenuItem.new({
              text: "Equation",
              action: () => editor.insertBlock(SNIPPETS.equation.text, null, SNIPPETS.equation.cursor),
            }),
          ],
        }),
      ),
      await Submenu.new({
        text: "View",
        items: [
          sidebarItem,
          bind("tabFiles", await MenuItem.new({ text: "Files", accelerator: getKeybind("tabFiles"), action: () => showTab("files") })),
          bind("tabOutline", await MenuItem.new({ text: "Outline", accelerator: getKeybind("tabOutline"), action: () => showTab("outline") })),
          bind("tabGit", await MenuItem.new({ text: "Git", accelerator: getKeybind("tabGit"), action: () => showTab("git") })),
          bind("tabBlurbs", await MenuItem.new({ text: "Blurbs", accelerator: getKeybind("tabBlurbs"), action: () => showTab("blurbs") })),
          await sep(),
          problemsItem,
          p(terminalItem),
          p(bind("syncToPdf", await MenuItem.new({ text: "Show Cursor in PDF", accelerator: getKeybind("syncToPdf"), action: safely(syncToPdf) }))),
          await sep(),
          darkItem,
          darkPdfItem,
          mdPreviewItem,
          autoAcceptItem,
          await sep(),
          await PredefinedMenuItem.new({ item: "Fullscreen" }),
        ],
      }),
      p(
        await Submenu.new({
          text: "Build",
          items: [
            bind("compile", await MenuItem.new({ text: "Compile", accelerator: getKeybind("compile"), action: safely(compile) })),
            autoItem,
            await sep(),
            await MenuItem.new({
              text: "Use Current File as Main",
              action: () => {
                const f = get().openFile
                if (f?.endsWith(".tex")) setMainFile(f)
              },
            }),
            await MenuItem.new({
              text: "Show PDF in Finder",
              action: safely(async () => {
                const pdf = get().pdfPath
                if (pdf) await api.reveal(pdf)
              }),
            }),
          ],
        }),
      ),
      p(
        await Submenu.new({
          text: "Git",
          items: [
            bind(
              "commit",
              await MenuItem.new({
                text: "Commit…",
                accelerator: getKeybind("commit"),
                action: () => set((s) => ({ sidebarTab: "git", sidebarOpen: true, focusCommit: s.focusCommit + 1 })),
              }),
            ),
            await MenuItem.new({ text: "Pull", action: safely(() => gitAction("pull")) }),
            await MenuItem.new({ text: "Push", action: safely(() => gitAction("push")) }),
            await sep(),
            bind(
              "headDiff",
              await MenuItem.new({
                text: "Changes Since Last Commit",
                accelerator: getKeybind("headDiff"),
                action: () => (get().diffMode?.kind === "head" ? editor.exitHeadDiff() : void editor.showHeadDiff()),
              }),
            ),
            await MenuItem.new({ text: "Compare Versions…", action: compareWorkingTree }),
          ],
        }),
      ),
      await Submenu.new({
        text: "Window",
        items: [
          await PredefinedMenuItem.new({ item: "Minimize" }),
          await PredefinedMenuItem.new({ item: "Maximize" }),
          await sep(),
          await PredefinedMenuItem.new({ item: "BringAllToFront" }),
        ],
      }),
    ],
  })
  await menu.setAsAppMenu()

  // Keep check marks and enabled states in step with the app.
  const sync = (s: ReturnType<typeof get>) => {
    void sidebarItem.setChecked(s.sidebarOpen)
    void problemsItem.setChecked(s.showProblems)
    void terminalItem.setChecked(s.terminalOpen)
    void darkItem.setChecked(s.dark)
    void darkPdfItem.setChecked(s.pdfInvert)
    void mdPreviewItem.setChecked(s.mdPreviewDefault)
    void autoAcceptItem.setChecked(s.autoAcceptExternal)
    void autoItem.setChecked(s.autoCompile)
  }
  sync(get())
  onKeybindsChange(() => {
    for (const [id, item] of Object.entries(accelItems) as [KeybindId, MenuItem | CheckMenuItem][]) {
      void item.setAccelerator(getKeybind(id))
    }
  })
  useStore.subscribe((s, prev) => {
    if (
      s.sidebarOpen !== prev.sidebarOpen ||
      s.showProblems !== prev.showProblems ||
      s.terminalOpen !== prev.terminalOpen ||
      s.dark !== prev.dark ||
      s.pdfInvert !== prev.pdfInvert ||
      s.mdPreviewDefault !== prev.mdPreviewDefault ||
      s.autoAcceptExternal !== prev.autoAcceptExternal ||
      s.autoCompile !== prev.autoCompile
    )
      sync(s)
    if (s.root !== prev.root) {
      for (const item of projectItems) void item.setEnabled(s.root !== null)
      void refreshRecentMenu()
    }
  })
  for (const item of projectItems) void item.setEnabled(get().root !== null)
}
