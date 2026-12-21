#!/usr/bin/env node
/**
 * How long a mid-session model switch takes, on the BUILT app with the real Claude and Codex CLIs.
 *
 *   pnpm build
 *   node apps/desktop/scripts/model-switch-live.mjs [--out file.json] [--cases a,b]
 *
 * Each case runs on its own session in a scratch home. A first turn gives it a conversation (the
 * cross-agent cases carry ~40k characters, so the hand-off note has a real transcript to read), then
 * the switch is timed through the same RPC the picker calls, and the next message is sent the moment
 * the switch answers:
 *
 *   pick       the switch's RPC round trip — how long the picker shows "Switching…"
 *   next turn  that message sent → the new model's first words
 *   applied    the model the engine reports (`init`) once the next turn has run
 *
 * It spends real turns on the signed-in CLIs (small ones) and, for a cross-agent switch, the hand-off
 * note's model call. It never reads or writes the owner's Realm home.
 */
import fs from "node:fs";
import { launchLiveApp, until, sleep } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const OUT = arg("--out");
const ONLY = arg("--cases")?.split(",");

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  const call = (method, params) => new Promise((res, rej) => {
    const i = String(++id);
    pending.set(i, (msg) => { pending.delete(i); msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`)); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  return { ready, call, close: () => ws.close() };
}

const app = await launchLiveApp({ name: "model-switch", fakeAgent: false, timeoutMs: 60_000 });
const results = [];
try {
  await setupLiveSpace(app.page, "Switch");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const spaces = await until(async () => { const s = await api.call("spaces.list", {}); return s.length ? s : null; }, 20_000, "a space");
  const spaceId = spaces[0].id;
  const probes = await api.call("agents.probe", { force: true });
  const modelsOf = (kind) => (probes.find((p) => p.kind === kind)?.models ?? []).map((m) => m.id);
  const claudeModels = ["claude-haiku-5-5", "claude-sonnet-5-5"];
  const codexModels = modelsOf("codex").slice(0, 2);
  if (codexModels.length < 2) throw new Error(`codex lists ${codexModels.length} models; this needs two`);
  console.log(`codex models: ${codexModels.join(", ")}`);

  const events = async (id, after = 0) => (await api.call("sessions.events", { id, afterSeq: after, limit: 5000 })).map((e) => ({ seq: e.seq, ...e.event }));
  const lastSeq = async (id) => (await events(id)).at(-1)?.seq ?? 0;
  const status = async (id) => (await api.call("sessions.get", { id })).status;
  /** Send and time it to the first words of the reply. */
  async function turn(id, text) {
    const after = await lastSeq(id);
    const t0 = performance.now();
    void api.call("sessions.send", { id, text, attachments: [], mentions: [] }).catch((e) => console.error(e.message));
    await until(async () => (await events(id, after)).some((e) => e.type === "assistant_text" || e.type === "error"), 600_000, "the reply");
    const ms = performance.now() - t0;
    const err = (await events(id, after)).find((e) => e.type === "error");
    if (err) throw new Error(`turn failed: ${err.payload.message}`);
    return { ms, after };
  }
  const settle = async (id, after) => until(async () => (await status(id)) === "idle" && (await events(id, after)).some((e) => e.type === "usage"), 600_000, "the turn to settle");
  const ranOn = async (id, after) => (await events(id, after)).filter((e) => e.type === "init").at(-1)?.payload.model ?? null;
  const timed = async (fn) => { const t0 = performance.now(); await fn(); return performance.now() - t0; };
  const filler = "Background notes for this session, kept for context only. ".repeat(700);

  const cases = [
    { key: "claude-claude-idle", from: "claude", fromModel: claudeModels[0], to: "claude", toModel: claudeModels[1] },
    { key: "claude-claude-midturn", from: "claude", fromModel: claudeModels[0], to: "claude", toModel: claudeModels[1], midTurn: true },
    { key: "codex-codex-idle", from: "codex", fromModel: codexModels[0], to: "codex", toModel: codexModels[1] },
    { key: "codex-codex-midturn", from: "codex", fromModel: codexModels[0], to: "codex", toModel: codexModels[1], midTurn: true },
    { key: "claude-codex-idle", from: "claude", fromModel: claudeModels[0], to: "codex", toModel: codexModels[0], big: true },
    { key: "codex-claude-idle", from: "codex", fromModel: codexModels[0], to: "claude", toModel: claudeModels[0], big: true },
  ].filter((c) => !ONLY || ONLY.includes(c.key));

  for (const c of cases) {
    const { session } = await api.call("sessions.create", { spaceId, agentKind: c.from, model: c.fromModel, permissionMode: "default" });
    const id = session.id;
    const row = { case: c.key, from: `${c.from}:${c.fromModel}`, to: `${c.to}:${c.toModel}` };
    try {
      const first = await turn(id, c.big ? `Reply with just the word ready.\n\n${filler}` : "Reply with just the word ready.");
      row.firstTurnMs = first.ms;
      const cross = c.from !== c.to;
      const pick = () => cross
        ? api.call("sessions.switchAgent", { sessionId: id, agentKind: c.to, model: c.toModel })
        : api.call("sessions.setOptions", { id, model: c.toModel });
      if (c.midTurn) {
        // Switched while the first words of a long reply are streaming, as a person changing their mind would.
        const long = await turn(id, "Write the numbers 1 to 150, one per line, nothing else.");
        row.pickMs = await timed(pick);
        await settle(id, long.after);
      } else {
        await settle(id, first.after);
        row.pickMs = await timed(pick);
      }
      const next = await turn(id, "Reply with just the word done.");
      row.nextTurnMs = next.ms;
      row.totalMs = row.pickMs + next.ms;
      await settle(id, next.after);
      row.applied = await ranOn(id, next.after);
      row.appliedOk = row.applied === c.toModel;
    } catch (e) {
      row.error = e.message;
    }
    results.push(row);
    console.log(JSON.stringify(row));
  }
  api.close();
} finally {
  await app.stop();
}

const s = (ms) => (ms === undefined ? "—" : `${(ms / 1000).toFixed(2)} s`);
console.log("\n| case | pick (RPC) | next turn: send → first words | total | ran on after | first turn (ref) |");
console.log("| --- | --- | --- | --- | --- | --- |");
for (const r of results) {
  console.log(`| ${r.case} | ${s(r.pickMs)} | ${s(r.nextTurnMs)} | ${s(r.totalMs)} | ${r.error ? `error: ${r.error}` : `${r.applied ?? "not reported"}${r.appliedOk ? " ✓" : " ✗"}`} | ${s(r.firstTurnMs)} |`);
}
if (OUT) fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
