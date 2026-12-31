import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { startMcpStub, stopMcpStub } from "./lib/mcp-stub.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { startPaperStub, stopPaperStub } from "./lib/paper-stub.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { prompter } from "./lib/prompter.mjs";

const out = process.env.LIVE_OUT_DIR;
if (!out) throw new Error("Set LIVE_OUT_DIR to a directory for the captures.");
mkdirSync(out, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), "realm-browser-design-fixture-"));
const title = "New session";
const prompt = "Round the trial button";
const remoteHost = "fieldnote.example";
const original = '<button id="trial" data-source="index.html:6:1">Start trial</button>';
const edited = '<button id="trial" data-source="index.html:6:1" style="border-radius:40px">Start trial</button>';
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

/** `until` waits on each try, and an eval into a page mid-navigation can stay unanswered; give up on it after 5 s. */
function bounded(connection) {
  const evaluate = connection.eval.bind(connection);
  connection.eval = (expression) => Promise.race([evaluate(expression), sleep(5_000).then(() => { throw new Error("eval unanswered"); })]);
  return connection;
}

const step = (what) => console.log(`STEP ${what}`);
const SEND_TO_PROMPTER = `[...document.querySelectorAll('.dm-foot .btn')].find((b) => b.textContent === "Send to prompter").click()`;
const COMMENT = "Feels heavy next to the lede. Try semibold.";

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

async function screenshot(connection, name) {
  const { data } = await connection.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(out, `${name}.png`), Buffer.from(data, "base64"));
}

let app, browser, ws, paperStub, figmaStub;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${server.address().port}/`;
  const script = join(scratch, "script.json");
  writeFileSync(script, JSON.stringify([{
    on: '"file":"index.html","line":6',
    emit: [{ kind: "tool", name: "Edit", input: { file_path: "index.html", old_string: original, new_string: edited }, apply: true, needsPermission: true, result: "Updated radius." }],
  }]));
  app = await launchLiveApp({
    name: "browser-design", timeoutMs: 60_000, inspect: true,
    env: { REALM_FAKE_STANDS_IN: "claude", REALM_FAKE_SCRIPT: script, REALM_HTML_MENUS: "1" },
    // A name that is not localhost for the same fixture, so the inspector's foot shows the can't-save notice.
    args: [`--host-resolver-rules=MAP ${remoteHost} 127.0.0.1`, "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, home, ports } = app;
  await app.main.eval(`(() => { const { BrowserWindow } = require("electron"); BrowserWindow.getAllWindows()[0].setContentSize(1600, 1000); return true; })()`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  // The runner's screen is shorter than the window asked for; lay the window out at the mock's size anyway.
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  bounded(page);
  await setupLiveSpace(page, "Marketing site");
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
  // The owner's look: One in light, Atomize over Sky Canyon in dark, panes solid.
  mkdirSync(join(home, "themes"), { recursive: true });
  writeFileSync(join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "the window after the look's reload");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  const space = (await call("spaces.list")).find((s) => s.name === "Marketing site");
  assert.ok(resolve(space.folderPath).startsWith(resolve(home) + sep), "fixture checkout must be inside the scratch home");
  fixture = join(space.folderPath, "index.html");
  writeFileSync(fixture, `<!doctype html>
<title>Fieldnote</title>
<style>body{margin:0;font:16px/1.5 system-ui;color:#18181b;background:#fbfaf8}nav{display:flex;gap:28px;align-items:center;padding:20px 32px;font-size:14px}nav b{margin-right:auto;font-size:16px}main{padding:40px 32px}h1{font:700 44px/1.08 system-ui;letter-spacing:-.03em;margin:0 0 16px;max-width:560px}p{color:#52525b;max-width:520px;margin:0 0 24px}button{background:#2f6bdf;color:white;border:0;border-radius:6px;padding:12px 20px;font:600 15px/20px system-ui}.ghost{background:#fff;color:#18181b;box-shadow:inset 0 0 0 1px #e4e4e7}</style>
<nav><b>Fieldnote</b><span>Product</span><span>Pricing</span><span>Docs</span></nav>
<main><h1>Notes that keep up with the field.</h1><p>Capture interviews, photos and sketches anywhere. Fieldnote sorts them while you work.</p>
<div id="ctas" style="display:flex;gap:8px;align-items:center">${original}<button class="ghost">Watch the demo</button></div></main>
`);
  git(space.folderPath, "init", "-q", "-b", "main");
  git(space.folderPath, "add", "index.html");
  git(space.folderPath, "commit", "-qm", "fixture");

  // The space's first session is open in the window already: design mode sends to it.
  const session = await until(async () => (await call("sessions.listAllFull", {})).find((x) => x.spaceId === space.id), 15_000, "the space's session");
  assert.equal(session.agentKind, "claude");
  await openSideTool(page, title, "New tab");
  await until(() => page.eval("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
  await page.eval(submit(".browser-pane input[aria-label=Address]", site));
  // The mock's layout: no sidebar, a narrow session and a wide browser.
  await page.eval(`document.querySelector('button[aria-label="Hide sidebar (⌘B)"]')?.click()`);
  await sleep(400);
  const gutter = await page.eval(`(() => {
    const left = document.querySelector(".browser-pane").getBoundingClientRect().left;
    const hit = [...document.querySelectorAll("*")].map((n) => [n, n.getBoundingClientRect()])
      .filter(([n, r]) => getComputedStyle(n).cursor === "col-resize" && r.width < 24 && Math.abs(r.left + r.width / 2 - left) < 30)[0];
    return hit ? { x: hit[1].left + hit[1].width / 2, y: hit[1].top + hit[1].height / 2 } : null;
  })()`);
  if (gutter) {
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...gutter, button: "left", clickCount: 1 });
    for (let i = 1; i <= 10; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: gutter.x - 48 * i, y: gutter.y, button: "left", buttons: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: gutter.x - 480, y: gutter.y, button: "left", clickCount: 1 });
    await sleep(400);
  }
  const target = await until(async () => (await app.targets()).find((candidate) => candidate.url === site), 20_000, "native browser");
  browser = bounded(await cdp(target.webSocketDebuggerUrl));
  await browser.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.disabled === false`), 20_000, "enabled Design button");
  const shotRect = () => page.eval(`(() => { const r = document.querySelector(".browser-view-host").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, dpr: devicePixelRatio }; })()`);
  /** The window as it looks: Realm's capture with the page's own pasted where the native view sits. */
  const composite = async (name) => {
    await screenshot(page, `${name}.realm`);
    await screenshot(browser, `${name}.page`);
    rects[name] = await shotRect();
    writeFileSync(join(out, "rects.json"), JSON.stringify(rects, null, 2) + "\n");
    console.log(`SHOT ${name}`);
  };
  const rects = {};
  const inAsk = (expr) => browser.eval(`(() => { const root = document.querySelector("realm-design-selection")?.shadowRoot; return root ? (${expr}) : null; })()`);
  const pickTrial = async () => {
    await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.disabled === false`), 20_000, "enabled Design button");
    await page.eval(`document.querySelector('button[aria-label="Design mode"]').click()`);
    const box = await until(() => browser.eval(`(() => {
      if (!window.__realmPicker) return null;
      const r = document.querySelector("#trial").getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`), 10_000, "armed picker");
    await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...box });
    await sleep(250);
    return box;
  };
  const clickAt = async (box) => {
    for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, ...box, button: "left", clickCount: 1 });
  };
  const setField = (label, value) => page.eval(`(() => {
    const field = document.querySelector('.dm-insp [aria-label=${JSON.stringify(label)}]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);

  for (const mode of ["light", "dark"]) {
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await sleep(350);
    step(`pick, ${mode}`);
    const box = await pickTrial();
    await composite(`01-hover-${mode}`);
    await clickAt(box);
    await until(() => inAsk(`!!root.querySelector(".ask")`), 10_000, "the Ask box under the selection");
    await until(() => page.eval(`!!document.querySelector('.dm-insp [aria-label="Corner radius"]')`), 10_000, "inspector");
    // An inspector edit shows on the live page at once.
    await setField("Corner radius", "Full");
    await setField("Text", "Start free trial");
    await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius === "9999px" && document.querySelector("#trial").textContent === "Start free trial"'), 5_000, "live edit on the page");
    // Apply names the model the page's Ask box names, beside a plain Send to prompter.
    const askModel = await inAsk(`root.querySelector(".model")?.textContent`);
    assert.ok(askModel, "the Ask box names the session's model");
    await until(() => page.eval(`[...document.querySelectorAll('.dm-foot .btn')].map((b) => b.textContent + (b.classList.contains("primary") ? "*" : "")).join("|")
      === ${JSON.stringify(`Send to prompter|Apply with ${askModel}*`)}`), 5_000, "Send to prompter and Apply")
      .catch(async (error) => { console.log("FOOT", await page.eval(`[...document.querySelectorAll('.dm-foot .btn')].map((b) => b.textContent).join("|")`)); throw error; });
    // A real click in the Ask box focuses it rather than picking, and typing goes into it.
    const input = await inAsk(`(() => { const r = root.querySelector("textarea").getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; })()`);
    await clickAt(input);
    await browser.send("Input.insertText", { text: "Make it a pill with an arrow, in the logo’s blue" });
    assert.equal(await inAsk(`root.querySelector("textarea").value`), "Make it a pill with an arrow, in the logo’s blue");
    assert.equal(await browser.eval(`!!window.__realmPicker`), true, "the picker is still armed for the next pick");
    await sleep(300);
    await composite(`02-selected-${mode}`);
    // On localhost, Send to prompter writes the edits into the session's prompter as a change request.
    await page.eval(SEND_TO_PROMPTER);
    await until(() => page.eval(`(${prompter().draft()})?.includes("Make these design changes") ?? false`), 5_000, "change request in the prompter");
    await sleep(300);
    await composite(`03-sent-${mode}`);
    // Undo the live edits before the agent run: reload clears them, and ends design mode.
    await page.eval("document.querySelector('button[aria-label=Reload]').click()");
    await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode ended by the reload");
    await until(() => browser.eval('document.querySelector("#trial")?.textContent === "Start trial"'), 10_000, "reloaded page");
  }

  // Layout: a flex container and a plain block, read and edited from the inspector's Layout section.
  const pickAt = async (selector, at) => {
    const box = await browser.eval(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return ${JSON.stringify(at)} === "end" ? { x: r.right - 24, y: r.y + r.height / 2 } : { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...box });
    await sleep(250);
    await clickAt(box);
  };
  const inspector = (expr) => page.eval(`(() => { const root = document.querySelector(".dm-insp"); const value = (label) => root.querySelector('[aria-label="' + label + '"]')?.value; return ${expr}; })()`);
  for (const mode of ["light", "dark"]) {
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await sleep(350);
    step(`layout, ${mode}`);
    await pickTrial();
    await pickAt("#ctas", "end");
    await until(() => inspector(`root.querySelector(".dm-tagchip")?.textContent.includes("ctas")`), 10_000, "the flex row selected");
    assert.deepEqual(await inspector(`[value("Width"), value("Height"), value("Gap"), root.querySelector('input[aria-label="Row"]').checked,
      root.querySelector('[role=radio][aria-checked=true]')?.getAttribute("aria-label"), getComputedStyle(root).width]`),
      ["Fill", "Hug", "8", true, "Middle left", "300px"]);
    await sleep(300);
    await composite(`07-layout-flex-${mode}`);
    await page.eval(`document.querySelector('.dm-insp input[aria-label="Column"]').click()`);
    await page.eval(`document.querySelector('.dm-insp [role=radio][aria-label="Top right"]').click()`);
    await until(() => browser.eval(`(() => { const s = getComputedStyle(document.querySelector("#ctas"));
      return s.flexDirection === "column" && s.justifyContent === "flex-start" && s.alignItems === "flex-end"; })()`), 5_000, "column, top right on the page");
    await sleep(300);
    await composite(`08-layout-edited-${mode}`);
    await pickAt("main p", "middle");
    await until(() => inspector(`root.querySelector(".dm-tagchip")?.textContent.startsWith("p")`), 10_000, "the paragraph selected");
    // The paragraph stops at its max-width, so its width is a number unless the page is narrower.
    const block = await inspector(`[value("Width"), value("Height"), value("Gap"), root.querySelector('input[aria-label="No layout"]').checked, !!root.querySelector(".dm-align")]`);
    assert.match(block[0], /^(520|Fill)$/);
    assert.deepEqual(block.slice(1), ["Hug", null, true, false]);
    await sleep(300);
    await composite(`09-layout-block-${mode}`);
    await page.eval("document.querySelector('button[aria-label=Reload]').click()");
    await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode ended by the reload");
    await until(() => browser.eval('getComputedStyle(document.querySelector("#ctas")).flexDirection === "row"'), 10_000, "reloaded page");
  }

  // Type and Shape: letter spacing, alignment, a border on a borderless button and opacity, each on the page at once.
  for (const mode of ["light", "dark"]) {
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await sleep(350);
    step(`type and shape, ${mode}`);
    await clickAt(await pickTrial());
    await until(() => inspector(`value("Letter spacing") !== undefined`), 10_000, "the button's Type section");
    assert.deepEqual(await inspector(`[value("Text"), value("Letter spacing"), root.querySelector('input[aria-label="Align centre"]').checked, value("Opacity"),
      root.querySelector('[aria-label="Border width"]').placeholder, root.querySelector('[aria-label="Border colour"]'), root.textContent.includes("No shadow")]`),
      ["Start trial", "0", true, "100", "No border", null, true]);
    await setField("Letter spacing", "1");
    await page.eval(`document.querySelector('.dm-insp input[aria-label="Align right"]').click()`);
    await setField("Border width", "2");
    await until(() => inspector(`value("Border colour") !== undefined`), 5_000, "the border's colour once it has a width");
    await setField("Border colour", "E11D48");
    await setField("Opacity", "60");
    assert.deepEqual(await until(() => browser.eval(`(() => { const s = getComputedStyle(document.querySelector("#trial"));
      const got = [s.letterSpacing, s.textAlign, s.borderTopWidth, s.borderTopStyle, s.borderTopColor, s.opacity];
      return got[5] === "0.6" && got[4] === "rgb(225, 29, 72)" ? got : null; })()`), 5_000, "the type and shape edits on the page"),
      ["1px", "right", "2px", "solid", "rgb(225, 29, 72)", "0.6"]);
    await sleep(300);
    await composite(`10-type-shape-${mode}`);
    // The ghost button's ring is a shadow: read-only, with Copy.
    await pickAt("button.ghost", "middle");
    await until(() => inspector(`value("Text") === "Watch the demo"`), 10_000, "the ghost button selected");
    assert.equal(await inspector(`!!root.querySelector('button[aria-label="Copy shadow"]') && root.textContent.includes("inset")`), true);
    await sleep(300);
    await composite(`11-shadow-${mode}`);
    // A container's text is its children's, which the page cannot write, so it has no Text field.
    await pickAt("#ctas", "end");
    await until(() => inspector(`root.querySelector(".dm-tagchip")?.textContent.includes("ctas")`), 10_000, "the flex row selected");
    assert.deepEqual(await inspector(`[!!root.querySelector('[aria-label="Text"]'), [...root.querySelectorAll(".dm-sec-t")].map((t) => t.textContent).slice(0, 4)]`),
      [false, ["Layout", "Type", "Colour", "Shape"]]);
    await page.eval("document.querySelector('button[aria-label=Reload]').click()");
    await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode ended by the reload");
    await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).opacity === "1"'), 10_000, "reloaded page");
  }

  // The change list: edits kept across picks, a dot on the element left behind, × putting the page's value
  // back, and one Send carrying every element.
  for (const mode of ["light", "dark"]) {
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await sleep(350);
    step(`change list, ${mode}`);
    const clearDrafts = () => page.eval(`(() => { for (const t of document.querySelectorAll('.composer-input')) { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ""); t.dispatchEvent(new Event("input", { bubbles: true })); } })()`);
    await clearDrafts();
    await clickAt(await pickTrial());
    await until(() => inspector(`value("Corner radius") !== undefined`), 10_000, "the button selected");
    await setField("Corner radius", "Full");
    await pickAt("h1", "middle");
    await until(() => inspector(`root.querySelector(".dm-tagchip")?.textContent === "h1"`), 10_000, "the heading selected");
    await setField("Font size", "52");
    await until(() => browser.eval('getComputedStyle(document.querySelector("h1")).fontSize === "52px"'), 5_000, "the heading's size on the page");
    assert.equal(await browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius'), "9999px", "the button's edit survived the next pick");
    const tab = () => page.eval(`document.querySelector('.dm-tabs-seg input[value=changes]')?.closest("label").textContent`);
    assert.equal(await tab(), "Changes2");
    // One dot, at the button's top right, wherever the bigger heading pushed it.
    const dotAt = () => inAsk(`(() => { const dots = [...root.querySelectorAll(".dot")].map((d) => d.getBoundingClientRect()), r = document.querySelector("#trial").getBoundingClientRect();
      return { dots: dots.map((d) => [Math.round(d.left), Math.round(d.top)]), button: [Math.round(r.right - 2), Math.round(r.top - 6)] }; })()`);
    await until(async () => { const at = await dotAt(); return at.dots.length === 1 && Math.abs(at.dots[0][0] - at.button[0]) <= 1 && Math.abs(at.dots[0][1] - at.button[1]) <= 1; }, 5_000,
      "one pending dot on the button").catch(async (error) => { console.log("DOTS", JSON.stringify(await dotAt())); throw error; });
    // The heading's Ask box covers the button's top right in this fixture, so pick the logo (no edit) to
    // see both dots, then pick the heading again: its edited size comes back in Element.
    await page.eval(`document.querySelectorAll('.toast-close').forEach((b) => b.click())`);
    await pickAt("nav b", "middle");
    await until(() => inAsk(`root.querySelectorAll(".dot").length === 2`), 5_000, "a dot on the heading and the button");
    await sleep(300);
    await composite(`12-dots-${mode}`);
    await pickAt("h1", "middle");
    await until(() => inspector(`root.querySelector(".dm-tagchip")?.textContent === "h1" && value("Font size") === "52"`), 10_000, "the heading again, with its edited size");
    assert.equal(await inspector(`root.querySelector('[aria-label="Font size"]').closest(".dm-field").hasAttribute("data-edited")`), true);
    await sleep(300);
    await composite(`12-element-${mode}`);
    const tracking = await browser.eval('getComputedStyle(document.querySelector("h1")).letterSpacing');
    await setField("Letter spacing", "2");
    await until(() => browser.eval('getComputedStyle(document.querySelector("h1")).letterSpacing === "2px"'), 5_000, "the heading's tracking on the page");
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=changes]').click()`);
    await until(() => page.eval(`document.querySelectorAll(".dm-insp .dm-group").length === 2`), 5_000, "two groups on Changes");
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(".dm-insp .dm-group-h")].map((h) => h.firstChild.textContent)`), ["Heading", "Button"]);
    assert.equal(await tab(), "Changes3");
    await page.eval(`document.querySelectorAll('.toast-close').forEach((b) => b.click())`);
    await sleep(300);
    await composite(`13-changes-${mode}`);
    await page.eval(`document.querySelector('.dm-insp button[aria-label="Drop the tracking edit"]').click()`);
    await until(() => browser.eval(`getComputedStyle(document.querySelector("h1")).letterSpacing === ${JSON.stringify(tracking)}`), 5_000, "the page's own tracking back");
    assert.equal(await browser.eval('getComputedStyle(document.querySelector("h1")).fontSize'), "52px", "the heading's other edit stays");
    await until(async () => (await tab()) === "Changes2", 5_000, "the count down to 2");
    await page.eval(SEND_TO_PROMPTER);
    const draft = await until(() => page.eval(`[...document.querySelectorAll('.composer-input')].map((t) => t.value).find((v) => v.includes("Make these design changes to them"))`), 5_000, "both elements in the prompter");
    assert.equal(draft.match(/@\[/g)?.length, 2, "a chip for each element");
    assert.match(draft, /- Size: 44 → 52/);
    assert.match(draft, /- Radius: 6 → Full/);
    assert.equal(await tab(), "Changes");
    await clearDrafts();
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=element]').click()`);
    await page.eval("document.querySelector('button[aria-label=Reload]').click()");
    await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode ended by the reload");
    await until(() => browser.eval('getComputedStyle(document.querySelector("h1")).fontSize === "44px"'), 10_000, "reloaded page");
  }

  step("ask from the page");
  // Ask from the page's box: Return applies through the session.
  await clickAt(await pickTrial());
  await until(() => inAsk(`!!root.querySelector(".ask")`), 10_000, "Ask box");
  const input = await inAsk(`(() => { const r = root.querySelector("textarea").getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; })()`);
  await clickAt(input);
  await browser.send("Input.insertText", { text: prompt });
  await browser.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await browser.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  const request = await until(async () => (await call("sessions.events", { id: session.id })).find((e) => e.event.type === "permission_request"), 20_000, "fake edit permission");
  const running = await call("browsers.designRuns");
  assert.deepEqual(running.map((run) => [run.sessionId, run.targetFile]), [[session.id, "index.html"]]);
  await until(() => inAsk(`root.querySelector(".ask").hasAttribute("data-pending") && root.querySelector(".working").textContent.includes("Editing index.html")`), 10_000, "the Ask box shows the running edit");
  await until(() => page.eval(`document.querySelector(".dm-running-c")?.textContent === "1"`), 10_000, "running card");
  await sleep(300);
  await composite("04-applying-dark");
  await call("sessions.respondPermission", { id: session.id, requestId: request.event.payload.requestId, decision: "allow" });
  const versions = () => call("browsers.designVersions", { sessionId: session.id });
  await until(async () => (await versions())[0]?.applied, 20_000, "applied version");
  assert.match(readFileSync(fixture, "utf8"), /border-radius:40px/);
  await until(() => page.eval(`!document.querySelector(".dm-running")`), 10_000, "the running card gone");
  // Versions sits under the change list, on the Changes tab.
  await page.eval(`document.querySelector('.dm-tabs-seg input[value=changes]').click()`);
  await until(() => page.eval(`[...document.querySelectorAll(".dm-v-pill")].some((p) => p.textContent === "v2" && p.hasAttribute("data-on"))`), 10_000, "v2 current in the inspector's Versions");
  await until(() => inAsk(`!root.querySelector(".ask").hasAttribute("data-pending")`), 10_000, "the Ask box back to asking");
  await composite("05-applied-dark");
  step("undo");
  // The page already reads 6px here, and the restore reloads it when it finishes: wait for the new
  // document, or that reload lands on top of the next step's navigation.
  await browser.eval("window.__beforeUndo = true");
  await page.eval(`document.querySelector('button[aria-label="Undo design edit"]').click()`);
  await until(() => browser.eval('!window.__beforeUndo && document.readyState === "complete" && getComputedStyle(document.querySelector("#trial")).borderRadius === "6px"'), 15_000, "restored original radius");
  await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode ended by the undo's reload");
  // Shift-click adds to the selection; the Ask box's Comment keeps a comment in Changes; × on a re-picked
  // element reads it off the page again; Apply sends every element and the comment in one ask.
  for (const mode of ["light", "dark"]) {
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await sleep(350);
    step(`select several and comment, ${mode}`);
    await clickAt(await pickTrial());
    await until(() => page.eval(`document.querySelector('.dm-tabs-seg') !== null`), 10_000, "the column's head");
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=element]').click()`);
    await until(() => inspector(`value("Corner radius") !== undefined`), 10_000, "the button selected");
    const heading = await browser.eval(`(() => { const r = document.querySelector("h1").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...heading, modifiers: 8 });
    await sleep(250);
    for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, ...heading, button: "left", clickCount: 1, modifiers: 8 });
    await until(() => inAsk(`root.querySelector(".target")?.textContent === "2 elements"`), 10_000, "the chip counting both elements");
    assert.deepEqual(await inAsk(`[root.querySelectorAll(".sel").length, root.querySelectorAll(".also").length]`), [1, 1], "an outline on each selected element");
    const outlined = await inAsk(`(() => { const a = root.querySelector(".also").getBoundingClientRect(), r = document.querySelector("#trial").getBoundingClientRect();
      return Math.abs(a.left - (r.left - 4)) <= 1 && Math.abs(a.top - (r.top - 4)) <= 1; })()`);
    assert.equal(outlined, true, "the first element keeps its outline");
    await page.eval(`document.querySelectorAll('.toast-close').forEach((b) => b.click())`);
    await sleep(300);
    await composite(`14-several-${mode}`);
    // Comment on: Return keeps what was typed in Changes instead of sending it.
    await inAsk(`root.querySelector('[aria-label="Keep it as a comment"]').click()`);
    assert.equal(await inAsk(`root.querySelector('[aria-label="Keep it as a comment"]').getAttribute("aria-pressed")`), "true");
    const field = await inAsk(`(() => { const r = root.querySelector("textarea").getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 }; })()`);
    await clickAt(field);
    await browser.send("Input.insertText", { text: COMMENT });
    await browser.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await browser.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await until(() => page.eval(`document.querySelector('.dm-foot-t')?.textContent === "1 comment"`), 5_000, "the comment counted in the foot");
    // × on a re-picked element: its Element field reads the page's value again.
    await pickAt("#trial", "middle");
    await until(() => inspector(`root.querySelector(".dm-tagchip")?.textContent.startsWith("button") && value("Corner radius") !== undefined`), 10_000, "the button alone");
    await setField("Corner radius", "Full");
    await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius === "9999px"'), 5_000, "the button's radius on the page");
    await pickAt("h1", "middle");
    await until(() => inspector(`root.querySelector(".dm-tagchip")?.textContent === "h1"`), 10_000, "the heading selected");
    await pickAt("#trial", "middle");
    await until(() => inspector(`root.querySelector(".dm-tagchip")?.textContent.startsWith("button") && value("Corner radius") === "Full"`), 10_000, "the button again, with its edit");
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=changes]').click()`);
    await until(() => page.eval(`!!document.querySelector('.dm-insp button[aria-label="Drop the radius edit"]')`), 5_000, "the radius row");
    await page.eval(`document.querySelector('.dm-insp button[aria-label="Drop the radius edit"]').click()`);
    await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius === "6px"'), 5_000, "the page's own radius back");
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=element]').click()`);
    await until(() => inspector(`value("Corner radius") === "6"`), 5_000, "the Element field read again from the page")
      .catch(async (error) => { console.log("RADIUS", await inspector(`value("Corner radius")`)); throw error; });
    await setField("Corner radius", "Full");
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=changes]').click()`);
    await until(() => page.eval(`document.querySelector(".dm-insp .dm-comment")?.textContent === ${JSON.stringify(COMMENT)}`), 5_000, "the comment row on Changes");
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(".dm-insp .dm-change")].map((r) => r.textContent)`), ["Radius6Full", COMMENT]);
    assert.equal(await page.eval(`document.querySelector('.dm-foot-t').textContent`), "1 edit and 1 comment to index.html");
    await page.eval(`document.querySelectorAll('.toast-close').forEach((b) => b.click())`);
    await sleep(300);
    await composite(`15-comment-${mode}`);
    if (mode === "dark") {
      step("apply with the model");
      const asked = async () => (await call("sessions.events", { id: session.id })).filter((e) => e.event.type === "user_message").map((e) => e.event.payload.text);
      const before = (await asked()).length;
      const cards = async () => (await call("sessions.events", { id: session.id })).filter((e) => e.event.type === "permission_request");
      const seen = (await cards()).length;
      await page.eval(`[...document.querySelectorAll('.dm-foot .btn')].find((b) => b.textContent.startsWith("Apply with")).click()`);
      const card = await until(async () => (await cards())[seen], 20_000, "the fake agent's edit");
      const sent = (await asked()).slice(before);
      assert.equal(sent.length, 1, "one ask");
      assert.match(sent[0], /^Make these design changes to them in the source:\nButton \(#trial\):\n- Radius: 6 → Full\nHeading \([^)]+\):\n- Comment: Feels heavy next to the lede\. Try semibold\.$/);
      assert.equal(await page.eval(`document.querySelector('.dm-tabs-seg input[value=changes]').closest("label").textContent`), "Changes");
      await call("sessions.respondPermission", { id: session.id, requestId: card.event.payload.requestId, decision: "allow" });
      await until(async () => (await call("browsers.designRuns")).length === 0, 20_000, "the applied edit finished");
      // Put the checkout back as the steps after this one expect it.
      await until(async () => (await call("browsers.designRestore", { sessionId: session.id, direction: "undo" })).restored, 20_000, "the applied edit undone");
      await until(async () => readFileSync(fixture, "utf8").includes(original), 10_000, "the fixture back to its original");
    }
    await page.eval("document.querySelector('button[aria-label=Reload]').click()");
    await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode ended by the reload");
    await until(() => browser.eval('document.readyState === "complete" && !!document.querySelector("#trial")'), 10_000, "reloaded page");
  }

  // The Design tab: Figma's and Paper's cards with nothing connected, with Paper Desktop's server added
  // but not answering, and with the stub answering on Paper Desktop's port. Connect and Try again are
  // pressed in the tab and must reach the server.
  const cards = () => page.eval(`[...document.querySelectorAll(".dm-insp .dm-cxc")].map((c) => {
    const r = c.getBoundingClientRect();
    const a = c.querySelector(".dm-cxc-a");
    return { name: c.querySelector(".dm-cxc-n").textContent, line: a.textContent, button: c.querySelector(".btn")?.textContent ?? null, h: Math.round(r.height), w: Math.round(r.width),
      lines: Math.round(a.getBoundingClientRect().height / parseFloat(getComputedStyle(a).lineHeight)), tip: c.querySelector(".btn")?.title ?? null,
      corner: parseFloat(getComputedStyle(c.querySelector(".brand")).borderTopLeftRadius) };
  })`);
  const press = (name, label) => page.eval(`(() => {
    const button = [...document.querySelectorAll(".dm-insp .dm-cxc")].find((c) => c.querySelector(".dm-cxc-n").textContent === ${JSON.stringify(name)})?.querySelector(".btn");
    if (button?.textContent !== ${JSON.stringify(label)}) return false;
    button.click();
    return true;
  })()`);
  const paperRow = async () => (await call("mcp.list", { spaceId: space.id })).servers.find((s) => s.name === "realm-paper-desktop") ?? null;
  const designTab = async (shot, expect) => {
    for (const mode of ["light", "dark"]) {
      await call("settings.set", { key: "ui.theme", value: mode });
      await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
      await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.disabled === false`), 20_000, "enabled Design button");
      await page.eval(`document.querySelector('button[aria-label="Design mode"]').getAttribute("aria-pressed") === "false" && document.querySelector('button[aria-label="Design mode"]').click()`);
      await until(() => page.eval(`!!document.querySelector('.dm-tabs-seg input[value=design]')`), 10_000, "the column's head");
      await page.eval(`document.querySelector('.dm-tabs-seg input[value=design]').click()`);
      const drawn = await until(async () => { const got = await cards(); return expect(got) ? got : null; }, 20_000, `the Design tab's cards, ${shot}`)
        .catch(async (error) => { console.log("CARDS", JSON.stringify(await cards())); throw error; });
      // The session is Claude's, but its tools list no claude.ai Figma connector, so the card offers Figma
      // desktop and only its tooltip says a Claude session can use claude.ai's.
      const figmaCard = drawn.at(0);
      if (!figmaReady) {
        assert.deepEqual([figmaCard.name, figmaCard.line, figmaCard.button], ["Figma desktop", "Needs Figma's MCP server on.", "Connect"]);
        assert.match(figmaCard.tip, /A Claude session can also use claude\.ai's Figma connector/);
      }
      for (const c of drawn) {
        assert.ok(c.h >= 40 && c.w >= 240, `${c.name}'s card is drawn: ${c.w} x ${c.h}`);
        assert.ok(c.corner > 0, `${c.name}'s logo has rounded corners`);
        assert.ok(c.lines <= 2, `${c.name}'s line keeps to two lines: ${c.lines} lines for "${c.line}"`);
      }
      console.log(`CARDS ${shot}-${mode} ${JSON.stringify(drawn)}`);
      await page.eval(`document.querySelectorAll('.toast-close').forEach((b) => b.click())`);
      await sleep(300);
      await composite(`${shot}-${mode}`);
    }
  };
  let figmaReady = false;
  step("design tab, nothing connected");
  const paperIs = (got, line, button) => got.length === 2 && got[1].line === line && got[1].button === button;
  await designTab("20-design-none", (got) => paperIs(got, "Needs Paper open with a file.", "Connect"));
  assert.equal(await page.eval(`document.querySelector(".dm-insp .dm-empty-cap")?.textContent`), "Connect Figma or Paper to bring a frame in.");
  step("design tab, Paper desktop offline");
  assert.equal(await paperRow(), null, "no Paper row before Connect");
  assert.equal(await press("Paper desktop", "Connect"), true, "Connect on Paper's card");
  const added = await until(paperRow, 10_000, "the Paper desktop row Connect added");
  assert.equal(added.url, "http://127.0.0.1:29979/mcp");
  // The tab asks the hub for the new row's tools, which connects it. Nothing answers on Paper Desktop's
  // port yet, so the row is offline.
  await until(async () => ["error", "circuit_open"].includes((await paperRow()).status), 20_000, "the Paper row offline");
  await designTab("21-design-offline", (got) => paperIs(got, "Paper isn't open with a file.", "Try again"));
  step("design tab, Paper desktop ready");
  paperStub = await startPaperStub(app.scratch);
  assert.equal(await press("Paper desktop", "Try again"), true, "Try again on Paper's card");
  // Try again drops the failed client and asks for the tools again, which reach the stub.
  await until(async () => (await paperRow()).status === "connected", 20_000, "the Paper row connected");
  assert.ok(paperStub.lines.includes("rpc tools/list"), "the hub listed the stub's tools");
  await designTab("22-design-ready", (got) => paperIs(got, "Ready · 1 tool", null));
  assert.equal(await page.eval(`document.querySelector(".dm-insp .dm-empty-cap")?.textContent`), "Connect Figma desktop to bring a frame in.");

  // A Figma frame: a stub stands in for Figma desktop's server on a free port, answering for frame 12:408
  // with a picture of the fixture page. A pasted link lands as a row with that picture, and Match this
  // frame asks the session's agent with the link, the screenshot and the design context.
  step("design tab, a Figma frame");
  const frameShot = (await browser.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: 1120, height: 800, scale: 0.5 } })).data;
  figmaStub = await startMcpStub(app.scratch, { name: "figma", port: await freePort(),
    tools: ["get_metadata", "get_screenshot", "get_design_context"].map((name) => ({ name, inputSchema: { type: "object" } })),
    results: {
      get_metadata: { content: [{ type: "text", text: '<frame id="12:408" name="Hero / Desktop" x="0" y="0" width="1120" height="800" />' }] },
      get_screenshot: { content: [{ type: "image", data: frameShot, mimeType: "image/png" }] },
      get_design_context: { content: [{ type: "text", text: 'export function Hero() { return <button data-node-id="12:408" className="rounded-full bg-[#3b5bdb] px-[24px] py-[12px] text-[15px]">Start trial</button>; }' }] },
    } });
  const figmaRow = await call("mcp.add", { spaceId: space.id, name: "realm-figma-desktop", transport: "http", url: `http://127.0.0.1:${figmaStub.port}/mcp` });
  await call("mcp.tools.list", { id: figmaRow.id });
  figmaReady = true;
  const FIGMA_LINK = "https://www.figma.com/design/abc123/Fieldnote?node-id=12-408";
  const asked = async () => (await call("sessions.events", { id: session.id })).filter((e) => e.event.type === "user_message").map((e) => e.event.payload);
  for (const mode of ["light", "dark"]) {
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await sleep(350);
    // Design mode is on from the cards above: turn it off so a fresh pick selects the trial button, then
    // open the Design tab afresh so it reads the new row.
    if (await page.eval(`document.querySelector('button[aria-label="Design mode"]').getAttribute("aria-pressed") === "true"`)) {
      await page.eval(`document.querySelector('button[aria-label="Design mode"]').click()`);
      await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode off");
    }
    await clickAt(await pickTrial());
    await until(() => page.eval(`!!document.querySelector('.dm-tabs-seg input[value=element]')`), 10_000, "the column's head");
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=element]').click()`);
    await sleep(200);
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=design]').click()`);
    await until(async () => (await cards()).at(0)?.line.startsWith("Ready"), 20_000, "Figma desktop ready on its card");
    if (mode === "light") {
      await until(() => page.eval(`!!document.querySelector('.dm-insp input[aria-label="Figma link"]')`), 10_000, "the link field");
      assert.ok(await page.eval(`[...document.querySelectorAll('.dm-insp .dm-linkfield .btn')].some((b) => b.textContent === "Use selection")`), "Use selection beside the field");
      await page.eval(`(() => {
        const field = document.querySelector('.dm-insp input[aria-label="Figma link"]');
        field.focus();
        const data = new DataTransfer();
        data.setData("text/plain", ${JSON.stringify(FIGMA_LINK)});
        field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      })()`);
    }
    const row = await until(() => page.eval(`(() => {
      const r = document.querySelector('.dm-insp .dm-frame');
      const img = r?.querySelector('.dm-frame-thumb img');
      return r && img?.complete && img.naturalWidth > 0
        ? { name: r.querySelector('.dm-frame-n').textContent, where: r.querySelector('.dm-frame-a').textContent, clipped: [...r.querySelectorAll('.dm-frame-n, .dm-frame-w')].some((t) => t.scrollWidth > t.clientWidth), on: r.hasAttribute('data-on'), w: img.naturalWidth } : null;
    })()`), 20_000, "the frame's row with its picture")
      .catch(async (error) => { console.log("FRAME", await page.eval(`document.querySelector('.dm-insp')?.innerText`)); throw error; });
    assert.deepEqual([row.name, row.where, row.on], ["Hero / Desktop", "Fieldnote · node 12:408", true]);
    assert.equal(row.clipped, false, "the row's name and its file and node show whole in the 300px column");
    for (const tool of ["get_metadata", "get_screenshot", "get_design_context"]) {
      assert.ok(figmaStub.lines.includes(`call ${tool} {"nodeId":"12:408"}`), `Realm called ${tool} on the link's node`);
    }
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('.dm-foot .btn')].map((b) => b.textContent)`), ["Send to prompter", "Match this frame"]);
    assert.ok(await page.eval(`document.querySelector('.dm-foot .btn.primary')?.textContent === "Match this frame"`), "Match this frame is the primary");
    await page.eval(`document.querySelectorAll('.toast-close').forEach((b) => b.click())`);
    await sleep(300);
    await composite(`23-design-frame-${mode}`);

    // Compare. Its four words, the link's hint, the Differences rows and the foot's buttons are measured inside the 300px column at
    // the smallest, usual and largest text sizes (12, 14 and 18px, the column's widest to narrowest for its
    // words), in Realm's face and the system's.
    step(`compare, ${mode}`);
    const fit = () => page.eval(`(() => {
      const seg = document.querySelector('.dm-insp fieldset.dm-compare-seg');
      const field = document.querySelector('.dm-insp input[aria-label="Figma link"]');
      const foot = document.querySelector('.dm-insp .dm-foot');
      if (!seg || !field || !foot) return null;
      const box = seg.getBoundingClientRect();
      const segments = [...seg.querySelectorAll('.seg-opt')].map((o) => {
        const r = o.getBoundingClientRect();
        const ink = o.querySelector('svg') ?? [...o.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
        let lines = 1, w;
        if (ink.nodeType === 3) { const range = document.createRange(); range.selectNodeContents(ink); const rs = [...range.getClientRects()].filter((x) => x.width > 0); lines = new Set(rs.map((x) => Math.round(x.top))).size; w = range.getBoundingClientRect(); }
        else w = ink.getBoundingClientRect();
        return { word: o.querySelector('input').getAttribute('aria-label'), left: +(w.left - r.left).toFixed(1), right: +(r.right - w.right).toFixed(1), lines,
          inside: r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && w.left >= r.left - 0.5 && w.right <= r.right + 0.5 };
      });
      const style = getComputedStyle(field);
      const measure = document.createElement('canvas').getContext('2d');
      measure.font = style.font;
      const hint = { text: field.placeholder, width: Math.ceil(measure.measureText(field.placeholder).width), room: field.clientWidth, ellipsis: style.textOverflow, nowrap: style.whiteSpace };
      const f = foot.getBoundingClientRect(), fs = getComputedStyle(foot);
      const buttons = [...foot.querySelectorAll('.btn')].map((b) => {
        const r = b.getBoundingClientRect(), label = b.querySelector('span');
        return { text: b.textContent, inside: r.left >= f.left + parseFloat(fs.paddingLeft) - 0.5 && r.right <= f.right - parseFloat(fs.paddingRight) + 0.5,
          whole: !label || label.scrollWidth <= label.clientWidth };
      });
      const insp = document.querySelector('.dm-insp').getBoundingClientRect();
      const diffs = [...document.querySelectorAll('.dm-insp .dm-diff')].map((d) => ({ name: d.getAttribute('aria-label'),
        whole: [...d.querySelectorAll('.dm-diff-v > *')].every((t) => t.scrollWidth <= t.clientWidth + 0.5 && t.getBoundingClientRect().right <= insp.right) }));
      return { glyphs: seg.hasAttribute('data-glyphs'), column: Math.round(insp.width), segments, hint, buttons, diffs, face: getComputedStyle(seg).fontFamily };
    })()`);
    const measured = [];
    for (const face of ["realm", "system"]) {
      for (const [size, scale] of [[12, 12 / 14], [14, 1], [18, 18 / 14]]) {
        await page.eval(`(() => { const s = document.documentElement.style; s.setProperty("--ui-text-scale", "${scale}"); ${face === "system" ? 's.setProperty("--font-ui", "system-ui, -apple-system, sans-serif")' : 's.removeProperty("--font-ui")'}; })()`);
        await sleep(250);
        const got = await until(fit, 10_000, "Compare, the hint and the foot");
        measured.push({ mode, face, size, ...got });
        console.log(`MEASURE ${mode} ${face} ${size}px ${JSON.stringify(got)}`);
        for (const sgm of got.segments) {
          assert.ok(sgm.inside, `${face} ${size}px: ${sgm.word} sits inside its segment and the control`);
          assert.equal(sgm.lines, 1, `${face} ${size}px: ${sgm.word} is one line`);
        }
        if (!got.glyphs) {
          const sides = got.segments.flatMap((sgm) => [sgm.left, sgm.right]);
          assert.ok(Math.max(...sides) - Math.min(...sides) <= 1.5, `${face} ${size}px: the same room round every word (${sides.join(", ")})`);
        }
        assert.equal(got.hint.text, "Paste a Figma link");
        assert.deepEqual([got.hint.ellipsis, got.hint.nowrap], ["ellipsis", "nowrap"], "the hint is one line, cut with an ellipsis if it must be");
        for (const b of got.buttons) assert.ok(b.inside, `${face} ${size}px: ${b.text} stays inside the foot's padding`);
        assert.ok(got.diffs.length > 0, "the Differences list is under Compare");
        for (const d of got.diffs) assert.ok(d.whole, `${face} ${size}px: ${d.name} shows whole`);
        const r = await page.eval(`(() => { const r = document.querySelector('.dm-insp').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
        const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 1 } });
        writeFileSync(join(out, `24-compare-control-${face}-${size}px-${mode}.png`), Buffer.from(data, "base64"));
      }
    }
    writeFileSync(join(out, `compare-measures-${mode}.json`), JSON.stringify(measured, null, 2) + "\n");
    await page.eval(`(() => { const s = document.documentElement.style; s.removeProperty("--ui-text-scale"); s.removeProperty("--font-ui"); })()`);
    await sleep(250);
    const chooseCompare = (word) => page.eval(`document.querySelector('.dm-insp fieldset.dm-compare-seg input[aria-label=${JSON.stringify(word)}]').click()`);
    const inPage = () => browser.eval(`(() => { const h = document.querySelector("realm-design-compare"); const img = h?.shadowRoot.querySelector(".frame img"); return h ? { mode: h.dataset.mode, ready: !!img?.complete && img.naturalWidth > 0, opacity: h.shadowRoot.querySelector(".frame").style.opacity, clip: h.shadowRoot.querySelector(".frame").style.clipPath, w: h.getBoundingClientRect().width } : null; })()`);
    await chooseCompare("Overlay");
    await until(async () => (await inPage())?.ready && (await inPage()).mode === "overlay", 10_000, "the frame over the page");
    assert.equal((await inPage()).opacity, "0.5");
    assert.equal(Math.round((await inPage()).w), await browser.eval(`document.documentElement.clientWidth`), "the frame covers the page at its width");
    assert.ok(await page.eval(`!!document.querySelector('.dm-insp input[aria-label="Frame opacity"]')`), "Overlay's opacity under the control");
    await composite(`25-compare-overlay-${mode}`);
    await chooseCompare("Swipe");
    await until(async () => (await inPage())?.mode === "swipe", 10_000, "Swipe on the page");
    assert.match((await inPage()).clip, /^inset\(0(px)? 50% 0(px)? 0(px)?\)$/, "the frame left of the line, at half");
    await composite(`26-compare-swipe-${mode}`);
    // The line has the keyboard once it is pressed; the arrows move it.
    const knob = await browser.eval(`(() => { const r = document.querySelector("realm-design-compare").shadowRoot.querySelector(".knob").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const at = () => browser.eval(`Number(document.querySelector("realm-design-compare")?.shadowRoot.querySelector(".knob").getAttribute("aria-valuenow"))`);
    await clickAt(knob);
    await until(() => browser.eval(`document.querySelector("realm-design-compare").shadowRoot.activeElement?.className === "knob"`), 5_000, "pressing the line gives its knob the keyboard");
    const pressed = await at();
    for (const type of ["rawKeyDown", "keyUp"]) await browser.send("Input.dispatchKeyEvent", { type, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39, modifiers: 8 });
    await until(async () => Math.abs((await at()) - Math.min(100, pressed + 10)) <= 1, 5_000, "Shift-Right moves the line a tenth");
    await chooseCompare("Side by side");
    await until(() => page.eval(`document.querySelector('.browser-compare-side img')?.complete === true && !!document.querySelector('.browser-stage[data-compare]')`), 10_000, "the frame beside the page");
    assert.equal(await inPage(), null, "Side by side draws nothing in the page");
    const halves = await page.eval(`[document.querySelector('.browser-compare-side').getBoundingClientRect().width, document.querySelector('.browser-view-host').getBoundingClientRect().width].map(Math.round)`);
    assert.ok(Math.abs(halves[0] - halves[1]) <= 1, `the frame's column is as wide as the page (${halves})`);
    await sleep(300);
    await composite(`27-compare-side-${mode}`);
    // Escape in the page takes Compare away, and design mode stays on.
    await chooseCompare("Overlay");
    await until(async () => (await inPage())?.ready, 10_000, "the frame over the page again");
    for (const type of ["rawKeyDown", "keyUp"]) await browser.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await until(async () => (await inPage()) === null && await page.eval(`document.querySelector('.dm-insp fieldset.dm-compare-seg input[aria-label="Off"]').checked`), 5_000, "Escape took Compare away");
    assert.equal(await page.eval(`document.querySelector('button[aria-label="Design mode"]').getAttribute("aria-pressed")`), "true", "the first Escape is Compare's alone");

    // Differences: what the frame's code states for its own node against the trial button. Use puts the
    // frame's radius on the page as an edit in Changes, with the tick; its × there takes it back.
    step(`differences, ${mode}`);
    const diffs = () => page.eval(`[...document.querySelectorAll('.dm-insp .dm-diff')].map((r) => ({ name: r.getAttribute('aria-label'), used: !!r.querySelector('[aria-label=Used]'),
      clipped: [...r.querySelectorAll('b, span')].some((t) => t.scrollWidth > t.clientWidth + 0.5) }))`);
    const listed = await until(async () => { const d = await diffs(); return d.length ? d : null; }, 10_000, "the differences")
      .catch(async (error) => { console.log("DIFF", await page.eval(`document.querySelector('.dm-insp')?.innerText`)); throw error; });
    console.log(`DIFFERENCES ${mode} ${JSON.stringify(listed)}`);
    const radiusRow = listed.find((d) => /^Button Radius: \S+ on the page, Full in the frame$/.test(d.name));
    assert.ok(radiusRow, "the frame's rounded-full differs from the page's radius");
    assert.ok(listed.some((d) => d.name === "Button Fill: 2F6BDF on the page, 3B5BDB in the frame"), "the frame's fill differs");
    for (const d of listed) assert.equal(d.clipped, false, `${d.name} shows whole`);
    await composite(`28-differences-${mode}`);
    await page.eval(`[...document.querySelectorAll('.dm-insp .dm-diff')].find((r) => r.getAttribute('aria-label').startsWith("Button Radius")).querySelector('button').click()`);
    await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius === "9999px"'), 5_000, "Use put the frame's radius on the page");
    await until(async () => (await diffs()).find((d) => d.name.startsWith("Button Radius"))?.used, 5_000, "the used row's tick");
    await composite(`29-differences-used-${mode}`);
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=changes]').click()`);
    await until(() => page.eval(`!!document.querySelector('.dm-insp button[aria-label="Drop the radius edit"]')`), 5_000, "Use's edit in Changes");
    await page.eval(`document.querySelector('.dm-insp button[aria-label="Drop the radius edit"]').click()`);
    await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius !== "9999px"'), 5_000, "× took the frame's radius back");
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=design]').click()`);
    await until(async () => (await diffs()).find((d) => d.name.startsWith("Button Radius"))?.used === false, 5_000, "Use is back on the row");
    if (mode === "dark") {
      step("match this frame");
      const before = (await asked()).length;
      const seen = (await call("sessions.events", { id: session.id })).filter((e) => e.event.type === "permission_request").length;
      await page.eval(`document.querySelector('.dm-foot .btn.primary').click()`);
      const sent = await until(async () => (await asked())[before], 20_000, "the Match ask");
      assert.equal(sent.text, "Match the button to the Figma frame Hero / Desktop.");
      assert.equal(sent.attachments.length, 1, "Realm's screenshot of the frame goes with the ask");
      assert.match(sent.attachments[0].path, /Hero.*Desktop\.png$/);
      // The fake agent answers an ask about the trial button with an edit; turn it down, and let the run end.
      const card = await until(async () => (await call("sessions.events", { id: session.id })).filter((e) => e.event.type === "permission_request")[seen]
        ?? ((await call("browsers.designRuns")).length === 0 ? "none" : null), 20_000, "the fake agent's answer");
      if (card !== "none") await call("sessions.respondPermission", { id: session.id, requestId: card.event.payload.requestId, decision: "deny" });
      await until(async () => (await call("browsers.designRuns")).length === 0, 20_000, "the Match ask finished");
    }
  }
  await page.eval(`document.querySelector('button[aria-label="Design mode"]').click()`);
  await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode off");

  // Any other site: the edits still show live, but the foot says they can't be saved there, with Copy changes.
  step("another site");
  const remote = `http://${remoteHost}:${server.address().port}/`;
  await page.eval(submit(".browser-pane input[aria-label=Address]", remote));
  const remoteTarget = await until(async () => (await app.targets()).find((candidate) => candidate.url === remote), 20_000, "the page under another name");
  browser.close();
  browser = bounded(await cdp(remoteTarget.webSocketDebuggerUrl));
  await browser.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const mode of ["light", "dark"]) {
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await sleep(350);
    await clickAt(await pickTrial());
    // The pane remembers its tab, and Versions left it on Changes.
    await until(() => page.eval(`!!document.querySelector('.dm-tabs-seg')`), 10_000, "the column's head");
    await page.eval(`document.querySelector('.dm-tabs-seg input[value=element]').click()`);
    await until(() => page.eval(`!!document.querySelector('.dm-insp [aria-label="Corner radius"]')`), 10_000, "inspector");
    await setField("Corner radius", "Full");
    await until(() => browser.eval('getComputedStyle(document.querySelector("#trial")).borderRadius === "9999px"'), 5_000, "live edit on the remote page")
      .catch(async (error) => {
        console.log("REMOTE", JSON.stringify(await browser.eval('[getComputedStyle(document.querySelector("#trial")).borderRadius, document.querySelector("#trial").outerHTML]')),
          JSON.stringify(await inspector(`[value("Corner radius"), root.querySelector(".dm-tagchip")?.textContent, document.querySelector(".browser-pane input[aria-label=Address]")?.value]`)));
        throw error;
      });
    await until(() => page.eval(`document.querySelector('.dm-foot[role=status]')?.textContent.includes("isn’t a localhost site") && !document.querySelector('.dm-foot .btn.primary')`), 5_000, "the can't-save notice");
    await sleep(300);
    await composite(`06-remote-${mode}`);
    await page.eval("document.querySelector('button[aria-label=Reload]').click()");
    await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.getAttribute("aria-pressed") === "false"`), 10_000, "design mode ended by the reload");
    await until(() => browser.eval('document.querySelector("#trial")?.textContent === "Start trial"'), 10_000, "reloaded remote page");
  }
  writeFileSync(join(out, "rects.json"), JSON.stringify(rects, null, 2) + "\n");
  console.log(`Verified design mode: live edits, the Layout section on a flex row and a block, Type and Shape edits, the change list across elements with its dot, × and one Send, Send to prompter, shift-click and Comment, × reading the page again, Apply with one ask, the in-page Ask, apply and undo, the Design tab's cards, a Figma frame's row, Compare (its words, the hint and the foot measured, the four states, the line's keys, Escape), Differences with Use and its undo, and Match this frame, and the can't-save notice off localhost. Proof: ${out}`);
} finally {
  browser?.close();
  ws?.close();
  await app?.stop();
  stopPaperStub(paperStub);
  stopMcpStub(figmaStub);
  server.close();
  rmSync(scratch, { recursive: true, force: true });
}
