import { relaunch } from "@tauri-apps/plugin-process"
import { check, type Update } from "@tauri-apps/plugin-updater"
import { editor } from "./editor/controller"
import { toast } from "./store"

let busy = false

async function install(update: Update) {
  if (busy) return
  busy = true
  try {
    toast(`downloading Aporia ${update.version}…`)
    await update.downloadAndInstall()
    await editor.flush()
    await relaunch()
  } catch (e) {
    toast(`update failed: ${String(e).replace(/^Error: /, "")}`)
  } finally {
    busy = false
  }
}

export async function checkForUpdates(interactive = false) {
  if (busy) return
  if (import.meta.env.DEV && !interactive) return
  try {
    const update = await check()
    if (!update) {
      if (interactive) toast("Aporia is up to date")
      return
    }
    toast(`Aporia ${update.version} available`, {
      label: "install & restart",
      run: () => void install(update),
    })
  } catch (e) {
    if (interactive) toast(`update check failed: ${String(e).replace(/^Error: /, "")}`)
  }
}
