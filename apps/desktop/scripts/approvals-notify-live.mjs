/**
 * Live check: Allow and Deny on a permission's macOS notification (3.0 F16, slice 4)
 * (run with: pnpm build && node apps/desktop/scripts/approvals-notify-live.mjs)
 *
 * The BUILT app on a scratch home. A live check's app posts no notifications (quiet-windows.ts), so
 * this one swaps Electron's `Notification` in main for a recorder: it keeps what would have been
 * posted, and stands in for the person by firing the notification's own `action` event. Realm is
 * treated as in the background (no focused window), as it is when a notification shows at all.
 *
 *   1. A command request posts a notification with Allow and Deny; firing Allow answers it, through
 *      the same respond call as the cards, and the stack in the corner clears.
 *   2. A question posts one with no buttons: a click opens it.
 *   3. A second command, answered Deny from its notification, is denied.
 *
 * Captures the window before and after the Allow, in light and dark. Bills nothing.
 */
import fs from "node:fs";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const shots = process.env.LIVE_OUT ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), "../.verify/approvals-notify-live");
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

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
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

fs.mkdirSync(shots, { recursive: true });
const scriptDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-approvals-notify-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
const bash = (command) => ({ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command }, result: "ok" });
fs.writeFileSync(scriptFile, js([
  { on: "AP migrate", emit: [bash("pnpm db:migrate --env staging")] },
  { on: "AP shots", emit: [bash("pnpm shots --page launch")] },
  { on: "AP ask", emit: [{ kind: "tool", name: "AskUserQuestion", needsPermission: true, asksInFullAccess: true, result: "ok",
    input: { questions: [{ question: "Which database?", header: "DB", multiSelect: false, options: [{ label: "Postgres", description: "" }, { label: "SQLite", description: "" }] }] } }] },
]));
const app = await launchLiveApp({
  name: "approvals-notify", inspect: true,
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  env: { REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
});
let api = null;
try {
  const ev = (expr) => app.page.eval(expr);
  await setupLiveSpace(app.page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  // The recorder: every notification main would post, kept with what it was posted with.
  await app.main.eval(`(() => { const { Notification, BrowserWindow } = require("electron");
    globalThis.__posted = [];
    Notification.isSupported = () => true;
    Notification.prototype.show = function () { globalThis.__posted.push(this); };
    BrowserWindow.getFocusedWindow = () => null;
    return true; })()`);
  const posted = () => app.main.eval(`globalThis.__posted.map((n) => ({ title: n.title, body: n.body, actions: n.actions.map((a) => a.text) }))`);
  /** The notification posted for `title`'s request (a finished turn posts one of its own). */
  const requestNote = (title) => until(async () => {
    const all = await posted();
    const k = all.findIndex((n) => n.title === title && n.body !== "Finished a turn");
    return k < 0 ? null : { k, ...all[k] };
  }, 10_000, `${title}'s notification`);
  const press = (k, actionIndex) => app.main.eval(`(globalThis.__posted[${k}].emit("action", { actionIndex: ${actionIndex} }, ${actionIndex}), true)`);

  const acme = (await api.call("spaces.list", {}))[0];
  const mobile = await api.call("spaces.create", { profileId: acme.profileId, name: "Mobile", icon: "cube", color: "#2fae6a" });
  async function ask(title, text) {
    const { session } = await api.call("sessions.create", { spaceId: mobile.id, agentKind: "fake", permissionMode: "default", title });
    await api.call("sessions.send", { id: session.id, text });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "waiting_permission", 30_000, `${title} waits`);
    return session.id;
  }
  const answered = (id) => until(async () => {
    const events = await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000 });
    return events.find((e) => e.event.type === "permission_response")?.event.payload.decision;
  }, 15_000, "an answer");
  const shoot = async (name) => {
    await sleep(500);
    const file = await app.screenshot(path.join(shots, `${name}.png`));
    console.log(`shot ${file}`);
  };

  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(async () => (await ev(`document.documentElement.dataset.mode`)) === mode, 10_000, `${mode} mode`);

    const migrate = await ask(`Run the staging migration (${mode})`, "AP migrate");
    const first = await requestNote(`Run the staging migration (${mode})`);
    check(`${mode}: a command request posts Allow and Deny`, js(first.actions) === js(["Allow", "Deny"]), first);
    await until(() => ev(`!!document.querySelector('section.ap')`), 10_000, "the stack");
    await shoot(`approvals-notify-waiting-${mode}`);
    await press(first.k, 0);
    check(`${mode}: Allow on the notification allows that request`, (await answered(migrate)) === "allow");
    const cleared = await until(() => ev(`!document.querySelector('section.ap')`), 10_000, "the stack clears").catch(() => false);
    check(`${mode}: and the stack in the corner clears`, cleared === true);
    await shoot(`approvals-notify-answered-${mode}`);

    const question = await ask(`Pick the database (${mode})`, "AP ask");
    const asked = await requestNote(`Pick the database (${mode})`);
    check(`${mode}: a question posts no buttons`, asked.actions.length === 0, asked);
    await api.call("sessions.respondPermission", { id: question, requestId: (await api.call("sessions.events", { id: question, afterSeq: 0, limit: 2_000 }))
      .find((e) => e.event.type === "permission_request").event.payload.requestId, decision: "deny" });

    const shotsReq = await ask(`Screenshot the launch page (${mode})`, "AP shots");
    await press((await requestNote(`Screenshot the launch page (${mode})`)).k, 1);
    check(`${mode}: Deny on the notification denies that request`, (await answered(shotsReq)) === "deny");
  }
  fs.writeFileSync(path.join(shots, "posted.json"), js(await posted()));
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  console.error(`scratch: ${app.scratch}`);
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
