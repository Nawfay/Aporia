import { ask, open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog"
import { editor } from "./editor/controller"
import { syncTermRoot } from "./terminal/sessions"
import { api } from "./lib/api"
import { clearBlurbs, loadBlurbs, removeBlurbPaths, renameBlurbPaths } from "./lib/blurbs"
import { clearHistorySession, loadHistoryConfig } from "./lib/history"
import { detectMain, flatten } from "./lib/latex"
import { basename, debounce, dirname, ext, isText, relative, storage } from "./lib/utils"
import { get, set, toast, type ImageSource } from "./store"

const RECENTS = "aporia:recent"
const MAX_RECENTS = 8

let unlisten: (() => void) | null = null

export function recentProjects(): string[] {
  return storage.get<string[]>(RECENTS, [])
}

function rememberProject(root: string) {
  storage.set(RECENTS, [root, ...recentProjects().filter((r) => r !== root)].slice(0, MAX_RECENTS))
}

export function forgetProject(root: string) {
  storage.set(
    RECENTS,
    recentProjects().filter((r) => r !== root),
  )
}

function migratePathKey(prefix: string, oldRoot: string, newRoot: string) {
  const saved = storage.get<string | null>(`${prefix}:${oldRoot}`, null)
  if (saved && saved.startsWith(oldRoot + "/")) {
    storage.set(`${prefix}:${newRoot}`, newRoot + saved.slice(oldRoot.length))
  }
  try {
    localStorage.removeItem(`${prefix}:${oldRoot}`)
  } catch {}
}

export async function renameProject(oldRoot: string, newName: string) {
  const trimmed = newName.trim()
  if (!trimmed || trimmed === basename(oldRoot)) return oldRoot

  const isCurrent = get().root === oldRoot
  if (isCurrent) await editor.flush()

  const newRoot = await api.renameProject(oldRoot, trimmed)
  if (newRoot === oldRoot) return oldRoot

  // Keep recents list and saved main/last file paths in sync.
  const recents = recentProjects()
  if (recents.includes(oldRoot)) {
    storage.set(
      RECENTS,
      recents.map((r) => (r === oldRoot ? newRoot : r)),
    )
  }
  migratePathKey("aporia:main", oldRoot, newRoot)
  migratePathKey("aporia:last", oldRoot, newRoot)

  if (isCurrent) {
    await openProject(newRoot)
  }
  toast(`renamed to ${basename(newRoot)}`)
  return newRoot
}

export async function pickFolder(title: string) {
  const dir = await openDialog({ directory: true, multiple: false, title })
  return typeof dir === "string" ? dir : null
}

export async function openProject(root: string) {
  const tree = await api.listTree(root)
  const textPaths = tree.filter((e) => !e.isDir && isText(e.path)).map((e) => e.path)
  const texts = await api.readTexts(textPaths)

  editor.reset(texts)
  syncTermRoot(root)
  const savedMain = storage.get<string | null>(`aporia:main:${root}`, null)
  const mainFile = savedMain && texts[savedMain] !== undefined ? savedMain : detectMain(root, texts)
  const [cached] = await Promise.all([
    mainFile ? api.cachedBuild(root, mainFile).catch(() => null) : Promise.resolve(null),
    loadBlurbs(root),
    loadHistoryConfig(root),
  ])

  set({
    root,
    tree,
    texts,
    mainFile,
    openFile: null,
    previewFile: null,
    previewVersion: 0,
    rightTabs: [],
    rightActive: "__paper__",
    pending: {},
    diffMode: null,
    diagnostics: [],
    compileStatus: cached?.fresh ? "ok" : "idle",
    compileMs: null,
    compileOutput: "",
    pdfPath: cached?.pdf ?? null,
    synctexPath: cached?.synctex ?? null,
    pdfVersion: get().pdfVersion + 1,
    syncTarget: null,
    git: null,
    log: [],
    compare: null,
    imageInsert: null,
  })
  rememberProject(root)

  unlisten?.()
  unlisten = await api.onFsChanged((paths) => void onFsChanged(paths))
  await api.watchProject(root)

  const last = storage.get<string | null>(`aporia:last:${root}`, null)
  const first = last && texts[last] !== undefined ? last : mainFile
  if (first) await openFile(first)

  api.tectonicPath().then((p) => set({ tectonicMissing: !p }))
  void refreshGit()
  if (mainFile && (!cached || !cached.fresh)) void compile()
}

export function closeProject() {
  unlisten?.()
  unlisten = null
  editor.reset({})
  clearBlurbs()
  void clearHistorySession()
  syncTermRoot(null)
  set({
    root: null,
    tree: [],
    texts: {},
    mainFile: null,
    openFile: null,
    previewFile: null,
    rightTabs: [],
    rightActive: "__paper__",
    openBlurbId: null,
    terminalOpen: false,
    pdfPath: null,
    compare: null,
  })
}

export async function openFile(path: string, line?: number) {
  if (!isText(path)) return
  if (get().previewFile || get().compare) set({ previewFile: null, compare: null })
  await editor.open(path, line)
  const root = get().root
  if (root) storage.set(`aporia:last:${root}`, path)
}

export function setMainFile(path: string) {
  const root = get().root
  if (!root) return
  storage.set(`aporia:main:${root}`, path)
  set({ mainFile: path })
  void api.cachedBuild(root, path).then((cached) => {
    if (get().root !== root || get().mainFile !== path) return
    if (cached) {
      set({
        pdfPath: cached.pdf,
        synctexPath: cached.synctex ?? null,
        pdfVersion: get().pdfVersion + 1,
        ...(cached.fresh ? { compileStatus: "ok", compileMs: null } : {}),
      })
    }
    if (!cached || !cached.fresh) void compile()
  })
}

export async function createFile(path: string) {
  await api.createFile(path)
  await refreshTree()
  editor.handleExternal({ [path]: "" })
  set({ texts: { ...get().texts, [path]: "" } })
  await openFile(path)
}

export async function createFolder(path: string) {
  await api.createDir(path)
  await refreshTree()
}

function matchesPath(p: string, target: string, isDir: boolean): boolean {
  return p === target || (isDir && p.startsWith(target + "/"))
}

function remapPath(p: string, from: string, to: string, isDir: boolean): string {
  if (p === from) return to
  if (isDir && p.startsWith(from + "/")) return to + p.slice(from.length)
  return p
}

export async function moveEntry(from: string, to: string, isDir: boolean) {
  const root = get().root
  if (!root || from === to) return
  await editor.flush()
  await api.moveEntry(from, to)

  renameBlurbPaths(root, from, to, isDir)

  const st = get()
  const nextTexts: Record<string, string> = {}
  const removedOld: Record<string, null> = {}
  for (const [k, v] of Object.entries(st.texts)) {
    if (matchesPath(k, from, isDir)) {
      removedOld[k] = null
      nextTexts[remapPath(k, from, to, isDir)] = v
    } else {
      nextTexts[k] = v
    }
  }
  const nextPending: Record<string, true> = {}
  for (const k of Object.keys(st.pending)) {
    nextPending[remapPath(k, from, to, isDir)] = true
  }

  const nextMain = st.mainFile ? remapPath(st.mainFile, from, to, isDir) : null
  if (nextMain && nextMain !== st.mainFile) storage.set(`aporia:main:${root}`, nextMain)
  const nextPreview = st.previewFile ? remapPath(st.previewFile, from, to, isDir) : null
  const nextRightTabs = st.rightTabs.map((t) => remapPath(t, from, to, isDir))
  const nextRightActive = st.rightActive === "__paper__" ? "__paper__" : remapPath(st.rightActive, from, to, isDir)
  const wasOpen = st.openFile
  const nextOpen = wasOpen ? remapPath(wasOpen, from, to, isDir) : null

  editor.handleExternal(removedOld)
  set({
    texts: nextTexts,
    pending: nextPending,
    mainFile: nextMain,
    previewFile: nextPreview,
    rightTabs: nextRightTabs,
    rightActive: nextRightActive,
    renamingPath: null,
  })

  await refreshTree()
  if (nextOpen && nextOpen !== wasOpen && isText(nextOpen)) {
    await openFile(nextOpen)
  } else if (nextOpen && nextOpen !== wasOpen) {
    storage.set(`aporia:last:${root}`, nextOpen)
  }
  refreshGitSoon()
  scheduleCompile()
}

export async function renameEntry(path: string, newName: string, isDir: boolean) {
  const trimmed = newName.trim()
  if (!trimmed || trimmed === basename(path)) return
  if (trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\")) {
    throw new Error("invalid name")
  }
  const dest = `${dirname(path)}/${trimmed}`
  await moveEntry(path, dest, isDir)
}

export async function deleteEntry(path: string, isDir: boolean) {
  const root = get().root
  if (!root || path === root) return
  const name = basename(path)
  const confirmed = await ask(
    isDir ? `Delete folder "${name}" and everything inside it? This cannot be undone.` : `Delete "${name}"? This cannot be undone.`,
    { title: isDir ? "Delete Folder" : "Delete File", kind: "warning", okLabel: "Delete", cancelLabel: "Cancel" },
  )
  if (!confirmed) return

  await editor.flush()
  await api.deleteEntry(path)

  removeBlurbPaths(root, path, isDir)

  const st = get()
  const nextTexts: Record<string, string> = {}
  const removed: Record<string, null> = {}
  for (const [k, v] of Object.entries(st.texts)) {
    if (matchesPath(k, path, isDir)) removed[k] = null
    else nextTexts[k] = v
  }
  if (!isDir) removed[path] = null
  const nextPending: Record<string, true> = {}
  for (const k of Object.keys(st.pending)) {
    if (!matchesPath(k, path, isDir)) nextPending[k] = true
  }

  const nextPreview = st.previewFile && matchesPath(st.previewFile, path, isDir) ? null : st.previewFile
  const nextRightTabs = st.rightTabs.filter((t) => !matchesPath(t, path, isDir))
  const nextRightActive =
    st.rightActive !== "__paper__" && matchesPath(st.rightActive, path, isDir)
      ? (nextRightTabs[nextRightTabs.length - 1] ?? "__paper__")
      : st.rightActive

  editor.handleExternal(removed)

  const tree = await api.listTree(root)
  let nextMain = st.mainFile
  if (nextMain && matchesPath(nextMain, path, isDir)) {
    nextMain = detectMain(root, nextTexts)
    if (nextMain) storage.set(`aporia:main:${root}`, nextMain)
  }

  set({
    tree,
    texts: nextTexts,
    pending: nextPending,
    mainFile: nextMain,
    previewFile: nextPreview,
    rightTabs: nextRightTabs,
    rightActive: nextRightActive,
    openBlurbId: null,
    renamingPath: null,
  })
  toast(`deleted ${name}`)
  refreshGitSoon()
  scheduleCompile()
}

export async function refreshTree() {
  const root = get().root
  if (root) set({ tree: await api.listTree(root) })
}

async function onFsChanged(paths: string[]) {
  const root = get().root
  if (!root) return
  const textPaths = paths.filter(isText)
  const contents = await api.readTexts(textPaths)
  const changes: Record<string, string | null> = {}
  for (const p of textPaths) changes[p] = contents[p] ?? null

  const textChanged = editor.handleExternal(changes)
  if (textChanged) {
    const texts = { ...get().texts }
    for (const [p, c] of Object.entries(changes)) {
      if (c === null) delete texts[p]
      else texts[p] = editor.liveText(p) ?? c
    }
    set({ texts })
  }

  const known = new Set(get().tree.map((e) => e.path))
  const structural = paths.some((p) => !known.has(p) || changes[p] === null)
  if (structural) void refreshTree()

  const binaryChanged = paths.some((p) => !isText(p))
  const preview = get().previewFile
  const rightTabs = get().rightTabs
  if ((preview && paths.includes(preview)) || rightTabs.some((t) => paths.includes(t))) {
    set({ previewVersion: get().previewVersion + 1 })
  }
  if (textChanged || binaryChanged) scheduleCompile()
  refreshGitSoon()
}

// ---------- compile ----------

let compiling = false
let queued = false
let compileTimer: ReturnType<typeof setTimeout> | undefined

export function scheduleCompile(delay = 300) {
  if (!get().autoCompile) return
  clearTimeout(compileTimer)
  compileTimer = setTimeout(() => void compile(), delay)
}

export async function compile() {
  clearTimeout(compileTimer)
  const { root, mainFile } = get()
  if (!root || !mainFile) return
  if (compiling) {
    queued = true
    return
  }
  compiling = true
  set({ compileStatus: "running" })
  try {
    await editor.flush()
    const r = await api.compile(root, mainFile)
    set({
      compileStatus: r.ok ? "ok" : "error",
      compileMs: r.durationMs,
      diagnostics: r.diagnostics,
      compileOutput: r.output,
      ...(r.pdf ? { pdfPath: r.pdf, synctexPath: r.synctex ?? null, pdfVersion: get().pdfVersion + 1 } : {}),
    })
  } catch (e) {
    set({
      compileStatus: "error",
      diagnostics: [{ severity: "error", message: String(e) }],
    })
  } finally {
    compiling = false
    editor.applyDiagnostics()
    if (queued) {
      queued = false
      void compile()
    }
  }
}

editor.onSaved = () => {
  scheduleCompile()
  refreshGitSoon()
}

// ---------- synctex ----------

export async function syncToPdf() {
  const { synctexPath, mainFile, openFile, cursor } = get()
  if (!synctexPath || !mainFile || !openFile) return
  const hit = await api.synctexForward(synctexPath, mainFile, openFile, cursor.line)
  if (hit) set({ rightActive: "__paper__", syncTarget: { ...hit, nonce: Date.now() } })
}

export async function syncToSource(page: number, x: number, y: number) {
  const { synctexPath, mainFile } = get()
  if (!synctexPath || !mainFile) return
  const hit = await api.synctexInverse(synctexPath, mainFile, page, x, y)
  if (hit) await openFile(hit.file, hit.line)
}

// ---------- git ----------

export async function refreshGit() {
  const root = get().root
  if (!root) return
  const [git, log] = await Promise.all([api.gitStatus(root), api.gitLog(root)])
  if (get().root === root) set({ git, log })
}

const refreshGitSoon = debounce(() => void refreshGit(), 600)

export async function gitAction(action: "commit" | "push" | "pull" | "init", message = "") {
  const root = get().root
  if (!root) throw new Error("no project")
  await editor.flush()
  try {
    if (action === "commit") await api.gitCommit(root, message)
    else if (action === "push") await api.gitPush(root)
    else if (action === "pull") {
      await api.gitPull(root)
      await loadBlurbs(root)
    } else await api.gitInit(root)
  } finally {
    await refreshGit()
  }
}

export function compareCommit(hash: string) {
  const collapse = get().compare !== null && get().collapseSidebarOnCompare
  set({
    compare: { from: `${hash}^`, to: hash, file: null, split: get().compare?.split ?? false },
    ...(collapse ? { sidebarOpen: false } : {}),
  })
}

export function compareWorkingTree() {
  const collapse = get().compare !== null && get().collapseSidebarOnCompare
  set({
    compare: { from: "HEAD", to: null, file: null, split: get().compare?.split ?? false },
    ...(collapse ? { sidebarOpen: false } : {}),
  })
}

async function reloadWorkspaceFromDisk(root: string) {
  const prevOpen = get().openFile
  const tree = await api.listTree(root)
  const textPaths = tree.filter((e) => !e.isDir && isText(e.path)).map((e) => e.path)
  const texts = await api.readTexts(textPaths)
  editor.reset(texts)
  await loadBlurbs(root)
  const main = get().mainFile
  const nextMain = main && texts[main] !== undefined ? main : detectMain(root, texts)
  set({
    tree,
    texts,
    pending: {},
    diffMode: null,
    openBlurbId: null,
    mainFile: nextMain,
  })
  const reopen = prevOpen && texts[prevOpen] !== undefined ? prevOpen : nextMain
  if (reopen) await openFile(reopen)
  await refreshGit()
  scheduleCompile()
}

export async function discardGitFile(path: string, status: string) {
  const root = get().root
  if (!root) return
  const rel = relative(root, path)
  const confirmed = await ask(
    status === "?"
      ? `Delete untracked file "${rel}"? This cannot be undone.`
      : `Discard uncommitted changes to "${rel}"? This cannot be undone.`,
    { title: "Discard Changes", kind: "warning", okLabel: "Discard", cancelLabel: "Cancel" },
  )
  if (!confirmed) return
  await editor.flush()
  await api.gitDiscardFile(root, path, status)
  await reloadWorkspaceFromDisk(root)
  toast(`discarded ${rel}`)
}

export async function discardAllGitChanges() {
  const root = get().root
  const count = get().git?.files.length ?? 0
  if (!root || count === 0) return
  const confirmed = await ask(
    `Discard all uncommitted changes across ${count} ${count === 1 ? "file" : "files"}? Untracked files will be deleted. This cannot be undone.`,
    { title: "Discard All Changes", kind: "warning", okLabel: "Discard All", cancelLabel: "Cancel" },
  )
  if (!confirmed) return
  await editor.flush()
  await api.gitDiscardAll(root)
  await reloadWorkspaceFromDisk(root)
  toast("discarded all changes")
}

// ---------- export ----------

export type ExportOptions = { withHash: boolean; reveal: boolean }
export const exportOptions = () => storage.get<ExportOptions>("aporia:export", { withHash: false, reveal: true })
export const setExportOptions = (o: ExportOptions) => storage.set("aporia:export", o)

function exportName(extension: string) {
  const { root, log, git } = get()
  const opts = exportOptions()
  let name = basename(root ?? "paper")
  if (opts.withHash && log[0]) name += `-${log[0].hash}${git && git.files.length > 0 ? "-modified" : ""}`
  return `${name}.${extension}`
}

async function finishExport(dest: string) {
  if (exportOptions().reveal) await api.reveal(dest)
  toast(`exported ${basename(dest)}`)
}

async function freshBuild() {
  await compile()
  const { compileStatus, pdfPath } = get()
  if (compileStatus !== "ok" || !pdfPath) throw new Error("the paper doesn't compile right now — fix the errors first")
  return pdfPath
}

export async function exportPdf() {
  const pdf = await freshBuild()
  const dest = await saveDialog({ defaultPath: exportName("pdf"), filters: [{ name: "PDF", extensions: ["pdf"] }] })
  if (!dest) return
  await api.copyFile(pdf, dest)
  await finishExport(dest)
}

export async function exportSourceZip() {
  await freshBuild()
  const { root, mainFile } = get()
  const dest = await saveDialog({ defaultPath: exportName("zip"), filters: [{ name: "Zip archive", extensions: ["zip"] }] })
  if (!dest || !root || !mainFile) return
  await api.exportSourceZip(root, mainFile, dest)
  await finishExport(dest)
}

export async function exportFlatTex() {
  await freshBuild()
  const { root, mainFile, texts } = get()
  if (!root || !mainFile) return
  const stem = basename(mainFile).replace(/\.tex$/, "")
  const bbl = await api.readText(`${root}/build/${stem}.bbl`).catch(() => null)
  const dest = await saveDialog({ defaultPath: exportName("tex"), filters: [{ name: "LaTeX", extensions: ["tex"] }] })
  if (!dest) return
  await api.writeText(dest, flatten(mainFile, texts, bbl))
  await finishExport(dest)
}

// ---------- images ----------

export const LATEX_IMAGE_EXT = ["png", "jpg", "jpeg", "pdf", "eps"]

export function imageExt(source: ImageSource) {
  return source.kind === "bytes" ? source.ext : ext(source.path)
}

/** Folder that \includegraphics paths are relative to. */
function docDir() {
  const { root, mainFile } = get()
  return mainFile ? dirname(mainFile) : root!
}

export function figuresDir() {
  return `${docDir()}/figures`
}

export function suggestImageName(source: ImageSource) {
  const raw = source.kind === "file" ? basename(source.path).replace(/\.[^.]+$/, "") : source.name.replace(/\.[^.]+$/, "")
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (clean && clean !== "image") return clean
  const taken = get().tree.filter((e) => e.path.startsWith(figuresDir() + "/figure-")).length
  return `figure-${taken + 1}`
}

export async function insertImage(opts: {
  source: ImageSource
  pos: number | null
  name: string
  caption: string
  width: string
  asFigure: boolean
}) {
  const { root, mainFile, texts } = get()
  if (!root) return
  const { source } = opts
  const extension = imageExt(source)
  let dest = `${figuresDir()}/${opts.name}.${extension}`
  if (source.kind === "file" && source.path.startsWith(root + "/")) {
    dest = source.path // already in the project; just reference it
  } else {
    if (await api.pathExists(dest)) throw new Error(`figures/${opts.name}.${extension} already exists`)
    if (source.kind === "bytes") await api.writeBase64(dest, source.data)
    else await api.copyFile(source.path, dest)
  }

  const path = relative(docDir(), dest)
  const width = opts.width === "1" ? "\\linewidth" : `${opts.width}\\linewidth`
  const graphic = `\\includegraphics[width=${width}]{${path}}`
  if (opts.asFigure) {
    const head = `\\begin{figure}[t]\n  \\centering\n  ${graphic}\n  \\caption{`
    const text = `${head}${opts.caption}}\n  \\label{fig:${opts.name}}\n\\end{figure}`
    editor.insertBlock(text, opts.pos, opts.caption ? text.length : head.length)
  } else {
    editor.insertBlock(graphic, opts.pos)
  }

  if (mainFile && !/\\usepackage(\[[^\]]*\])?\{[^}]*\bgraphicx\b/.test(texts[mainFile] ?? "")) {
    await editor.applyEdit(mainFile, (t) => t.replace(/(\\documentclass[^\n]*\n)/, "$1\\usepackage{graphicx}\n"))
    toast("added \\usepackage{graphicx} to the preamble")
  }
  await refreshTree()
}
