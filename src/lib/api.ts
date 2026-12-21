import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"

export type Entry = { path: string; rel: string; isDir: boolean }

export type Severity = "error" | "warning" | "info"
export type Diagnostic = { severity: Severity; file?: string; line?: number; message: string }

export type CompileResult = {
  ok: boolean
  pdf?: string
  synctex?: string
  durationMs: number
  diagnostics: Diagnostic[]
  output: string
}
export type CachedBuild = { pdf: string; synctex?: string | null; fresh: boolean }

export type GitFile = { path: string; status: string }
export type GitStatus = {
  isRepo: boolean
  branch?: string
  upstream?: string
  ahead: number
  behind: number
  hasRemote: boolean
  files: GitFile[]
}
export type Commit = { hash: string; subject: string; when: string; author: string }

export type ForwardHit = { page: number; x: number; y: number; width: number; height: number }
export type InverseHit = { file: string; line: number }

export type HistoryOp = [number, string, number, number, string]
export type HistoryRecord =
  | { t: "base"; ts: number; file: string; text: string; prev: string; hash: string }
  | { t: "chunk"; ts: number; ops: HistoryOp[]; prev: string; hash: string }
  | { t: "event"; ts: number; kind: "pause" | "resume"; prev: string; hash: string }
export type HistoryConfig = { enabled: string[]; logged: string[] }
export type HistoryData = { verified: boolean; sizeBytes: number; records: HistoryRecord[] }
export type DiscoveredSession = { agent: string; sessionId: string; title: string; cwd: string; updatedAt: number }

export const api = {
  initialProject: () => invoke<string | null>("initial_project"),
  installCli: () => invoke<string>("install_cli"),
  listTree: (root: string) => invoke<Entry[]>("list_tree", { root }),
  readText: (path: string) => invoke<string>("read_text", { path }),
  readTexts: (paths: string[]) => invoke<Record<string, string>>("read_texts", { paths }),
  writeText: (path: string, content: string) => invoke<void>("write_text", { path, content }),
  readBinary: (path: string) => invoke<ArrayBuffer>("read_binary", { path }),
  writeBase64: (path: string, data: string) => invoke<void>("write_base64", { path, data }),
  copyFile: (from: string, to: string) => invoke<void>("copy_file", { from, to }),
  pathExists: (path: string) => invoke<boolean>("path_exists", { path }),
  reveal: (path: string) => invoke<void>("reveal", { path }),
  copyText: (text: string) => invoke<void>("copy_text", { text }),
  exportSourceZip: (root: string, main: string, dest: string) =>
    invoke<void>("export_source_zip", { root, main, dest }),
  createFile: (path: string) => invoke<void>("create_file", { path }),
  createDir: (path: string) => invoke<void>("create_dir", { path }),
  moveEntry: (from: string, to: string) => invoke<string>("move_entry", { from, to }),
  deleteEntry: (path: string) => invoke<void>("delete_entry", { path }),
  renameProject: (root: string, newName: string) => invoke<string>("rename_project", { root, newName }),
  newProject: (dir: string) => invoke<string>("new_project", { dir }),

  compile: (root: string, main: string) => invoke<CompileResult>("compile", { root, main }),
  cachedBuild: (root: string, main: string) => invoke<CachedBuild | null>("cached_build", { root, main }),
  tectonicPath: () => invoke<string | null>("tectonic_path"),

  synctexForward: (synctex: string, main: string, file: string, line: number) =>
    invoke<ForwardHit | null>("synctex_forward", { synctex, main, file, line }),
  synctexInverse: (synctex: string, main: string, page: number, x: number, y: number) =>
    invoke<InverseHit | null>("synctex_inverse", { synctex, main, page, x, y }),

  gitStatus: (root: string) => invoke<GitStatus>("git_status", { root }),
  gitShowHead: (root: string, path: string) => invoke<string | null>("git_show_head", { root, path }),
  gitShowFile: (root: string, rev: string, path: string) =>
    invoke<string | null>("git_show_file", { root, rev, path }),
  gitDiffFiles: (root: string, from: string, to: string | null) =>
    invoke<GitFile[]>("git_diff_files", { root, from, to }),
  gitCommit: (root: string, message: string) => invoke<string>("git_commit", { root, message }),
  gitLog: (root: string) => invoke<Commit[]>("git_log", { root }),
  gitPush: (root: string) => invoke<string>("git_push", { root }),
  gitPull: (root: string) => invoke<string>("git_pull", { root }),
  gitInit: (root: string) => invoke<void>("git_init", { root }),
  gitClone: (url: string, parentDir: string, folderName?: string) =>
    invoke<string>("git_clone", { url, parentDir, folderName }),
  gitDiscardFile: (root: string, path: string, status: string) =>
    invoke<void>("git_discard_file", { root, path, status }),
  gitDiscardAll: (root: string) => invoke<void>("git_discard_all", { root }),

  historyConfig: (root: string) => invoke<HistoryConfig>("history_config", { root }),
  historySetEnabled: (root: string, rel: string, enabled: boolean, baselineText: string | null, ts: number) =>
    invoke<HistoryConfig>("history_set_enabled", { root, rel, enabled, baselineText, ts }),
  historyAppend: (root: string, rel: string, ts: number, ops: HistoryOp[], baselineText?: string | null) =>
    invoke<void>("history_append", { root, rel, ts, ops, baselineText: baselineText ?? null }),
  historyRead: (root: string, rel: string) => invoke<HistoryData>("history_read", { root, rel }),
  historyClear: (root: string, rel: string) => invoke<HistoryConfig>("history_clear", { root, rel }),
  historyExport: (root: string, rel: string, dest: string, ts: number) =>
    invoke<void>("history_export", { root, rel, dest, ts }),

  watchProject: (root: string) => invoke<void>("watch_project", { root }),
  onFsChanged: (cb: (paths: string[]) => void) => listen<string[]>("fs-changed", (e) => cb(e.payload)),

  termSpawn: (cwd: string, cols: number, rows: number) => invoke<string>("term_spawn", { cwd, cols, rows }),
  termWrite: (id: string, data: string) => invoke<void>("term_write", { id, data }),
  termResize: (id: string, cols: number, rows: number) => invoke<void>("term_resize", { id, cols, rows }),
  termKill: (id: string) => invoke<void>("term_kill", { id }),
  onTermData: (cb: (payload: { id: string; data: string }) => void) =>
    listen<{ id: string; data: string }>("term-data", (e) => cb(e.payload)),
  onTermExit: (cb: (payload: { id: string }) => void) => listen<{ id: string }>("term-exit", (e) => cb(e.payload)),
  discoverAgentSessions: (root: string) => invoke<DiscoveredSession[]>("discover_agent_sessions", { root }),
}
