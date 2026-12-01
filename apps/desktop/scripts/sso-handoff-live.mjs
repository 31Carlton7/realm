/**
 * Live check for a saved sign-in following its site's redirect to a sign-in provider (#778)
 * (run with: pnpm build && node apps/desktop/scripts/sso-handoff-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted fake engine calling Realm's real
 * browser tools (nothing billed) and the Touch ID stand-in. Three local servers stand in for a school
 * and two sign-in providers: the school's /login 302s to the stand-in provider, which the harness adds
 * to Realm's provider list (`REALM_LIVE_IDENTITY_PROVIDERS`); /login-off 302s to a page that is not on
 * the list. The session is in Full access, so every card that comes up is a sign-in one.
 *
 *   redirect  the school's /login sends the pane to the provider: a card naming both, filled on
 *             "Always allow"; a new session's fill there has no card;
 *   link      the school's page links to the provider and the agent clicks it: filled;
 *   direct    the agent navigates to the provider itself: refused, no card;
 *   off-list  the school redirects to a page that is not a known provider: refused, no card;
 *   own site  a fill on the school's own page: its card, as before.
 *
 * Ports: LIVE_SERVER_PORT / LIVE_CDP_PORT (8788 / 9223), LIVE_SITE_PORT (18821) and the two after it.
 */
import { connect } from "node:net";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9223);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8788);
const SITE_PORT = Number(process.env.LIVE_SITE_PORT ?? 18821);
const IDP_PORT = SITE_PORT + 1;
const OFF_PORT = SITE_PORT + 2;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-sso-handoff-"));
const OUT_DIR = process.env.LIVE_OUT ?? path.join(os.homedir(), "realm-scratch", "sso-handoff-out");
fs.mkdirSync(OUT_DIR, { recursive: true });
const home = path.join(scratch, "home");
const SITE = `http://127.0.0.1:${SITE_PORT}`;
const IDP = `http://127.0.0.1:${IDP_PORT}`;
const OFF = `http://127.0.0.1:${OFF_PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};
const portFree = (port) => new Promise((resolve) => {
  const s = connect({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.destroy(); resolve(false); });
  s.once("error", () => resolve(true));
});
async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(200);
  }
}
function socket(url, protocols, onEvent = () => {}) {
  const ws = new WebSocket(url, protocols);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
    else if (msg.event) onEvent(msg.event, msg.payload);
  });
  const send = (body) => new Promise((res) => {
    const i = ++id;
    pending.set(String(i), res);
    ws.send(JSON.stringify({ ...body, id: typeof body.method === "string" && protocols ? String(i) : i }));
  });
  return { ready, send, close: () => ws.close() };
}
const cdp = (wsUrl) => {
  const s = socket(wsUrl);
  return { ready: s.ready, close: s.close, send: (method, params) => s.send({ method, params }).then((m) => { if (m.error) throw new Error(m.error.message); return m.result; }) };
};
const rpc = (port, token, onEvent) => {
  const s = socket(`ws://127.0.0.1:${port}`, tokenProtocols(token), onEvent);
  return { ready: s.ready, close: s.close, call: (method, params) => s.send({ method, params }).then((m) => { if (!m.ok) throw new Error(`${method}: ${m.error?.message}`); return m.result; }) };
};
async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

/* ── the school and the two providers ───────────────────────────────────────────────────────── */

const page = (title, body) => `<!doctype html><html><head><title>${title}</title><style>
  body{font:15px -apple-system,system-ui;margin:48px;color:#1f2329} input{display:block;width:260px;height:36px;margin:6px 0 14px;font-size:16px}
</style></head><body>${body}</body></html>`;
const form = (title, heading) => page(title, `<h1>${heading}</h1><form onsubmit="return false"><label for="user">Email</label><input id="user" name="username" autocomplete="username">
  <label for="pw">Password</label><input id="pw" type="password" name="password" autocomplete="current-password"><button>Sign in</button></form>`);
function serve(port, routes) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const route = routes[new URL(req.url ?? "/", "http://x").pathname];
      if (typeof route === "object" && route?.redirect) { res.writeHead(302, { location: route.redirect }); res.end(); return; }
      res.writeHead(route ? 200 : 404, { "content-type": "text/html" });
      res.end(route ?? "not found");
    });
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

/* ── the scripted agent: each message names a Realm tool and ends with its arguments ─────────── */

const TOOLS = { Open: "browser_open", Go: "browser_navigate", Snap: "browser_snapshot", Act: "browser_act", Fill: "browser_fill_credential", Creds: "browser_credentials", Show: "pane_show" };
const SCRIPT = Object.entries(TOOLS).map(([on, tool]) => ({
  on: `${on} {`,
  emit: [{ kind: "call", tool: tool === "pane_show" ? "realm-workspace__pane_show" : `realm-browser__${tool}`, input: {}, argsFromMessage: true }, { kind: "text", text: "Done." }],
}));

const WRAPPER = [
  'import { app } from "electron";',
  'app.on("browser-window-created", (_e, w) => setTimeout(() => { if (!w.isDestroyed()) w.setBounds({ x: 80, y: 60, width: 1440, height: 900 }); }, 300));',
  'app.commandLine.appendSwitch("use-mock-keychain");',
  'app.setPath("userData", process.env.LIVE_USER_DATA);',
  "await import(process.env.LIVE_MAIN);",
].join("\n");

let electron = null, api = null;
const servers = [];
const appOutput = [];
const log = [];
const step = (what) => console.log(`… ${what}`);

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT, SITE_PORT, IDP_PORT, OFF_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  const mainEntry = path.join(repoRoot, "apps/desktop/out/main/index.js");
  if (!fs.existsSync(mainEntry)) throw new Error("apps/desktop/out is missing — run `pnpm build` first");
  servers.push(await serve(SITE_PORT, {
    "/login": { redirect: `${IDP}/sso/login?sp=school` },
    "/login-off": { redirect: `${OFF}/sso/login?sp=school` },
    "/start": page("School", `<h1>School portal</h1><a href="${IDP}/sso/login?sp=school">Sign in with SSO</a>`),
    "/signin": form("School sign-in", "School sign-in"),
  }));
  servers.push(await serve(IDP_PORT, { "/sso/login": form("Stand-in provider", "Stand-in sign-in provider") }));
  servers.push(await serve(OFF_PORT, { "/sso/login": form("Unlisted IdP", "A sign-in page Realm does not know") }));
  fs.mkdirSync(home, { recursive: true });
  const scriptFile = path.join(scratch, "script.json");
  fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, WRAPPER);
  electron = spawnLiveElectron([wrapper, ...UNTHROTTLED], {
    env: {
      ...process.env, REALM_HOME: home, REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"), REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_SCRIPT: scriptFile,
      REALM_LIVE_SCRATCH: "1", REALM_LIVE_PRESENCE_LOG: path.join(scratch, "presence.log"), REALM_LIVE_IDENTITY_PROVIDERS: IDP,
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: mainEntry,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", (d) => appOutput.push(String(d))); electron.stdout.on("data", (d) => appOutput.push(String(d)));

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const renderer = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 60_000, "renderer target");
  const c = cdp(renderer.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await until(() => evalIn(c, `!!document.querySelector('.onboarding input:not([type=radio])')`), 30_000, "onboarding");
  await evalIn(c, `(() => { const input = document.querySelector('.onboarding input:not([type=radio])');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "SSO");
    input.dispatchEvent(new Event("input", { bubbles: true })); input.closest("form").requestSubmit(); return true; })()`);
  await until(() => evalIn(c, `!!document.querySelector('.composer')`), 30_000, "composer");
  step("space made");

  /* Cards: recorded, pictured while up, then answered with what the test case says. */
  const cards = [];
  let sessionId = null;
  let answer = "deny";
  let shot = null;
  api = rpc(SERVER_PORT, await daemonToken(home), (event, payload) => {
    if (event !== "session.event" || payload.sessionId !== sessionId || payload.event?.type !== "permission_request") return;
    const card = payload.event.payload;
    cards.push({ tool: card.toolName, title: card.title });
    void (async () => {
      if (shot) {
        const name = shot;
        shot = null;
        await sleep(900);
        const picture = await Promise.race([c.send("Page.captureScreenshot", { format: "png" }), sleep(15_000).then(() => null)]);
        if (picture) { fs.writeFileSync(path.join(OUT_DIR, name), Buffer.from(picture.data, "base64")); console.log(`FRAME ${path.join(OUT_DIR, name)}`); }
      }
      await api.call("sessions.respondPermission", { id: sessionId, requestId: card.requestId, decision: answer }).catch(() => {});
    })();
  });
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const P = JSON.stringify(space.profileId);
  const ipc = (expr) => evalIn(c, `(async () => { const v = window.realm.credentials; ${expr} })()`);
  await ipc(`await v.add(${P}, { origin: ${JSON.stringify(SITE)}, username: "ada", label: "School", value: "fixture-" + crypto.randomUUID() }); return true;`);
  const schoolId = (await ipc(`return (await v.list(${P})).map((r) => ({ id: r.id, origin: r.origin }));`)).find((r) => r.origin === SITE)?.id;
  check("a sign-in is saved for the school's site", !!schoolId, schoolId);

  const newSession = async (title) => {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title, permissionMode: "bypassPermissions" });
    sessionId = session.id;
    const row = `[...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(title)}))`;
    await until(() => evalIn(c, `!!${row}`), 20_000, "session row");
    await evalIn(c, `${row}.click(), true`);
    await sleep(800);
  };
  const events = () => api.call("sessions.events", { id: sessionId, afterSeq: 0, limit: 5000 });
  const agent = async (verb, args) => {
    const before = cards.length;
    const seen = (await events()).length;
    await api.call("sessions.send", { id: sessionId, text: `${verb} ${JSON.stringify(args)}`, attachments: [], mentions: [] });
    const result = await until(async () => (await events()).slice(seen).find((e) => e.event.type === "tool_result")?.event.payload, 150_000, `${verb} result`);
    await until(async () => (await events()).slice(seen).some((e) => e.event.type === "status" && e.event.payload.status === "idle"), 30_000, `${verb} settles`);
    const r = { verb, args, text: result.content, isError: result.isError, cards: cards.slice(before) };
    log.push(r);
    return r;
  };

  await newSession("SSO fill live check");
  const opened = await agent("Open", { url: `${SITE}/signin` });
  const browserId = /pane (\S+) at/.exec(opened.text)?.[1];
  check("the agent opens a pane on the school's sign-in page", !!browserId, opened.text);
  await agent("Show", { browserId });
  const paneOn = async (origin) => {
    const target = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith(origin)), 20_000, `pane on ${origin}`);
    const pane = cdp(target.webSocketDebuggerUrl);
    await pane.ready;
    return pane;
  };
  const go = async (url, landsOn) => {
    await agent("Go", { browserId, url });
    const pane = await paneOn(landsOn);
    await until(() => evalIn(pane, "document.readyState === 'complete' && !!document.querySelector('#pw')").catch(() => false), 15_000, `page ${url}`);
    return pane;
  };
  const pwRef = async () => Number(/\[ref=(\d+)\] textbox "Password"/.exec((await agent("Snap", { browserId })).text)?.[1]);
  const filled = (pane) => evalIn(pane, "document.querySelector('#pw').value.length > 0");
  const capturePane = async (pane, name) => {
    const picture = await pane.send("Page.captureScreenshot", { format: "png" }).catch(() => null);
    if (picture) { fs.writeFileSync(path.join(OUT_DIR, name), Buffer.from(picture.data, "base64")); console.log(`FRAME ${path.join(OUT_DIR, name)}`); }
  };
  const tools = (list) => list.map((k) => k.tool);

  /* ── own site: unchanged ────────────────────────────────────────────────────────────────────── */
  step("own site");
  let pane = await paneOn(SITE);
  answer = "allow";
  const own = await agent("Fill", { browserId, ref: await pwRef(), credentialId: schoolId });
  check("own site: its card, the one it always had, and filled on Allow", JSON.stringify(tools(own.cards)) === JSON.stringify(["browser_fill_credential"]) && own.cards[0].title.startsWith(`Fill the saved sign-in for ${SITE}`) && !own.isError && await filled(pane), { cards: own.cards, text: own.text });
  pane.close();

  /* ── direct: the agent goes to the provider itself ──────────────────────────────────────────── */
  step("direct navigation to the provider");
  answer = "allow";
  pane = await go(`${IDP}/sso/login`, IDP);
  const direct = await agent("Fill", { browserId, ref: await pwRef(), credentialId: schoolId });
  check("direct: refused, with no card", direct.isError && direct.cards.length === 0 && direct.text.includes("nothing was asked or filled") && !(await filled(pane)), { cards: direct.cards, text: direct.text });
  check("direct: the agent is offered saving or generating a sign-in for that site", direct.text.includes("Settings ▸ Passwords") && direct.text.includes("browser_fill_credential with `generate`"), direct.text);
  await capturePane(pane, "direct-refused-pane.png");
  pane.close();

  /* ── off-list: the school redirects to a page that is not a known provider ───────────────────── */
  step("redirect to a provider not on the list");
  pane = await go(`${SITE}/login-off`, OFF);
  const offList = await agent("Fill", { browserId, ref: await pwRef(), credentialId: schoolId });
  check("off-list: refused, with no card", offList.isError && offList.cards.length === 0 && offList.text.includes("nothing was asked or filled") && !(await filled(pane)), { cards: offList.cards, text: offList.text });
  pane.close();

  /* ── redirect: the school's /login 302s to the stand-in provider ────────────────────────────── */
  step("the school's redirect to the provider");
  pane = await go(`${SITE}/login`, IDP);
  const listed = await agent("Creds", { browserId });
  check("the provider's page lists the school's sign-in, saying who sent the pane", listed.text.includes(schoolId) && listed.text.includes(`127.0.0.1:${SITE_PORT} sent this pane here to sign in`), listed.text);
  answer = "allow_always";
  shot = "handoff-card.png";
  const handoff = await agent("Fill", { browserId, ref: await pwRef(), credentialId: schoolId });
  const expectedTitle = `Use your 127.0.0.1:${SITE_PORT} sign-in (ada) on 127.0.0.1:${IDP_PORT}? 127.0.0.1:${SITE_PORT} sent you there.`;
  check("redirect: one card naming both sites", handoff.cards.length === 1 && handoff.cards[0].title === expectedTitle, handoff.cards);
  check("redirect: filled on the provider's page after Always allow", !handoff.isError && await filled(pane), handoff.text);
  await capturePane(pane, "redirect-filled-pane.png");
  pane.close();

  /* ── the next fill for the pair, in a new session: no card ──────────────────────────────────── */
  step("the next fill for the pair");
  await newSession("SSO fill again");
  const reopened = await agent("Open", { url: `${SITE}/login` });
  const second = /pane (\S+) at/.exec(reopened.text)?.[1];
  await agent("Show", { browserId: second });
  pane = await paneOn(IDP);
  await until(() => evalIn(pane, "document.readyState === 'complete' && !!document.querySelector('#pw')").catch(() => false), 15_000, "provider page again");
  answer = "deny";
  const snap = await agent("Snap", { browserId: second });
  const again = await agent("Fill", { browserId: second, ref: Number(/\[ref=(\d+)\] textbox "Password"/.exec(snap.text)?.[1]), credentialId: schoolId });
  check("Always allow: the next fill for the pair runs with no card", again.cards.length === 0 && !again.isError && await filled(pane), { cards: again.cards, text: again.text });
  pane.close();

  /* ── link: the school's page links to the provider and the agent clicks it ──────────────────── */
  step("a link on the school's page");
  await agent("Go", { browserId: second, url: `${SITE}/start` });
  pane = await paneOn(`${SITE}/start`);
  await until(() => evalIn(pane, "document.readyState === 'complete'").catch(() => false), 15_000, "school portal");
  pane.close();
  const linkRef = Number(/\[ref=(\d+)\] link "Sign in with SSO"/.exec((await agent("Snap", { browserId: second })).text)?.[1]);
  await agent("Act", { browserId: second, action: { kind: "click", ref: linkRef } });
  pane = await paneOn(IDP);
  await until(() => evalIn(pane, "document.readyState === 'complete' && !!document.querySelector('#pw')").catch(() => false), 15_000, "provider by link");
  const linkSnap = await agent("Snap", { browserId: second });
  const viaLink = await agent("Fill", { browserId: second, ref: Number(/\[ref=(\d+)\] textbox "Password"/.exec(linkSnap.text)?.[1]), credentialId: schoolId });
  check("link: a page-started navigation from the school counts, and fills", !viaLink.isError && await filled(pane), { cards: viaLink.cards, text: viaLink.text });
  pane.close();

  fs.writeFileSync(path.join(OUT_DIR, "calls.json"), JSON.stringify(log, null, 2));
  console.log(`LOG ${path.join(OUT_DIR, "calls.json")}`);
  c.close();
}

async function teardown() {
  if (process.exitCode) console.log(`APP OUTPUT (tail) ${appOutput.join("").slice(-3000)}`);
  try { await api?.call("daemon.stop", {}); } catch { /* going anyway */ }
  api?.close();
  electron?.kill("SIGKILL");
  await sleep(500);
  await stopDaemons(home);
  for (const server of servers) await new Promise((r) => server.close(() => r()));
  fs.rmSync(scratch, { recursive: true, force: true });
}
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
