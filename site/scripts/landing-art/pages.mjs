/**
 * What the landing page's pictures hold: the names of the spaces, and the pages, notes and files in
 * them. The 3.0 design's pages stand in grey bars for a document and a flat square for a space; a reader
 * looks at these closely, so each one says something.
 */
import { inPhone } from "./iphone.mjs"
import { ridgeline } from "./ridgeline.mjs"

/** The design's name for a space, or a part of one, and the name it has in the pictures. */
export const NAMES = [
  ["Acme API", "Harbor API"],
  ["acme-api", "harbor-api"],
  ["Acme", "Harbor"],
  ["Marketing site", "Fieldnote"],
  ["Mobile app", "Ridgeline"],
  ["mobile-app", "ridgeline"],
]

/** The picture on each space's tile, by the colour the design gave it, or by its own name where the design has no such space. */
export const PICTURES = {
  "c-amber": "/landing/spaces/fieldnote.svg",
  "c-garden": "/landing/spaces/garden.svg",
  "c-green": "/landing/spaces/ridgeline.svg",
  "c-bakery": "/landing/spaces/bakery.svg",
  "c-purple": "/landing/spaces/harbor.svg",
  "c-trip": "/landing/spaces/trip.svg",
  "c-biology": "/landing/spaces/biology.svg",
  "c-pink": "/landing/spaces/personal.webp",
}

/**
 * The spaces down the rail, for the design's shell.js to draw, in the order the page's tour goes through
 * them: its mark then moves down the rail as the tour moves on.
 */
export const SPACES = {
  marketing: { name: "Marketing site", color: "c-amber", icon: "Cube" },
  garden: { name: "Riverside Garden", color: "c-garden", icon: "Cube" },
  mobile: { name: "Mobile app", color: "c-green", icon: "Cube" },
  bakery: { name: "Juniper Bakery", color: "c-bakery", icon: "Cube" },
  acme: { name: "Acme API", color: "c-purple", icon: "Cube" },
  trip: { name: "Summer Trip", color: "c-trip", icon: "Cube" },
  biology: { name: "Biology 110", color: "c-biology", icon: "Cube" },
  personal: { name: "Personal", color: "c-pink", icon: "Home09" },
}

const LOGO = `<img src="${PICTURES["c-amber"]}" style="width:22px;height:22px;border-radius:7px;display:block">`
const SKY = "/worlds/sky-day-1200.webp"

/** Fieldnote's own app, under the headline of its landing page. */
const notes = `
<div style="width:176px;flex:none;background:#f4f2ec;padding:16px 10px;font:500 12.5px/17px var(--font-ui);color:#4d5058">
  <div style="padding:0 8px 8px;font-weight:600;color:#1b1d22">Point Judith</div>
  ${["Cloud cover, 14:20", "Tide pool, low water", "Interview, harbor master", "Kelp transect 4", "Sketches"].map((name, i) => `<div style="padding:7px 8px;border-radius:8px;${i ? "" : "background:#fff;color:#1b1d22;box-shadow:0 0 0 1px #e8e5de"}">${name}</div>`).join("")}
</div>
<div style="flex:1;min-width:0;padding:18px 22px;font:400 13px/19px var(--font-ui);color:#4d5058">
  <div style="font:650 19px/25px var(--font-ui);letter-spacing:-.02em;color:#1b1d22">Cloud cover, 14:20</div>
  <div style="margin-top:2px;color:#85888f">Station 3 · 58°F · wind NW 12 kn</div>
  <div style="margin-top:9px">Cumulus over the point since noon.</div>
  <div style="margin-top:11px;height:210px;border-radius:12px;background:url(${SKY}) 50% 22%/cover"></div>
</div>`

const heading = (text) => `<div style="font:650 9px/11px var(--font-ui);letter-spacing:-.01em;color:#17191d">${text}</div>`
const small = (text) => `<div style="margin-top:4px;font:400 5.2px/7.4px var(--font-ui);letter-spacing:0;color:#5a5e66">${text}</div>`
const sheet = (inside) => `<div style="position:absolute;left:25px;right:25px;top:14px;bottom:-4px;padding:12px 13px;overflow:hidden;border-radius:4px 4px 0 0;background:#fff;box-shadow:0 0 0 .5px rgb(0 0 0/.14),0 3px 10px rgb(0 0 0/.08)">${inside}</div>`

/** The previews on the Library's cards, by the start of each card's name. */
const previews = ({ trail, map }) => ({
  "Hero, version 3": `<div style="position:absolute;inset:0;background:linear-gradient(rgb(8 22 60/.34),rgb(8 22 60/.1)),url(${SKY}) 50% 30%/cover;display:grid;place-items:center;text-align:center;color:#fff"><div><div style="font:650 14.5px/16px var(--font-ui);letter-spacing:-.035em">Notes that keep<br>up with the field.</div><div style="display:inline-block;margin-top:8px;padding:3.5px 8px;border-radius:5px;background:#fff;color:#1b4fc0;font:600 6.5px/8px var(--font-ui)">Start free trial</div></div></div>`,
  "Eagle Crest": sheet(`${heading("Eagle Crest Loop")}${small(`${trail.miles.toFixed(1)} mi · ${trail.climb.toLocaleString("en-US")} ft of climb`)}<div style="position:relative;margin-top:6px;height:96px;overflow:hidden;border-radius:3px"><div style="position:absolute;left:0;top:-26px;width:113px"><img src="${map}" style="display:block;width:113px"><svg viewBox="0 0 402 520" style="position:absolute;inset:0;width:113px" fill="none" stroke-linejoin="round"><path d="${trail.route}" stroke="#fff" stroke-width="13"/><path d="${trail.route}" stroke="#ff5a2b" stroke-width="7"/></svg></div></div>`),
  "Pricing page": `<div style="position:absolute;left:12px;right:12px;top:12px;bottom:-4px;overflow:hidden;border-radius:6px 6px 0 0;background:#fbfaf7;box-shadow:0 0 0 .5px rgb(0 0 0/.14),0 3px 10px rgb(0 0 0/.08);text-align:center"><div style="display:flex;align-items:center;gap:3px;padding:6px 8px;font:650 6px/8px var(--font-ui);color:#17191d"><img src="${PICTURES["c-amber"]}" style="width:8px;height:8px;border-radius:2.5px">Fieldnote</div><div style="margin-top:3px;font:650 10.5px/12px var(--font-ui);letter-spacing:-.03em;color:#17191d">Pay for what you keep.</div><div style="display:flex;gap:5px;padding:9px 8px 0">${[["Solo", "$0"], ["Pro", "$8"], ["Team", "$14"]].map(([plan, price], i) => `<div style="flex:1;height:70px;padding:6px 0;border-radius:4px;background:${i === 1 ? "#2f6bdf" : "#fff"};color:${i === 1 ? "#fff" : "#17191d"};box-shadow:0 0 0 .5px rgb(0 0 0/.1);font:600 5.5px/7px var(--font-ui)">${plan}<div style="margin-top:2px;font:650 11px/13px var(--font-ui);letter-spacing:-.03em">${price}</div><div style="margin:5px 6px 0;padding:2.5px 0;border-radius:3px;background:${i === 1 ? "#fff" : "#eceff5"};color:#1b4fc0;font-size:4.8px">Choose</div></div>`).join("")}</div></div>`,
  "Harbor API design review": sheet(`${heading("Rate limits, reviewed")}${small("Each key gets 120 requests a minute. A client over its budget gets a 429 and a time to try again.")}<svg viewBox="0 0 113 44" style="display:block;margin-top:7px;width:113px" fill="none"><path d="M0 43.5h113" stroke="#d9dce2" stroke-width=".7"/><path d="M0 16h113" stroke="#ff6b4a" stroke-width=".8" stroke-dasharray="2.5 2"/>${[14, 19, 17, 25, 22, 34, 30, 26, 27, 24, 18, 21].map((h, i) => `<rect x="${i * 9.5 + 1}" y="${43 - h}" width="6.5" height="${h}" rx="1.2" fill="${h > 27 ? "#6d5ce8" : "#c3bdf7"}"/>`).join("")}</svg>${small("Peak load stayed under the limit on all but two routes.")}`),
  "Apartment lease": sheet(`${heading("Lease agreement")}${small("This agreement is for the apartment at 41 Alder Street, second floor, for twelve months from January 1.")}${small("Rent is due on the first of each month. Heat and water are included.")}<svg viewBox="0 0 113 30" style="display:block;margin-top:6px;width:113px" fill="none"><path d="M6 21c5-13 10-15 9-7s-7 12-3 9 7-9 9-8-1 6 2 5 4-6 6-6-1 7 2 6 5-7 8-6 0 5 4 4 7-3 13-5" stroke="#1f4fc4" stroke-width="1.3" stroke-linecap="round"/><path d="M2 26h64" stroke="#c9ccd3" stroke-width=".7"/></svg>`),
  "Launch post": sheet(`${heading("Fieldnote works offline")}${small("Notes, photos and sketches now save on your phone first and sync when you are back in range.")}<div style="margin-top:6px;font:650 6.5px/9px var(--font-ui);color:#17191d">What changed</div>${small("• Open any notebook offline")}${small("• Photos upload in the background")}${small("• Two people can edit one page")}<div style="margin-top:6px;font:650 6.5px/9px var(--font-ui);color:#17191d">Try it</div>${small("Update to 4.2, then turn on airplane mode.")}`),
})

/**
 * Fills one page. Runs once the page has laid itself out: `set` replaces what an element holds, and
 * `swap` the element itself.
 */
export function filling(name, { trail, mode }) {
  const map = `/art/map-${mode}.png`
  const phone = (at, width, touch) => inPhone(ridgeline(trail.at(at), mode, map, touch), width)
  const shot = (at) => `<div style="width:104px;height:226px;overflow:hidden;border-radius:16px;box-shadow:0 0 0 .5px var(--line-strong)"><div style="width:402px;height:874px;zoom:${104 / 402}">${ridgeline(trail.at(at), mode, map)}</div></div>`
  if (name === "space-site" || name === "design") return { set: { ".site .shot": notes }, swap: { ".site .logo i": LOGO } }
  if (name === "space-mobile")
    return { swap: { ".device": `<div style="filter:drop-shadow(0 14px 26px rgb(10 20 50/.24))">${phone(0.22, 300, true)}</div>`, ".sess .tx > p": `<div style="display:flex;gap:10px;margin:2px 0 14px">${shot(0.02)}${shot(trail.top)}</div><p>The marker follows the trail the whole way round, and the summit reads ${Math.round(trail.summit.feet).toLocaleString("en-US")} ft.</p>` } }
  if (name === "simulator") return { swap: { ".device": `<div style="filter:drop-shadow(0 14px 26px rgb(10 20 50/.24))">${phone(0.22, 244)}</div>` } }
  if (name === "library") return { previews: previews({ trail: trail.at(0.22), map }) }
  return {}
}
