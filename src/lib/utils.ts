import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { api } from "./api"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const isMac = navigator.platform.toLowerCase().includes("mac")
export const mod = isMac ? "⌘" : "Ctrl+"

export function basename(p: string) {
  return p.split("/").pop() ?? p
}

export function dirname(p: string) {
  const i = p.lastIndexOf("/")
  return i <= 0 ? "/" : p.slice(0, i)
}

export function relative(root: string, p: string) {
  return p.startsWith(root + "/") ? p.slice(root.length + 1) : p
}

export function ext(p: string) {
  const name = basename(p)
  const i = name.lastIndexOf(".")
  return i <= 0 ? "" : name.slice(i + 1).toLowerCase()
}

const TEXT_EXT = new Set(["tex", "bib", "sty", "cls", "bst", "bbx", "cbx", "def", "cfg", "ltx", "dtx", "txt", "md", "tikz", "csv", "dat"])
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "pdf", "eps", "svg", "gif"])
const RASTER_EXT = new Set(["png", "jpg", "jpeg", "webp", "svg", "gif"])

export const isText = (p: string) => TEXT_EXT.has(ext(p))
export const isImage = (p: string) => IMAGE_EXT.has(ext(p))
export const isPdf = (p: string) => ext(p) === "pdf"
export const isPreviewable = (p: string) => isPdf(p) || RASTER_EXT.has(ext(p))

export function imageMime(p: string): string {
  switch (ext(p)) {
    case "svg":
      return "image/svg+xml"
    case "jpg":
    case "jpeg":
      return "image/jpeg"
    case "webp":
      return "image/webp"
    case "gif":
      return "image/gif"
    default:
      return "image/png"
  }
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | undefined
  return (...args: A) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...args), ms)
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await api.copyText(text)
    return true
  } catch {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }
}

export const storage = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem(key)
      return v === null ? fallback : (JSON.parse(v) as T)
    } catch {
      return fallback
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {}
  },
}
