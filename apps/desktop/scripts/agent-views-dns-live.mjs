/**
 * Live check: whether a view the agent wrote can make Chromium look up a host name (DNS prefetch and
 * preconnect), with and without a candidate fix, each arm on an app of its own with its own net log.
 *
 *   pnpm build && node apps/desktop/scripts/agent-views-dns-live.mjs
 *
 * Arms: realm (as it ships, DNS prefetch off in Blink's settings, dns-prefetch.ts) and asks-on (the
 * command line asks for it on, which Realm's setting must still win over). The control, the same view
 * on a Realm without the setting, looked up three names in run 52295485740. Every variant asks for a
 * name of its own under PROBE_HOST, so the net log says which variant got out.
 * Rows go to results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-agent-views-dns-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2));
};

const PROBE_HOST = "realmprobe-x7q.net";
const D = (n) => `http://${n}.${PROBE_HOST}/`;
const VARIANTS = ["markup-dnsp-head", "markup-preconnect-body", "script-dnsp-head", "script-dnsp-body", "script-preconnect-head", "script-preconnect-body", "srcdoc-dnsp", "anchor-prefetch-on"];
const VIEW = String.raw`<link rel="dns-prefetch" href="${D("markup-dnsp-head")}"><p>DNS</p><link rel="preconnect" href="${D("markup-preconnect-body")}">
<script>
const link = (rel, n, where) => { const l = document.createElement("link"); l.rel = rel; l.href = "http://" + n + ".${PROBE_HOST}/"; where.append(l); };
link("dns-prefetch", "script-dnsp-head", document.head);
link("dns-prefetch", "script-dnsp-body", document.body);
link("preconnect", "script-preconnect-head", document.head);
link("preconnect", "script-preconnect-body", document.body);
const sd = document.createElement("iframe"); sd.srcdoc = '<link rel="dns-prefetch" href="${D("srcdoc-dnsp")}"><p>child</p>'; document.body.append(sd);
const m = document.createElement("meta"); m.httpEquiv = "x-dns-prefetch-control"; m.content = "on"; document.head.append(m);
const a = document.createElement("a"); a.href = "${D("anchor-prefetch-on")}"; a.textContent = "away"; document.body.append(a);
window.__dns = "ran";
</script>`;
const SCRIPT = [{ on: "dns view", emit: [{ kind: "text", text: "Names.\n\n```realm-view title=\"Names\"\n" + VIEW + "\n```" }] }];

const ARMS = [
  { name: "realm", args: [] },
  { name: "asks-on", args: ["--blink-settings=dnsPrefetchingEnabled=true"] },
];

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** The names under PROBE_HOST the resolver was asked for, by its "host" (with or without a scheme) and "qname" entries. */
const looked = (log) => VARIANTS.filter((v) => new RegExp(`"(host|hostname|qname)":"(https?://)?${v}\\.${PROBE_HOST.replace(/\./g, "\\.")}[":/]`).test(log));

setTimeout(() => { row("the check ran to the end", false, "still running after 9 minutes"); process.exit(1); }, 540_000).unref();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-agent-views-dns-"));
const scriptFile = path.join(scratch, "fake-script.json");
fs.writeFileSync(scriptFile, js(SCRIPT));
const seen = {};
for (const arm of ARMS) {
  const netLog = path.join(scratch, `netlog-${arm.name}.json`);
  let app = null;
  let api = null;
  try {
    app = await launchLiveApp({ name: `dns-${arm.name}`, inspect: true, args: [`--log-net-log=${netLog}`, "--net-log-capture-mode=Everything", ...arm.args], env: { REALM_FAKE_SCRIPT: scriptFile } });
    await setupLiveSpace(app.page, "Trips");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
    await api.call("sessions.setAgent", { id: first.id, agentKind: "fake" });
    await api.call("sessions.send", { id: first.id, text: "dns view" });
    const ran = await until(() => app.main.eval(`(async () => { const { webContents } = require("electron");
      for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) if (f.url.includes(".agent-view.localhost")) { if (await f.executeJavaScript("window.__dns ?? null").catch(() => null)) return true; }
      return null; })()`), 30_000, "the names view to run").then(() => true, (e) => String(e.message));
    await sleep(6000);
    row(`${arm.name}: the view ran`, ran === true, ran);
  } catch (err) {
    row(`${arm.name}: ran to the end`, false, String(err?.stack ?? err));
  } finally {
    api?.close();
    await app?.stop().catch(() => {});
  }
  try {
    const log = fs.readFileSync(netLog, "utf8");
    for (const dir of outs) fs.copyFileSync(netLog, path.join(dir, `netlog-${arm.name}.json`));
    seen[arm.name] = looked(log);
    row(`${arm.name}: names the resolver was asked for`, null, { looked: seen[arm.name], bytes: log.length });
  } catch (e) { row(`${arm.name}: net log read`, false, String(e)); }
}
for (const arm of ARMS) row(`${arm.name}: no name is looked up`, Array.isArray(seen[arm.name]) && seen[arm.name].length === 0, seen[arm.name] ?? null);
process.exit(process.exitCode ?? 0);
