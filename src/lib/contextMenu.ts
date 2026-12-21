import { Menu, MenuItem, PredefinedMenuItem, Submenu } from "@tauri-apps/api/menu"
import { api } from "@/lib/api"
import { getKeybind } from "@/lib/keybinds"
import { basename, copyToClipboard, dirname, ext, isMac, isPreviewable, isText } from "@/lib/utils"
import { get, openInRightPane, set, toast } from "@/store"
import { deleteEntry, moveEntry, setMainFile } from "@/workspace"

let activeMenu: Menu | null = null

export type PathMenuOpts = {
  path: string
  rel?: string
  isDir?: boolean
  isMain?: boolean
  onRename?: () => void
}

/** Shows a native OS context menu at the cursor for a file or folder path. */
export async function popupPathMenu(opts: PathMenuOpts) {
  const { path, rel, isDir = false, isMain = false, onRename } = opts
  const prev = activeMenu
  activeMenu = null
  if (prev) void prev.close().catch(() => {})

  const items: (MenuItem | PredefinedMenuItem | Submenu)[] = []
  const root = get().root
  const isEntry = !!rel && !!root && path !== root

  if (onRename) {
    items.push(
      await MenuItem.new({
        text: "Rename Paper…",
        action: onRename,
      }),
      await PredefinedMenuItem.new({ item: "Separator" }),
    )
  }

  if (isDir) {
    items.push(
      await MenuItem.new({
        text: "New File…",
        action: () => set({ sidebarTab: "files", sidebarOpen: true, creating: { kind: "file", dir: path } }),
      }),
      await MenuItem.new({
        text: "New Folder…",
        action: () => set({ sidebarTab: "files", sidebarOpen: true, creating: { kind: "folder", dir: path } }),
      }),
      await PredefinedMenuItem.new({ item: "Separator" }),
    )
  }

  if (!isDir && (isText(path) || isPreviewable(path))) {
    items.push(
      await MenuItem.new({
        text: "Open in Right Pane",
        action: () => openInRightPane(path),
      }),
      await PredefinedMenuItem.new({ item: "Separator" }),
    )
  }

  if (isEntry) {
    items.push(
      await MenuItem.new({
        text: "Rename…",
        action: () => set({ sidebarTab: "files", sidebarOpen: true, renamingPath: path }),
      }),
    )

    // Build "Move to ▸" submenu with Project Root + every valid destination folder
    const curParent = dirname(path)
    const folders = get().tree.filter(
      (e) =>
        e.isDir &&
        e.path !== curParent &&
        e.path !== path &&
        !(isDir && e.path.startsWith(path + "/")),
    )
    const moveTargets: MenuItem[] = []
    if (curParent !== root) {
      moveTargets.push(
        await MenuItem.new({
          text: `${basename(root)} (root)`,
          action: () => {
            void moveEntry(path, `${root}/${basename(path)}`, isDir)
              .then(() => toast(`moved to ${basename(root)}`))
              .catch((e) => toast(String(e).replace(/^Error: /, "")))
          },
        }),
      )
    }
    for (const f of folders) {
      moveTargets.push(
        await MenuItem.new({
          text: f.rel,
          action: () => {
            void moveEntry(path, `${f.path}/${basename(path)}`, isDir)
              .then(() => toast(`moved to ${f.rel}`))
              .catch((e) => toast(String(e).replace(/^Error: /, "")))
          },
        }),
      )
    }
    if (moveTargets.length > 0) {
      items.push(await Submenu.new({ text: "Move to", items: moveTargets }))
    }
    items.push(await PredefinedMenuItem.new({ item: "Separator" }))
  }

  items.push(
    await MenuItem.new({
      text: "Copy Path",
      action: () => {
        void copyToClipboard(path).then((ok) => ok && toast("copied path"))
      },
    }),
  )

  if (rel && rel !== path) {
    items.push(
      await MenuItem.new({
        text: "Copy Relative Path",
        action: () => {
          void copyToClipboard(rel).then((ok) => ok && toast("copied relative path"))
        },
      }),
    )
  }

  items.push(await PredefinedMenuItem.new({ item: "Separator" }))
  items.push(
    await MenuItem.new({
      text: isMac ? "Reveal in Finder" : "Show in File Manager",
      action: () => {
        void api.reveal(path)
      },
    }),
  )

  if (!isDir && ext(path) === "tex" && !isMain) {
    items.push(
      await MenuItem.new({
        text: "Set as Main File",
        action: () => setMainFile(path),
      }),
    )
  }

  if (isEntry) {
    items.push(
      await PredefinedMenuItem.new({ item: "Separator" }),
      await MenuItem.new({
        text: isDir ? "Delete Folder…" : "Delete…",
        action: () => {
          void deleteEntry(path, isDir).catch((e) => toast(String(e).replace(/^Error: /, "")))
        },
      }),
    )
  }

  const menu = await Menu.new({ items })
  activeMenu = menu
  await menu.popup()
}

/** Native OS right-click menu inside the text editor (useful writing/editing actions only, no WebKit clutter). */
export async function popupEditorMenu(opts: {
  hasSelection: boolean
  isTex: boolean
  hasSynctex: boolean
  onSaveBlurb: () => void
  onWrap: (cmd: "textbf" | "textit" | "texttt") => void
  onToggleComment: () => void
  onFind: () => void
  onSyncToPdf: () => void
}) {
  const prev = activeMenu
  activeMenu = null
  if (prev) void prev.close().catch(() => {})

  const items: (MenuItem | PredefinedMenuItem)[] = [
    await MenuItem.new({
      text: opts.hasSelection ? "Save Selection as Blurb" : "Save Line as Blurb",
      accelerator: getKeybind("saveBlurb"),
      action: opts.onSaveBlurb,
    }),
  ]

  if (opts.isTex) {
    items.push(await PredefinedMenuItem.new({ item: "Separator" }))
    if (opts.hasSelection) {
      items.push(
        await MenuItem.new({ text: "Bold", accelerator: "CmdOrCtrl+B", action: () => opts.onWrap("textbf") }),
        await MenuItem.new({ text: "Italic", accelerator: "CmdOrCtrl+I", action: () => opts.onWrap("textit") }),
        await MenuItem.new({ text: "Monospace", action: () => opts.onWrap("texttt") }),
      )
    }
    items.push(await MenuItem.new({ text: "Toggle Comment", action: opts.onToggleComment }))
  }

  items.push(
    await PredefinedMenuItem.new({ item: "Separator" }),
    await PredefinedMenuItem.new({ item: "Cut" }),
    await PredefinedMenuItem.new({ item: "Copy" }),
    await PredefinedMenuItem.new({ item: "Paste" }),
    await PredefinedMenuItem.new({ item: "Separator" }),
    await PredefinedMenuItem.new({ item: "Undo" }),
    await PredefinedMenuItem.new({ item: "Redo" }),
    await PredefinedMenuItem.new({ item: "SelectAll" }),
    await PredefinedMenuItem.new({ item: "Separator" }),
    await MenuItem.new({
      text: "Find and Replace…",
      accelerator: getKeybind("find"),
      action: opts.onFind,
    }),
  )

  if (opts.hasSynctex) {
    items.push(
      await MenuItem.new({
        text: "Show in PDF",
        accelerator: getKeybind("syncToPdf"),
        action: opts.onSyncToPdf,
      }),
    )
  }

  const menu = await Menu.new({ items })
  activeMenu = menu
  await menu.popup()
}

/** Native OS context menu on the top-bar terminal button. */
export async function popupTerminalMenu(opts: {
  open: boolean
  count: number
  onToggle: () => void
  onNew: () => void
  onKillAll: () => void
}) {
  const prev = activeMenu
  activeMenu = null
  if (prev) void prev.close().catch(() => {})

  const items: (MenuItem | PredefinedMenuItem)[] = [
    await MenuItem.new({
      text: opts.open ? "Hide Terminal" : "Show Terminal",
      accelerator: getKeybind("toggleTerminal"),
      action: opts.onToggle,
    }),
    await MenuItem.new({
      text: "New Terminal",
      action: opts.onNew,
    }),
    await PredefinedMenuItem.new({ item: "Separator" }),
    await MenuItem.new({
      text: opts.count > 1 ? `Kill All Terminals (${opts.count})` : "Kill All Terminals",
      enabled: opts.count > 0,
      action: opts.onKillAll,
    }),
  ]

  const menu = await Menu.new({ items })
  activeMenu = menu
  await menu.popup()
}

/** Native OS context menu on an individual terminal tab. */
export async function popupTermTabMenu(opts: {
  sessionId?: string
  onRename: () => void
  onLinkSession: () => void
  onClose: () => void
}) {
  const prev = activeMenu
  activeMenu = null
  if (prev) void prev.close().catch(() => {})

  const items: (MenuItem | PredefinedMenuItem)[] = [
    await MenuItem.new({ text: "Rename Tab…", action: opts.onRename }),
    await MenuItem.new({ text: opts.sessionId ? "Edit Session ID…" : "Link Session ID…", action: opts.onLinkSession }),
  ]
  if (opts.sessionId) {
    items.push(
      await MenuItem.new({
        text: "Copy Session ID",
        action: () => {
          void copyToClipboard(opts.sessionId!).then((ok) => ok && toast("copied session id"))
        },
      }),
    )
  }
  items.push(
    await PredefinedMenuItem.new({ item: "Separator" }),
    await MenuItem.new({ text: "Close Tab", action: opts.onClose }),
  )

  const menu = await Menu.new({ items })
  activeMenu = menu
  await menu.popup()
}

/** Minimal native Copy menu for selected text (PDF viewer, Markdown, logs) without browser Reload clutter. */
export async function popupCopyMenu(text: string) {
  const prev = activeMenu
  activeMenu = null
  if (prev) void prev.close().catch(() => {})

  const menu = await Menu.new({
    items: [
      await MenuItem.new({
        text: "Copy",
        accelerator: "CmdOrCtrl+C",
        action: () => {
          void copyToClipboard(text).then((ok) => ok && toast("copied"))
        },
      }),
    ],
  })
  activeMenu = menu
  await menu.popup()
}
