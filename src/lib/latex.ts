import { basename, dirname, ext } from "./utils"

export type Label = { name: string; file: string; line: number; context: string }
export type BibEntry = { key: string; type: string; title?: string; author?: string; year?: string }
export type Heading = { level: number; title: string; file: string; line: number }

export type ProjectIndex = {
  labels: Label[]
  bib: BibEntry[]
  commands: string[]
}

const LEVELS: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
  paragraph: 5,
}

/** Removes `%` comments while keeping escaped `\%`. */
export function stripComments(line: string) {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") i++
    else if (line[i] === "%") return line.slice(0, i)
  }
  return line
}

function lineAt(text: string, index: number) {
  let n = 1
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++
  return n
}

function bibField(body: string, field: string) {
  const m = body.match(new RegExp(`\\b${field}\\s*=\\s*[{"]((?:[^{}"]|\\{[^{}]*\\})*)[}"]`, "i"))
  return m?.[1].replace(/[{}]/g, "").replace(/\s+/g, " ").trim()
}

export function buildIndex(texts: Record<string, string>): ProjectIndex {
  const labels: Label[] = []
  const bib: BibEntry[] = []
  const commands = new Set<string>()

  for (const [file, text] of Object.entries(texts)) {
    const e = ext(file)
    if (e === "bib") {
      const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g
      let m: RegExpExecArray | null
      const starts: { type: string; key: string; at: number }[] = []
      while ((m = re.exec(text))) {
        const type = m[1].toLowerCase()
        if (type !== "comment" && type !== "string" && type !== "preamble") starts.push({ type, key: m[2], at: m.index })
      }
      starts.forEach((s, i) => {
        const body = text.slice(s.at, starts[i + 1]?.at ?? text.length)
        bib.push({
          key: s.key,
          type: s.type,
          title: bibField(body, "title"),
          author: bibField(body, "author"),
          year: bibField(body, "year"),
        })
      })
    } else if (e === "tex" || e === "sty" || e === "cls") {
      const clean = text
        .split("\n")
        .map(stripComments)
        .join("\n")
      const labelRe = /\\label\{([^}]+)\}/g
      let m: RegExpExecArray | null
      while ((m = labelRe.exec(clean))) {
        const line = lineAt(clean, m.index)
        const context = clean.split("\n")[line - 1]?.trim().slice(0, 80) ?? ""
        labels.push({ name: m[1], file, line, context })
      }
      const cmdRe = /\\(?:re)?newcommand\*?\s*\{?\\([a-zA-Z]+)\}?|\\DeclareMathOperator\*?\s*\{?\\([a-zA-Z]+)\}?|\\def\\([a-zA-Z]+)/g
      while ((m = cmdRe.exec(clean))) commands.add(m[1] ?? m[2] ?? m[3])
    }
  }
  return { labels, bib, commands: [...commands] }
}

/** Resolves `\input{x}`-style references relative to the main file's directory. */
export function resolveInput(mainDir: string, name: string) {
  const p = name.startsWith("/") ? name : `${mainDir}/${name.replace(/^\.\//, "")}`
  return ext(p) === "tex" ? p : `${p}.tex`
}

/** Main file and everything it pulls in via \input / \include / \subfile, in reading order. */
export function documentFiles(main: string, texts: Record<string, string>): string[] {
  const dir = dirname(main)
  const seen = new Set<string>()
  const order: string[] = []
  const visit = (file: string) => {
    if (seen.has(file) || texts[file] === undefined) return
    seen.add(file)
    order.push(file)
    const clean = texts[file].split("\n").map(stripComments).join("\n")
    const re = /\\(?:input|include|subfile)\{([^}]+)\}/g
    let m: RegExpExecArray | null
    while ((m = re.exec(clean))) visit(resolveInput(dir, m[1].trim()))
  }
  visit(main)
  return order
}

export function outline(main: string | null, texts: Record<string, string>): Heading[] {
  if (!main) return []
  const dir = dirname(main)
  const out: Heading[] = []
  const seen = new Set<string>()
  const walk = (file: string) => {
    if (seen.has(file) || texts[file] === undefined) return
    seen.add(file)
    const lines = texts[file].split("\n")
    lines.forEach((raw, i) => {
      const line = stripComments(raw)
      const re = /\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\s*\{((?:[^{}]|\{[^{}]*\})*)\}|\\(?:input|include|subfile)\{([^}]+)\}/g
      let m: RegExpExecArray | null
      while ((m = re.exec(line))) {
        if (m[3]) walk(resolveInput(dir, m[3].trim()))
        else out.push({ level: LEVELS[m[1]], title: cleanTitle(m[2]), file, line: i + 1 })
      }
    })
  }
  walk(main)
  return out
}

function cleanTitle(s: string) {
  return s
    .replace(/\\(?:textbf|textit|emph|texttt|mathrm|text)\{([^}]*)\}/g, "$1")
    .replace(/\\[a-zA-Z]+\*?/g, "")
    .replace(/[{}~]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const DROP_WITH_ARGS =
  /\\(?:cite[a-z]*|[a-z]*ref|label|includegraphics|input|include|bibliography|bibliographystyle|usepackage|documentclass|begin|end|url|href|hypersetup|newcommand|renewcommand|vspace|hspace|setlength|addbibresource)\*?(?:\[[^\]]*\])*(?:\{[^}]*\})?/g

/** Counts words in a LaTeX or plain-text snippet (ignoring comments, math blocks, and control sequences). */
export function countWords(text: string): number {
  const body = text
    .split("\n")
    .map(stripComments)
    .join("\n")
    .replace(/\\begin\{(equation|align|gather|multline|eqnarray|displaymath|figure|table|tikzpicture)\*?\}[\s\S]*?\\end\{\1\*?\}/g, " ")
    .replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$]*\$/g, " ")
    .replace(DROP_WITH_ARGS, " ")
    .replace(/\\[a-zA-Z@]+\*?/g, " ")
    .replace(/[{}[\]\\&_^~]/g, " ")
  return body.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0
}

/** Approximate word count of the document body, similar to texcount's default. */
export function wordCount(main: string | null, texts: Record<string, string>) {
  if (!main) return 0
  let words = 0
  for (const file of documentFiles(main, texts)) {
    let body = texts[file]
    if (file === main) {
      const start = body.indexOf("\\begin{document}")
      if (start >= 0) body = body.slice(start)
    }
    words += countWords(body)
  }
  return words
}

/** Prefers main.tex, then any root-level .tex with \documentclass, then any .tex. */
export function detectMain(root: string, texts: Record<string, string>): string | null {
  const tex = Object.keys(texts).filter((p) => ext(p) === "tex")
  const hasClass = (p: string) => /^[^%]*\\documentclass/m.test(texts[p])
  const depth = (p: string) => p.slice(root.length).split("/").length
  const byDepth = [...tex].sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
  return (
    byDepth.find((p) => basename(p) === "main.tex" && hasClass(p)) ??
    byDepth.find(hasClass) ??
    byDepth[0] ??
    null
  )
}

/** Inlines every \input / \include into one document (and the .bbl, if given). */
export function flatten(main: string, texts: Record<string, string>, bbl: string | null) {
  const dir = dirname(main)
  const stack = new Set<string>()
  const expand = (file: string): string | null => {
    const text = texts[file]
    if (text === undefined || stack.has(file)) return null
    stack.add(file)
    const out = text
      .split("\n")
      .map((line) => {
        const code = stripComments(line)
        const comment = line.slice(code.length)
        const replaced = code
          .replace(/\\(input|include|subfile)\{([^}]+)\}/g, (m, cmd: string, name: string) => {
            const inner = expand(resolveInput(dir, name.trim()))
            if (inner === null) return m
            return cmd === "include" ? `\\clearpage\n${inner}\n\\clearpage` : inner
          })
          .replace(/\\bibliography\{[^}]*\}/g, (m) => (bbl ? bbl.trim() : m))
        return replaced + comment
      })
      .join("\n")
    stack.delete(file)
    return out
  }
  return expand(main) ?? ""
}
