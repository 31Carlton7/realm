/** The web pages open in the staged app's browser: Fieldnote's landing page, a campsite booking site and a course's lab page. */
import fs from "node:fs"
import http from "node:http"
import path from "node:path"

import { CONNECTIONS } from "./work.mjs"

const FONT = "@font-face{font-family:Inter;src:url(/inter.woff2);font-weight:100 900}*{box-sizing:border-box}body{margin:0;font-family:Inter,system-ui;-webkit-font-smoothing:antialiased}"

const NOTES = ["Cloud cover, 14:20", "Tide pool, low water", "Interview, harbor master", "Kelp transect 4", "Sketches"]
const SITE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fieldnote</title><link rel="icon" href="/fieldnote.svg"><style>${FONT}
body{background:#fbfaf7;color:#1b1d22;overflow-x:hidden}
nav{height:48px;display:flex;align-items:center;gap:18px;white-space:nowrap;padding:0 32px;font:500 11.5px/16px Inter;color:#4a4d55}nav b{display:flex;align-items:center;gap:7px;margin-right:auto;font:700 13px/16px Inter;letter-spacing:-.01em;color:#1b1d22}nav b img{width:18px;height:18px}nav span:last-child{color:#1b1d22}
main{padding:35px 32px 0}.new{display:inline-flex;height:21px;align-items:center;padding:0 8px;border-radius:11px;background:#eef2fd;color:#2f5cc4;font:500 9.6px/13px Inter}
h1{margin:14px 0 11px;max-width:320px;font:700 35px/40px Inter;letter-spacing:-.03em;text-wrap:balance}main p{margin:0;max-width:400px;font:400 13.2px/20.8px Inter;color:#5a5e67}
.actions{display:flex;gap:10px;margin-top:29px}.actions button{height:36px;padding:0 16px;border:0;border-radius:6px;font:600 12px/16px Inter}.cta{background:#2f6bdf;color:#fff}.demo{background:#fff;color:#1b1d22;box-shadow:inset 0 0 0 1px #e1ded6}
.app{display:flex;height:288px;margin:32px;overflow:hidden;border-radius:13px;background:#fff;box-shadow:0 0 0 1px #e8e5de,0 16px 40px -19px rgb(30 30 40/.25)}
aside{width:141px;flex:none;padding:13px 8px;background:#f4f2ec;font:500 10px/13.6px Inter;color:#4d5058}aside b{display:block;padding:0 6px 6px;color:#1b1d22}aside div{padding:5.6px 6px;border-radius:6px}aside div:nth-child(2){background:#fff;color:#1b1d22;box-shadow:0 0 0 1px #e8e5de}
section{flex:1;min-width:0;padding:14px 18px;font:400 10.4px/15px Inter;color:#4d5058}section b{display:block;font:650 15px/20px Inter;letter-spacing:-.02em;color:#1b1d22}section small{display:block;margin:2px 0 7px;font-size:10.4px;color:#85888f}section i{display:block;height:168px;margin-top:9px;border-radius:10px;background:url(/sky.webp) 50% 22%/cover}
</style></head><body><nav><b><img src="/fieldnote.svg" alt="">Fieldnote</b><span>Product</span><span>Pricing</span><span>Docs</span><span>Sign in</span></nav>
<main><span class="new">New · Offline sync</span><h1>Notes that keep up with the field.</h1><p>Capture interviews, photos and sketches anywhere. Fieldnote sorts them while you work.</p>
<div class="actions"><button class="cta" data-source="Hero.tsx:42:7">Get started</button><button class="demo">Watch the demo</button></div></main>
<div class="app"><aside><b>Point Judith</b>${NOTES.map((name) => `<div>${name}</div>`).join("")}</aside><section><b>Cloud cover, 14:20</b><small>Station 3 · 58°F</small>Cumulus over the point since noon.<i></i></section></div></body></html>`

const CAMPS = [["East Lake", "east-lake", "Site 14, on the water", 28], ["Stillwater", "stillwater", "Site 3, by the dock", 32], ["Red Cliff", "red-cliff", "Site 21, tents only", 24], ["Long Point", "long-point", "Site 9, open shore", 36]]
const CAMP = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Northfork Camps</title><link rel="icon" href="/northfork.svg"><style>${FONT}
body{background:#fbfcfd;color:#14202e;font:400 13px/18px Inter}header{display:flex;align-items:center;gap:22px;height:56px;padding:0 24px;font-weight:500;color:#4c5a6b}header b{display:flex;align-items:center;gap:8px;margin-right:auto;font:650 16px/20px Inter;letter-spacing:-.02em;color:#14202e}
.find{display:flex;margin:4px 24px 0;height:52px;border-radius:26px;background:#fff;box-shadow:0 0 0 1px #dfe5ec,0 4px 14px rgb(20 40 80/.07)}.find div{flex:1;padding:9px 0 0 22px;font:550 13px/17px Inter}.find div+div{border-left:1px solid #e6ebf1}.find small{display:block;font:400 11px/15px Inter;color:#6b7888}.find svg{flex:none;width:40px;height:40px;margin:6px;padding:12px;border-radius:50%;background:#0f6b5c;fill:none;stroke:#fff;stroke-width:2.4;stroke-linecap:round}
.tags{display:flex;gap:8px;padding:14px 24px 0}.tags span{height:30px;padding:6px 12px;border-radius:15px;box-shadow:inset 0 0 0 1px #d5dce5;font-weight:500;color:#4c5a6b;white-space:nowrap}.tags .on{background:#0f6b5c;box-shadow:none;color:#fff}
h3{margin:16px 24px 10px;font:600 15px/20px Inter;letter-spacing:-.01em}.cards{display:grid;grid-template-columns:1fr 1fr;gap:18px 16px;padding:0 24px 24px}.shot{height:158px;border-radius:14px;background:50% 40%/cover}.l{display:flex;justify-content:space-between;margin-top:9px;font:600 14px/19px Inter}.l small{font:400 12px/19px Inter;color:#6b7888}.s{display:flex;justify-content:space-between;align-items:center;height:30px;color:#5a6878}
button{height:28px;padding:0 13px;border:0;border-radius:14px;background:#e4f1ee;color:#0c5a4d;font:600 13px/18px Inter}button.held,button:hover{background:#0f6b5c;color:#fff}
</style></head><body><header><b><svg width="22" height="20" viewBox="0 0 22 20"><path d="M11 1 21.5 19H.5Z" fill="#0f6b5c"/><path d="m11 9 5.5 10h-11Z" fill="#fbfcfd"/></svg>Northfork</b><span>Map</span><span>My trips</span><span>Help</span></header>
<div class="find"><div><small>Where</small>Any lake</div><div><small>When</small>Jun 11 – 13</div><div><small>Who</small>4 people, 1 tent</div><svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="5"/><path d="m11 11 4 4"/></svg></div>
<div class="tags">${["On a lake", "Drinking water", "Under $40"].map((t) => `<span class="on">✓ ${t}</span>`).join("")}<span>Fire ring</span><span>Dogs</span></div><h3>4 campgrounds have room</h3>
<div class="cards">${CAMPS.map(([name, photo, site, price]) => `<div><div class="shot" style="background-image:url(/${photo}.jpg)"></div><div class="l">${name}<span>$${price} <small>a night</small></span></div><div class="s">${site}<button aria-label="Hold ${name}" onclick="this.className='held'">Hold</button></div></div>`).join("")}</div></body></html>`

const LAB = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Lab 4, Biology 110</title><style>${FONT}body{padding:40px;color:#1a1c1f}</style></head><body><h1>Lab 4: enzymes</h1><p>Due tonight at 11:59 PM.</p></body></html>`

/** A connection's server, as far as listing its tools: the app says how many there are. */
function listTools(name, request, response) {
  if (request.method !== "POST") return response.writeHead(405).end()
  let body = ""
  request.on("data", (part) => (body += part)).on("end", () => {
    const { id, method, params } = JSON.parse(body)
    if (id === undefined) return response.writeHead(202).end()
    const [, count] = CONNECTIONS.find(([known]) => known === name)
    const result = {
      initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: "1.0.0" } },
      "tools/list": { tools: Array.from({ length: count }, (_, i) => ({ name: `tool_${i + 1}`, description: "", inputSchema: { type: "object" } })) },
    }[method] ?? {}
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }))
  })
}

/** Serve the pages on a free port. The app's `--host-resolver-rules` give each its own name (`hosts`). */
export async function serveWeb(site) {
  const art = path.join(site, "scripts/landing-art/photos"), landing = path.join(site, "public/landing/spaces")
  const files = { "/inter.woff2": path.join(site, "../apps/desktop/src/renderer/src/assets/fonts/InterVariable.woff2"), "/sky.webp": path.join(site, "public/worlds/sky-day-1200.webp"), "/fieldnote.svg": path.join(landing, "fieldnote.svg") }
  for (const [, photo] of CAMPS) files[`/${photo}.jpg`] = path.join(art, `${photo}.jpg`)
  const pages = { "localhost:3000": SITE, "northfork.camp": CAMP, "biology110.example": LAB }
  const server = http.createServer((request, response) => {
    const at = new URL(request.url, "http://x").pathname
    if (at.startsWith("/mcp/")) return listTools(at.slice(5), request, response)
    if (files[at] && fs.existsSync(files[at])) return response.writeHead(200, { "Content-Type": { svg: "image/svg+xml", jpg: "image/jpeg", webp: "image/webp", woff2: "font/woff2" }[at.split(".").pop()] }).end(fs.readFileSync(files[at]))
    if (at === "/northfork.svg") return response.writeHead(200, { "Content-Type": "image/svg+xml" }).end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22"><path d="M11 2 21.500 20H.5Z" fill="#0f6b5c"/></svg>')
    const page = pages[request.headers.host]
    if (!page || path.extname(at)) return response.writeHead(404).end()
    response.writeHead(200, { "Content-Type": "text/html" }).end(page)
  })
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready))
  const { port } = server.address()
  return { server, rules: `MAP localhost:3000 127.0.0.1:${port}, MAP northfork.camp:80 127.0.0.1:${port}, MAP biology110.example:80 127.0.0.1:${port}`, urls: { site: "http://localhost:3000", camp: "http://northfork.camp/lakes", lab: "http://biology110.example/lab-4", mcp: (name) => `http://127.0.0.1:${port}/mcp/${name}` } }
}
