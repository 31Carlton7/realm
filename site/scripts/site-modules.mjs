/**
 * Lets a script import the site's own modules (`@/lib/og/card`), which only Next's bundler reads
 * otherwise: import this first, then the module with `await import()`.
 */
import { existsSync, readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import ts from "typescript"

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

const compilerOptions = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX }
const endings = ["", ".ts", ".tsx", "/index.ts"]

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/og") return nextResolve("next/og.js", context)
    const isAlias = specifier.startsWith("@/")
    const isRelative = specifier.startsWith(".") && context.parentURL?.startsWith(pathToFileURL(siteRoot).href) && !context.parentURL.includes("/node_modules/")
    if (!isAlias && !isRelative) return nextResolve(specifier, context)
    const base = isAlias ? path.join(siteRoot, specifier.slice(2)) : path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier)
    const ending = endings.find((end) => path.extname(base + end) && existsSync(base + end))
    if (ending === undefined) return nextResolve(specifier, context)
    return { url: pathToFileURL(base + ending).href, shortCircuit: true }
  },
  load(url, context, nextLoad) {
    if (url.includes("/node_modules/")) return nextLoad(url, context)
    if (/\.tsx?$/.test(url)) {
      const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), { compilerOptions, fileName: url })
      return { format: "module", source: outputText, shortCircuit: true }
    }
    if (url.endsWith(".json")) return { format: "module", source: `export default ${readFileSync(fileURLToPath(url), "utf8")}`, shortCircuit: true }
    // The changelog's figures, which no card draws.
    if (/\.(webp|png|jpg|avif)$/.test(url)) return { format: "module", source: `export default { src: "", width: 0, height: 0 }`, shortCircuit: true }
    return nextLoad(url, context)
  },
})
