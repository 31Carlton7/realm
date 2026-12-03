import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const out = process.env.LIVE_OUT_DIR;
if (!out) throw new Error("Set LIVE_OUT_DIR to a directory for the captures.");
mkdirSync(out, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), "realm-browser-design-fixture-"));
const title = "Design edit proof";
const prompt = "Round the trial button";
const original = '<button id="trial" data-source="index.html:5:1">Start trial</button>';
const edited = '<button id="trial" data-source="index.html:5:1" style="border-radius:40px">Start trial</button>';
let fixture;
const server = createServer((request, response) => {
  if (request.url !== "/" || !fixture) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(readFileSync(fixture));
});

function git(cwd, ...args) {
  execFileSync("git", ["-c", "user.name=Realm test", "-c", "user.email=dev@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });
}

function submit(selector, value) {
  return `(() => {
    const field = document.querySelector(${JSON.stringify(selector)});
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.closest("form").requestSubmit();
  })()`;
}

async function screenshot(connection, name) {
  const { data } = await connection.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(out, `${name}.png`), Buffer.from(data, "base64"));
}

let app, browser, ws;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${server.address().port}/`;
  const script = join(scratch, "script.json");
  writeFileSync(script, JSON.stringify([{
    on: '"file":"index.html","line":5',
    emit: [{ kind: "tool", name: "Edit", input: { file_path: "index.html", old_string: original, new_string: edited }, apply: true, needsPermission: true, result: "Updated radius." }],
  }]));
  app = await launchLiveApp({
    name: "browser-design", timeoutMs: 60_000,
    env: { REALM_PORT: "8791", REALM_DEVTOOLS_PORT: "9231", REALM_FAKE_STANDS_IN: "claude", REALM_FAKE_SCRIPT: script, REALM_HTML_MENUS: "1" },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, home, ports } = app;
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await until(() => page.eval("!!document.querySelector('.onboarding input:not([type=radio])')"), 30_000, "onboarding");
  await page.eval(submit(".onboarding input:not([type=radio])", "Design"));
  await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "onboarded window");

  ws = new WebSocket(`ws://127.0.0.1:${ports.server}`, tokenProtocols(await daemonToken(home)));
  await once(ws, "open");
  let nextId = 0;
  async function call(method, params = {}) {
    const id = String(++nextId);
    return new Promise((res, rej) => {
      const signal = AbortSignal.timeout(10_000);
      const onMessage = (event) => {
        const reply = JSON.parse(event.data);
        if (reply.id !== id) return;
        ws.removeEventListener("message", onMessage);
        if (reply.ok) res(reply.result);
        else rej(new Error(`${method}: ${reply.error.message}`));
      };
      ws.addEventListener("message", onMessage, { signal });
      signal.addEventListener("abort", () => rej(new Error(`${method} timed out`)), { once: true });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  const [space] = await call("spaces.list");
  assert.ok(resolve(space.folderPath).startsWith(resolve(home) + sep), "fixture checkout must be inside the scratch home");
  fixture = join(space.folderPath, "index.html");
  writeFileSync(fixture, `<!doctype html>
<title>Fieldnote</title>
<style>:root{color-scheme:light dark}body{font:16px system-ui;padding:24px}button{background:#2f6bdf;color:white;border:0;border-radius:6px;padding:10px 24px;font:600 16px system-ui}</style>
<h1>Fieldnote</h1>
${original}
`);
  git(space.folderPath, "init", "-q", "-b", "main");
  git(space.folderPath, "add", "index.html");
  git(space.folderPath, "commit", "-qm", "fixture");

  const { session } = await call("sessions.create", { spaceId: space.id, agentKind: "claude", title, permissionMode: "default" });
  assert.equal(session.agentKind, "claude");
  await until(() => page.eval(`[...document.querySelectorAll('.item-list .item-row')].some((row) => row.textContent.includes(${JSON.stringify(title)}))`), 20_000, "session row");
  await page.eval(`[...document.querySelectorAll('.item-list .item-row')].find((row) => row.textContent.includes(${JSON.stringify(title)})).click()`);
  await sleep(500);
  await page.eval(`for (const close of document.querySelectorAll('.panel-bar button[aria-label^="Close"]')) {
    if (!close.closest('.panel').textContent.includes(${JSON.stringify(title)})) close.click();
  }`);
  await openSideTool(page, title, "New tab");
  await until(() => page.eval("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
  await page.eval(submit(".browser-pane input[aria-label=Address]", site));
  const target = await until(async () => (await app.targets()).find((candidate) => candidate.url === site), 20_000, "native browser");
  browser = await cdp(target.webSocketDebuggerUrl);
  await browser.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.disabled === false`), 20_000, "enabled Design button");
  await page.eval(`document.querySelector('button[aria-label="Design mode"]').click()`);
  const box = await until(() => browser.eval(`(() => {
    if (!window.__realmPicker) return null;
    const r = document.querySelector("#trial").getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`), 10_000, "armed picker");
  await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...box });
  await sleep(250);
  await screenshot(browser, "01-picking");
  for (const type of ["mousePressed", "mouseReleased"]) {
    await browser.send("Input.dispatchMouseEvent", { type, ...box, button: "left", clickCount: 1 });
  }
  await until(() => page.eval("!!document.querySelector('[aria-label=\"Design prompt\"]')"), 10_000, "scoped ask");
  await page.eval(submit('[aria-label="Design prompt"]', prompt));
  const request = await until(async () => (await call("sessions.events", { id: session.id })).find((e) => e.event.type === "permission_request"), 20_000, "fake edit permission");
  const running = await call("browsers.designRuns");
  const init = (await call("sessions.events", { id: session.id })).find(({ event }) => event.type === "init").event.payload;
  assert.match(init.providerSessionId, /^fake-/);
  assert.deepEqual(running.map((run) => [run.sessionId, run.model, run.targetFile]), [[session.id, init.model, "index.html"]]);
  await until(() => page.eval(`document.querySelector(".dm-working")?.textContent.includes("Editing index.html") && document.querySelector(".dm-running-c")?.textContent === "1"`), 10_000, "applying state and running card");
  await screenshot(page, "01-running");
  await call("sessions.respondPermission", { id: session.id, requestId: request.event.payload.requestId, decision: "allow" });
  const versions = () => call("browsers.designVersions", { sessionId: session.id });
  await until(async () => (await versions())[0]?.applied, 20_000, "applied version");
  assert.match(readFileSync(fixture, "utf8"), /border-radius:40px/);
  await until(() => page.eval(`[...document.querySelectorAll(".dm-v-pill")].some((p) => p.textContent === "v2" && p.hasAttribute("data-on")) && !document.querySelector(".dm-running")`), 10_000, "v2 current, running card gone");
  await until(() => page.eval(`document.body.textContent.includes("Applied design edit")`), 10_000, "transcript line");
  await page.eval("document.querySelector('button[aria-label=Reload]').click()");
  await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius === "40px"'), 15_000, "applied radius");

  const click = async (label) => {
    const button = `button[aria-label=${JSON.stringify(label)}]`;
    await until(() => page.eval(`document.querySelector(${JSON.stringify(button)})?.disabled === false`), 10_000, label);
    await page.eval(`document.querySelector(${JSON.stringify(button)}).click()`);
  };
  for (const mode of ["light", "dark"]) {
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await browser.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: mode }] });
    await sleep(350);
    await screenshot(page, `02-applied-realm-${mode}`);
    await screenshot(browser, `02-applied-page-${mode}`);
  }
  await click("Undo design edit");
  await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius === "6px"'), 15_000, "restored original radius");
  assert.equal((await versions())[0].applied, false);
  await screenshot(browser, "03-undone");
  await click("Redo design edit");
  await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius === "40px"'), 15_000, "restored edit radius");
  assert.equal((await versions())[0].applied, true);
  await screenshot(browser, "04-redone");
  writeFileSync(fixture, readFileSync(fixture, "utf8") + "\n<!-- Independent local edit -->\n");
  await click("Undo design edit");
  await until(() => page.eval('document.body.textContent.includes("The checkout has changed since this design version.")'), 10_000, "stale checkout refusal");
  assert.match(readFileSync(fixture, "utf8"), /Independent local edit/);
  await screenshot(page, "05-refused-undo");
  const events = (await call("sessions.events", { id: session.id })).map(({ event }) => event);
  assert.equal(events.filter((event) => event.type === "design_edit").length, 1);
  assert.deepEqual(await call("browsers.designRuns"), []);
  writeFileSync(join(out, "live.json"), JSON.stringify({
    running, versions: await versions(), receipt: events.find((event) => event.type === "design_edit"),
    radii: { applied: "40px", undone: "6px", redone: "40px" },
  }, null, 2) + "\n");
  console.log(`Verified pick, edit, undo and redo. Proof: ${out}`);
} finally {
  browser?.close();
  ws?.close();
  await app?.stop();
  server.close();
  rmSync(scratch, { recursive: true, force: true });
}
