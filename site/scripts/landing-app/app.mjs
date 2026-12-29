/** The built app on a scratch home, hidden and driven over DevTools, with the landing page's spaces staged in it. */
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

// The app shows a path under /Users/<anyone>/ as ~/…: STAGE_REALM_HOME=/Users/Shared/Realm, empty, makes its own read ~/Realm/….
const realmHome = (scratch) => process.env.STAGE_REALM_HOME || path.join(scratch, "home")

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
export async function until(read, ms, what) {
  const start = Date.now()
  for (;;) {
    const value = await read().catch(() => null)
    if (value) return value
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`)
    await sleep(150)
  }
}

export function rpcClient(port, token) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, [`realm.${token}`])
  const waiting = new Map()
  let id = 0
  socket.addEventListener("message", ({ data }) => {
    const reply = JSON.parse(data)
    waiting.get(reply.id)?.(reply)
    waiting.delete(reply.id)
  })
  return {
    ready: new Promise((open, fail) => {
      socket.addEventListener("open", open)
      socket.addEventListener("error", fail)
    }),
    call: (method, params = {}) =>
      new Promise((done, fail) => {
        const me = String(++id)
        waiting.set(me, (reply) => (reply.ok ? done(reply.result) : fail(new Error(`${method}: ${reply.error?.message}`))))
        socket.send(JSON.stringify({ id: me, method, params }))
      }),
    close: () => socket.close(),
  }
}

/**
 * Start `build`'s app in quiet mode, on a home of its own under `scratch`. The environment is an allowlist: the
 * scripted agent stands in for Claude and Codex, and no other agent, account or file of this Mac's is in reach.
 * The second start on a home already staged gives the script the panes it made (`panes`), for the agent to drive.
 * `firstRun` leaves the app on its first-run page.
 */
export async function boot({ cast, build, scratch, web, panes, serveSim, firstRun }) {
  const { launchLiveApp } = await import(pathToFileURL(path.join(build, "apps/desktop/scripts/lib/live-app.mjs")).href)
  const { setupLiveSpace } = await import(pathToFileURL(path.join(build, "apps/desktop/scripts/lib/onboarding.mjs")).href)
  const user = path.join(scratch, "user"), bin = path.join(scratch, "bin")
  for (const dir of [".claude", ".codex", "Library", "meetings"]) fs.mkdirSync(path.join(user, dir), { recursive: true })
  fs.mkdirSync(bin, { recursive: true })
  // `id -F` is where the app reads the person's first name from.
  fs.writeFileSync(path.join(bin, "id"), '#!/bin/sh\n[ "$1" = -F ] && { echo "Sam Rivera"; exit; }\nexec /usr/bin/id "$@"\n', { mode: 0o755 })
  // The app takes its path from a login shell, which puts the system's folders first.
  fs.writeFileSync(path.join(user, ".bash_profile"), `export PATH="${bin}:$PATH"\n`)
  // The simulator's stream is an npm tool the app runs with npx; its shims need a node on the path.
  if (!fs.existsSync(path.join(bin, "node"))) fs.symlinkSync(process.execPath, path.join(bin, "node"))
  const scriptFile = path.join(scratch, "script.json")
  fs.writeFileSync(scriptFile, JSON.stringify(cast.script({ web: web.urls, panes, home: realmHome(scratch) })))
  for (const key of Object.keys(process.env)) if (/^(REALM_|CLAUDE|ANTHROPIC|OPENAI|CODEX)/.test(key)) delete process.env[key]
  return launchLiveApp({
    name: "landing",
    inspect: true,
    timeoutMs: 60_000,
    args: [`--host-resolver-rules=${web.rules}`, "--force-color-profile=srgb", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
    env: {
      HOME: user, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, SHELL: "/bin/bash",
      CLAUDE_CONFIG_DIR: path.join(user, ".claude"), CODEX_HOME: path.join(user, ".codex"), REALM_USER_HOME: user,
      REALM_PLYNN_MEETINGS_DIR: path.join(user, "meetings"), REALM_MEMORY_FALLBACK_DIR: path.join(user, "memory"),
      REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1",
      REALM_MACHINE_NAME: "Sam’s M4 MacBook Pro", REALM_NO_LAYA_AUTO_INSTALL: "1",
      REALM_HOME: realmHome(scratch), ...(serveSim ? { REALM_SERVE_SIM_BIN: serveSim } : {}),
    },
  }).then(async (app) => {
    if (panes) {
      const news = `[...document.querySelectorAll("button")].find((b) => b.textContent === "Continue")`
      await until(() => app.page.eval(`${news} ? (${news}.click(), true) : false`), 30_000, "What’s new")
      return app
    }
    await until(() => app.page.eval(`!!document.querySelector('.onboarding')`), 60_000, "first run")
    if (firstRun) return app
    await setupLiveSpace(app.page, cast.SPACES[0].name)
    return app
  })
}

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Sam", "-c", "user.email=sam@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" })

/** The spaces, their teammates and files, and every session's first turn, through the calls the app itself makes. */
export async function stage(api, { cast, icons, files, web, log = () => {} }) {
  for (const [key, value] of [["ui.theme", "light"], ["sessions.defaultPermissionMode", "default"], ["notifications.sound", false], ["notifications.approvalPopups", false], ["ui.sidebarWidth", 236]]) await api.call("settings.set", { key, value })
  await api.call("agents.probe", { force: false })
  const [first] = await api.call("spaces.list")
  const [stray] = await api.call("sessions.listAllFull")
  const staged = {}
  for (const [i, space] of cast.SPACES.entries()) {
    const icon = `asset:${(await api.call("iconAssets.upload", { profileId: first.profileId, path: icons[space.picture] })).id}`
    const made = i ? await api.call("spaces.create", { profileId: first.profileId, name: space.name, icon, color: space.color }) : await api.call("spaces.update", { id: first.id, name: space.name, icon, color: space.color })
    const folder = made.folderPath
    for (const [name, inside] of Object.entries({ ...space.files, ...files[space.id] })) {
      fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true })
      fs.writeFileSync(path.join(folder, name), inside)
    }
    if (space.repo) {
      git(folder, "init", "-q", "-b", "main")
      git(folder, "add", "-A")
      git(folder, "commit", "-qm", "Start the API")
    }
    const team = []
    for (const { work, ...mate } of space.team) team.push(await api.call("teammates.create", { spaceId: made.id, agentKind: "claude", model: "claude-opus-5-6", ...mate }))
    staged[space.id] = { id: made.id, folder, sessions: {}, team: team.map((made) => made.homeSessionId) }
    for (const s of [...space.sessions].reverse()) {
      const { session, itemId } = await api.call("sessions.create", { spaceId: made.id, agentKind: s.agent ?? "claude", model: s.model ?? "claude-opus-5-6", effort: "high", permissionMode: "default", title: s.title })
      staged[space.id].sessions[s.title] = { id: session.id, itemId, environmentId: session.environmentId }
    }
    log(`  ${space.name}`)
  }
  if (stray) await api.call("sessions.delete", { id: stray.id })
  const status = async (id) => (await api.call("sessions.get", { id })).status
  const spoken = async (id) => (await api.call("sessions.events", { id })).filter(({ event }) => event.type === "assistant_text").length
  const say = async (id, text, attachments = []) => {
    const before = await spoken(id)
    await api.call("sessions.send", { id, text, attachments })
    await until(async () => (await status(id)) === "idle" && (await spoken(id)) > before, 100_000, text)
  }
  // A session that is working or asking in its picture is sent its message when its window is up. The rest answer now.
  await Promise.all(cast.SPACES.flatMap((space) => {
    const { folder, sessions, team } = staged[space.id]
    return [
      ...space.sessions.filter((s) => s.ago || s.early).map((s) => say(sessions[s.title].id, s.send, s.gives ? [{ path: path.join(folder, s.gives), mime: "application/pdf" }] : [])),
      ...space.team.map(async (mate, i) => { for (const { send } of mate.work ?? []) await say(team[i], send) }),
    ]
  }))
  return { spaces: staged, panes: (await cast.finish?.({ api, staged, web, profileId: first.profileId })) ?? {} }
}

/** How many hours from UTC it is mid-morning now: the zone the app's window tells the time in. */
export const zone = () => ((9 - new Date().getUTCHours() + 36) % 24) - 12

/** The time a clock in that zone read `hour:minute` yesterday. */
const yesterday = ([hour, minute]) => {
  const DAY = 86_400_000, ahead = zone() * 3_600_000
  return Math.floor((Date.now() + ahead) / DAY) * DAY - DAY - ahead + (hour * 60 + minute) * 60_000
}

/** Put each quiet session's and teammate's last word as long ago as its row says, and each file's time with it. */
export function age(home, staged, cast) {
  const now = Date.now(), quote = (text) => `'${text.replaceAll("'", "''")}'`
  const when = ({ ago, at }) => (at ? yesterday(at) : now - ago)
  const rows = cast.SPACES.flatMap((space) => [
    ...space.sessions.filter((s) => s.ago).map((s) => [staged[space.id].sessions[s.title].id, when(s)]),
    ...staged[space.id].team.map((id, i) => [id, now - [4, 22, 48, 130][i] * 60_000]),
  ])
  const files = cast.SPACES.flatMap((space) => [...space.sessions, ...space.team.flatMap((mate) => mate.work ?? [])]).filter((s) => s.makes ?? s.gives)
  const sql = [
    ...rows.map(([id, at]) => `UPDATE sessions SET activity_at=${at}, updated_at=${at}, created_at=${at - 60_000} WHERE id='${id}'; UPDATE items SET updated_at=${at}, created_at=${at - 60_000} WHERE ref_id='${id}';`),
    ...files.map((file) => `UPDATE artifacts SET ts=${when(file)} WHERE name=${quote(path.basename(file.makes ?? file.gives))};`),
    ...(cast.past?.(staged, now) ?? []),
  ].join("\n")
  execFileSync("sqlite3", ["-cmd", ".timeout 10000", path.join(home, "realm.db"), sql], { stdio: "pipe" })
}

/** Stage the home with one start of the app, then start it again with everything in place. `stop` ends it for good. */
export async function start({ cast, build, scratch, web, icons, files, log, serveSim }) {
  const connect = async (app) => {
    const token = await until(async () => fs.readFileSync(path.join(realmHome(scratch), "live-app-token"), "utf8").trim(), 20_000, "the app's token")
    const api = rpcClient(app.ports.server, token)
    await api.ready
    const { userName } = await api.call("system.info")
    if (userName !== "Sam") throw new Error("the app greets the owner of this Mac by name")
    return api
  }
  let app = await boot({ cast, build, scratch, web })
  try {
    let api = await connect(app)
    const { spaces, panes } = await stage(api, { cast, icons, files, web, log })
    api.close()
    await app.stop()
    age(realmHome(scratch), spaces, cast)
    app = await boot({ cast, build, scratch, web, panes, serveSim })
    api = await connect(app)
    return { app, api, spaces, panes }
  } catch (failure) {
    await app.stop()
    throw failure
  }
}
