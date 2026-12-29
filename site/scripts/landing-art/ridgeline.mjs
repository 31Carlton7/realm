/**
 * Ridgeline, a trail app that does not exist: the thing being built in the landing page's simulator. One
 * iPhone screen, 402 by 874 points, in the reader's light or dark.
 */
import { MAP } from "./trail.mjs"

const LOOK = {
  light: { ground: "#ffffff", ink: "#14181b", quiet: "#667075", line: "#e6eae9", fill: "#f1f4f3", control: "#ffffff", area: "#ff6a3d", halo: "#ffffff" },
  dark: { ground: "#14191b", ink: "#f3f6f5", quiet: "#97a3a6", line: "#2a3235", fill: "#212a2c", control: "#1c2326", area: "#ff7a50", halo: "#0f1a1c" },
}
const ROUTE = "#ff5a2b"
const HERE = "#2478ff"

const glyph = (d, size = 22, width = 1.9) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
const BACK = glyph('<path d="m14.5 5-7 7 7 7"/>', 24, 2.2)
const SAVE = glyph('<path d="M6.5 4.5h11a1 1 0 0 1 1 1V20L12 15.6 5.5 20V5.5a1 1 0 0 1 1-1Z"/>')
const SHARE = glyph('<path d="M12 14.5V3.5m0 0L8 7.5m4-4 4 4M7.5 11H6.2A1.7 1.7 0 0 0 4.5 12.7v6.1a1.7 1.7 0 0 0 1.7 1.7h11.6a1.7 1.7 0 0 0 1.7-1.7v-6.1a1.7 1.7 0 0 0-1.7-1.7h-1.3"/>')
const LAYERS = glyph('<path d="m12 4 8.5 4.6L12 13.2 3.5 8.6 12 4Zm-8 8.6 8 4.3 8-4.3M4 16.3l8 4.3 8-4.3"/>', 21)
const LOCATE = glyph('<path d="M20.5 3.5 3.8 10.3l7.3 2.6 2.6 7.3 6.8-16.7Z"/>', 20)
const DOWN = glyph('<path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 19.5h14"/>', 20)

const STATUS = `<svg width="80" height="14" viewBox="0 0 80 14" fill="currentColor"><rect x="0" y="8.2" width="3.2" height="4.3" rx=".9"/><rect x="4.9" y="5.9" width="3.2" height="6.6" rx=".9"/><rect x="9.8" y="3.3" width="3.2" height="9.2" rx=".9"/><rect x="14.7" y=".7" width="3.2" height="11.8" rx=".9"/><path d="M33.6 2.8c2.4 0 4.6.9 6.2 2.5.13.12.33.12.45 0l1.2-1.2a.34.34 0 0 0 0-.48 11.3 11.3 0 0 0-15.7 0 .34.34 0 0 0 0 .48l1.2 1.2c.12.12.32.12.45 0a8.9 8.9 0 0 1 6.2-2.5Zm0 4c1.3 0 2.6.5 3.5 1.4.13.12.33.12.46 0l1.2-1.2a.34.34 0 0 0 0-.49 7.5 7.5 0 0 0-10.3 0 .34.34 0 0 0 0 .49l1.2 1.2c.13.12.33.12.46 0a5.1 5.1 0 0 1 3.48-1.4Zm2.35 2.9c.14-.13.14-.35 0-.48a3.7 3.7 0 0 0-4.7 0 .34.34 0 0 0 0 .48l2.1 2.1c.13.14.35.14.48 0l2.12-2.1Z"/><rect x="50.5" y="1" width="24" height="11.5" rx="3.6" fill="none" stroke="currentColor" stroke-opacity=".4"/><rect x="52" y="2.5" width="18" height="8.5" rx="2.3"/><path d="M76 4.9v3.7c.75-.3 1.3-1 1.3-1.85s-.55-1.55-1.3-1.85Z" fill-opacity=".45"/></svg>`

const feet = (n) => Math.round(n).toLocaleString("en-US")

/** `trail` with its marker somewhere (`trail.at`); `touch` draws the finger holding the chart there. */
export function ridgeline(trail, mode, map, touch = false) {
  const c = LOOK[mode]
  const { here, start, summit } = trail
  const W = 354, H = 112, TOP = 26
  const low = Math.min(...trail.feet), high = Math.max(...trail.feet)
  const at = (f, i) => [(i / (trail.feet.length - 1)) * W, TOP + (1 - (f - low) / (high - low)) * (H - TOP - 8)]
  const line = trail.feet.map((f, i) => at(f, i).map((n) => n.toFixed(2)).join(" ")).join("L")
  const x = trail.at * W, y = at(here.feet, 0)[1]
  const hours = (trail.miles / 1.9 + trail.climb / 2400)
  const label = (text, px, py, size = 12, anchor = "start") => `<text x="${px}" y="${py}" text-anchor="${anchor}" font-size="${size}" font-weight="650" fill="${c.ink}" stroke="${c.halo}" stroke-width="3.2" stroke-opacity=".92" paint-order="stroke" stroke-linejoin="round">${text}</text>`
  const round = "display:grid;place-items:center;width:44px;height:44px;border-radius:22px;"
  const raised = `background:${c.control};color:${c.ink};box-shadow:0 0 0 .5px rgb(0 0 0/.08),0 4px 14px rgb(10 30 25/.18);`
  const stat = (value, unit, name) => `<div style="flex:1"><div style="font:600 21px/26px var(--app);letter-spacing:-.022em">${value}<span style="font-weight:500;font-size:14px;letter-spacing:0;color:${c.quiet}">${unit}</span></div><div style="font:500 12.5px/17px var(--app);color:${c.quiet}">${name}</div></div>`
  return `
<div style="--app:-apple-system,'SF Pro Text','SF Pro Display',system-ui;position:relative;width:402px;height:874px;overflow:hidden;background:${c.ground};color:${c.ink};font-family:var(--app);-webkit-font-smoothing:antialiased">
  <img src="${map}" width="${MAP.width}" height="${MAP.height}" style="position:absolute;left:0;top:0;display:block">
  <svg viewBox="0 0 ${MAP.width} ${MAP.height}" width="${MAP.width}" height="${MAP.height}" fill="none" stroke-linejoin="round" stroke-linecap="round" style="position:absolute;left:0;top:0;font-family:var(--app)">
    <path d="${trail.route}" stroke="${c.halo}" stroke-width="6.5" stroke-opacity=".95"/>
    <path d="${trail.route}" stroke="${ROUTE}" stroke-width="3.6"/>
    <circle cx="${start.x}" cy="${start.y}" r="6" fill="${c.halo}" stroke="${ROUTE}" stroke-width="3"/>
    <path d="M${summit.x - 6} ${summit.y + 5}h12l-6-10.5Z" fill="${c.ink}" stroke="${c.halo}" stroke-width="2.6" paint-order="stroke"/>
    ${label("Eagle Crest", summit.x - 13, summit.y - 9, 13, "end")}${label(`${feet(summit.feet)} ft`, summit.x - 13, summit.y + 5, 11, "end")}
    ${label("Mirror Lake", 112, 289, 11.5, "middle")}
    <circle cx="${here.x}" cy="${here.y}" r="17" fill="${HERE}" fill-opacity=".2"/>
    <circle cx="${here.x}" cy="${here.y}" r="8" fill="${HERE}" stroke="#fff" stroke-width="3"/>
  </svg>
  <div style="position:absolute;inset:0 0 auto;height:54px;display:flex;justify-content:space-between;align-items:flex-end;padding:0 30px 11px 50px;font:600 17px/22px var(--app)"><span>9:41</span><span style="height:17px">${STATUS}</span></div>
  <div style="position:absolute;left:16px;top:66px;${round}${raised}">${BACK}</div>
  <div style="position:absolute;right:16px;top:66px;display:flex;width:92px;height:44px;border-radius:22px;align-items:center;justify-content:space-around;padding:0 7px;box-sizing:border-box;${raised}">${SAVE}${SHARE}</div>
  <div style="position:absolute;right:16px;top:370px;width:44px;height:88px;border-radius:22px;display:grid;place-items:center;${raised}">${LAYERS}${LOCATE}</div>
  <div style="position:absolute;inset:478px 0 0;border-radius:34px 34px 0 0;background:${c.ground};box-shadow:0 -8px 30px rgb(10 30 25/.14);padding:0 24px;box-sizing:border-box">
    <div style="width:36px;height:5px;margin:7px auto 13px;border-radius:3px;background:${c.line}"></div>
    <div style="font:700 25px/30px var(--app);letter-spacing:-.024em">Eagle Crest Loop</div>
    <div style="margin-top:2px;font:400 15px/20px var(--app);color:${c.quiet}">Mirror Lake trailhead · Hard</div>
    <div style="display:flex;margin-top:14px">${stat(trail.miles.toFixed(1), " mi", "Distance")}${stat(feet(trail.climb), " ft", "Climb")}${stat(`${Math.floor(hours)}<span style="font-weight:500;font-size:14px;letter-spacing:0;color:${c.quiet}"> h </span>${Math.floor((hours % 1) * 6)}0`, " min", "Moving time")}</div>
    <svg data-chart viewBox="0 0 ${W} ${H + 20}" width="${W}" height="${H + 20}" fill="none" style="display:block;margin-top:12px;overflow:visible;font-family:var(--app)">
      <defs><linearGradient id="rise" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${c.area}" stop-opacity=".38"/><stop offset="1" stop-color="${c.area}" stop-opacity=".03"/></linearGradient></defs>
      <path d="M0 ${H}L${line}L${W} ${H}Z" fill="url(#rise)"/>
      <path d="M0 ${H}H${W}" stroke="${c.line}"/>
      <path d="M${line}" stroke="${ROUTE}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
      <path d="M${x} ${TOP - 4}V${H}" stroke="${HERE}" stroke-width="1.5"/>
      ${touch ? `<circle cx="${x}" cy="${y}" r="24" fill="${HERE}" fill-opacity=".2" stroke="${HERE}" stroke-opacity=".75" stroke-width="2"/>` : ""}
      <circle cx="${x}" cy="${y}" r="5.5" fill="${HERE}" stroke="${c.ground}" stroke-width="2.5"/>
      <g transform="translate(${Math.min(W - 116, Math.max(0, x - 58))} -4)"><rect width="116" height="24" rx="12" fill="${HERE}"/><text x="58" y="16.5" text-anchor="middle" font-size="12.5" font-weight="600" fill="#fff">${feet(here.feet)} ft · ${here.miles.toFixed(1)} mi</text></g>
      ${[0, 0.25, 0.5, 0.75, 1].map((t) => `<text x="${t * W}" y="${H + 17}" text-anchor="${t === 0 ? "start" : t === 1 ? "end" : "middle"}" font-size="11.5" font-weight="500" fill="${c.quiet}">${t === 0 ? "0" : (trail.miles * t).toFixed(1)}${t === 1 ? " mi" : ""}</text>`).join("")}
    </svg>
    <div style="position:absolute;inset:auto 24px 34px;display:flex;gap:10px">
      <div style="flex:1;display:grid;place-items:center;height:50px;border-radius:25px;background:${mode === "light" ? "#14181b" : "#f3f6f5"};color:${mode === "light" ? "#fff" : "#14181b"};font:600 17px/22px var(--app)">Start hike</div>
      <div style="display:grid;place-items:center;width:50px;height:50px;border-radius:25px;background:${c.fill}">${DOWN}</div>
    </div>
  </div>
  <div style="position:absolute;left:131px;bottom:8px;width:140px;height:5px;border-radius:3px;background:${c.ink}"></div>
</div>`
}
