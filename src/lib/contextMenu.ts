import { Menu, MenuItem, PredefinedMenuItem } from "@tauri-apps/api/menu"
import { api } from "@/lib/api"
import { copyToClipboard, ext, isMac, isPreviewable, isText } from "@/lib/utils"
import { openInRightPane, set, toast } from "@/store"
import { setMainFile } from "@/workspace"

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

  const items: (MenuItem | PredefinedMenuItem)[] = []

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

  const menu = await Menu.new({ items })
  activeMenu = menu
  await menu.popup()
}
