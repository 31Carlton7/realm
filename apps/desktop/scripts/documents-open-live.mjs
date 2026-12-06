/**
 * Live check: a file clicked in a session's realm-file block shows in the Documents pane at once, even
 * when the pane holds many saved tabs, and the Documents home never shows in its place (#1058).
 *
 *   pnpm build && node apps/desktop/scripts/documents-open-live.mjs
 *
 * Boots the built app quietly on a scratch home. Writes thirty large notes into the space's folder and
 * saves them as the pane's tabs, then seeds a session whose reply ends in a realm-file block naming one
 * more note. With no Documents pane on screen, the card is clicked as a reader clicks it, and every
 * frame after is sampled for the note's text and for the home. Passes when the text is on screen
 * within 500 ms of the click and the home was in no frame and never in the DOM before it. Rows go to
 * results.json in LIVE_OUT_DIR / LIVE_OUT, with the opened note captured light and dark.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-documents-open-live");
fs.mkdirSync(OUT, { recursive: true });

const SAVED_TABS = 30;
const WITHIN_MS = 500;
const MARK = "Field survey, week two";
const TITLE = "Survey notes";

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}`);
  console.log(`  ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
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

/** A note of about 400 KB: a heading and many paragraphs, the kind of file that is slow to read. */
const bigNote = (n) => `# Saved note ${n}\n\n${"The survey team walked the eastern ridge and logged every marker it passed along the way. ".repeat(12).trim()}\n\n`.repeat(350);
const REPORT = `# ${MARK}\n\nThe team logged forty markers on the ridge and two at the creek.\n\n## Next\n\n- Recheck the creek markers\n- File the photos by site\n`;

/** Counts, from the click on, the frames that showed the note and those that showed the home. */
const SAMPLER = `(() => {
  const pane = () => [...document.querySelectorAll(".documents-pane")].find((p) => p.getBoundingClientRect().width > 0) ?? null;
  const s = window.__openCheck = { t0: performance.now(), frames: [], homeInDom: false, fileAt: null, paneAt: null, stop: false };
  const seen = () => {
    const p = pane();
    return { pane: !!p, home: !!p?.querySelector(".docs-home"), file: !!p?.querySelector(".documents-editor")?.textContent.includes(${JSON.stringify(MARK)}) };
  };
  new MutationObserver(() => { const v = seen(); if (v.home && s.fileAt === null) s.homeInDom = true; }).observe(document.body, { childList: true, subtree: true });
  const frame = () => {
    const v = seen(), t = Math.round(performance.now() - s.t0);
    s.frames.push({ t, ...v });
    if (v.pane && s.paneAt === null) s.paneAt = t;
    if (v.file && s.fileAt === null) s.fileAt = t;
    if (!s.stop) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return true;
})()`;

const app = await launchLiveApp({ name: "documents-open", args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
const page = app.page;

try {
  await setupLiveSpace(page, "Survey");
  // The first-run sidebar stays until the window is drawn again, and it hides sessions made over RPC.
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.eval(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute("data-window-inactive");
    hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = (await api.call("environments.list", { spaceId: space.id })).find((e) => e.kind === "primary").path;
  // Never a billed turn: the onboarding session goes to the fake agent, and nothing is sent to any.
  for (const s of await api.call("sessions.listAllFull", {})) await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" }).catch(() => {});

  fs.mkdirSync(path.join(root, "saved"), { recursive: true });
  const saved = Array.from({ length: SAVED_TABS }, (_, i) => `saved/note-${String(i + 1).padStart(2, "0")}.md`);
  saved.forEach((rel, i) => fs.writeFileSync(path.join(root, rel), bigNote(i + 1)));
  fs.mkdirSync(path.join(root, "notes"), { recursive: true });
  const report = path.join(root, "notes", "survey.md");
  fs.writeFileSync(report, REPORT);

  const { documentsId } = await api.call("documents.create", { spaceId: space.id });
  await api.call("documents.setTabs", { documentsId, openPaths: saved, activePath: saved[0] });

  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE, permissionMode: "default" });
  const at = Date.now() - 60_000;
  const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
  const events = [
    [at, "user_message", { text: "Write up this week's survey.", attachments: [] }],
    [at + 1_000, "status", { status: "running" }],
    [at + 4_000, "assistant_text", { messageId: "m1", text: `Wrote up the week.\n\n\`\`\`realm-file\n${report}\n\`\`\`\n` }],
    [at + 5_000, "status", { status: "idle" }],
  ];
  execFileSync("sqlite3", ["-cmd", ".timeout 5000", path.join(app.home, "realm.db"),
    `BEGIN;\n${events.map(([ts, type, payload]) => `INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (${q(session.id)}, ${ts}, ${q(type)}, ${q(JSON.stringify(payload))});`).join("\n")}\nCOMMIT;`]);

  await until(() => page.eval(`[...document.querySelectorAll(".item-row")].some((r) => r.textContent.includes(${JSON.stringify(TITLE)}))`), 20_000, "the session's row");
  await page.eval(`[...document.querySelectorAll(".item-row")].find((r) => r.textContent.includes(${JSON.stringify(TITLE)})).click()`);
  const CARD = `document.querySelector('.md-filecards button[aria-label^="Open survey.md"]')`;
  await until(() => page.eval(`!!${CARD}`), 20_000, "the realm-file card");
  await sleep(800);
  const before = await page.eval(`[...document.querySelectorAll(".documents-pane")].filter((p) => p.getBoundingClientRect().width > 0).length`);

  await page.eval(SAMPLER);
  await page.eval(`${CARD}.click()`);
  await until(() => page.eval(`window.__openCheck.fileAt !== null`), 30_000, "the note on screen").catch(() => {});
  await sleep(300);
  const s = await page.eval(`(() => { const s = window.__openCheck; s.stop = true; return { fileAt: s.fileAt, paneAt: s.paneAt, homeInDom: s.homeInDom, frames: s.frames }; })()`);
  const shown = s.fileAt === null ? s.frames : s.frames.filter((f) => f.t <= s.fileAt);
  const homeFrames = shown.filter((f) => f.home).length;
  const observed = { documentsPanesBeforeClick: before, savedTabs: SAVED_TABS, fileAtMs: s.fileAt, paneAtMs: s.paneAt, framesBeforeFile: shown.length, homeFrames, homeInDom: s.homeInDom };
  row(`the clicked note shows within ${WITHIN_MS} ms of the click`, before === 0 && s.fileAt !== null && s.fileAt <= WITHIN_MS, observed);
  row("the Documents home is never shown before the note", before === 0 && s.fileAt !== null && homeFrames === 0 && !s.homeInDom, observed);

  for (const theme of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: theme });
    await until(() => page.eval(`document.documentElement.dataset.mode === "${theme}"`), 5_000, `the ${theme} theme`);
    await sleep(600);
    await app.screenshot(path.join(OUT, `${theme}-opened.png`));
  }
  api.close();
} finally {
  await app.stop();
}
