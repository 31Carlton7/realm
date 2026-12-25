#!/usr/bin/env node
/**
 * Joins the hover inventory with hover-motion-live.mjs's measurements into the audit table.
 *
 *   node apps/desktop/scripts/hover-motion-report.mjs --inventory inv-main.json --release inv-release.json \
 *     --sha <sha> --out <dir> <results dir>...
 *
 * Each results dir holds a part's results.json and views.json. Writes audit.csv, audit.json and
 * audit.md to --out, and prints the counts summary.md is written from.
 *
 * One row per inventory selector (after :is() expansion), plus one per control that changed under the
 * pointer where no inventory rule explains the change (hover done in code, or CSS from outside the
 * renderer's stylesheets), plus the tooltip. A selector is:
 *   measured   it matched under the real pointer and its target changed: eases in / out are read off the
 *              frames (a value between rest and hovered, or a running transition of that property)
 *   no change  it matched, but nothing it sets changed what was drawn (overridden, or same value)
 *   not reached  no screen the check visited put it under the pointer; the static columns say what the
 *              stylesheets would do, and "would take" what it needs
 *   dead       not reached, and a class it needs is named nowhere in the renderer's TS/TSX
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compounds } from "./hover-motion-inventory.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const invPath = opt("--inventory"), relPath = opt("--release"), OUT = opt("--out"), SHA = opt("--sha") ?? "origin/main", REF = opt("--ref") ?? SHA;
const IN_PROGRESS = (opt("--in-progress") ?? "subagent-card,subagent-summary,subagent-open,msg-assistant-row,msg-user-row,msg-teammate-row,msg-run,msg-actions,msg-action,edit-summary").split(",");
const dirs = args;
fs.mkdirSync(OUT, { recursive: true });

const inv = JSON.parse(fs.readFileSync(invPath, "utf8"));
const rel = relPath ? JSON.parse(fs.readFileSync(relPath, "utf8")) : null;
const relSel = new Set((rel?.entries ?? []).map((e) => e.selector.replace(/\s+/g, " ")));
const records = [], views = [];
for (const d of dirs) {
  const part = path.basename(d);
  const r = JSON.parse(fs.readFileSync(path.join(d, "results.json"), "utf8"));
  r.forEach((x) => { x.part = part; records.push(x); });
  if (fs.existsSync(path.join(d, "views.json"))) JSON.parse(fs.readFileSync(path.join(d, "views.json"), "utf8")).forEach((v) => views.push({ part, ...v }));
}

// Source text of the renderer's TS/TSX at the ref, for the dead-class check.
const tsFiles = execFileSync("git", ["ls-tree", "-r", "--name-only", REF, "apps/desktop/src/renderer/src", "packages/ui/src", "apps/desktop/src/main"], { cwd: REPO, encoding: "utf8" })
  .split("\n").filter((f) => /\.(tsx?|mjs|js)$/.test(f) && !/\.test\./.test(f));
const tsText = tsFiles.map((f) => execFileSync("git", ["show", `${REF}:${f}`], { cwd: REPO, encoding: "utf8", maxBuffer: 1 << 26 })).join("\n");
const named = new Map();
const classNamed = (c) => {
  if (!named.has(c)) {
    let ok = tsText.includes(c);
    // A class built from a template: `sb-${kind}` names "sb-row" through its prefix.
    if (!ok) { const parts = c.split("-"); for (let k = parts.length - 1; k > 0 && !ok; k--) ok = tsText.includes(parts.slice(0, k).join("-") + "-${"); }
    named.set(c, ok);
  }
  return named.get(c);
};

const LONG = (prop) => {
  if (prop.startsWith("--")) return "*";
  if (prop === "background") return ["background-color", "background-image", "background-size", "background-position"];
  if (prop.startsWith("background-")) return [prop];
  if (/^border(-top|-bottom|-left|-right)?(-color)?$/.test(prop) || prop === "border-color") return ["border-top-color", "border-bottom-color", "border-left-color", "border-right-color", "border-top-width"];
  if (prop.startsWith("outline")) return ["outline-color", "outline-style", "outline-width"];
  if (prop.startsWith("text-decoration")) return ["text-decoration-color", "text-decoration-line"];
  if (["color", "opacity", "box-shadow", "transform", "scale", "translate", "rotate", "filter", "visibility", "display", "fill", "stroke", "pointer-events"].includes(prop)) return [prop];
  if (prop === "transition" || prop.startsWith("transition-") || prop === "cursor") return [];
  return ["layout:" + prop];
};
const COLOURISH = new Set(["background-color", "background-image", "color", "border-top-color", "border-bottom-color", "border-left-color", "border-right-color", "outline-color", "text-decoration-color", "fill", "stroke"]);
const UNJUDGED = new Set(["pointer-events", "outline-style", "text-decoration-line"]);

const eased = (list, dir) => {
  const j = list.filter((c) => !UNJUDGED.has(c.prop));
  if (!j.length) return "n/a";
  const ok = j.filter((c) => c.prop !== "display" && (dir === "in" ? (c.midIn > 0 || c.tin) : ((c.midOut > 0 || c.tout) && c.backToRest)));
  return ok.length === j.length ? "yes" : ok.length ? "partly" : "no";
};

/** Kind from what changed: menu or list row first (by where it is), then reveal, swap, fill/ink, other. */
function kindOf(entry, ch, where) {
  const sel = entry?.selector ?? "";
  if (/:active/.test(sel)) return "pressed";
  const at = `${sel} ${where}`;
  if (/(menu|popover|picker|palette|cmdk|listbox|option|mp-row|ctx-|dropdown|suggest|mention|slash|skill-picker|combobox|autocomplete)/i.test(at)) return "menu or list row";
  const ups = ch.filter((c) => (c.prop === "opacity" && Number(c.hov) > Number(c.rest)) || (c.prop === "visibility" && c.hov === "visible") || (c.prop === "display" && c.rest === "none"));
  const downs = ch.filter((c) => (c.prop === "opacity" && Number(c.hov) < Number(c.rest)) || (c.prop === "visibility" && c.hov === "hidden") || (c.prop === "display" && c.hov === "none"));
  if (ups.length && downs.length) return "swap";
  if (ups.length) return "reveal";
  if (ch.some((c) => COLOURISH.has(c.prop) || c.prop === "opacity")) return "fill/ink";
  if (!ch.length && entry) {
    const d = entry.decls.map((x) => x.prop).join(" ");
    if (/opacity|visibility|display/.test(d) && !entry.targetIsHost) return "reveal";
    if (/background|color|fill|stroke|border|--/.test(d)) return "fill/ink";
  }
  return "other";
}

// Static view of each selector's target: the rules that set a transition on the same class.
const lastClasses = (sel) => [...(compounds(sel).at(-1)?.text ?? "").matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
const trByClass = new Map();
for (const t of inv.transitions) for (const s of t.selectors) {
  if (/:hover/.test(s)) continue;
  for (const c of lastClasses(s)) { if (!trByClass.has(c)) trByClass.set(c, []); trByClass.get(c).push({ t, s }); }
}
function staticTransition(e) {
  const cls = lastClasses(e.selector);
  const pse = e.pseudo;
  const hits = cls.flatMap((c) => trByClass.get(c) ?? []).filter(({ s }) => (pse ? s.includes(pse) || s.includes(pse.replace("::", ":")) : !/::?(before|after)/.test(s)));
  const val = hits.map(({ t }) => t.decls.map((d) => d.value).join(" ")).join(" | ");
  return { base: hits.length ? `${hits[0].t.file.split("/").pop()}:${hits[0].t.line}` : null, value: val.slice(0, 160), all: /(^|[\s,])all\b/.test(val), onHoverOnly: e.setsTransition && !hits.length };
}

function wouldTake(e) {
  const needs = [...new Set([...e.selector.matchAll(/\[(data-[\w-]+|aria-[\w-]+)[^\]]*\]/g)].map((m) => m[0]))].slice(0, 3);
  const f = e.file.split("/").pop().replace(".css", "");
  return `a screen showing ${f} controls${needs.length ? ` in state ${needs.join(" ")}` : ""}`;
}

/** Drops what is not a change of its own: a border, outline, decoration, fill or stroke that is
 *  currentColor and moved with the node's color, and a display that only lost its blockification
 *  because its parent went display: none. */
const DERIVED = new Set(["border-top-color", "border-bottom-color", "border-left-color", "border-right-color", "outline-color", "text-decoration-color", "fill", "stroke"]);
const BLOCKIFY = new Set(["inline|block", "inline-block|block", "inline-flex|flex", "inline-grid|grid", "inline-table|table"]);
for (const r of records) {
  if (!r.changes) continue;
  r.changes = r.changes.filter((c) => {
    // Ambient motion, not hover: a value that did not come back to rest once the pointer left (a pulse,
    // a blinking caret), and the terminal's own cursor.
    // (A value that stays where the hover put it, a menu's lit row, is kept: that is the menu's choice.)
    if (!c.backToRest && c.end !== c.hov) return false;
    if (/xterm-cursor/.test(r.nodes?.[c.node]?.label ?? "")) return false;
    if (c.prop === "display" && (BLOCKIFY.has(`${c.rest}|${c.hov}`) || BLOCKIFY.has(`${c.hov}|${c.rest}`))) return false;
    if (!DERIVED.has(c.prop)) return true;
    const col = r.changes.find((d) => d.node === c.node && d.pseudo === c.pseudo && d.prop === "color");
    return !(col && col.rest === c.rest && col.hov === c.hov);
  });
}
const INHERITED = new Set(["color", "fill", "stroke", "visibility", "cursor", "text-decoration-color"]);

const reduceRecs = records.filter((r) => String(r.view).startsWith("reduce:"));
records.splice(0, records.length, ...records.filter((r) => !String(r.view).startsWith("reduce:")));
/** Under Reduce Motion: per inventory id, whether what it changed stayed a plain change (no motion,
 *  no size change, nothing but colour, opacity or visibility). */
const reduceBy = new Map();
for (const r of reduceRecs) {
  if (!r.matched) continue;
  for (const m of r.matched) {
    const ch = (r.changes ?? []).filter((c) => m.on.includes(c.node) && !UNJUDGED.has(c.prop));
    if (!ch.length) continue;
    const moving = ch.filter((c) => c.tin || c.tout || c.midIn || c.midOut);
    const shape = ch.filter((c) => !COLOURISH.has(c.prop) && !["opacity", "visibility", "display", "background-size", "background-position"].includes(c.prop));
    const size = (r.size ?? []).filter((x) => m.on.includes(x.node));
    const v = moving.length || shape.length || size.length
      ? `not plain: ${[moving.length ? `still eases ${[...new Set(moving.map((c) => c.prop))].join(",")}` : "", shape.length ? `changes ${[...new Set(shape.map((c) => c.prop))].join(",")}` : "", size.length ? "size" : ""].filter(Boolean).join("; ")}`
      : "plain";
    if (!reduceBy.has(m.id) || v !== "plain") reduceBy.set(m.id, v);
  }
}

const byEntry = new Map(inv.entries.map((e) => [e.id, { e, hits: [] }]));
const explained = new Map();
for (const r of records) {
  if (!r.matched || r.calibration) continue;
  const covered = new Set();
  for (const m of r.matched) {
    const slot = byEntry.get(m.id); if (!slot) continue;
    const e = slot.e;
    const rel = new Set(e.decls.flatMap((d) => LONG(d.prop)).flat());
    const ch = r.changes.filter((c) => m.on.includes(c.node) && (e.pseudo ? c.pseudo === e.pseudo : c.pseudo === null || true) && (rel.has("*") || rel.has(c.prop)) && (!e.pseudo || c.pseudo === e.pseudo));
    ch.forEach((c) => covered.add(`${c.node}|${c.pseudo}|${c.prop}`));
    const size = r.size.filter((s) => m.on.includes(s.node));
    const opp = (c) => (c.prop === "opacity" && Number(c.hov) > Number(c.rest)) || (c.prop === "display" && c.rest === "none") ? 1 : (c.prop === "opacity" && Number(c.hov) < Number(c.rest)) || (c.prop === "display" && c.hov === "none") ? -1 : 0;
    const swapped = ch.some((c) => opp(c)) && r.changes.some((d) => !m.on.includes(d.node) && opp(d) && opp(d) !== opp(ch.find((c) => opp(c))));
    slot.hits.push({ view: r.view, part: r.part, label: r.label, ch, size, anim: r.anim, swapped, nodes: m.on.map((k) => r.nodes[k]?.label).filter(Boolean), off: m.off });
  }
  // A descendant that inherited the change it shows.
  for (const c of r.changes) if (INHERITED.has(c.prop) && r.changes.some((d) => covered.has(`${d.node}|${d.pseudo}|${d.prop}`) && d.rest === c.rest && d.hov === c.hov)) covered.add(`${c.node}|${c.pseudo}|${c.prop}`);
  explained.set(r, covered);
}

const rows = [];
const PART_ORDER = ["session", "transcript", "settings", "mac", "space", "pages", "panes", "sheets", "extra", "menus"];
const rank = (h) => { const i = PART_ORDER.indexOf(h.part); return i < 0 ? 99 : i; };
const pick = (hits) => { const s = hits.slice().sort((a, b) => rank(a) - rank(b)); return s.find((h) => h.ch.length) ?? s[0]; };
for (const { e, hits } of byEntry.values()) {
  const st = staticTransition(e);
  const onRelease = relSel.has(e.selector.replace(/\s+/g, " ")) ? "yes" : "no";
  const where = `${e.file}:${e.line}`;
  const comp = `${e.file.split("/").pop().replace(".css", "")} ${lastClasses(e.selector)[0] ? "." + lastClasses(e.selector)[0] : compounds(e.selector).at(-1)?.text ?? ""}`;
  const inProgress = IN_PROGRESS.some((c) => e.selector.includes(c));
  const base = { id: e.id, component: comp, selector: e.selector, file: where, release: onRelease, static_base: st.base ?? "", static_value: st.value, transition_all: st.all ? "yes" : "", in_progress: inProgress ? "in progress" : "" };
  const h = hits.length ? pick(hits) : null;
  if (h) {
    const views = [...new Set(hits.slice().sort((a, b) => rank(a) - rank(b)).map((x) => x.view))];
    const ch = h.ch;
    const what = ch.map((c) => `${c.prop}${c.pseudo ?? ""} ${c.rest} → ${c.hov}`).slice(0, 4).join("; ") + (h.size.length ? `; SIZE ${h.size.map((s) => `${s.rest[0]}x${s.rest[1]}→${s.hov[0]}x${s.hov[1]}`).join(", ")}` : "");
    let kind = kindOf(e, ch, `${h.label} ${h.nodes.join(" ")}`);
    if (h.swapped && kind !== "menu or list row" && kind !== "pressed") kind = "swap";
    const din = ch.map((c) => c.tin?.d).filter((x) => x != null);
    const dout = ch.map((c) => c.tout?.d).filter((x) => x != null);
    const state = ch.length ? "measured" : "no change";
    const ein = ch.length ? eased(ch, "in") : "", eout = ch.length ? eased(ch, "out") : "";
    rows.push({ ...base, screen: views.slice(0, 3).join(" | "), control: h.label, target: h.nodes[0] ?? "", state, changes: what || e.decls.map((d) => `${d.prop}: ${d.value}`).join("; ").slice(0, 160),
      eases_in: ein, eases_out: eout, duration_in: [...new Set(din)].join("/"), duration_out: [...new Set(dout)].join("/"),
      kind, size_change: h.size.length ? "yes" : "", display_swap: ch.some((c) => c.prop === "display") ? "yes" : "",
      reduce_motion: reduceBy.get(e.id) ?? "not measured under reduce",
      fix: fixFor({ e, ch, ein, eout, st, kind, size: h.size.length }) });
  } else {
    const dead = lastClasses(e.selector).concat([...e.selector.matchAll(/\.([\w-]+)/g)].map((m) => m[1])).some((c) => !classNamed(c));
    const kind = kindOf(e, [], "");
    rows.push({ ...base, screen: "", control: "", state: dead ? "dead" : "not reached", changes: e.decls.map((d) => `${d.prop}: ${d.value}`).join("; ").slice(0, 160),
      eases_in: st.base ? "static: base has transition" : (e.setsTransition ? "static: on hover rule only" : "static: no transition"), eases_out: st.base ? "static: base has transition" : "static: no transition",
      duration_in: "", duration_out: "", kind, size_change: e.decls.some((d) => /^(width|height|padding|margin|gap|font-size|inset|top|left|right|bottom|max-width|min-width)/.test(d.prop)) ? "static" : "", display_swap: e.decls.some((d) => d.prop === "display") ? "static" : "", reduce_motion: "",
      would_take: dead ? `class ${[...e.selector.matchAll(/\.([\w-]+)/g)].map((m) => m[1]).filter((c) => !classNamed(c)).join(", ")} is named nowhere in the renderer's TS/TSX` : wouldTake(e),
      fix: dead ? "delete the rule" : fixFor({ e, ch: [], ein: st.base ? "yes" : "no", eout: st.base ? "yes" : "no", st, kind, size: 0, guess: true }) });
  }
}

function fixFor({ e, ch, ein, eout, st, kind, size, guess }) {
  const out = [];
  const props = [...new Set(ch.length ? ch.filter((c) => !UNJUDGED.has(c.prop)).map((c) => c.prop) : e.decls.flatMap((d) => LONG(d.prop)).flat().filter((p) => p !== "*" && !p.startsWith("layout:")))];
  if (kind === "pressed") return "pressed: leave instant";
  if (ch.some((c) => c.prop === "display")) out.push("replace the display swap with opacity (and visibility) on --dur-hover, kept in place");
  if (size) out.push("remove the size or layout change");
  if (st.all) out.push("name the properties instead of transition: all");
  if (st.onHoverOnly || (ein === "yes" && eout !== "yes")) out.push("move the transition from the :hover rule to the base rule, so it eases out too");
  if (kind === "menu or list row" && (ein !== "yes" || eout !== "yes")) out.push("menus and lists group: ease pointer hover on --dur-hover, keep arrow-key movement instant");
  else if ((ein !== "yes" && ein !== "n/a") || (eout !== "yes" && eout !== "n/a" && !out.length)) out.push(`add transition: ${props.slice(0, 3).join(", ") || "the changed properties"} var(--dur-hover) var(--ease-out) to the base rule`);
  if (!out.length) return guess ? "check once reached" : "none";
  return out.join("; ");
}

// Changes no inventory rule explains: hover done in code, or CSS from outside the renderer's sheets.
const unexplained = [];
const seenLeft = new Set();
for (const r of records) {
  if (!r.changes || r.calibration) continue;
  const cov = explained.get(r) ?? new Set();
  const left = r.changes.filter((c) => !cov.has(`${c.node}|${c.pseudo}|${c.prop}`) && !UNJUDGED.has(c.prop))
    .filter((c) => { const k = `${r.nodes[c.node]?.label}|${c.pseudo}|${c.prop}|${c.rest}|${c.hov}`; if (seenLeft.has(k)) return false; seenLeft.add(k); return true; });
  if (!left.length) continue;
  const kind = kindOf(null, left, `${r.label} ${r.path}`);
  const ein = eased(left, "in"), eout = eased(left, "out");
  unexplained.push({ id: `c${String(unexplained.length + 1).padStart(3, "0")}`, component: r.path, selector: "(code or unlisted CSS)", file: "", release: "", static_base: "", static_value: "", transition_all: "",
    in_progress: IN_PROGRESS.some((c) => `${r.label} ${r.path}`.includes(c)) ? "in progress" : "",
    screen: r.view, control: r.label, state: "measured (no rule)", changes: left.map((c) => `${r.nodes[c.node]?.label ?? c.node} ${c.prop}${c.pseudo ?? ""} ${c.rest} → ${c.hov}`).slice(0, 3).join("; "),
    eases_in: ein, eases_out: eout, duration_in: [...new Set(left.map((c) => c.tin?.d).filter((x) => x != null))].join("/"), duration_out: [...new Set(left.map((c) => c.tout?.d).filter((x) => x != null))].join("/"),
    kind, size_change: r.size?.length ? "yes" : "", display_swap: left.some((c) => c.prop === "display") ? "yes" : "", reduce_motion: "", fix: fixFor({ e: { decls: [], selector: "" }, ch: left, ein, eout, st: {}, kind, size: r.size?.length }) });
}

const tips = records.filter((r) => r.tooltip).map((r, i) => {
  const vin = r.inS?.seen ?? [], vout = r.outS?.seen ?? [];
  const midIn = vin.filter((s) => s.v !== "none").length > 1, midOut = vout.filter((s) => s.v !== "none").length > 1;
  return { id: `t${i + 1}`, component: "tooltip layer (.tooltip)", selector: ".tooltip", file: "apps/desktop/src/renderer/src/tooltips.ts", release: "", screen: r.view, control: r.label,
    state: vin.length > 1 ? "measured" : "not shown", changes: `in: ${vin.map((s) => `${s.t}ms ${s.v}`).join(" ; ").slice(0, 200)} | out: ${vout.map((s) => `${s.t}ms ${s.v}`).join(" ; ").slice(0, 200)}`,
    eases_in: midIn || (r.inS?.anims ?? []).length ? "yes" : "no", eases_out: midOut || (r.outS?.anims ?? []).length ? "yes" : "no", kind: "tooltip",
    fix: midIn && midOut ? "none" : "fade the tooltip in and out on opacity" };
});

const cal = records.filter((r) => r.calibration).map((r) => ({ id: r.sig, eases_in: eased(r.changes, "in"), eases_out: eased(r.changes, "out"), changes: r.changes.map((c) => `${c.prop} ${c.rest}→${c.hov} midIn ${c.midIn} midOut ${c.midOut} tin ${c.tin?.d ?? "-"} tout ${c.tout?.d ?? "-"}`).join("; ") }));

const all = [...rows, ...unexplained, ...tips];
const COLS = ["id", "component", "screen", "control", "target", "selector", "file", "changes", "eases_in", "eases_out", "duration_in", "duration_out", "kind", "state", "size_change", "display_swap", "transition_all", "reduce_motion", "release", "in_progress", "static_base", "would_take", "fix"];
const csv = (v) => { const s = String(v ?? "").replace(/\u2014/g, "-"); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
fs.writeFileSync(path.join(OUT, "audit.csv"), [`# file:line on ${SHA}; release column: selector present on release/v3.1.2`, COLS.join(","), ...all.map((r) => COLS.map((c) => csv(r[c])).join(","))].join("\n") + "\n");
fs.writeFileSync(path.join(OUT, "audit.json"), JSON.stringify({ sha: SHA, rows: all, calibration: cal, views }, null, 1));

const md = (r) => `| ${r.id} | ${r.component} | ${(r.screen || "").replace(/\|/g, "/")} | \`${r.selector.replace(/\|/g, "\\|")}\` | ${r.file} | ${(r.changes || "").replace(/\|/g, "/").slice(0, 140)} | ${r.eases_in} | ${r.eases_out} | ${r.kind}${r.in_progress ? " (in progress)" : ""} | ${r.state} | ${r.release} | ${(r.fix || "").replace(/\|/g, "/")} |`;
const order = (r) => ({ "measured": 0, "measured (no rule)": 1, "no change": 2, "not reached": 3, "dead": 4 }[r.state] ?? 5);
fs.writeFileSync(path.join(OUT, "audit.md"), [
  `# Hover motion audit`, ``, `file:line is on origin/main ${SHA}. "On 3.1.2" says whether the same selector is in release/v3.1.2's stylesheets.`,
  `Measured with hover-motion-live.mjs (real pointer, every frame sampled); built by hover-motion-report.mjs. See summary.md for how each count was made.`, ``,
  `## Calibration (the method, proved in the same window)`, ``, ...cal.map((c) => `- ${c.id}: eases in ${c.eases_in}, eases out ${c.eases_out} (${c.changes})`), ``,
  `## Rows`, ``,
  `| id | component | screen | selector | file:line | what changes | eases in | eases out | kind | state | on 3.1.2 | fix |`, `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
  ...all.slice().sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id)).map(md), ``,
].join("\n"));

const count = (f) => all.filter(f).length;
const summary = {
  sha: SHA, records: records.length, views: views.length,
  rows: all.length, selectors: rows.length,
  byState: Object.fromEntries(["measured", "no change", "not reached", "dead", "measured (no rule)"].map((s) => [s, count((r) => r.state === s)])),
  measuredByKind: Object.fromEntries(["fill/ink", "reveal", "swap", "menu or list row", "tooltip", "pressed", "other"].map((k) => [k, count((r) => r.kind === k && /^measured/.test(r.state))])),
  easeIn: Object.fromEntries(["yes", "partly", "no", "n/a"].map((s) => [s, count((r) => /^measured/.test(r.state) && r.eases_in === s)])),
  easeOut: Object.fromEntries(["yes", "partly", "no", "n/a"].map((s) => [s, count((r) => /^measured/.test(r.state) && r.eases_out === s)])),
  calibration: cal,
  // How a source-only test (same-class base rule with a transition) agrees with the live answer.
  staticVsLive: (() => { const m = rows.filter((r) => r.state === "measured" && r.eases_in !== "n/a"); const ok = (r) => r.eases_in === "yes" && r.eases_out === "yes";
    return { measured: m.length,
      staticYes_liveOk: m.filter((r) => r.static_base && ok(r)).length, staticYes_liveMiss: m.filter((r) => r.static_base && !ok(r)).length,
      staticNo_liveOk: m.filter((r) => !r.static_base && ok(r)).length, staticNo_liveMiss: m.filter((r) => !r.static_base && !ok(r)).length,
      staticNo_liveOk_examples: m.filter((r) => !r.static_base && ok(r)).slice(0, 12).map((r) => r.selector),
      staticYes_liveMiss_examples: m.filter((r) => r.static_base && !ok(r)).slice(0, 12).map((r) => `${r.selector} (${r.eases_in}/${r.eases_out})`) }; })(),
  reduce: { records: reduceRecs.length, selectors: reduceBy.size, plain: [...reduceBy.values()].filter((v) => v === "plain").length, notPlain: [...reduceBy.entries()].filter(([, v]) => v !== "plain").map(([id, v]) => `${id} ${byEntry.get(id)?.e.selector} : ${v}`) },
};
fs.writeFileSync(path.join(OUT, "counts.json"), JSON.stringify(summary, null, 1));
console.log(JSON.stringify(summary, null, 1));
