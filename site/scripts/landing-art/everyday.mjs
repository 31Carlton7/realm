/**
 * The four windows of the landing page's tour that are not about code: a document, a spreadsheet, a
 * website being worked for you, and a lab report being turned in. The 3.0 design has no page for them, so
 * they are laid out here with its own shell and styles. What stands in each pane is the app's: the grid is
 * its spreadsheet (panes/documents/SheetEditor), the cursor and the frame are the ones it draws on a page
 * an agent is using (main/agent-cursor.ts), and the card is its question card.
 */
import { AGENT_CURSOR, CLAUDE } from "./marks.mjs"

const icon = (name, size = 16) => `<i data-hi="${name}" data-size="${size}"></i>`
const ghost = (name) => `<span class="btn icon sm ghost">${icon(name)}</span>`
const loader = `<span class="px">${"<i></i>".repeat(9)}</span>`
const tile = (id, size) => `<span class="space-tile c-${id}" style="width:${size}px;height:${size}px"></span>`

/** A session's row in the sidebar: its name, and when it last spoke or that it is working. */
const row = ([name, when], i) => `<div class="sb-row${i ? "" : " on"}">${icon("BubbleChat")}<span class="t">${name}</span><span class="m">${when || loader}</span></div>`

const sidebar = ({ id, space, team, time, sessions, all }) => `
  <div class="sb-head">${tile(id, 24)}${space}<span class="more">${icon("MoreHorizontal")}</span></div>
  <div class="sb-label">Team</div>
  ${team.map((name, i) => `<div class="sb-row${i ? "" : " unread"}"><span class="mark"></span><span class="t">${name}</span><span class="m">${time}</span></div>`).join("")}
  <div class="sb-label">Sessions</div>
  ${sessions.map(row).join("")}
  <div class="sb-row quiet"><span style="width:16px"></span><span class="t">Show all ${all}</span></div>`

const tab = (glyph, name, on) => `<span class="tab${on ? " on" : ""}">${icon(glyph, 14)}<span class="t">${name}</span>${on ? `<i class="x" data-hi="Cancel01" data-size="12"></i>` : ""}</span>`
const file = (name, glyph = "File01") => `<span class="file">${icon(glyph, 14)}${name}</span>`

const STYLE = `
.sess{width:372px}.sess .tx{padding:24px 24px 0}.sess .tx .user{max-width:300px}.sess .tx p{text-wrap:pretty}
.sess .tx .user~.user{margin-top:20px}.sess .tx .file{vertical-align:-3px}.sess .worked .px,.sb-row .px,.tc .px{--s:12px;color:var(--accent)}
.tabs>.btn:first-child{margin-left:-2px}.seg.sm{height:28px;padding:2px;gap:2px;border-radius:var(--sq-sm)}.seg.sm>span{padding:0 10px;font:var(--t-small);border-radius:calc(var(--sq-sm) - 3px)}`

const page = (mode, scene) => `<!doctype html><html lang="en" data-mode="${mode}" class="still"><head><meta charset="utf-8"><base href="/redesigns/">
${["tokens", "shell", "viewers", "transcript", "new-features"].map((name) => `<link rel="stylesheet" href="${name}.css">`).join("")}
<style>${STYLE}${scene.css}</style></head><body>
<div class="win" data-space="${scene.id}" data-sidebar="custom" data-right-toggle>
  <template data-slot="crumb">${tile(scene.id, 18)}${scene.space}<span class="sep">${icon("ArrowRight01", 14)}</span><b>${scene.sessions[0][0]}</b></template>
  <template data-slot="titlebar-end">${ghost("MoreHorizontal")}</template>
  <template data-slot="sidebar">${sidebar(scene)}</template>
  <main class="main split">
    <section class="sess">
      <div class="tx">${scene.said}</div>
      <div class="prompter mini"><div class="p-box"><div class="p-text">${scene.ask}</div><div class="p-ctl">${ghost("Add01")}<span class="spacer"></span><span class="btn sm ghost">${scene.model}${icon("ArrowDown01", 14)}</span>${ghost("Mic01")}<span class="btn send">${icon("ArrowUp02")}</span></div></div></div>
    </section>
    <section class="panel">
      <div class="tabs">${scene.tabs}${ghost("Add01")}<div class="end">${ghost("ArrowExpand01")}${ghost("Cancel01")}</div></div>
      ${scene.panel}
    </section>
  </main>
</div>
<script src="shell.js"></script><script src="vendor/hugeicons-lib.js"></script><script src="vendor/hugeicons-nf.js"></script><script src="vendor/hugeicons.js"></script></body></html>`

const worked = (text, live) => `<div class="worked">${live ? loader : ""}${text}${live ? "" : icon("ArrowRight01", 14)}</div>`
const fileBar = (name, meta, end = "") => `<div class="bar"><span class="name">${name}</span><span class="meta">${meta}</span><div class="end">${end}${ghost("Folder01")}${ghost("MoreHorizontal")}</div></div>`
const views = (on, off) => `<span class="seg sm"><span class="on">${on}</span><span>${off}</span></span><span class="vr"></span>`

/* ---- Riverside Garden: a grant proposal, with the plan of the garden in it ---- */

/** The garden from above: the school's roof, two beds that curve round a path, and what is planted in them. */
export function plan() {
  let seed = 11
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const beds = [
    { from: 98, to: 446, middle: (x) => 38 + Math.sin(x / 100) * 9, hues: ["#2f8f5b", "#54b276", "#7cc98f", "#8f7be0", "#b6a5f0"] },
    { from: 120, to: 500, middle: (x) => 121 + Math.sin(x / 100) * 9, hues: ["#1f7f6b", "#43a88b", "#86cfae", "#f2a33c", "#f7c873"] },
  ]
  // Each plant takes the first free place it is tried at, the big ones before the small.
  const plants = beds.flatMap(({ from, to, middle, hues }) => {
    const placed = []
    for (let tries = 0; tries < 2600; tries++) {
      const r = 9.5 - (tries / 2600) * 6, x = from - 12 + random() * (to - from + 24), y = middle(x) + (random() - 0.5) * 2 * (22 - r)
      if (placed.every((p) => Math.hypot(p.x - x, p.y - y) > (p.r + r) * 0.9)) placed.push({ x, y, r, hue: hues[Math.floor(random() * hues.length)] })
    }
    return placed
  })
  const n = (v) => v.toFixed(1)
  const plant = ({ x, y, r, hue }) => `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(random() * 60)})"><circle r="${n(r)}" fill="${hue}"/>${[0, 60, 120].map((a) => `<path d="M${n(-r * 0.68)} 0H${n(r * 0.68)}" transform="rotate(${a})" stroke="#fff" stroke-opacity=".36" stroke-width=".8"/>`).join("")}</g>`
  const along = (from, to, middle) => `M${Array.from({ length: 41 }, (_, i) => from + ((to - from) * i) / 40).map((x) => `${n(x)} ${n(middle(x))}`).join("L")}`
  const line = (d, colour, width, more = "") => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round" ${more}/>`
  const path = along(-10, 560, (x) => 80 + Math.sin(x / 100) * 9)
  const label = (x, y, width, text) => `<rect x="${x}" y="${y}" width="${width + 14}" height="17" rx="8.500" fill="#fff"/><text x="${x + 7}" y="${y + 12}" font-family="var(--font-ui)" font-size="9.500" font-weight="550" fill="#22352b">${text}</text>`
  return `<svg viewBox="0 0 544 158" style="display:block;width:100%"><rect width="544" height="158" fill="#e4f0d3"/>
  ${line(path, "#f7eed9", 19)}${line(path, "#d9c9a4", 1, 'stroke-dasharray="1 5"')}
  ${beds.map(({ from, to, middle }) => line(along(from, to, middle), "#c9ab88", 54) + line(along(from, to, middle), "#86654a", 49)).join("")}
  ${plants.map(plant).join("")}
  <rect x="-2" y="-2" width="56" height="50" fill="#cfd8ea"/><path d="M-2 23h56M26-2v50" stroke="#b3bfd8"/><path d="M54-2v50H-2" stroke="#8797b8" stroke-width="2.500" fill="none"/>
  ${line("M56 38c10 1 16 3 22 7", "#3a83f7", 3, 'stroke-dasharray="5 5"')}
  ${label(62, 5, 52, "Downspout")}${label(318, 4, 108, "Sedge and blue flag iris")}${label(364, 134, 83, "Black-eyed Susan")}${label(18, 79, 66, "Path, 4 ft wide")}</svg>`
}

const COSTS = [["Soil and gravel", 1150], ["Native plants, 140", 980], ["Path and edging", 640], ["Signs for each bed", 230]]
const dollars = (n) => `$${n.toLocaleString("en-US")}`
const total = COSTS.reduce((sum, [, cost]) => sum + cost, 0)

const documents = {
  id: "garden",
  space: "Riverside Garden",
  team: ["Lead", "Editor", "Researcher"],
  time: "4m",
  sessions: [["Tighten the grant proposal", ""], ["Plants that like wet soil", "2h"], ["Letter to the school board", "1d"], ["Volunteer days in April", "2d"]],
  all: 8,
  css: `.fmt{height:40px;flex:none;display:flex;align-items:center;gap:2px;padding:0 12px;border-bottom:1px solid var(--line)}.fmt .txt{font:var(--t-small);font-weight:var(--w-label);padding:0 7px}
.doc{flex:1;overflow:hidden;padding:22px 36px}.doc h1{font:var(--t-title);letter-spacing:-.01em}.doc h2{font:var(--t-title-s);letter-spacing:-.01em;margin:16px 0 9px}.doc p{font:var(--t-read);margin:10px 0 0;text-wrap:pretty}
.doc .plan{margin:14px 0 12px;overflow:hidden;border-radius:var(--sq-md);corner-shape:superellipse(var(--sq-k))}html[data-mode=dark] .plan{filter:brightness(.9)}
.doc .tbl{overflow:hidden;background:linear-gradient(var(--fill-1),var(--fill-1)),var(--canvas);box-shadow:var(--tx-edge);border-radius:var(--sq-lg);corner-shape:superellipse(var(--sq-k))}
.doc .tbl div{display:flex;justify-content:space-between;align-items:center;height:36px;padding:0 18px;font:var(--t-body);font-variant-numeric:tabular-nums}.doc .tbl .th{font:var(--t-meta);font-weight:var(--w-label);color:var(--ink-2);background:var(--fill-2)}.doc .tbl div:nth-child(odd):not(.th){background:var(--fill-1)}.doc .tbl .sum{font-weight:600}`,
  said: `<div class="user">Cut the grant proposal to one page and put the budget in a table.</div>${worked("Worked for 48s · 4 edits")}
<p>${file("proposal.md")} fits on one page now. The budget adds up to ${dollars(total)}, the most this grant gives.</p><p>One thing to check: I moved planting to April&nbsp;17, after the last frost.</p>
<div class="user">Good. Make the opening warmer, it’s for parents too.</div>${worked("Working · 6s · Editing proposal.md", true)}`,
  ask: "Ask for a change",
  model: "Opus 5.6 · High",
  tabs: `${ghost("Book02")}${tab("File01", "proposal.md", true)}${tab("Xls01", "plants.csv")}`,
  panel: `${fileBar("proposal.md", "Saved", views("Rich", "Source"))}
<div class="fmt">${ghost("TextBold")}${ghost("TextItalic")}${ghost("SourceCode")}<span class="vr"></span>${["H1", "H2", "H3"].map((h) => `<span class="btn sm ghost txt">${h}</span>`).join("")}<span class="vr"></span>${["LeftToRightListBullet", "QuoteDown", "Link01", "Image01"].map(ghost).join("")}</div>
<div class="doc"><h1>A rain garden for Riverside School</h1>
<p>When it rains, the lower playground floods and stays shut for days. We want to turn that corner into a garden that drinks the water, and gives every class a place to learn outside.</p>
<div class="plan">${plan()}</div>
<p>Two beds take the water from the roof. The plants in them don’t mind wet feet, and they come back every spring.</p>
<h2>Budget</h2>
<div class="tbl"><div class="th"><span>Item</span><span>Cost</span></div>${COSTS.map(([item, cost]) => `<div><span>${item}</span><span>${dollars(cost)}</span></div>`).join("")}<div class="sum"><span>Total</span><span>${dollars(total)}</span></div></div></div>`,
}

/* ---- Juniper Bakery: a week's sales in a CSV, with a column of formulas ---- */

const SALES = [["Croissant", 240, 231, 4, 1.25], ["Sourdough", 96, 90, 9, 3], ["Rye loaf", 40, 34, 8.5, 3], ["Baguette", 120, 112, 4.5, 1.5], ["Almond bun", 150, 150, 5, 1.5], ["Seeded bun", 90, 70, 3, 1], ["Scone", 110, 96, 3.5, 1], ["Fruit tart", 60, 31, 6, 4], ["Brownie", 80, 74, 4, 1.25], ["Cookie", 200, 188, 2.5, 0.75], ["Quiche", 48, 44, 7, 3]]
const profit = ([, made, sold, price, cost]) => sold * price - made * cost
const earned = SALES.reduce((sum, item) => sum + profit(item), 0)
const best = [...SALES].sort((a, b) => profit(b) - profit(a))
const worst = best.at(-1)
const cell = (text, formula) => `<span class="c${formula ? " f" : ""}">${text}</span>`

const spreadsheets = {
  id: "bakery",
  space: "Juniper Bakery",
  team: ["Lead", "Bookkeeper", "Planner"],
  time: "1m",
  sessions: [["What to bake more of", "now"], ["Reorder flour and butter", "3h"], ["Holiday menu, first draft", "1d"], ["Answer the catering email", "1d"]],
  all: 12,
  css: `.formula{display:flex;align-items:center;gap:10px;height:34px;flex:none;padding:0 12px;border-bottom:1px solid var(--line);font:400 12px/16px var(--font-mono)}.formula .at{min-width:28px;color:var(--ink-2)}.formula .add{margin-left:auto;font:var(--t-meta);color:var(--ink-2)}
.grid{position:relative;flex:none;display:grid;grid-template-columns:40px repeat(6,1fr);background:var(--canvas)}
.grid>*{height:41px;display:flex;align-items:center;min-width:0;border-bottom:1px solid var(--line);border-right:1px solid var(--line);padding:0 8px;font:var(--t-small);white-space:nowrap;overflow:hidden}
.grid>.h{background:linear-gradient(var(--fill-1),var(--fill-1)),var(--canvas);color:var(--ink-2);padding:0 10px;font:var(--t-body)}.grid>.g{justify-content:center;padding:0;color:var(--ink-2);font:var(--t-body)}.grid>.on{color:var(--ink)}
.grid>.f{color:var(--accent)}.pick{position:absolute!important;height:auto!important;border:2px solid var(--accent)!important;border-radius:2px;pointer-events:none}
.addrow{display:flex;align-items:center;gap:8px;padding:9px 12px;font:var(--t-meta);color:var(--ink-2)}.addrow span{padding:3px 9px;background:var(--fill-2);color:var(--ink);border-radius:8px;font:var(--t-micro)}
.bars{margin:6px 0 14px;padding:0 0 16px;background:var(--fill-1);border-radius:var(--sq-lg);corner-shape:superellipse(var(--sq-k))}.bars .t{height:40px;display:flex;align-items:center;padding:4px 18px 0;font:var(--t-small);font-weight:600}
.bars ul{display:grid;grid-template-columns:max-content 1fr max-content;gap:8px 12px;align-items:center;padding:2px 18px 0;list-style:none;font:var(--t-small);font-variant-numeric:tabular-nums}.bars li{display:contents}.bars .k{height:10px;border-radius:3px;background:var(--fill-2);overflow:hidden}.bars .k i{display:block;height:100%;border-radius:0 3px 3px 0;background:var(--accent)}`,
  said: `<div class="user">Here’s last week. What should we bake more of, and what should go?</div>${worked("Worked for 31s · 1 edit")}
<p>I added a Profit column to ${file("sales.csv", "Xls01")}. You made ${dollars(earned)}, and more than half of it came from three things.</p>
<div class="bars"><div class="t">Profit last week</div><ul>${best.slice(0, 5).map((item) => `<li><span>${item[0]}</span><span class="k"><i style="width:${(100 * profit(item)) / profit(best[0])}%"></i></span><span>${dollars(profit(item))}</span></li>`).join("")}</ul></div>
<p>Almond buns sold out, so bake more of those. Drop the fruit tart. It lost ${dollars(-profit(worst))}, and ${worst[1] - worst[2]} of ${worst[1]} went unsold.</p>`,
  ask: "Ask about the numbers",
  model: "GPT-6.2 Sol · High",
  tabs: `${ghost("Book02")}${tab("Xls01", "sales.csv", true)}${tab("File01", "holiday-menu.md")}`,
  panel: `${fileBar("sales.csv", "Saved", views("Grid", "Source"))}
<div class="formula"><span class="at">F9</span><span>=C9*D9-B9*E9</span><span class="add">+ column</span></div>
<div class="grid"><span class="g h"></span>${[..."ABCDEF"].map((c) => `<span class="h${c === "F" ? " on" : ""}">${c}</span>`).join("")}
${[["Item", "Made", "Sold", "Price", "Cost", "Profit"], ...SALES].map((item, i) => `<span class="g h${i === 8 ? " on" : ""}">${i + 1}</span>${item.map((v, c) => cell(i && c > 2 ? v.toFixed(2) : v)).join("")}${i ? cell(profit(item), true) : ""}`).join("")}
<span class="g h">${SALES.length + 2}</span>${cell("Total")}${cell("")}${cell("")}${cell("")}${cell("")}${cell(earned, true)}
<span class="pick" style="left:calc(40px + (100% - 40px) * 5 / 6 - 1px);right:0;top:${9 * 41 - 1}px;height:42px!important"></span></div>
<div class="addrow"><span>Add</span><span>1</span>rows</div>`,
}

/* ---- Summer Trip: a booking site, and the agent working it ---- */

const CAMPS = [["East Lake", "east-lake", "Site 14, on the water", 28], ["Stillwater", "stillwater", "Site 3, by the dock", 32], ["Red Cliff", "red-cliff", "Site 21, tents only", 24], ["Long Point", "long-point", "Site 9, open shore", 36]]
const step = (glyph, verb, what, end) => `<div class="tc${end ? "" : " run"}">${icon(glyph)}<span class="v">${verb}</span><span class="tg q">${what}</span><span class="r">${end ? `<span class="m">${end}</span>` : loader}</span></div>`

const cursor = `<span class="cur"><svg width="20" height="24" viewBox="0 0 20 24" fill="#fff" stroke="var(--accent)" stroke-width="1.5" stroke-linejoin="round" paint-order="stroke fill"><path d="${AGENT_CURSOR}"/></svg><span><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" style="filter:none"><path d="${CLAUDE}"/></svg>Claude</span></span>`

const browser = {
  id: "trip",
  space: "Summer Trip",
  team: ["Lead", "Planner"],
  time: "now",
  sessions: [["Book a campsite by a lake", ""], ["Packing list for four", "1h"], ["Hikes under six miles", "3h"], ["Compare rental cars", "1d"]],
  all: 7,
  css: `.tcs{margin:4px -10px 12px}
.web{position:relative;flex:1;overflow:hidden;background:#fbfcfd;color:#14202e;font:400 13px/18px var(--font-ui)}
.web .top{display:flex;align-items:center;gap:22px;height:56px;padding:0 24px;font-weight:500;color:#4c5a6b}.web .top b{display:flex;align-items:center;gap:8px;margin-right:auto;font:650 16px/20px var(--font-ui);letter-spacing:-.02em;color:#14202e}
.web .find{display:flex;margin:4px 24px 0;height:52px;border-radius:26px;background:#fff;box-shadow:0 0 0 1px #dfe5ec,0 4px 14px rgb(20 40 80/.07)}.web .find div{flex:1;padding:9px 0 0 22px;font:550 13px/17px var(--font-ui)}.web .find div+div{border-left:1px solid #e6ebf1}.web .find small{display:block;font:400 11px/15px var(--font-ui);color:#6b7888}.web .find i.go{flex:none;width:40px;height:40px;margin:6px;border-radius:50%;background:#0f6b5c;display:grid;place-items:center;color:#fff}
.web .tags{display:flex;gap:8px;padding:14px 24px 0}.web .tags span{display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 12px;border-radius:15px;box-shadow:inset 0 0 0 1px #d5dce5;font-weight:500;color:#4c5a6b}.web .tags .on{background:#0f6b5c;box-shadow:none;color:#fff}
.web h3{margin:16px 24px 10px;font:600 15px/20px var(--font-ui);letter-spacing:-.01em}
.web .cards{display:grid;grid-template-columns:1fr 1fr;gap:18px 16px;padding:0 24px}.web .shot{height:158px;border-radius:14px;background:50% 40%/cover}.web .card2 .l{display:flex;justify-content:space-between;margin-top:9px;font:600 14px/19px var(--font-ui)}.web .card2 .l span{font-weight:550}.web .card2 .l small{font:400 12px/19px var(--font-ui);color:#6b7888}.web .card2 .s{display:flex;justify-content:space-between;align-items:center;height:30px;color:#5a6878}
.web .hold{position:relative;height:28px;padding:0 13px;border-radius:14px;display:inline-flex;align-items:center;background:#e4f1ee;color:#0c5a4d;font-weight:600}.web .card2:first-child .hold{background:#0f6b5c;color:#fff}
.web .ring{position:absolute;inset:0;box-shadow:inset 0 0 0 2px var(--accent),inset 0 0 48px -12px var(--accent)}.web .using{position:absolute;left:50%;bottom:12px;translate:-50% 0;padding:4px 10px;border-radius:8px;background:var(--accent-fill);color:#fff;font:500 12px/1.4 var(--font-ui);box-shadow:0 1px 3px rgb(0 0 0/.25)}
.web .cur{position:absolute;z-index:2;left:26px;top:15px}.web .cur svg{display:block;overflow:visible;filter:drop-shadow(0 1px 2px rgb(0 0 0/.3))}.web .cur>span{position:absolute;left:20px;top:20px;display:flex;align-items:center;gap:4px;padding:2px 6px;border-radius:10px;background:var(--accent-fill);color:#fff;font:500 12px/16px var(--font-ui)}`,
  said: `<div class="user">Find us a campsite on a lake for June 11 to 13. Four people, drinking water, under $40.</div>
<div class="tcs">${step("Globe02", "Opened", "northfork.camp", "1.2s")}${step("CursorPointer01", "Set", "dates, people and three filters", "6 clicks")}${step("File01", "Read", "every site that was left", "41 pages")}</div>
<p>Four have room that weekend. East Lake is the best of them: site 14 is right on the water, with a tap close by, for $28 a night.</p>
<p>I’ll hold it and stop at the payment page. That part is yours.</p>
<div class="tcs">${step("CursorPointer01", "Holding", "site 14 at East Lake")}</div>`,
  ask: "Ask about the page",
  model: "Opus 5.6 · High",
  tabs: `${tab("Globe02", "Northfork Camps", true)}${tab("File01", "packing-list.md")}`,
  panel: `<div class="bar"><span style="display:flex;margin-left:-8px">${["ArrowLeft01", "ArrowRight01", "Refresh"].map(ghost).join("")}</span><div class="field sm" style="flex:1">${icon("Globe02")}<span>northfork.camp/lakes</span></div>${ghost("MoreHorizontal")}</div>
<div class="web"><div class="top"><b><svg width="22" height="20" viewBox="0 0 22 20"><path d="M11 1 21.500 19H.5Z" fill="#0f6b5c"/><path d="m11 9 5.500 10h-11Z" fill="#fbfcfd"/></svg>Northfork</b><span>Map</span><span>My trips</span><span>Help</span></div>
<div class="find"><div><small>Where</small>Any lake</div><div><small>When</small>Jun 11 – 13</div><div><small>Who</small>4 people, 1 tent</div><i class="go">${icon("Search01")}</i></div>
<div class="tags">${["On a lake", "Drinking water", "Under $40"].map((t) => `<span class="on">${icon("Tick02", 13)}${t}</span>`).join("")}<span>Fire ring</span><span>Dogs</span></div>
<h3>4 campgrounds have room</h3>
<div class="cards">${CAMPS.map(([name, photo, site, price], i) => `<div class="card2"><div class="shot" style="background-image:url(/art/photos/${photo}.jpg)"></div><div class="l">${name}<span>$${price} <small>a night</small></span></div><div class="s">${site}<span class="hold">Hold${i ? "" : cursor}</span></div></div>`).join("")}</div>
<div class="ring"></div><div class="using">Claude is using this page</div></div>`,
}

/* ---- Biology 110: a finished lab report, checked and about to go in ---- */

const RUNS = [[10, 4.1, 0.6], [20, 8.4, 0.8], [30, 13.7, 0.9], [37, 16.2, 0.7], [50, 10.8, 1], [60, 4.3, 0.7], [70, 0.9, 0.4]]
export function chart() {
  const x = (t) => 34 + ((t - 5) / 70) * 366, y = (v) => 150 - (v / 18) * 138
  const pts = RUNS.map(([t, v]) => [x(t), y(v)])
  // A smooth line through the points: each leaves in the direction of its neighbours.
  const curve = pts.slice(1).reduce((d, [bx, by], i) => {
    const [ax, ay] = pts[i], [px, py] = pts[i - 1] ?? pts[i], [nx, ny] = pts[i + 2] ?? pts[i + 1]
    return `${d}C${[ax + (bx - px) / 6, ay + (by - py) / 6, bx - (nx - ax) / 6, by - (ny - ay) / 6, bx, by].map((n) => n.toFixed(1)).join(" ")}`
  }, `M${pts[0].map((n) => n.toFixed(1)).join(" ")}`)
  const text = (tx, ty, s, more = "") => `<text x="${tx}" y="${ty}" font-size="9" fill="#6b6d70" ${more}>${s}</text>`
  return `<svg viewBox="0 0 410 186" style="display:block;width:100%" font-family="Inter,system-ui"><g stroke="#e9ebee">${[0, 4, 8, 12, 16].map((v) => `<path d="M34 ${y(v)}H404"/>`).join("")}</g>
${[0, 4, 8, 12, 16].map((v) => text(28, y(v) + 3, v, 'text-anchor="end"')).join("")}${[10, 20, 30, 40, 50, 60, 70].map((t) => text(x(t), 164, t, 'text-anchor="middle"')).join("")}
${text(219, 181, "Temperature (°C)", 'text-anchor="middle" font-weight="550"')}<text transform="translate(9 81) rotate(-90)" text-anchor="middle" font-size="9" font-weight="550" fill="#6b6d70">Oxygen (mL a minute)</text>
<path d="${curve}L${x(70)} ${y(0)}L${x(10)} ${y(0)}Z" fill="#3a83f7" fill-opacity=".09"/><path d="${curve}" fill="none" stroke="#2f73e8" stroke-width="2.200"/>
${RUNS.map(([t, v, e]) => `<path d="M${x(t)} ${y(v + e)}V${y(v - e)}M${x(t) - 3} ${y(v + e)}h6M${x(t) - 3} ${y(v - e)}h6" stroke="#1d4fb0" stroke-width="1"/><circle cx="${x(t)}" cy="${y(v)}" r="3.400" fill="#fff" stroke="#2f73e8" stroke-width="2"/>`).join("")}
${text(x(37) + 9, y(16.2) - 6, "Fastest at 37 °C", 'font-weight="600" style="fill:#1d4fb0"')}</svg>`
}

const assignments = {
  id: "biology",
  space: "Biology 110",
  team: ["Lead", "Tutor"],
  time: "2m",
  sessions: [["Turn in lab report 4", "now"], ["Quiz me on enzymes", "4h"], ["Tuesday’s lecture notes", "1d"], ["Outline the final paper", "3d"]],
  all: 9,
  css: `.stage{flex:1;position:relative;overflow:hidden;display:flex;justify-content:center;padding-top:22px;background:var(--fill-1)}
.paper{width:516px;height:900px;padding:44px 52px;background:#fff;color:#1a1c1f;box-shadow:0 0 0 .5px rgb(0 0 0/.12),0 2px 8px rgb(0 0 0/.08);font:400 11.5px/17.5px var(--font-ui)}.paper h3{text-wrap:balance;font:650 20px/25px var(--font-ui);letter-spacing:-.02em}.paper .by{margin:5px 0 16px;color:#6b6d70}.paper h4{margin:15px 0 4px;font:600 12.5px/18px var(--font-ui)}.paper figure{margin:14px 0 0}.paper figcaption{margin-top:7px;color:#54565a;font-size:10.5px;line-height:15px}.paper p{text-wrap:pretty}
.pdfbar{position:absolute;bottom:16px;left:50%;transform:translateX(-50%)}
.q{margin:14px 0 0;padding:16px;background:var(--fill-1);border-radius:var(--sq-lg);corner-shape:superellipse(var(--sq-k))}.q .from{display:flex;align-items:center;gap:6px;font:var(--t-meta);color:var(--ink-2)}.q .from .btn{margin:-4px -6px -4px auto}.q h5{margin:10px 0 2px;font:500 15px/22px var(--font-ui);text-wrap:balance}.q .d{font:var(--t-small);color:var(--ink-2)}
.q .o{display:flex;align-items:center;gap:10px;margin-top:1px;padding:9px 8px;font:var(--t-small);font-weight:500;color:var(--ink-2);border-radius:var(--sq-sm);corner-shape:superellipse(var(--sq-k))}.q .o.on{background:var(--fill-3);color:var(--ink)}.q .opts{margin:10px 0 0}.q .num{display:grid;place-items:center;width:22px;height:22px;border-radius:7px;background:var(--fill-1);box-shadow:0 0 0 .5px var(--line-strong);font:var(--t-micro);color:var(--ink-3)}.q .on .num{color:var(--ink)}
.q .foot{display:flex;gap:10px;margin:12px -16px -16px;padding:9px 16px;border-top:1px solid var(--line);font:var(--t-micro);font-weight:400;color:var(--ink-3)}.q .foot b{margin-right:3px;padding:1px 5px;border-radius:5px;background:var(--fill-2);font-weight:500;color:var(--ink-2)}`,
  said: `<div class="user">My lab report is done. Check it against the rubric, then turn it in.</div>${worked("Worked for 1m 6s · Read 5 pages")}
<p>It covers all eight points on the rubric. I fixed one thing: the chart’s temperature axis had no unit, and that costs a point.</p><p>It’s attached to Lab 4 on the course site, ready to go.</p>
<div class="q"><div class="from"><svg width="14" height="14" viewBox="0 0 24 24" fill="#d97757"><path d="${CLAUDE}"/></svg>Claude is asking<span class="btn icon sm ghost">${icon("Cancel01", 14)}</span></div><h5>Submit lab-report-4.pdf?</h5><div class="d">Due tonight at 11:59 PM.</div>
<div class="opts"><div class="o on"><span class="num">1</span>Submit it</div><div class="o"><span class="num">2</span>Let me read it first</div></div><div class="foot"><span><b>↑↓</b>Navigate</span><span><b>↵</b>Select</span><span><b>esc</b>Skip</span></div></div>`,
  ask: "Ask about the report",
  model: "Sonnet 5.6 · High",
  tabs: `${ghost("Book02")}${tab("Pdf01", "lab-report-4.pdf", true)}${tab("Globe02", "Lab 4, Biology 110")}`,
  panel: `<div class="bar"><span class="name">lab-report-4.pdf</span><span class="meta">3 pages · 1.1 MB</span><div class="end">${ghost("Search01")}${ghost("Folder01")}${ghost("MoreHorizontal")}</div></div>
<div class="stage"><div class="paper"><h3>How temperature changes the speed of catalase</h3><div class="by">Sam · Biology 110, section 3 · Lab 4</div>
<p>Catalase breaks hydrogen peroxide into water and oxygen. We measured how much oxygen potato catalase gave off at seven temperatures, to find where it works fastest and where it stops.</p>
<h4>Results</h4><p>The reaction sped up from 10 °C to 37 °C, then slowed. At 70 °C it had almost stopped.</p>
<figure>${chart()}<figcaption><b>Figure 1.</b> Oxygen given off in the first minute. Each point is the mean of three trials, and the bars show one standard deviation.</figcaption></figure>
<h4>Discussion</h4><p>Warmer molecules meet more often, so the reaction speeds up at first. Past 37 °C the enzyme starts to lose its shape, and peroxide no longer fits its active site. The drop is steep: between 50 °C and 60 °C the rate fell by more than half.</p></div>
<div class="glassbar pdfbar">${ghost("ArrowLeft01")}<span class="val">1 of 3</span>${ghost("ArrowRight01")}<span class="vr"></span>${ghost("MinusSign")}<span class="val">100%</span>${ghost("PlusSign")}</div></div>`,
}

const SCENES = { documents, spreadsheets, browser, assignments }

/** One of the four as a page, by its name: `documents`, `spreadsheets`, `browser` or `assignments`. */
export const everyday = (name, mode) => SCENES[name] && page(mode, SCENES[name])
