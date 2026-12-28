/**
 * What the staged app holds for the landing page's captures: the spaces with their teammates and
 * sessions, what each session was asked, and the scripted answers it gives. Every name is made up.
 */
export const HELD = 45 * 60_000
export const tool = (name, input, more = {}) => ({ kind: "tool", name, input, result: "ok", ...more })
export const call = (name, input, more = {}) => ({ kind: "call", tool: name, input, ...more })
// Asked through Realm's own tool, whose card names the session's agent.
const ask = (prompt, header, options) => call("realm-ui__ui_ask", { questions: [{ id: "answer", prompt, header, kind: "choice", options }] })
export const text = (said) => ({ kind: "text", text: said })

const LIMIT = `import type { NextFunction, Request, Response } from "express";

const RATE = 120;
const buckets = new Map<string, { tokens: number; at: number }>();

export function limit(req: Request, res: Response, next: NextFunction) {
  const now = Date.now();
  const b = buckets.get(req.ip!) ?? { tokens: RATE, at: now };
  b.tokens = Math.min(RATE, b.tokens + ((now - b.at) / 60_000) * RATE);
  b.at = now;
  buckets.set(req.ip!, b);
  if (b.tokens < 1) { res.set('Retry-After', '60').status(429).end(); return; }
  b.tokens -= 1;
  next();
}
`
export const SERVER = `import express from "express";
import { logger } from "./logger";
import { routes } from "./routes";

const app = express();
app.use(logger);
app.use(routes);
app.listen(3000);
`

/** The week's sales, with the profit of each worked out by the sheet itself. */
export const SALES = [["Croissant", 240, 231, 4, 1.25], ["Sourdough", 96, 90, 9, 3], ["Rye loaf", 40, 34, 8.5, 3], ["Baguette", 120, 112, 4.5, 1.5], ["Almond bun", 150, 150, 5, 1.5], ["Seeded bun", 90, 70, 3, 1], ["Scone", 110, 96, 3.5, 1], ["Fruit tart", 60, 31, 6, 4], ["Brownie", 80, 74, 4, 1.25], ["Cookie", 200, 188, 2.5, 0.75], ["Quiche", 48, 44, 7, 3]]
const sheet = [
  "Item,Made,Sold,Price,Cost,Profit",
  ...SALES.map(([item, made, sold, price, cost], i) => `${item},${made},${sold},${price.toFixed(2)},${cost.toFixed(2)},=C${i + 2}*D${i + 2}-B${i + 2}*E${i + 2}`),
  `Total,,,,,=SUM(F2:F${SALES.length + 1})`,
].join("\n")

const PROPOSAL = `# A rain garden for Riverside School

When it rains, the lower playground floods and stays shut for days. We want to turn that corner into a garden that drinks the water, and gives every class a place to learn outside.

![The garden from above](garden-plan.png)

Two beds take the water from the roof. The plants in them don’t mind wet feet, and they come back every spring.

## Budget

| Item | Cost |
| --- | ---: |
| Soil and gravel | $1,150 |
| Native plants, 140 | $980 |
| Path and edging | $640 |
| Signs for each bed | $230 |
| **Total** | **$3,000** |
`

export const README = `# Harbor API

The HTTP API behind Harbor’s dashboard. \`GET /health\` answers \`{ ok: true }\` while the server is up.

## Running

\`npm run dev\` starts it on port 3000.

\`\`\`
npm install
npm run dev
\`\`\`

## Limits

Each client gets 120 requests a minute. Past that the API answers 429 with the time to wait.
`

export const LEAD = { name: "Lead", icon: { shape: "circle", color: "graphite" }, lead: true, brief: "Keeps the plan and hands out the work." }
export const mate = (name, shape, color, brief, group) => ({ name, icon: { shape, color }, brief, ...(group ? { group } : {}) })
export const CODE_TEAM = [LEAD, mate("Reviewer", "hexagon", "blue", "Reads every change before it ships."), mate("QA", "cloud", "teal", "Walks every screen before a release."), mate("Docs writer", "flower", "pink", "Keeps the docs in step.", "Writing")]

export const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
export const quiet = (title, ago) => ({ title, ago, send: title })

/**
 * The spaces in the order of the window's rail. A session's `send` is its first message and `reply` the next;
 * `ago` is how long since it last spoke, and `early` one that has answered before its window opens. The first of
 * each is the one its picture shows.
 */
export const SPACES = [
  {
    id: "site", name: "Fieldnote", picture: "fieldnote.svg", color: "#3f7df6", team: CODE_TEAM,
    sessions: [
      { title: "Make the landing hero feel less boxy", send: "Turn on design mode for the landing page. The hero feels a little boxy." },
      { title: "Write the pricing FAQ", send: "Write the pricing FAQ", busy: true },
      { title: "Tidy the nav links", send: "Tidy the nav links", busy: true },
      quiet("Compress the hero images", HOUR), quiet("Plan the 4.2 launch post", 5 * HOUR), quiet("Fix the footer on phones", DAY),
    ],
  },
  {
    id: "docs", name: "Riverside Garden", picture: "garden.svg", color: "#3fae62",
    team: [LEAD, mate("Editor", "drop", "violet", "Cuts every draft by a third."), mate("Researcher", "hexagon", "green", "Finds the source for every claim.")],
    sessions: [
      { title: "Tighten the grant proposal", send: "Cut the grant proposal to one page and put the budget in a table.", early: true, reply: "Good. Make the opening warmer, it’s for parents too." },
      quiet("Plants that like wet soil", 2 * HOUR), quiet("Letter to the school board", DAY), quiet("Volunteer days in April", 2 * DAY),
      quiet("Compare rain barrels", 3 * DAY), quiet("Ask the district about drainage", 4 * DAY), quiet("Name the two beds", 5 * DAY), quiet("Signs for each bed", 6 * DAY),
    ],
    files: { "proposal.md": PROPOSAL, "plants.csv": "Plant,Bed,Count\nBlue flag iris,North,24\nSedge,North,40\nBlack-eyed Susan,South,36\nButterfly weed,South,40\n" },
  },
  {
    id: "mobile", name: "Ridgeline", picture: "ridgeline.svg", color: "#2f8f7a", team: CODE_TEAM,
    sessions: [
      { title: "Check the trail page on iPhone 17 Pro", send: "Open Eagle Crest on the iPhone 17 Pro. Drag along the chart and check the marker follows the trail." },
      quiet("Record the offline maps demo", 8 * MINUTE), quiet("TestFlight build 214", HOUR), quiet("Shorten the first run", 3 * HOUR),
      quiet("Bigger text on the stats", DAY), quiet("Cache the relief tiles", 2 * DAY), quiet("Dark map colours", 3 * DAY),
    ],
  },
  {
    id: "sheets", name: "Juniper Bakery", picture: "bakery.svg", color: "#e8934a",
    team: [LEAD, mate("Bookkeeper", "squircle", "amber", "Reconciles the till every night."), mate("Planner", "pill", "sky", "Keeps the week’s bake list.")],
    sessions: [
      { title: "What to bake more of", agent: "codex", model: "GPT-6.2 Sol", send: "Here’s last week. What should we bake more of, and what should go?", early: true },
      quiet("Reorder flour and butter", 3 * HOUR), quiet("Holiday menu, first draft", DAY), quiet("Answer the catering email", DAY + HOUR),
      quiet("Rota for the holidays", 2 * DAY), quiet("New oven quotes", 3 * DAY), quiet("Price the gift boxes", 4 * DAY), quiet("Allergen labels", 5 * DAY),
      quiet("Sunday opening hours", 6 * DAY), quiet("Sourdough class dates", 7 * DAY), quiet("Thank the regulars", 8 * DAY), quiet("Order paper bags", 9 * DAY),
    ],
    files: { "sales.csv": sheet, "holiday-menu.md": "# Holiday menu\n\n- Stollen, by the slice or the loaf\n- Spiced pear tart\n- Gingerbread, plain or iced\n" },
  },
  {
    id: "api", name: "Harbor API", picture: "harbor.svg", color: "#5a4fc4", team: CODE_TEAM, repo: true,
    sessions: [
      { title: "Add rate limiting to the API so one client can’t flood it", send: "Add rate limiting to the API so one client can’t flood it.", early: true },
      { title: "Which database should the audit log use?", send: "Which database should the audit log use?", asks: true },
      { title: "Run the migration for API keys", send: "Run the migration for API keys", asks: true },
      { title: "Deploy to production once the checks pass", send: "Deploy to production once the checks pass", asks: true },
      quiet("Draft the release notes for 2.4", 2 * MINUTE), quiet("Trace the slow query", 4 * HOUR),
    ],
    files: { "README.md": README, "src/server.ts": SERVER, "package.json": '{ "name": "harbor-api", "scripts": { "dev": "tsx src/server.ts", "test": "vitest run" } }\n' },
  },
  {
    id: "browser", name: "Summer Trip", picture: "trip.svg", color: "#2f6fd6",
    team: [LEAD, mate("Planner", "pill", "sky", "Turns the wish list into days.")],
    sessions: [
      { title: "Book a campsite by a lake", send: "Find us a campsite on a lake for June 11 to 13. Four people, drinking water, under $40." },
      quiet("Packing list for four", HOUR), quiet("Hikes under six miles", 3 * HOUR), quiet("Compare rental cars", DAY),
      quiet("Who brings the stove", 2 * DAY), quiet("Rain plan for Saturday", 3 * DAY), quiet("Playlist for the drive", 4 * DAY),
    ],
    files: { "packing-list.md": "# Packing list\n\n- [x] Tent and stakes\n- [x] Four sleeping bags\n- [ ] Stove and two gas canisters\n- [ ] Rain jackets\n" },
  },
  {
    id: "school", name: "Biology 110", picture: "biology.svg", color: "#1c9aa0",
    team: [LEAD, mate("Tutor", "triangle", "orange", "Asks before it tells.")],
    sessions: [
      { title: "Turn in lab report 4", model: "claude-sonnet-5-6", send: "My lab report is done. Check it against the rubric, then turn it in.", asks: true },
      quiet("Quiz me on enzymes", 4 * HOUR), quiet("Tuesday’s lecture notes", DAY), quiet("Outline the final paper", 3 * DAY),
      quiet("Flashcards for week 9", 4 * DAY), quiet("Cite the catalase study", 5 * DAY), quiet("Lab 3 corrections", 6 * DAY),
      quiet("Study group on Thursday", 7 * DAY), quiet("Photosynthesis, in short", 8 * DAY),
    ],
  },
]

const profit = ([, made, sold, price, cost]) => sold * price - made * cost
const best = [...SALES].sort((a, b) => profit(b) - profit(a)).slice(0, 5)
const chart = { kind: "bars", title: "Profit last week", x: best.map(([item]) => item), series: [{ label: "Profit in dollars", values: best.map(profit) }] }

/** What the scripted agent does with each message. `holdMs` is how long a step took, as its row says. */
export const script = ({ web, panes = {} }) => [
  { on: "Turn on design mode", emit: [
    call("realm-browser__browser_open", { url: web.site }),
    text("Click anything on the page to select it. What you change there lands here and in the code."),
  ] },
  { on: "Cut the grant proposal", emit: [
    tool("Read", { file_path: "proposal.md" }),
    ...["The opening", "The history of the site", "The planting plan", "The budget"].map((part) => tool("Edit", { file_path: "proposal.md", old_string: part, new_string: part }, { holdMs: 12_000 })),
    text("`proposal.md` fits on one page now. The budget adds up to $3,000, the most this grant gives.\n\nOne thing to check: I moved planting to April 17, after the last frost."),
  ] },
  { on: "Make the opening warmer", emit: [tool("Edit", { file_path: "proposal.md", old_string: "When it rains", new_string: "When it rains" }, { holdMs: HELD })] },
  { on: "Open Eagle Crest", emit: [
    ...[["Drag along the whole chart", 52, 350], ["Bring the marker back to the climb", 350, 104]].flatMap(([intent, from, to]) => [
      call("realm-simulator__simulator_swipe", { simulatorId: panes.phone?.simulatorId, intent, from: { x: from, y: 700 }, to: { x: to, y: 700 }, durationMs: 900 }),
      call("realm-simulator__simulator_screenshot", { simulatorId: panes.phone?.simulatorId }),
    ]),
    text("The marker follows the trail the whole way round, and the summit reads 9,211 ft."),
    tool("Read", { file_path: "TrailPage.swift" }, { holdMs: HELD }),
  ] },
  { on: "What should we bake more of", emit: [
    tool("Read", { file_path: "sales.csv" }, { holdMs: 14_000 }),
    tool("Edit", { file_path: "sales.csv", old_string: "Cost", new_string: "Cost,Profit" }, { holdMs: 17_000 }),
    text(`I added a Profit column to \`sales.csv\`. You made $3,136, and more than half of it came from three things.\n\n\`\`\`realm-chart\n${JSON.stringify(chart)}\n\`\`\`\n\nAlmond buns sold out, so bake more of those. Drop the fruit tart. It lost $54, and 29 of 60 went unsold.\n\nCroissants and sourdough sold nearly every one too, so keep making as many as you do now. The rest can stay as they are for another week, and we can look again then.`),
  ] },
  { on: "Add rate limiting to the API so one", emit: [
    tool("Read", { file_path: "src/server.ts" }, { holdMs: 8_000 }),
    tool("Write", { file_path: "src/limit.ts", content: LIMIT }, { apply: true, holdMs: 22_000 }),
    tool("Edit", { file_path: "src/server.ts", old_string: "app.use(logger);\n", new_string: 'app.use(logger);\napp.use(limit);\n' }, { apply: true, holdMs: 10_000 }),
    tool("Bash", { command: "npm test limit", description: "Run the limiter’s tests" }, { result: "2 passed", holdMs: 8_000 }),
    text("Rate limiting is in.\n\n| File | Change |\n| --- | --- |\n| `src/limit.ts` | New token-bucket middleware, 120 requests a minute per IP |\n| `src/server.ts` | Mounts it after the logger |\n\nOver the budget a client gets **429** with `Retry-After: 60`:\n\n```ts\nif (b.tokens < 1) { res.set('Retry-After', '60').status(429).end(); return; }\n```\n\nA client that waits out the minute gets its whole budget back, and a short burst under the limit still goes through, as the bucket refills a little every second.\n\nClients under the limit see no change at all.\n\nBoth tests pass. Want me to make the budget configurable per route, so a busy route can have a bigger budget than a quiet one?"),
  ] },
  { on: "Which database should the audit", emit: [ask("Which database should the audit log use?", "Database", [{ label: "Postgres" }, { label: "ClickHouse" }])] },
  { on: "Run the migration for API keys", emit: [tool("Bash", { command: "npm run migrate", description: "Add the api_keys table" }, { needsPermission: true })] },
  { on: "Deploy to production", emit: [tool("Bash", { command: "npm run deploy", description: "Deploy to production" }, { needsPermission: true })] },
  { on: "Find us a campsite", emit: [
    call("realm-browser__browser_navigate", { browserId: panes.camp?.browserId, url: web.camp }),
    text("Four have room that weekend. East Lake is the best of them: site 14 is right on the water, with a tap close by, for $28 a night.\n\nI’ll hold it and stop at the payment page. That part is yours."),
    call("realm-browser__browser_do", { browserId: panes.camp?.browserId, path: ["Hold East Lake"], intent: "Hold site 14 at East Lake" }),
    tool("Read", { file_path: "packing-list.md" }, { holdMs: HELD }),
  ] },
  { on: "My lab report is done", emit: [
    tool("Read", { file_path: "lab-report-4.pdf" }, { holdMs: 9_000 }),
    tool("Read", { file_path: "rubric.md" }, { holdMs: 13_000 }),
    text("It covers all eight points on the rubric. I fixed one thing: the chart’s temperature axis had no unit, and that costs a point.\n\nIt’s attached to Lab 4 on the course site, ready to go."),
    ask("Submit lab-report-4.pdf?", "Due tonight at 11:59 PM", [{ label: "Submit it" }, { label: "Let me read it first" }]),
  ] },
  ...["Write the pricing FAQ", "Tidy the nav links"].map((on) => ({ on, emit: [tool("Read", { file_path: "app/page.tsx" }, { holdMs: HELD })] })),
  ...SPACES.flatMap((s) => s.sessions).filter((s) => s.ago).map(({ send }) => ({ on: send, emit: [text("Done.")] })),
]

/** The browser pane and the simulator an agent drives, made ahead so that the script can name them. */
export const finish = async ({ api, staged }) => ({
  camp: await api.call("browsers.create", { spaceId: staged.browser.id }),
  phone: await api.call("simulators.create", { spaceId: staged.mobile.id, name: "iPhone 17 Pro" }),
})
