import { create } from "zustand"
import type { Commit, Diagnostic, Entry, ForwardHit, GitStatus } from "./lib/api"
import { storage } from "./lib/utils"

export type CompileStatus = "idle" | "running" | "ok" | "error"
export type SidebarTab = "files" | "outline" | "git"
export type DiffMode = { kind: "review" | "head"; chunks: number } | null
export type CreatingEntry = { kind: "file" | "folder"; dir?: string } | null

/** Two revisions being compared. `to: null` is the working tree; `from` may end in `^`. */
export type Compare = { from: string; to: string | null; file: string | null; split: boolean }

export type ImageSource = { kind: "bytes"; data: string; ext: string; name: string } | { kind: "file"; path: string }
export type Toast = { message: string; action?: { label: string; run: () => void }; id: number }

type State = {
  root: string | null
  tree: Entry[]
  mainFile: string | null
  openFile: string | null
  /** Non-text file (image or PDF) currently previewed in the left pane. */
  previewFile: string | null
  previewVersion: number
  /** Latest content of every text file: the editor buffer if open, disk otherwise. */
  texts: Record<string, string>
  /** Files with external changes that haven't been reviewed yet. */
  pending: Record<string, true>
  diffMode: DiffMode
  cursor: { line: number; col: number }

  compileStatus: CompileStatus
  compileMs: number | null
  diagnostics: Diagnostic[]
  compileOutput: string
  pdfPath: string | null
  synctexPath: string | null
  pdfVersion: number
  syncTarget: (ForwardHit & { nonce: number }) | null

  git: GitStatus | null
  log: Commit[]

  compare: Compare | null
  imageInsert: { source: ImageSource; pos: number | null } | null
  toast: Toast | null

  sidebarTab: SidebarTab
  sidebarOpen: boolean
  creating: CreatingEntry
  renamingProject: boolean
  /** Bumped to move focus to the commit message box. */
  focusCommit: number
  showProblems: boolean
  autoCompile: boolean
  pdfInvert: boolean
  dark: boolean
  tectonicMissing: boolean
}

export const useStore = create<State>(() => ({
  root: null,
  tree: [],
  mainFile: null,
  openFile: null,
  previewFile: null,
  previewVersion: 0,
  texts: {},
  pending: {},
  diffMode: null,
  cursor: { line: 1, col: 1 },

  compileStatus: "idle",
  compileMs: null,
  diagnostics: [],
  compileOutput: "",
  pdfPath: null,
  synctexPath: null,
  pdfVersion: 0,
  syncTarget: null,

  git: null,
  log: [],

  compare: null,
  imageInsert: null,
  toast: null,

  sidebarTab: "files",
  sidebarOpen: true,
  creating: null,
  renamingProject: false,
  focusCommit: 0,
  showProblems: false,
  autoCompile: storage.get("aporia:autocompile", true),
  pdfInvert: storage.get("aporia:pdfInvert", false),
  dark: document.documentElement.classList.contains("dark"),
  tectonicMissing: false,
}))

export const set = useStore.setState
export const get = useStore.getState

export function setTheme(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark)
  try {
    localStorage.setItem("aporia:theme", dark ? "dark" : "light") // read raw by index.html
  } catch {}
  set({ dark })
}

export function setPending(path: string, on: boolean) {
  const pending = { ...get().pending }
  if (on) pending[path] = true
  else delete pending[path]
  set({ pending })
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
export function toast(message: string, action?: Toast["action"]) {
  clearTimeout(toastTimer)
  set({ toast: { message, action, id: Date.now() } })
  toastTimer = setTimeout(() => set({ toast: null }), action ? 6000 : 3500)
}
