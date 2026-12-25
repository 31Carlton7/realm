/**
 * Live check and captures for the team board's words in a teammate's chat, end to end over a fake gh.
 *
 *   pnpm build && node apps/desktop/scripts/team-fyi-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent. A teammate's session opens a pull
 * request, its checks fail, and the board wakes the teammate once. Then the teammate is held in a turn while
 * the request merges: the merge waits in its tray as an FYI, wakes nobody, and goes in with its next turn.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-team-fyi-live");
fs.mkdirSync(OUT, { recursive: true });
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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

const work = fs.mkdtempSync(path.join(os.tmpdir(), "realm-team-fyi-"));
const PR_URL = "https://github.com/acme/widgets/pull/7";
const ref = { owner: "acme", repo: "widgets", number: 7 };
const iso = (ago) => new Date(Date.now() - ago).toISOString();
const check = (status, conclusion) => ({ __typename: "CheckRun", name: "unit tests", workflowName: "CI", status, conclusion, startedAt: iso(300_000), completedAt: conclusion ? iso(120_000) : null, detailsUrl: "https://github.com/acme/widgets/actions/runs/1" });
const fixture = path.join(work, "fixture.json");
const step = path.join(work, "step");
fs.writeFileSync(step, "0");
fs.writeFileSync(fixture, JSON.stringify({ auth: "ready", user: { login: "ada" }, sections: {}, prs: { "acme/widgets#7": { node: {}, files: [], view: {
  number: 7, title: "Faster search", body: "", url: PR_URL, state: "OPEN", isDraft: false, author: { login: "ada", name: "Ada" }, createdAt: iso(600_000), updatedAt: iso(300_000),
  baseRefName: "main", headRefName: "faster-search", headRefOid: "a".repeat(40), headRepositoryOwner: { login: "acme" }, additions: 12, deletions: 3, changedFiles: 2, mergeable: "MERGEABLE",
  mergeStateStatus: "BLOCKED", reviewDecision: "", reviewRequests: [], latestReviews: [], comments: [], mergedAt: null, mergedBy: null, autoMergeRequest: null, statusCheckRollup: [],
}, steps: [
  { statusCheckRollup: [check("IN_PROGRESS", "")] },
  { statusCheckRollup: [check("COMPLETED", "FAILURE")] },
  { state: "MERGED", mergedAt: iso(1_000), headRefOid: "b".repeat(40), statusCheckRollup: [check("COMPLETED", "SUCCESS")] },
] } } }));
const gh = path.join(work, "gh");
fs.writeFileSync(gh, `#!/bin/sh\nFAKE_GH_FIXTURE='${fixture}' FAKE_GH_STEP='${step}' exec '${process.execPath}' '${path.join(repoRoot, "apps/server/scripts/fixtures/fake-gh.mjs")}' "$@"\n`);
fs.chmodSync(gh, 0o755);
const script = path.join(work, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "Open the search fix", emit: [{ kind: "tool", name: "Bash", input: { command: "gh pr create --fill" }, result: PR_URL }, { kind: "text", text: "The pull request is open." }] },
  { on: "Read the slow queries", emit: [{ kind: "tool", name: "Bash", input: { command: "cat slow-queries.log" }, needsPermission: true, result: "3 queries" }, { kind: "text", text: "Three queries are slow." }] },
  { on: "checks failed", emit: [{ kind: "text", text: "One test expects the old order. I am fixing it." }] },
  { on: "What is next", emit: [{ kind: "text", text: "The search fix is merged, so the slow queries are next." }] },
]));

const app = await launchLiveApp({
  name: "team-fyi", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { REALM_GH_BIN: gh, REALM_FAKE_SCRIPT: script },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Widgets");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".sidebar") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const cto = await api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name: "CTO", handle: "cto", icon: { shape: "circle", color: "blue" }, brief: "Owns the code." });
  const { sessionId: id } = await api.call("teammates.home", { id: cto.id });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(1280, 860)`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });
  await ev(`(async () => { await ${STORE}.getState().refreshTeammates(); return true; })()`);
  await ev(`(async () => { await ${STORE}.getState().openTeammate(${JSON.stringify(cto.id)}); return true; })()`);

  const said = async () => (await api.call("sessions.events", { id })).flatMap(({ event: e }) => (e.type === "user_message" ? [{ text: e.payload.text, joined: !!e.payload.joined, fyi: !!e.payload.fyi }] : []));
  const queued = async () => (await api.call("sessions.queued", { id })).queued;
  const settled = (words) => until(async () => { const evs = await api.call("sessions.events", { id }); return evs.some(({ event: e }) => e.type === "assistant_text" && e.payload.text.includes(words)) && evs.at(-1).event.type !== "assistant_text"; }, 20_000, words);
  /** Realm reads the request now, as it does for any new holder. */
  const reads = async (n) => { fs.writeFileSync(step, String(n)); const holder = `tab:live${n}`; await api.call("codeReview.watch", { ref, holder }); await api.call("codeReview.unwatch", { ref, holder }); };
  const shots = async (name) => {
    for (const mode of ["light", "dark"]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === "${mode}"`), 10_000, mode);
      await sleep(700);
      await app.screenshot(path.join(OUT, `${mode}-${name}.png`));
    }
  };

  await api.call("teammates.message", { id: cto.id, text: "Open the search fix as a pull request." });
  await settled("The pull request is open.");
  await sleep(1_500); // the board's first reading: the checks run
  await reads(1);
  await settled("One test expects the old order.");
  const woken = await said();
  row("checks that fail wake the owner once, in Realm's words", woken.length === 2 && /^Team board: acme\/widgets#7 "Faster search" checks failed at aaaaaaa: unit tests\. It is yours\./.test(woken[1].text), woken);
  await sleep(600);
  await shots("woken");

  await api.call("teammates.message", { id: cto.id, text: "Read the slow queries." });
  await until(async () => (await api.call("sessions.events", { id })).some(({ event: e }) => e.type === "permission_request"), 15_000, "the held turn");
  await reads(2);
  await until(async () => (await queued()).length === 1, 15_000, "the FYI");
  const [waiting] = await queued();
  row("a merge waits in the tray as an FYI", waiting.fyi === true && waiting.text === 'Team board: acme/widgets#7 "Faster search" merged.', waiting);
  await until(() => ev(`!!document.querySelector(".prompter-stack")`), 10_000, "the tray");
  await ev(`(document.querySelector(".prompter-stack-line")?.click(), true)`);
  await sleep(700);
  const tray = await ev(`document.querySelector(".prompter-stack").innerText`);
  row("the tray says so and gives it no place in the order", /read with the next turn/.test(tray) && /Realm · FYI, next turn/.test(tray) && !/sends when|in order/i.test(tray), tray);
  await shots("tray");

  const { event: asked } = (await api.call("sessions.events", { id })).find(({ event: e }) => e.type === "permission_request");
  await api.call("sessions.respondPermission", { id, requestId: asked.payload.requestId, decision: "allow" });
  await settled("Three queries are slow.");
  await sleep(4_500); // longer than the board gathers for
  row("the turn's end wakes nobody for it", (await said()).length === 3 && (await queued()).length === 1, { said: (await said()).length, queued: (await queued()).length });
  await api.call("teammates.message", { id: cto.id, text: "What is next?" });
  await settled("so the slow queries are next.");
  const all = await said();
  row("it goes in with the next turn", all.length === 5 && all.some((m) => m.fyi && m.joined) && (await queued()).length === 0, all);
  const credits = await ev(`[...document.querySelectorAll(".msg-user-from")].map((e) => e.textContent)`);
  row("the chat says the board's words are Realm's, and nobody's question", credits.length > 0 && credits.every((c) => c === "From Realm"), credits);
  await sleep(600);
  await shots("handed-over");
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
