/**
 * Live check and captures: a sub-agent's Report line when Claude CLI 2.1.354 opens the Agent call's
 * result with a `<tools-used-before-summary>` line.
 *
 *   gh workflow run live-check.yml -f ref=<sha> -f scripts=report-line-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude, whose
 * Task call comes back with that line above a long report, so the Report row starts closed on its first
 * line. The viewer is opened and drawn dark and light; PNGs and results.json go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-report-line-live");
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Policy audit";
const TAG = "<tools-used-before-summary>Read, Grep, Bash</tools-used-before-summary>";
const FIRST = "The policies page renders, and two rules are unsaved.";
const REPORT = [FIRST, "", ...Array.from({ length: 13 }, (_, i) => `- Rule ${i + 1}: checked against the saved copy.`),
  "", `A report may quote the line itself: ${TAG}`].join("\n");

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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-report-line-script-"));
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "Audit the policies page", emit: [
    { kind: "tool", name: "Task", input: { description: "Check the policies page", prompt: "Read what the policies page left on disk.", subagent_type: "Explore" }, result: `  ${TAG}\n  \n  ${REPORT}` },
    { kind: "text", text: "Done." },
  ] },
]));

const app = await launchLiveApp({
  name: "report-line",
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script, REALM_HTML_MENUS: "1" },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
});
const page = app.page;

const STORE = `(() => {
  const el = document.querySelector('#root > *') ?? document.querySelector('#root');
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  for (let f = key ? el[key] : null; f; f = f.return) {
    const v = f.memoizedProps?.value;
    if (v && typeof v.getState === 'function' && typeof v.subscribe === 'function' && 'activeProfileId' in v.getState()) return v;
  }
  return null; })()`;

try {
  await setupLiveSpace(page, "Realm");
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.eval(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const lead = (await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" })).session.id;
  await until(() => page.eval(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${JSON.stringify(TITLE)}))`), 20_000, "the row");
  await page.eval(`[...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})).click()`);
  await sleep(800);
  await api.call("sessions.send", { id: lead, text: "Audit the policies page.", attachments: [], mentions: [] });
  await until(() => page.eval(`/Done\\./.test(document.body.textContent)`), 30_000, "the lead's reply");
  await page.eval(`(() => { const store = ${STORE}; const launch = store.getState().transcripts[${JSON.stringify(lead)}].t.blocks.find((b) => b.kind === "tool" && b.name === "Task");
    void store.getState().openAgentsTab(${JSON.stringify(lead)}, { childId: launch.toolUseId }); return true; })()`);
  const GIST = `document.querySelector('.subagent-view .subagent-view-result-gist')`;
  await until(() => page.eval(`!!${GIST}`), 15_000, "the closed Report row");

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(800);
    const gist = await page.eval(`${GIST}.textContent`);
    row(`${mode}: the closed Report row reads the report's first line`, gist === FIRST, gist);
    await page.eval(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
    const box = await page.eval(`(() => { const b = document.querySelector('.subagent-view-result').getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`);
    await app.screenshot(path.join(OUT, `report-closed-${mode}.png`), { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 24), width: box.width + 48, height: box.height + 48 });
    await page.eval(`(() => { document.documentElement.style.background = ""; return true; })()`);
    console.log(`SHOT report-closed-${mode}.png`);
  }

  await page.eval(`document.querySelector('.subagent-view .subagent-view-result-toggle').click()`);
  await sleep(700);
  const body = await page.eval(`document.querySelector('.subagent-view .subagent-view-report-body').textContent`);
  row("the open report keeps the line it quotes further down", body.includes("<tools-used-before-summary>Read, Grep, Bash</tools-used-before-summary>"), body.slice(-120));
  row("the open report does not start with the line", !body.trimStart().startsWith("<tools-used"), body.slice(0, 60));
  api.close();
} catch (err) {
  row("the check ran to its end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
