import { beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { tempDir } from "@realm/test-utils";
import { AGENT_VIEW_FILL_MESSAGE, AGENT_VIEW_SEND_MESSAGE, AGENT_VIEW_STATE_MESSAGE, AGENT_VIEW_LIVE_MESSAGE, CARD_FRAME_MODE, CARD_FRAME_PLACES, CARD_FRAME_WHERE, agentViewCsp } from "@realm/contracts";
import { AppViewServer } from "../apps/server";
import { cardDocument, cardPage, inlineAssets, libraryPage } from "./card-page";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const SECRET = "outside-the-board-secret";

let space: string;
let board: string;
let outside: string;

beforeEach(() => {
  const root = realpathSync(tempDir("card-page-"));
  space = join(root, "space");
  outside = join(root, "outside");
  board = join(space, "boards", "options.board");
  mkdirSync(join(board, "cards"), { recursive: true });
  mkdirSync(join(board, "assets", "dir.png"), { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(board, "assets", "hero.png"), PNG);
  writeFileSync(join(board, "assets", "Inter.woff2"), "woff2-bytes");
  writeFileSync(join(board, "assets", "app.js"), "alert(1)");
  writeFileSync(join(space, "beside.png"), SECRET);
  writeFileSync(join(outside, "secret.png"), SECRET);
  writeFileSync(join(outside, "card.html"), `<p>${SECRET}</p>`);
  symlinkSync(join(outside, "secret.png"), join(board, "assets", "out.png"));
  symlinkSync(join(board, "assets", "hero.png"), join(board, "assets", "same.png"));
  symlinkSync(join(outside, "card.html"), join(board, "cards", "linked.html"));
});

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
const dataPng = `data:image/png;base64,${PNG.toString("base64")}`;

describe("a screen card's local files", () => {
  it("are written in as data: URLs when they are inside the board", async () => {
    const html = await inlineAssets([
      `<img src="assets/hero.png">`,
      `<style>@font-face { font-family: I; src: url("assets/Inter.woff2") } .a { background: url(assets/hero.png) }</style>`,
      `<div style="background: url('assets/hero.png')"></div>`,
      `<svg><image href="assets/hero.png"/><use xlink:href="assets/hero.png#x"/></svg>`,
      `<img src="assets/same.png">`,
    ].join("\n"), board);
    expect(html).toContain(`<img src="${dataPng}">`);
    expect(html).toContain(`src: url(data:font/woff2;base64,${b64("woff2-bytes")})`);
    expect(html).toContain(`.a { background: url(${dataPng}) }`);
    expect(html).toContain(`<div style="background: url(${dataPng})"></div>`);
    expect(html).toContain(`<image href="${dataPng}"/>`);
    expect(html).toContain(`<use xlink:href="${dataPng}#x"/>`);
    // A link inside the board to a file inside the board is the same file.
    expect(html.split(dataPng)).toHaveLength(7);
  });

  it("are left as written, and unread, when they lead out of the board", async () => {
    const refs = [
      "../../beside.png", "../../../outside/secret.png", join(outside, "secret.png"), "assets/out.png",
      "assets/%2e%2e/%2e%2e/%2e%2e/beside.png", "assets/..%2f..%2f..%2fbeside.png", "file://" + join(outside, "secret.png"),
    ];
    const source = refs.map((r) => `<img src="${r}"><div style="background: url(${r})"></div>`).join("\n");
    const html = await inlineAssets(source, board);
    expect(html).toBe(source);
    expect(html).not.toContain(b64(SECRET));
  });

  it("are left alone when they are web addresses, links, scripts, folders or missing", async () => {
    const source = [
      `<img src="https://example.com/hero.png"><img src="//example.com/hero.png">`,
      `<a href="assets/hero.png">open</a>`,
      `<script src="assets/app.js"></script><img src="assets/app.js">`,
      `<img src="assets/dir.png"><img src="assets/missing.png">`,
    ].join("\n");
    expect(await inlineAssets(source, board)).toBe(source);
  });

  it("change nothing else in the card", async () => {
    const source = `<!-- kept -->\n<p class="x"  id=a>Hi &amp; bye</p>\n<img alt='hero'  src="assets/hero.png" width=10>\n<p>after</p>`;
    expect(await inlineAssets(source, board)).toBe(source.replace(`src="assets/hero.png"`, `src="${dataPng}"`));
  });
});

describe("a screen card's page", () => {
  it("starts with Realm's script and the light and dark schemes, and gives each of the card's scripts the nonce", () => {
    const html = cardDocument(`<link rel="preconnect" href="https://x.example"><meta http-equiv="refresh" content="0;url=https://x.example"><base href="https://x.example/">` +
      `<p>Plans</p><script nonce="theirs">go()</script>`, "abcdefghijklmnopqrstuv");
    expect(html.startsWith(`<!doctype html><meta charset="utf-8"><style>:root, [data-mode="light"] { color-scheme: light; } [data-mode="dark"] { color-scheme: dark; }</style><script nonce="abcdefghijklmnopqrstuv">(() => {`)).toBe(true);
    expect(html).toContain(`<script nonce="abcdefghijklmnopqrstuv" nonce="theirs">go()</script>`);
    expect(html).not.toMatch(/<link|<meta http-equiv|<base/);
    // No Realm theme or base styles: a screen is the person's product, not a Realm surface.
    expect(html).not.toContain("var(--");
  });

  it("has none of an agent view's bridge: no fill, send, live values or saved state", () => {
    const html = cardDocument("<p>x</p>", "abcdefghijklmnopqrstuv");
    for (const type of [AGENT_VIEW_FILL_MESSAGE, AGENT_VIEW_SEND_MESSAGE, AGENT_VIEW_STATE_MESSAGE, AGENT_VIEW_LIVE_MESSAGE]) expect(html).not.toContain(type);
    expect(html).not.toContain(`defineProperty(globalThis, "realm"`);
    expect(html).not.toMatch(/localStorage|indexedDB|document\.cookie/);
  });

  it("keeps every press from the page while the board picks, and gives them back with ⌥ held or pointer mode off", () => {
    const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(cardDocument("<p>x</p>", "abcdefghijklmnopqrstuv"))![1]!;
    const heard = new Map<string, ((e: unknown) => void)[]>();
    const parent = { postMessage: () => {} };
    runInContext(script, createContext({
      parent, document: { documentElement: { addEventListener: () => {} } }, Element: class {}, Node: class {},
      addEventListener: (type: string, on: (e: unknown) => void) => { heard.set(type, [...(heard.get(type) ?? []), on]); },
    }));
    const reachesPage = (type: string, altKey = false) => {
      let kept = false;
      for (const on of heard.get(type) ?? []) on({ type, altKey, target: null, preventDefault: () => {}, stopImmediatePropagation: () => { kept = true; } });
      return !kept;
    };
    const presses = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "touchstart", "touchend"];
    expect(presses.filter((type) => reachesPage(type))).toEqual([]);
    expect(presses.filter((type) => reachesPage(type, true))).toEqual(presses);
    heard.get("message")!.forEach((on) => on({ source: parent, data: { type: CARD_FRAME_MODE, pointer: false } }));
    expect(presses.filter((type) => reachesPage(type))).toEqual(presses);
  });

  it("says where the board's comments are pinned when asked, and again as the page scrolls, once a frame", () => {
    const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(cardDocument("<p>x</p>", "abcdefghijklmnopqrstuv"))![1]!;
    const heard = new Map<string, ((e: unknown) => void)[]>();
    const told: { type: string; places: { selector: string; rect: unknown }[] }[] = [];
    const frames: (() => void)[] = [];
    const parent = { postMessage: (m: (typeof told)[number]) => { if (m.type === CARD_FRAME_PLACES) told.push(m); } };
    runInContext(script, createContext({
      parent, Element: class {}, Node: class {}, requestAnimationFrame: (on: () => void) => frames.push(on),
      document: { documentElement: { addEventListener: () => {} }, querySelectorAll: () => [] },
      addEventListener: (type: string, on: (e: unknown) => void) => { heard.set(type, [...(heard.get(type) ?? []), on]); },
    }));
    const scroll = () => { heard.get("scroll")!.forEach((on) => on({ type: "scroll" })); frames.splice(0).forEach((draw) => draw()); };
    scroll();
    expect(told).toEqual([]);
    heard.get("message")!.forEach((on) => on({ source: parent, data: { type: CARD_FRAME_WHERE, selectors: ["#record"] } }));
    expect(told).toHaveLength(1);
    heard.get("scroll")!.forEach((on) => on({ type: "scroll" }));
    scroll();
    expect(told).toHaveLength(2);
    expect(told[1]!.places).toEqual([{ selector: "#record", rect: null }]);
  });

  it("is served on an agent view's host under the fixed policy", async () => {
    writeFileSync(join(board, "cards", "a.html"), `<p>One column</p><img src="assets/hero.png">`);
    const page = await cardPage(space, "boards/options.board", "cards/a.html", { imported: null, shipped: null });
    const nonce = /<script nonce="([^"]+)">/.exec(page.html)![1]!;
    expect(page.csp).toBe(agentViewCsp(nonce));
    expect(page.html).toContain(`<img src="${dataPng}">`);

    const server = new AppViewServer();
    const port = await server.listen();
    try {
      const { url, origin } = server.serveAgentView(page);
      expect(origin).toMatch(new RegExp(`^http://[0-9a-f]{16}\\.agent-view\\.localhost:${port}$`));
      const u = new URL(url);
      const res = await get(port, u.pathname, u.host);
      expect(res.status).toBe(200);
      const directives = String(res.headers["content-security-policy"]).split("; ");
      for (const d of ["default-src 'none'", "connect-src 'none'", "img-src data:", "font-src data:", "frame-src 'none'", "form-action 'none'", "webrtc 'block'", "sandbox allow-scripts"]) {
        expect(directives).toContain(d);
      }
      expect(res.headers["set-cookie"]).toBeUndefined();
    } finally { await server.close(); }
  });

  it("widens a library tile wrapper when a component overflows its cap", async () => {
    writeFileSync(join(board, "board.json"), JSON.stringify({ format: "realm-board/1", title: "Options", cards: [] }));
    const lib = join(board, "libraries", "wide");
    mkdirSync(join(lib, "c"), { recursive: true });
    writeFileSync(join(lib, "library.json"), JSON.stringify({
      id: "wide", name: "Wide", source: { kind: "file" }, license: { id: "test", scope: "board" }, styles: "styles.css",
      components: [{ name: "Banner", properties: {}, variants: [{ props: {}, file: "c/banner.html" }] }],
    }));
    writeFileSync(join(lib, "styles.css"), "");
    writeFileSync(join(lib, "c", "banner.html"), `<div style="width: 500px; height: 40px">Banner</div>`);
    const page = await libraryPage(space, "boards/options.board", "wide", { imported: null, shipped: null });
    const scripts = [...page.html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)];
    const fit = scripts.at(-1)![1]!;
    const style: Record<string, string> = {};
    const f = {
      scrollWidth: 500, clientWidth: 390, scrollHeight: 40, style,
      parentElement: { clientWidth: 260, clientHeight: 160, getBoundingClientRect: () => ({ left: 0, width: 260 }) },
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ width: 500 }),
    };
    runInContext(fit, createContext({ document: { querySelectorAll: () => [f] } }));
    expect(style.maxWidth).toBe("none");
    expect(style.width).toBe("500px");
    expect(Number(style.zoom)).toBeCloseTo((260 - 24) / 500, 4);
  });

  it("is refused for a card outside the board, or a board outside the space", async () => {
    writeFileSync(join(space, "boards", "loose.html"), "<p>loose</p>");
    mkdirSync(join(space, "boards", "plain"), { recursive: true });
    writeFileSync(join(space, "boards", "plain", "a.html"), "<p>a</p>");
    symlinkSync(outside, join(space, "boards", "away.board"));
    writeFileSync(join(outside, "a.html"), "<p>a</p>");
    for (const [b, c] of [
      ["boards/options.board", "../loose.html"],
      ["boards/options.board", join(outside, "card.html")],
      ["boards/options.board", "cards/linked.html"],
      ["boards/options.board", "cards/missing.html"],
      ["boards/options.board", "assets"],
      ["boards/plain", "a.html"],
      ["boards/away.board", "a.html"],
      ["../outside", "card.html"],
    ] as const) {
      await expect(cardPage(space, b, c, { imported: null, shipped: null }), `${b} ${c}`).rejects.toMatchObject({ code: "BAD_PATH" });
    }
  });
});

function get(port: number, path: string, host: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, headers: { host } }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}
