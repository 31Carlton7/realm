/**
 * Live check: a sub-agent's cards reach its lead, and the lead's answers say so.
 *
 *   pnpm build && node apps/desktop/scripts/child-requests-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent. A lead in Full access runs
 * "Hand over a task that asks first": one sub-agent in Ask each time, which asks to run `ls` and then
 * which folder to start in. The check hands the lead each card's ids, and the lead answers both with
 * `agent_reply`. Then:
 *
 *   1. Rows: both answers are persisted with `answeredBy` naming the lead, and the sub-agent finishes.
 *   2. The sub-agent's transcript says "Allowed by its lead" on the call and "Answered by its lead" on
 *      the question.
 *   3. Settings ▸ General ▸ Sub-agents has the switch, on from the stored true the check wrote, then off
 *      once switched, which is what a fresh home shows.
 *
 * Captures each in One light and Atomize dark, to LIVE_OUT_DIR, unflattened (the window's material is not in the
 * DOM), with each face's page colour in pages.json. Every port is a free one. Nothing is billed.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-child-requests-live");
fs.mkdirSync(OUT, { recursive: true });
const LEAD = "Theme migration";
const pages = {};

const row = (name, pass, observed) => {
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
};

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

// Over http, so the paint worklet draws the squircles the screenshots show.
const httpPort = await freePort();
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
process.on("exit", () => web.kill());
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
// The sub-agent runs on the lead's default harness, Claude: the scripted agent stands in for it, so
// nothing is billed.
const app = await launchLiveApp({ name: "child-requests", rendererUrl, env: { REALM_FAKE_STANDS_IN: "claude,codex" } });
const page = app.page;

/** The owner's look in each face, and the page colour a viewer lays the PNG over. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const LOOKS = { light: "one", dark: ATOMIZE.id };
const faces = async (api, shoot) => {
  for (const [face, theme] of Object.entries(LOOKS)) {
    await api.call("settings.set", { key: `ui.themeName.${face}`, value: theme });
    await api.call("settings.set", { key: "ui.theme", value: face });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(face)} && document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 5_000, face);
    await sleep(400);
    pages[face] = await page.eval(`(() => {
      const c = document.createElement("canvas").getContext("2d");
      c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--page").trim();
      c.fillRect(0, 0, 1, 1);
      return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    })()`);
    fs.writeFileSync(path.join(OUT, "pages.json"), JSON.stringify(pages));
    await shoot(face);
  }
};

/** A box round `selector`'s element, `pad` wide. */
const boxOf = (selector, pad = 16) => page.eval(`(() => {
  const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
  return { x: Math.max(0, Math.floor(r.left) - ${pad}), y: Math.max(0, Math.floor(r.top) - ${pad}), width: Math.ceil(r.width) + ${pad * 2}, height: Math.ceil(r.height) + ${pad * 2} };
})()`);

const eventsOf = async (api, id) => (await api.call("sessions.events", { id, afterSeq: 0, limit: 2000 })).map((e) => e.event);

try {
  await setupLiveSpace(page, "Realm");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  // His dark theme is an imported one: put it in this home before the window loads it.
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  await api.call("settings.set", { key: "ui.themeName.dark", value: ATOMIZE.id });
  await page.send("Page.reload");
  await until(() => page.eval(`!!document.querySelector(".app") && !document.querySelector(".onboarding")`), 30_000, "the window after the theme");
  await sleep(1500);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });

  const [space] = await api.call("spaces.list", {});
  // Setup's first session runs a real engine; it goes before anything is typed, so nothing is billed.
  for (const s of await api.call("sessions.list", { spaceId: space.id })) {
    if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
  }
  // Off until the person turns it on: this check is the person turning it on.
  await api.call("settings.set", { key: "agents.leadsAnswerSubAgents", value: true });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: LEAD, permissionMode: "bypassPermissions" });
  const lead = session.id;
  await api.call("sessions.send", { id: lead, text: "Hand over a task that asks first.", attachments: [], mentions: [] });
  const child = await until(async () => (await api.call("delegation.children", { sessionId: lead })).children[0]?.session.id ?? null, 30_000, "the sub-agent");

  /** The next card the sub-agent is waiting on that nobody has answered, and that was not handed over
   *  already: the lead's answer to the last one may not have landed yet. */
  const handed = new Set();
  const nextCard = () => until(async () => {
    const evs = await eventsOf(api, child);
    const answered = new Set(evs.filter((e) => e.type === "permission_response").map((e) => e.payload.requestId));
    const card = evs.find((e) => e.type === "permission_request" && !answered.has(e.payload.requestId) && !handed.has(e.payload.requestId))?.payload ?? null;
    if (card) handed.add(card.requestId);
    return card;
  }, 30_000, "a card");

  const command = await nextCard();
  row("the sub-agent asks to run its command", command.toolName === "Bash", { toolName: command.toolName, title: command.title });
  await api.call("sessions.send", { id: lead, attachments: [], mentions: [],
    text: `Answer the sub-agent's card ${JSON.stringify({ handle: child, requestId: command.requestId, decision: "allow", note: "Listing the repo is the task" })}` });
  const question = await nextCard();
  row("then asks which folder", !!question.ask, { title: question.title });
  await api.call("sessions.send", { id: lead, attachments: [], mentions: [],
    text: `Answer the sub-agent's card ${JSON.stringify({ handle: child, requestId: question.requestId, answers: { [question.ask.questions[0].id]: "src" }, note: "The code comes first" })}` });

  await until(async () => (await eventsOf(api, child)).some((e) => e.type === "assistant_text" && e.payload.text.includes("starting in src")), 30_000, "the sub-agent finished");
  const responses = (await eventsOf(api, child)).filter((e) => e.type === "permission_response").map((e) => e.payload);
  row("both answers are the lead's, by name", responses.length === 2 && responses.every((r) => r.answeredBy?.kind === "lead" && r.answeredBy.sessionId === lead && r.answeredBy.title === LEAD), responses);
  row("the question's answer reached the sub-agent", responses[1]?.answers?.[question.ask.questions[0].id] === "src", responses[1]?.answers);

  // The sub-agent's own transcript, in the viewer its line in the lead's transcript opens.
  await until(() => page.eval(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${JSON.stringify(LEAD)}))`), 20_000, "the lead's row");
  await page.eval(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(LEAD)})).click(); return true; })()`);
  await until(() => page.eval(`!!document.querySelector('.transcript .delegation-line .tool-row')`), 15_000, "the sub-agent's line");
  await page.eval(`(() => { document.querySelector('.transcript .delegation-line .tool-row').click(); return true; })()`);
  await until(() => page.eval(`!!document.querySelector('.subagent-view')`), 15_000, "the sub-agent viewer");
  await until(() => page.eval(`[...document.querySelectorAll('.tool-meta')].some((s) => s.textContent === "Allowed by its lead")`), 15_000, "Allowed by its lead");
  await until(() => page.eval(`[...document.querySelectorAll('.question-answered-outcome')].some((s) => s.textContent === "Answered by its lead")`), 15_000, "Answered by its lead");
  const marks = await page.eval(`(() => ({
    call: [...document.querySelectorAll('.tool-meta')].find((s) => s.textContent === "Allowed by its lead")?.title ?? null,
    question: [...document.querySelectorAll('.question-answered-outcome')].find((s) => s.textContent === "Answered by its lead")?.title ?? null,
  }))()`);
  row("the call says its lead allowed it, and why", marks.call === `${LEAD} allowed it: Listing the repo is the task`, marks.call);
  row("the question says its lead answered it, and why", marks.question === `${LEAD} answered it: The code comes first`, marks.question);
  await page.eval(`(() => { document.querySelector('.question-answered').scrollIntoView({ block: "center" }); return true; })()`);
  await faces(api, async (face) => {
    const a = await boxOf(".question-answered");
    const call = await page.eval(`(() => { const r = [...document.querySelectorAll('.tool-meta')].find((s) => s.textContent === "Allowed by its lead").closest('.tool-card').getBoundingClientRect(); return { top: r.top - 16 }; })()`);
    const top = Math.max(0, Math.min(a.y, Math.floor(call.top)));
    await app.screenshot(path.join(OUT, `transcript-${face}.png`), { x: a.x, y: top, width: a.width, height: a.y + a.height - top });
  });

  // Settings ▸ General ▸ Sub-agents. Through the palette, typed: the window is quiet, so ⌘, never
  // reaches its menu.
  await page.eval(`(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true }));
    for (let i = 0; i < 40 && !document.querySelector(".palette input"); i++) await new Promise((r) => setTimeout(r, 25));
    const input = document.querySelector(".palette input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "settings");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    for (let i = 0; i < 40; i++) {
      const hit = [...document.querySelectorAll(".palette-list [role=option], .palette-list button")].find((b) => /open settings/i.test(b.textContent));
      if (hit) { hit.click(); break; }
      await new Promise((r) => setTimeout(r, 25));
    }
    return true;
  })()`);
  await until(() => page.eval(`!!document.querySelector(".settings-page-pane")`), 10_000, "settings");
  await page.eval(`(() => { const t = [...document.querySelectorAll(".settings-tab")].find((l) => l.textContent.trim() === "General"); (t?.querySelector("input") ?? t)?.click(); return true; })()`);
  await until(() => page.eval(`!!document.querySelector('[data-setting="leads-answer"]')`), 10_000, "the Sub-agents row");
  const toggle = await page.eval(`(() => { const s = document.querySelector('[data-setting="leads-answer"] input[role=switch]'); return { checked: s.checked, label: s.getAttribute("aria-label") }; })()`);
  row("Settings ▸ General has the switch, on from the stored true", toggle.checked && toggle.label === "Let leads answer their sub-agents", toggle);
  await page.eval(`document.querySelector('[data-setting="leads-answer"] input[role=switch]').click()`);
  await until(() => page.eval(`document.querySelector('[data-setting="leads-answer"] input[role=switch]').checked === false`), 5_000, "the switch off");
  const stored = await api.call("settings.get", { key: "agents.leadsAnswerSubAgents" });
  row("switching it off writes false", stored.value === false, stored);
  await page.eval(`document.querySelector('[data-setting="leads-answer"]').scrollIntoView({ block: "center" })`);
  await faces(api, async (face) => {
    const box = await page.eval(`(() => {
      const list = document.querySelector('[data-setting="leads-answer"]').closest(".settings-list");
      const head = list.previousElementSibling, a = head.getBoundingClientRect(), b = list.getBoundingClientRect();
      return { x: Math.floor(Math.min(a.left, b.left)) - 16, y: Math.floor(a.top) - 16, width: Math.ceil(b.width) + 32, height: Math.ceil(b.bottom - a.top) + 32 };
    })()`);
    await app.screenshot(path.join(OUT, `settings-${face}.png`), box);
  });
  api.close();
} finally {
  await app.stop();
  web.kill();
}
console.log(`captures in ${OUT}`);
