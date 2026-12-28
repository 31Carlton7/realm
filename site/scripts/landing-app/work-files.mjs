/** The files the Library's page shows, drawn or written: each is what its name says it is. */
import { withPages } from "./files.mjs"
import { trail as survey } from "../landing-art/trail.mjs"

const guide = (title, count, question, options, right) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main class="rg-guide"><h1>${title}</h1><section class="rg-quiz">${Array.from({ length: count }, (_, i) => `<div class="rg-question" data-answer="${right}"><p>${i ? `${question} (${i + 1})` : question}</p><ul class="rg-options">${options.map((o) => `<li>${o}</li>`).join("")}</ul></div>`).join("")}</section></main></body></html>`

const POST = `# Fieldnote works offline

Notes, photos and sketches now save on your phone first and sync when you are back in range.

## What changed

- Open any notebook offline
- Photos upload in the background
- Two people can edit one page

## Try it

Update to 4.2, then turn on airplane mode.
`

const PRICING = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Pricing</title><style>*{box-sizing:border-box}body{margin:0;background:#fbfaf7;color:#17191d;font:400 16px/24px Inter,system-ui;text-align:center}nav{padding:24px 32px;text-align:left;font-weight:700}h1{margin:24px 0 32px;font:700 44px/50px Inter,system-ui;letter-spacing:-.03em}.plans{display:flex;gap:20px;max-width:760px;margin:0 auto;padding:0 24px}.plan{flex:1;padding:28px 20px 340px;border-radius:14px;background:#fff;box-shadow:0 0 0 1px #e6e3db;font-weight:600}.plan b{display:block;margin:6px 0 20px;font:700 44px/52px Inter,system-ui;letter-spacing:-.03em}.plan span{display:block;padding:10px;border-radius:9px;background:#eceff5;color:#1b4fc0;font-size:15px}.pro{background:#2f6bdf;color:#fff}.pro span{background:#fff}</style></head><body><nav>Fieldnote</nav><h1>Pay for what you keep.</h1><div class="plans">${[["Solo", 0], ["Pro", 8], ["Team", 14]].map(([plan, price]) => `<div class="plan${plan === "Pro" ? " pro" : ""}">${plan}<b>$${price}</b><span>Choose</span></div>`).join("")}</div></body></html>`

const pages = (first, rest) => [first, ...rest].map((page) => `<section>${page}</section>`).join("")
const LOADS = [14, 19, 17, 25, 22, 34, 30, 26, 27, 24, 18, 21]
const REVIEW = pages(
  `<h3>Rate limits, reviewed</h3><p>Each key gets 120 requests a minute. A client over its budget gets a 429 and a time to try again.</p><svg viewBox="0 0 492 230" width="492"><path d="M0 229h492" stroke="#d9dce2"/><path d="M0 78h492" stroke="#ff6b4a" stroke-width="2" stroke-dasharray="7 5"/>${LOADS.map((h, i) => `<rect x="${i * 41 + 5}" y="${228 - h * 5}" width="31" height="${h * 5}" rx="4" fill="${h > 27 ? "#6d5ce8" : "#c3bdf7"}"/>`).join("")}</svg><p>Peak load stayed under the limit on all but two routes.</p>`,
  ["What we measured", "Keys", "Routes", "Budgets", "The bucket", "Retries", "Errors", "Logging", "Rollout", "Risks", "Next steps"].map((name) => `<h4>${name}</h4><p>Notes from the review of the Harbor API.</p>`),
)
const LEASE = pages(
  `<h3>Lease agreement</h3><p>This agreement is for the apartment at 41 Alder Street, second floor, for twelve months from January 1.</p><p>Rent is due on the first of each month. Heat and water are included.</p><svg viewBox="0 0 113 30" width="420" fill="none"><path d="M6 21c5-13 10-15 9-7s-7 12-3 9 7-9 9-8-1 6 2 5 4-6 6-6-1 7 2 6 5-7 8-6 0 5 4 4 7-3 13-5" stroke="#1f4fc4" stroke-width="1.3" stroke-linecap="round"/><path d="M2 26h64" stroke="#c9ccd3" stroke-width=".7"/></svg>`,
  ["Rent", "Deposit", "Repairs", "Pets", "Guests", "Quiet hours", "Moving out", "Signatures"].map((name) => `<h4>${name}</h4><p>As agreed by the tenant and the owner.</p>`),
)

export const drawWorkFiles = (site) => withPages(site, async ({ picture, pdf, url }) => {
  const trail = await survey()
  const map = trail.at(0.22)
  const relief = `data:image/png;base64,${trail.maps.light.toString("base64")}`
  return {
    harbor: {
      "guides/Rate limits and keys, study guide.html": guide("Rate limits and keys", 8, "Which limit applies?", ["Per key", "Per route", "Per IP"], "b"),
      "Harbor API design review, final.pdf": await pdf(REVIEW),
    },
    fieldnote: {
      "Hero, version 3, darker.png": await picture(1440, 800, 2, `<div style="height:800px;display:grid;place-items:center;text-align:center;color:#fff;background:linear-gradient(rgb(8 22 60/.34),rgb(8 22 60/.1)),url(${url("worlds/sky-day-2400.webp")}) 50% 30%/cover"><div><div style="font:650 104px/112px Inter;letter-spacing:-.035em">Notes that keep<br>up with the field.</div><div style="display:inline-block;margin-top:52px;padding:22px 52px;border-radius:26px;background:#fff;color:#1b4fc0;font:600 40px/50px Inter">Start free trial</div></div></div>`),
      "Launch post, draft 2.md": POST, "Pricing page.html": PRICING,
    },
    ridgeline: {
      "Eagle Crest, printable map.pdf": await pdf(pages(
        `<h3>Eagle Crest Loop</h3><p>${map.miles.toFixed(1)} mi · ${map.climb.toLocaleString("en-US")} ft of climb</p><div style="position:relative;width:492px;height:600px;overflow:hidden;border-radius:12px"><img src="${relief}" width="492"><svg viewBox="0 0 402 520" width="492" style="position:absolute;inset:0" fill="none" stroke-linejoin="round"><path d="${map.route}" stroke="#fff" stroke-width="9"/><path d="${map.route}" stroke="#ff5a2b" stroke-width="5"/></svg></div>`,
        ["<h4>Before you go</h4><p>Fill up at Mirror Lake. There is no water past the climb.</p>"],
      )),
    },
    personal: {
      "guides/Linear algebra, eigenvalues review.html": guide("Eigenvalues review", 9, "Where is each one?", ["Its first row", "The diagonal", "Its last row"], "b"),
      "Apartment lease, signed.pdf": await pdf(LEASE),
    },
  }
})
