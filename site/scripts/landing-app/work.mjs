/** The four spaces in the pictures further down the page: their files, connections, spend and longer sessions. */
import path from "node:path"

import { CODE_TEAM, DAY, HELD, HOUR, LEAD, MINUTE, README, SERVER, call, mate, quiet, text, tool } from "./content.mjs"

/** A session or teammate that made `file`, `ago`; and a session its person gave one to, at a time yesterday. */
const made = (title, ago, file, more) => ({ ...quiet(title, ago), makes: file, ...more })
const given = (title, ago, file, at) => ({ ...quiet(title, ago), gives: file, at })
const maker = (who, ...work) => ({ ...who, work: work.map(([send, makes, at]) => ({ send, makes, ...(Array.isArray(at) ? { at } : { ago: at }) })) })

export const SPACES = [
  {
    id: "harbor", name: "Harbor API", picture: "harbor.svg", color: "#5a4fc4", team: CODE_TEAM, repo: true,
    sessions: [
      { title: "Review the auth PR before merge", send: "Review the auth PR (#214) before I merge it. Check security, tests and docs.", reply: "How long does a session token last right now?", after: "Make it 12 hours once the review is done." },
      quiet("Add rate limiting to the API", HOUR), quiet("Draft the release notes", 2 * HOUR),
      { title: "Fix logouts on refresh", send: "People get logged out when they refresh. Find out why and fix it." },
      made("Quiz me on rate limits and keys", 4 * MINUTE, "guides/Rate limits and keys, study guide.html"),
      given("Read the design review", DAY, "Harbor API design review, final.pdf", [17, 12]),
      quiet("Trace the slow query", 3 * DAY), quiet("Rotate the signing keys", 4 * DAY), quiet("Name the error codes", 5 * DAY),
    ],
    files: { "README.md": README, "src/server.ts": SERVER, "package.json": '{ "name": "harbor-api", "scripts": { "dev": "tsx src/server.ts", "test": "vitest run" } }\n' },
  },
  {
    id: "fieldnote", name: "Fieldnote", picture: "fieldnote.svg", color: "#3f7df6",
    team: [maker(LEAD, ["Make the hero darker, as a picture", "Hero, version 3, darker.png", 18 * MINUTE], ["Build the pricing page", "Pricing page.html", 62 * MINUTE]), CODE_TEAM[1], CODE_TEAM[2], maker(CODE_TEAM[3], ["Second draft of the launch post", "Launch post, draft 2.md", [14, 5]])],
    sessions: [quiet("Write the pricing FAQ", 2 * HOUR), quiet("Compress the hero images", 3 * HOUR), quiet("Plan the 4.2 launch post", 5 * HOUR), quiet("Fix the footer on phones", DAY), quiet("Tidy the nav links", 2 * DAY)],
  },
  {
    id: "ridgeline", name: "Ridgeline", picture: "ridgeline.svg", color: "#2f8f7a", team: CODE_TEAM,
    sessions: [
      made("A map to print for Eagle Crest", 40 * MINUTE, "Eagle Crest, printable map.pdf", { agent: "codex", model: "GPT-6.2 Sol" }),
      quiet("TestFlight build 214", HOUR), quiet("Shorten the first run", 3 * HOUR), quiet("Bigger text on the stats", DAY), quiet("Cache the relief tiles", 2 * DAY),
    ],
  },
  {
    id: "personal", name: "Personal", picture: "personal.webp", color: "#b0623c", team: [LEAD, mate("Planner", "pill", "sky", "Turns the wish list into days.")],
    sessions: [
      given("What does the lease say about pets?", DAY, "Apartment lease, signed.pdf", [15, 40]),
      made("Quiz me on eigenvalues", DAY, "guides/Linear algebra, eigenvalues review.html", { at: [11, 30] }),
      quiet("Gift ideas for Dad", 2 * DAY), quiet("Compare rental cars", 3 * DAY), quiet("Meals for the week", 4 * DAY),
    ],
  },
]

/** The connections, with how many tools each lists. The last is in one space only. */
export const CONNECTIONS = [["GitHub", 41], ["Linear", 23], ["Notion", 14], ["Google-Drive", 9], ["Stripe", 18, "harbor"]]

/** What each day of a fortnight cost, on Claude and on Codex: the shape of the month so far. */
export const SPEND = [[0.84, 0.14], [0.69, 0.1], [0.83, 0.1], [0.13, 0], [0.12, 0], [0.95, 0.12], [0.85, 0.12], [0.92, 0.1], [1.01, 0.18], [0.62, 0.12], [1.52, 0.31], [0.13, 0], [0.68, 0.07], [1.07, 0.17]]
export const MONTH = { dollars: 18.4, tokens: 4_200_000 }

const REFRESH = ["export async function refresh(req: Request, res: Response) {", "  const old = readSessionCookie(req);", "  const session = await sessions.rotate(old);"]
const REFRESH_FIX = `import type { Request, Response } from "express";
import { readSessionCookie, sessions, setSessionCookie } from "./session";

export async function refresh(req: Request, res: Response) {
  const old = readSessionCookie(req);
  if (!old) return res.status(401).end();
  const session = await sessions.rotate(old);
  setSessionCookie(res, session.token);
  res.json({ expiresAt: session.expiresAt });
}
`
const lines = (n) => Array.from({ length: n }, (_, i) => `  // ${i}`).join("\n")

const writes = (home) => SPACES.flatMap((space) => {
  const folder = path.join(home, "personal", space.name.toLowerCase().replace(" ", "-"))
  const all = [...space.sessions.filter((s) => s.makes), ...space.team.flatMap((m) => m.work ?? [])]
  return all.map(({ send, makes }) => ({ on: send, emit: [tool("Write", { file_path: path.join(folder, makes), content: "" }), text("Done.")] }))
})

const start = (title, goal) => call("realm-agent__agent_start", { title, goal })

export const script = ({ home }) => [
  { on: "Review the auth PR (#214)", emit: [
    start("Security review", "Read the auth changes for ways in."), start("Test coverage", "Run the auth tests and find the gaps."), start("Docs check", "Bring the docs in step with the auth changes."),
    call("realm-agent__agent_wait", { deferred: true }),
    text("I split the review three ways and will pull it together when they’re back. Ask me anything meanwhile."),
  ] },
  { on: "How long does a session token", emit: [text("24 hours. It’s `TOKEN_TTL` in `src/auth/session.ts`, and refresh tokens last 30 days.")] },
  { on: "Read the auth changes for ways in", emit: [tool("Read", { file_path: "src/auth/session.ts" }, { holdMs: 40_000 }), tool("Read", { file_path: "src/auth/reset.ts" }, { holdMs: HELD })] },
  { on: "Run the auth tests", emit: [tool("Bash", { command: "pnpm test src/auth", description: "Run the auth tests" }, { result: "48 passed", holdMs: 46_000 }), text("48 tests pass, 1 gap")] },
  { on: "Bring the docs in step", emit: [tool("Read", { file_path: "README.md" }, { holdMs: 30_000 }), tool("Edit", { file_path: "README.md", old_string: "## Limits", new_string: "## Limits" }, { holdMs: HELD })] },
  { on: "People get logged out", emit: [
    ...["src/auth/session.ts", "src/auth/cookie.ts", "src/auth/refresh.ts", "src/routes.ts", "src/server.ts", "src/auth/token.ts"].map((file_path) => tool("Read", { file_path }, { holdMs: 900 })),
    tool("Bash", { command: "git log --oneline -5 src/auth", description: "See what changed" }, { holdMs: 1200 }),
    tool("Bash", { command: "curl -i localhost:3000/refresh", description: "Try a refresh" }, { holdMs: 7000 }),
    text("The refresh handler rotates the token but writes the old one back into the cookie, so the next request fails."),
    tool("Grep", { pattern: "setSessionCookie" }, { result: Array.from({ length: 9 }, (_, i) => `src/auth/cookie.ts:${i + 4}:setSessionCookie`).join("\n"), holdMs: 400 }),
    tool("Read", { file_path: "src/auth/refresh.ts" }, { holdMs: 100 }),
    tool("Edit", { file_path: "src/auth/refresh.ts", old_string: REFRESH.join("\n"), new_string: lines(12) }, { holdMs: 1200 }),
    tool("Bash", { command: "pnpm test src/auth" }, { result: "48 passed", holdMs: 3200 }),
    tool("Bash", { command: "pnpm typecheck" }, { result: "Exit code 2\nsrc/auth/session.ts(31,3): error TS2322", isError: true, holdMs: 6100 }),
    text("One type error from the new return type. Fixing it and checking again."),
    tool("Edit", { file_path: "src/auth/session.ts", old_string: lines(1), new_string: `${lines(1)} \n  // 1` }, { holdMs: 600 }),
    tool("Bash", { command: "pnpm typecheck" }, { holdMs: HELD }),
  ] },
  ...writes(home),
  // Asked only in the docs' pictures, by sessions their scenes start.
  { on: "Run the settings tests", emit: [tool("Bash", { command: "pnpm vitest run settings", description: "Run the settings tests" }, { needsPermission: true })] },
  { on: "Why does a refresh log people out?", emit: [
    tool("Read", { file_path: "src/server.ts" }, { holdMs: 2500 }),
    tool("Write", { file_path: "src/auth/refresh.ts", content: REFRESH_FIX }, { apply: true, holdMs: 3000 }),
    tool("Edit", { file_path: "src/server.ts", old_string: 'import { routes } from "./routes";\n', new_string: 'import { routes } from "./routes";\nimport { refresh } from "./auth/refresh";\n' }, { apply: true, holdMs: 1500 }),
    tool("Edit", { file_path: "src/server.ts", old_string: "app.use(routes);\n", new_string: 'app.post("/refresh", refresh);\napp.use(routes);\n' }, { apply: true, holdMs: 1500 }),
    tool("Bash", { command: "pnpm test src/auth", description: "Run the auth tests" }, { result: "48 passed", holdMs: 4000 }),
    text("The refresh handler rotated the token but wrote the old one back into the cookie, so the next request was turned away. `src/auth/refresh.ts` now sets the cookie from the new session, and `src/server.ts` sends `/refresh` to it before the other routes.\n\nChecked:\n\n- The auth tests pass, 48 of 48.\n- A refresh keeps you signed in, and the old token stops working."),
  ] },
  { on: "Make a session last 12 hours", emit: [text("Done. `TOKEN_TTL` is 12 hours now, and refresh tokens still last 30 days.")] },
  { on: "Sum up this week", emit: [tool("Bash", { command: "pnpm stats --week", description: "Read this week's numbers" }, { result: "ok", holdMs: 1500 }), text("This week against last:\n\n| | This week | Last week |\n| --- | ---: | ---: |\n| Sign-ups | 1,284 | 1,102 |\n| Requests | 4.1M | 3.8M |\n| Errors | 0.21% | 0.34% |\n\nSign-ups are up 17%, and errors fell after the rate limit shipped.")] },
  { on: "Pick a look for the settings page", emit: [call("realm-ui__ui_ask", { questions: [
    { id: "look", prompt: "Which look should the settings page take?", header: "Design", kind: "choice", options: [
      { label: "Calm", description: "Hairlines and quiet ink", image: "design/calm.png" },
      { label: "Bold", description: "Big type, strong contrast", image: "design/bold.png" },
      { label: "Dense", description: "Everything on one screen", image: "design/dense.png" },
    ] },
    { id: "where", prompt: "Where should Appearance sit?", header: "Design", kind: "choice", options: [{ label: "First" }, { label: "After General" }] },
  ] })] },
  ...SPACES.flatMap((s) => s.sessions).filter((s) => s.ago && !s.makes).map(({ send }) => ({ on: send, emit: [text("Done.")] })),
]

/** The connections, answered by the stub servers in web.mjs. */
export async function finish({ api, staged, web, profileId }) {
  for (const [name, , space] of CONNECTIONS) {
    const { id } = await api.call("mcp.add", { name, transport: "http", url: web.urls.mcp(name), ...(space ? { spaceId: staged[space].id } : { profileId }) })
    await api.call("mcp.test", { id })
  }
}

/** The month's spend, a day at a time across the sessions; a team hired before it; and the Library last looked at 50 minutes ago. */
export function past(staged, now) {
  const today = new Date(now).getUTCDate()
  const days = Array.from({ length: today }, (_, i) => SPEND[(i + SPEND.length - (today % SPEND.length)) % SPEND.length])
  const share = MONTH.dollars / days.flat().reduce((sum, cost) => sum + cost, 0)
  const all = SPACES.flatMap((space) => space.sessions.map((s) => ({ id: staged[space.id].sessions[s.title].id, agent: s.agent })))
  const claude = all.filter((s) => !s.agent), [codex] = all.filter((s) => s.agent)
  const spent = {}
  const events = days.flatMap(([onClaude, onCodex], day) => [[claude[day % claude.length].id, onClaude], [codex.id, onCodex]].filter(([, cost]) => cost).map(([id, cost]) => {
    spent[id] = (spent[id] ?? 0) + cost * share
    // Claude says what each turn read and wrote, and Codex what the session has so far.
    const tokens = Math.round(((id === codex.id ? spent[id] : cost * share) / MONTH.dollars) * MONTH.tokens)
    const usage = { costUsd: spent[id], inputTokens: Math.round(tokens * 0.9), outputTokens: Math.round(tokens * 0.1), numTurns: 1 }
    return `INSERT INTO session_events (session_id, ts, type, payload_json) VALUES ('${id}', ${now - (days.length - 1 - day) * DAY - HOUR}, 'usage', '${JSON.stringify(usage)}');`
  }))
  const hired = now - 40 * DAY, team = SPACES.flatMap((space) => staged[space.id].team).map((id) => `'${id}'`).join()
  return [`UPDATE sessions SET created_at=${hired}, updated_at=${hired} WHERE id IN (${team}); UPDATE session_events SET ts=${hired} WHERE session_id IN (${team});`, `DELETE FROM session_events WHERE type='usage';`, ...events, `INSERT OR REPLACE INTO library_visits SELECT id, ${now - 50 * MINUTE} FROM profiles;`]
}
