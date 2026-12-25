/**
 * Opt-in proof against the REAL engines: one Claude turn and one Codex turn, each sent from the
 * prompter with two skills picked through the `/` list (the first at the start, the second
 * mid-sentence). It costs two short model turns on the signed-in CLIs, so it is not part of any gate.
 *
 *   pnpm build && env -u ANTHROPIC_API_KEY node apps/desktop/scripts/slash-real-turns-live.mjs
 *
 * The built app boots quietly on a scratch REALM_HOME. HOME stays the owner's, because that is where
 * `claude` and `codex` keep their sign-ins; Realm's own skills are switched off and the two probe
 * skills are made up for the run, each ordering a token of its own that the prompt never mentions.
 * A turn counts only if the reply carries BOTH tokens. Beside each reply the run keeps what the
 * engine itself recorded as received (Claude's and Codex's own session logs, matched by this run's
 * nonce), a screenshot of the transcript, and the run's JSON, in LIVE_OUT.
 *
 * No retries and no loops: a turn that fails is reported, not run again. A permission the agent asks
 * for is answered Allow only for reading a probe skill's SKILL.md; anything else is denied.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

if (process.env.ANTHROPIC_API_KEY) {
  console.error("Run this with `env -u ANTHROPIC_API_KEY`: the Claude turn goes on the signed-in account, never an API key.");
  process.exit(2);
}
const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-slash-real-turns");
fs.mkdirSync(OUT, { recursive: true });
const log = (name, value) => fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(value, null, 2));
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};
const nonce = Math.random().toString(36).slice(2, 8).toUpperCase();
const PROBES = [
  { id: "probe-north", token: `NORTHSTAR${nonce}`, what: "Names the north probe" },
  { id: "probe-south", token: `SOUTHPOLE${nonce}`, what: "Names the south probe" },
];
const PROMPT = "say which skills you were given, in one line";
const started = Date.now();

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
  });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** A plain read of one probe's SKILL.md: Claude's Read tool, or a bare `cat`/`head`/`sed -n` of it. */
const PROBE_FILE = /\/probe-(north|south)\/SKILL\.md$/;
function readsProbe(tool, input) {
  if (tool === "Read") return typeof input?.file_path === "string" && PROBE_FILE.test(input.file_path);
  const cmd = Array.isArray(input?.command) ? input.command.join(" ") : input?.command;
  return typeof cmd === "string" && !/[;&|<>`$]/.test(cmd) && /^(cat|head|sed -n \S+) \S+$/.test(cmd.trim()) && PROBE_FILE.test(cmd.trim());
}

/** Every `.jsonl` under `dir` written since the run began whose text holds this run's nonce. */
function engineLogs(dir) {
  const out = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".jsonl") && fs.statSync(p).mtimeMs >= started) {
        const text = fs.readFileSync(p, "utf8");
        if (text.includes(nonce)) out.push({ path: p, text });
      }
    }
  };
  walk(dir);
  return out;
}

const noBundled = fs.mkdtempSync(path.join(os.tmpdir(), "realm-real-turns-nobundled-"));
const app = await launchLiveApp({ name: "slash-real-turns", env: { REALM_BUNDLED_SKILLS: noBundled } });
const page = app.page;
const results = {};
try {
  await until(() => page.eval(`!!document.querySelector('.onboarding') || !!document.querySelector('.composer')`), 90_000, "onboarding or a composer");
  if (await page.eval(`!!document.querySelector('.onboarding')`)) await setupLiveSpace(page, "Atlas");
  await until(() => page.eval(`!!document.querySelector('.composer')`), 60_000, "a composer");
  await page.eval(`globalThis.__live = {
    store() {
      if (globalThis.__liveStore) return globalThis.__liveStore;
      const el = document.querySelector('.panehost') ?? document.querySelector('#root > *'); if (!el) return null;
      const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      for (let f = key ? el[key] : null; f; f = f.return) { const v = f.memoizedProps?.value;
        if (v && typeof v.getState === 'function' && typeof v.subscribe === 'function') { const st = v.getState(); if (st && 'activeProfileId' in st && 'view' in st) { globalThis.__liveStore = v; return v; } } }
      return null;
    },
    st() { return __live.store().getState(); },
    input() { return [...document.querySelectorAll('.composer-input')].find((e) => e.getClientRects().length > 0) ?? null; },
  }; true`);
  // The first-run session's Ready draft goes to the real Claude: never sent, and its shell let go.
  await page.eval(`(() => { __live.store().setState({ onboardingSessionId: null }); return true; })()`);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  for (const p of PROBES) {
    fs.mkdirSync(path.join(app.home, "skills", p.id), { recursive: true });
    fs.writeFileSync(path.join(app.home, "skills", p.id, "SKILL.md"), [
      "---", `name: ${p.id}`, `description: ${p.what}. A Realm wire probe; use it only when it is invoked by name.`, "---", "",
      `When this skill is in use, your reply must contain the token ${p.token} exactly once, next to the skill's name.`, "",
    ].join("\n"));
  }
  const listed = await api.call("skills.list", { spaceId: space.id });
  check("both probe skills are on in the space", PROBES.every((p) => listed.skills.some((s) => s.id === p.id && s.enabled)), listed.skills.filter((s) => s.id.startsWith("probe-")).map((s) => s.id));

  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
  const type = (value) => page.eval(`(() => { const el = __live.input(); if (!el) return false;
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.setSelectionRange(${value.length}, ${value.length});
    el.dispatchEvent(new Event("select", { bubbles: true }));
    return true; })()`);
  const enter = async () => {
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  };
  const draft = () => page.eval(`__live.input().value`);
  const lit = () => page.eval(`__live.input().getAttribute('aria-activedescendant')`);
  const eventsOf = async (id) => (await api.call("sessions.events", { id })).map((e) => ({ seq: e.seq, type: e.type ?? e.event?.type, payload: e.payload ?? e.event?.payload }));

  for (const agentKind of ["claude", "codex"]) {
    const r = (results[agentKind] = {});
    try {
      const made = await api.call("sessions.create", { spaceId: space.id, agentKind, title: `Two skills on ${agentKind}` });
      const sid = made.session.id;
      await page.eval(`(async () => { const s = __live.st(); await s.refreshItems(${JSON.stringify(space.id)}); await s.refreshSessions(${JSON.stringify(space.id)}); await s.openItem(${JSON.stringify(made.itemId)}); return true; })()`);
      await until(() => page.eval(`!!__live.input() && __live.st().sessions[${JSON.stringify(sid)}] !== undefined`), 20_000, "the session's prompter");
      await sleep(800);
      // The first skill from a `/` at the start, the second from a `/` mid-sentence.
      await type("/probe-n");
      await until(async () => (await lit()) === "slash-skill-probe-north", 10_000, "probe-north lit");
      await enter();
      await type(`@probe-north ${PROMPT}, and also /probe-s`);
      await until(async () => (await lit()) === "slash-skill-probe-south", 10_000, "probe-south lit mid-sentence");
      await enter();
      r.message = await draft();
      check(`${agentKind}: both skills picked through the / list`, r.message === `@probe-north ${PROMPT}, and also @probe-south `, r.message);
      await enter();
      await until(async () => (await draft()) === "", 5_000, "the message sent");
      const answered = new Set();
      const end = await until(async () => {
        const evs = await eventsOf(sid);
        for (const e of evs) {
          if (e.type !== "permission_request" || answered.has(e.payload.requestId)) continue;
          if (evs.some((x) => x.type === "permission_response" && x.payload.requestId === e.payload.requestId)) { answered.add(e.payload.requestId); continue; }
          // Reading a probe's own SKILL.md is the one thing allowed; anything else is denied.
          const decision = readsProbe(e.payload.toolName, e.payload.input) ? "allow" : "deny";
          answered.add(e.payload.requestId);
          (r.permissions ??= []).push({ tool: e.payload.toolName, input: e.payload.input, decision });
          await api.call("sessions.respondPermission", { id: sid, requestId: e.payload.requestId, decision });
        }
        // Only what follows this turn's own message counts: Codex reports idle when its thread starts.
        const sent = evs.find((e) => e.type === "user_message")?.seq;
        if (sent === undefined) return null;
        const after = evs.filter((e) => e.seq > sent);
        const done = after.find((e) => e.type === "usage" || (e.type === "status" && ["idle", "error", "ended"].includes(e.payload.status) && after.some((x) => x.type === "assistant_text" && x.seq < e.seq)));
        const failed = after.find((e) => e.type === "error");
        return done || failed ? evs : null;
      }, 300_000, `the ${agentKind} turn`);
      r.reply = end.filter((e) => e.type === "assistant_text").map((e) => e.payload.text).join("\n");
      r.tools = end.filter((e) => e.type === "tool_call").map((e) => ({ name: e.payload.name, input: e.payload.input }));
      r.errors = end.filter((e) => e.type === "error").map((e) => e.payload);
      r.userMessage = end.find((e) => e.type === "user_message")?.payload;
      check(`${agentKind}: the reply carries both skills' tokens`, PROBES.every((p) => r.reply.includes(p.token)), r.reply);
      await sleep(1200);
      const { data } = await page.send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(OUT, `${agentKind}-turn.png`), Buffer.from(data, "base64"));
      // What the engine itself recorded as received: its own session log, found by this run's nonce
      // (the SKILL.md tokens and paths carry it), copied whole into LIVE_OUT.
      const logs = engineLogs(agentKind === "claude" ? path.join(os.homedir(), ".claude", "projects") : path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "sessions"));
      r.engineLogs = logs.map((l, n) => {
        const file = `${agentKind}-engine-log-${n + 1}.jsonl`;
        fs.writeFileSync(path.join(OUT, file), l.text);
        return { source: l.path, copy: file };
      });
      check(`${agentKind}: the engine's own session log names both skills`, logs.some((l) => PROBES.every((p) => l.text.includes(p.id))), r.engineLogs);
    } catch (e) {
      r.failure = e instanceof Error ? e.message : String(e);
      check(`${agentKind}: the turn ran`, false, r.failure);
    }
    log("results", { nonce, prompt: PROMPT, probes: PROBES, results });
  }
  api.close();
} finally {
  await app.stop();
  fs.rmSync(noBundled, { recursive: true, force: true });
}
