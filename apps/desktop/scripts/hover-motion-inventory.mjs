#!/usr/bin/env node
/**
 * Every :hover rule in the renderer's stylesheets, one entry per selector it applies to.
 *
 *   node apps/desktop/scripts/hover-motion-inventory.mjs [--ref <git ref>] [--out file.json]
 *
 * Read with postcss (vite's own copy), so a nested rule gets its parent's selector, and a selector list
 * shared through :is() or :where() is expanded: `:is(.a, .b):hover` is two entries, `.a:hover` and
 * `.b:hover`. :not() and :has() are left whole. Each entry says where it is (file and line), the
 * at-rules round it, what it sets, and, for hover-motion-live.mjs:
 *
 *   probe     the selector with every :hover turned into [data-hv], so the page can ask what one hovered
 *             element and its ancestors would light without moving the pointer
 *   live      the selector as querySelectorAll takes it (pseudo-elements cut, :hover kept)
 *   pseudo    the pseudo-element the rule paints (::before, ::after), if any
 *   host      the part up to the compound carrying :hover, without it: what the pointer has to be over
 *
 * With --ref the files are read from git (`git show <ref>:<file>`), so origin/main and a release can
 * be compared without checking either out.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ROOTS = ["apps/desktop/src/renderer/src", "packages/ui/src"];

/** postcss as vite resolves it; HOVER_MODULES names another checkout's apps/desktop when this one has
 *  no node_modules. */
function loadPostcss() {
  const from = [path.join(REPO, "apps/desktop"), process.env.HOVER_MODULES].filter(Boolean);
  for (const dir of from) {
    try {
      const vite = createRequire(path.join(dir, "package.json")).resolve("vite/package.json");
      return createRequire(vite)("postcss");
    } catch { /* next */ }
  }
  throw new Error("postcss not found: run pnpm install, or set HOVER_MODULES to a checkout's apps/desktop");
}

function cssFiles(ref) {
  if (ref) {
    return execFileSync("git", ["ls-tree", "-r", "--name-only", ref, ...ROOTS], { cwd: REPO, encoding: "utf8" })
      .split("\n").filter((f) => f.endsWith(".css") && !f.includes("/fixtures/"));
  }
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(REPO, d), { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "fixtures") walk(p); }
      else if (e.name.endsWith(".css")) out.push(p);
    }
  };
  ROOTS.forEach((r) => fs.existsSync(path.join(REPO, r)) && walk(r));
  return out.sort();
}

const read = (ref, file) => ref
  ? execFileSync("git", ["show", `${ref}:${file}`], { cwd: REPO, encoding: "utf8", maxBuffer: 1 << 26 })
  : fs.readFileSync(path.join(REPO, file), "utf8");

/** Splits on commas outside brackets and strings. */
export function splitList(s) {
  const out = []; let depth = 0, cur = "", q = null;
  for (const ch of s) {
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** The first :is( or :where( at the top level (not inside :not, :has or another bracket), with its span. */
function firstIs(sel) {
  let depth = 0;
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (depth === 0 && ch === ":" && /^:(is|where|matches|-webkit-any)\(/.test(sel.slice(i))) {
      const open = sel.indexOf("(", i);
      let d = 0, j = open;
      for (; j < sel.length; j++) { if (sel[j] === "(") d++; else if (sel[j] === ")") { d--; if (d === 0) break; } }
      return { start: i, open, end: j };
    }
  }
  return null;
}

/** `:is(.a, .b) .c:hover` → [".a .c:hover", ".b .c:hover"], recursively, capped so a long cross product
 *  stays a list a person can read (the cap is reported, never hit in this codebase when written). */
export function expandIs(sel, cap = 64) {
  const m = firstIs(sel);
  if (!m) return [sel];
  const inner = splitList(sel.slice(m.open + 1, m.end));
  const out = [];
  for (const alt of inner) {
    // An alternative that is a compound list member keeps its own combinators: wrap a complex one so
    // it still reads as one unit where it lands (`x :is(.a .b):hover` → `x .a .b:hover`, which is what
    // :is() means for a descendant-only prefix).
    for (const e of expandIs(sel.slice(0, m.start) + alt + sel.slice(m.end + 1), cap)) {
      out.push(e);
      if (out.length >= cap) return out;
    }
  }
  return out;
}

/** Resolves a nested rule's selector against its parents'. */
function fullSelectors(rule) {
  const own = splitList(rule.selector);
  let parent = rule.parent;
  while (parent && parent.type !== "rule") parent = parent.parent;
  if (!parent) return own;
  const outer = fullSelectors(parent);
  return outer.flatMap((o) => own.map((s) => (s.includes("&") ? s.replaceAll("&", o.includes(",") ? `:is(${o})` : o) : `${o} ${s}`)));
}

const atRules = (node) => {
  const out = [];
  for (let p = node.parent; p; p = p.parent) if (p.type === "atrule") out.unshift(`@${p.name} ${p.params}`);
  return out;
};

/** Splits a complex selector into compounds and the combinators between them, at the top level. */
export function compounds(sel) {
  const parts = []; let depth = 0, cur = "", q = null;
  const push = (comb) => { if (cur.trim()) parts.push({ text: cur.trim(), comb }); cur = ""; };
  let pendingComb = " ";
  for (let i = 0; i < sel.length; i++) {
    const ch = sel[i];
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && (ch === " " || ch === ">" || ch === "+" || ch === "~")) {
      if (cur.trim()) { push(pendingComb); pendingComb = " "; }
      if (ch !== " ") pendingComb = ch;
      continue;
    }
    cur += ch;
  }
  push(pendingComb);
  return parts;
}

const HOVER_TOP = /:hover(?![\w-])/g;
/** Whether :hover appears outside any bracket (a :hover inside :has()/:not() is a different question). */
const hoverAtTop = (compound) => {
  let depth = 0;
  for (let i = 0; i < compound.length; i++) {
    const ch = compound[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (depth === 0 && compound.startsWith(":hover", i) && !/[\w-]/.test(compound[i + 6] ?? "")) return true;
  }
  return false;
};

export function inventory({ ref = null } = {}) {
  const postcss = loadPostcss();
  const entries = [];
  const transitions = [];
  for (const file of cssFiles(ref)) {
    const root = postcss.parse(read(ref, file), { from: file });
    root.walkRules((rule) => {
      if (rule.parent?.type === "atrule" && /keyframes$/.test(rule.parent.name)) return;
      const decls = rule.nodes.filter((n) => n.type === "decl").map((d) => ({ prop: d.prop, value: d.value, important: d.important }));
      const sels = fullSelectors(rule).flatMap((s) => expandIs(s));
      const tr = decls.filter((d) => /^transition(-property|-duration)?$/.test(d.prop));
      if (tr.length) transitions.push({ file, line: rule.source.start.line, selectors: sels, at: atRules(rule), decls: tr });
      if (!/:hover/.test(rule.selector) && !sels.some((s) => /:hover/.test(s))) return;
      for (const sel of sels) {
        if (!/:hover/.test(sel)) continue;
        const parts = compounds(sel);
        const hi = parts.findIndex((p) => hoverAtTop(p.text));
        const pseudo = /::?(before|after|placeholder|marker|-webkit-scrollbar[\w-]*|selection)\b/.exec(parts.at(-1)?.text ?? "")?.[0] ?? null;
        const strip = (s) => s.replace(/::?(before|after|placeholder|marker|-webkit-scrollbar[\w-]*|selection)\b/g, "");
        const live = parts.map((p, i) => (i ? `${p.comb === " " ? " " : ` ${p.comb} `}` : "") + strip(p.text)).join("");
        entries.push({
          file, line: rule.source.start.line, selector: sel, list: rule.selector.replace(/\s+/g, " "),
          at: atRules(rule), decls, pseudo,
          hoverInside: hi < 0, // :hover only inside :has()/:not(): matched, but not by the pointer on one host
          live,
          probe: live.replace(HOVER_TOP, "[data-hv]"),
          host: hi < 0 ? null : parts.slice(0, hi + 1).map((p, i) => (i ? `${p.comb === " " ? " " : ` ${p.comb} `}` : "") + strip(p.text).replace(HOVER_TOP, "")).join("").trim() || "*",
          targetIsHost: hi === parts.length - 1,
          setsTransition: decls.some((d) => /^transition/.test(d.prop)),
          transitionAll: decls.some((d) => /^transition(-property)?$/.test(d.prop) && /(^|[\s,])all\b/.test(d.value)),
        });
      }
    });
  }
  entries.forEach((e, i) => { e.id = `h${String(i + 1).padStart(3, "0")}`; });
  return { ref, entries, transitions };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const inv = inventory({ ref: arg("--ref") });
  const out = arg("--out");
  if (out) fs.writeFileSync(out, JSON.stringify(inv, null, 1));
  const files = new Set(inv.entries.map((e) => e.file));
  console.log(`${inv.entries.length} hover selectors (after :is() expansion) in ${files.size} files; ${new Set(inv.entries.map((e) => `${e.file}:${e.line}`)).size} rules; ${inv.transitions.length} rules set a transition`);
}
