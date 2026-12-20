import { snippetCompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete"
import type { EditorView } from "@codemirror/view"
import { buildIndex, type ProjectIndex } from "../lib/latex"
import { get } from "../store"
import { dirname, ext, isImage, isText } from "../lib/utils"

// Rebuilt lazily when the set of texts changes.
let cached: { texts: Record<string, string>; index: ProjectIndex } | null = null
function index(): ProjectIndex {
  const texts = get().texts
  if (cached?.texts !== texts) cached = { texts, index: buildIndex(texts) }
  return cached.index
}

const ENVIRONMENTS = [
  "figure", "figure*", "table", "table*", "equation", "equation*", "align", "align*", "gather", "gather*",
  "multline", "itemize", "enumerate", "description", "abstract", "center", "flushleft", "flushright",
  "tabular", "minipage", "quote", "quotation", "verbatim", "theorem", "lemma", "proof", "definition",
  "corollary", "proposition", "remark", "example", "algorithm", "algorithmic", "cases", "matrix",
  "pmatrix", "bmatrix", "array", "subfigure", "thebibliography", "appendix", "frame", "tikzpicture",
]

const ENV_BODY: Record<string, string> = {
  figure: "\\centering\n\t\\includegraphics[width=\\linewidth]{}\n\t\\caption{}\n\t\\label{fig:}",
  table: "\\centering\n\t\\caption{}\n\t\\label{tab:}\n\t\\begin{tabular}{ll}\n\t\t\n\t\\end{tabular}",
  itemize: "\\item ",
  enumerate: "\\item ",
}

const cmd = (label: string, template: string, detail?: string): Completion =>
  snippetCompletion(template, { label, detail, type: "keyword" })

const COMMANDS: Completion[] = [
  cmd("\\section", "\\section{${}}", "heading"),
  cmd("\\subsection", "\\subsection{${}}", "heading"),
  cmd("\\subsubsection", "\\subsubsection{${}}", "heading"),
  cmd("\\paragraph", "\\paragraph{${}}", "heading"),
  cmd("\\chapter", "\\chapter{${}}", "heading"),
  cmd("\\begin", "\\begin{${env}}\n\t${}\n\\end{${env}}", "environment"),
  cmd("\\textbf", "\\textbf{${}}", "bold"),
  cmd("\\textit", "\\textit{${}}", "italic"),
  cmd("\\emph", "\\emph{${}}", "emphasis"),
  cmd("\\texttt", "\\texttt{${}}", "monospace"),
  cmd("\\underline", "\\underline{${}}"),
  cmd("\\footnote", "\\footnote{${}}"),
  cmd("\\cite", "\\cite{${}}", "citation"),
  cmd("\\citep", "\\citep{${}}", "citation"),
  cmd("\\citet", "\\citet{${}}", "citation"),
  cmd("\\ref", "\\ref{${}}", "reference"),
  cmd("\\eqref", "\\eqref{${}}", "reference"),
  cmd("\\autoref", "\\autoref{${}}", "reference"),
  cmd("\\cref", "\\cref{${}}", "reference"),
  cmd("\\label", "\\label{${}}"),
  cmd("\\includegraphics", "\\includegraphics[width=\\linewidth]{${}}"),
  cmd("\\input", "\\input{${}}"),
  cmd("\\include", "\\include{${}}"),
  cmd("\\caption", "\\caption{${}}"),
  cmd("\\usepackage", "\\usepackage{${}}"),
  cmd("\\newcommand", "\\newcommand{\\${name}}{${}}"),
  cmd("\\url", "\\url{${}}"),
  cmd("\\href", "\\href{${url}}{${}}"),
  cmd("\\frac", "\\frac{${}}{${}}", "math"),
  cmd("\\sqrt", "\\sqrt{${}}", "math"),
  cmd("\\mathbb", "\\mathbb{${}}", "math"),
  cmd("\\mathcal", "\\mathcal{${}}", "math"),
  cmd("\\mathrm", "\\mathrm{${}}", "math"),
  cmd("\\mathbf", "\\mathbf{${}}", "math"),
  cmd("\\text", "\\text{${}}", "math"),
  cmd("\\operatorname", "\\operatorname{${}}", "math"),
  cmd("\\left(", "\\left( ${} \\right)", "math"),
  cmd("\\left[", "\\left[ ${} \\right]", "math"),
  ...[
    "item", "centering", "maketitle", "tableofcontents", "newpage", "clearpage", "noindent", "hline",
    "toprule", "midrule", "bottomrule", "linewidth", "textwidth", "today", "ldots", "cdots", "dots",
    "quad", "qquad", "sum", "prod", "int", "lim", "infty", "partial", "nabla", "cdot", "times", "leq",
    "geq", "neq", "approx", "sim", "propto", "in", "subset", "subseteq", "cup", "cap", "forall",
    "exists", "rightarrow", "leftarrow", "Rightarrow", "mapsto", "to", "alpha", "beta", "gamma",
    "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "lambda", "mu", "nu", "xi", "pi", "rho",
    "sigma", "tau", "phi", "varphi", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda",
    "Sigma", "Phi", "Psi", "Omega", "mathbb", "log", "exp", "max", "min", "arg", "sup", "inf",
  ].map((name) => ({ label: `\\${name}`, type: "keyword" })),
]

const CITE = /^(?:cite[a-zA-Z]*|[a-zA-Z]*cite[a-zA-Z]*|nocite)$/
const REF = /^(?:ref|eqref|pageref|autoref|cref|Cref|nameref|vref)$/
const FILE_CMDS = /^(?:input|include|subfile|includegraphics|bibliography|addbibresource)$/

/** Completion for `\begin{env}`: also writes the matching `\end{env}`. */
function envCompletion(name: string): Completion {
  return {
    label: name,
    type: "type",
    apply: (view: EditorView, _c: Completion, from: number, to: number) => {
      const line = view.state.doc.lineAt(from)
      const indent = line.text.match(/^\s*/)?.[0] ?? ""
      const closeBrace = view.state.sliceDoc(to, to + 1) === "}" ? 1 : 0
      const body = (ENV_BODY[name.replace("*", "")] ?? "").replace(/\n/g, `\n${indent}`)
      const head = `${name}}\n${indent}\t`
      const insert = `${head}${body}\n${indent}\\end{${name}}`
      view.dispatch({
        changes: { from, to: to + closeBrace, insert },
        selection: { anchor: from + head.length + (body.includes("{}") ? body.indexOf("{}") + 1 : body.length) },
      })
    },
  }
}

function fileOptions(command: string, currentFile: string): Completion[] {
  const { tree } = get()
  const base = dirname(currentFile)
  const rel = (p: string) => (p.startsWith(base + "/") ? p.slice(base.length + 1) : p)
  return tree
    .filter((e) => !e.isDir)
    .filter((e) =>
      command === "includegraphics"
        ? isImage(e.path)
        : command === "bibliography" || command === "addbibresource"
          ? ext(e.path) === "bib"
          : ext(e.path) === "tex",
    )
    .map((e) => {
      let label = rel(e.path)
      if (command !== "includegraphics" && command !== "addbibresource") label = label.replace(/\.(tex|bib)$/, "")
      return { label, type: "text" }
    })
}

export function latexCompletions(ctx: CompletionContext): CompletionResult | null {
  const arg = ctx.matchBefore(/\\([a-zA-Z]+)\*?(?:\[[^\]]*\])*\{[^}]*$/)
  if (arg) {
    const m = arg.text.match(/^\\([a-zA-Z]+)\*?(?:\[[^\]]*\])*\{([^}]*)$/)
    if (!m) return null
    const [, name, inside] = m
    // multiple keys: complete only the part after the last comma
    const lastComma = inside.lastIndexOf(",")
    const typed = inside.slice(lastComma + 1)
    const from = ctx.pos - typed.trimStart().length
    const idx = index()
    const filePath = get().openFile ?? ""

    if (CITE.test(name)) {
      return {
        from,
        validFor: /^[^,}\s]*$/,
        options: idx.bib.map((b) => ({
          label: b.key,
          type: "variable",
          detail: [b.author?.split(" and ")[0]?.split(",")[0], b.year].filter(Boolean).join(" "),
          info: b.title,
        })),
      }
    }
    if (REF.test(name)) {
      return {
        from,
        validFor: /^[^,}\s]*$/,
        options: idx.labels.map((l) => ({ label: l.name, type: "constant", info: l.context })),
      }
    }
    if (name === "begin" || name === "end") {
      const options = ENVIRONMENTS.map((e) => (name === "begin" ? envCompletion(e) : { label: e, type: "type" }))
      return { from, validFor: /^[\w*]*$/, options }
    }
    if (FILE_CMDS.test(name) && isText(filePath)) {
      return { from, validFor: /^[^}]*$/, options: fileOptions(name, filePath) }
    }
    return null
  }

  const word = ctx.matchBefore(/\\[a-zA-Z]*/)
  if (!word || (word.from === word.to && !ctx.explicit)) return null
  const user = index().commands.map((c) => ({ label: `\\${c}`, type: "function", detail: "defined" }))
  return { from: word.from, options: [...user, ...COMMANDS], validFor: /^\\[a-zA-Z]*$/ }
}
