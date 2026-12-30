import { afterEach, describe, expect, it } from "vitest";
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { AGENT_VIEW_CSP, AGENT_VIEW_THEME_MESSAGE, AgentViewThemeSchema, agentViewCsp } from "@realm/contracts";
import { AppViewServer } from "./server";
import { BASE_CSS, FONT_WAIT_MS, agentViewDocument, agentViewPage, stripReachingTags, withNonce } from "./agent-view";

const servers: AppViewServer[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.close(); });

async function boot(): Promise<{ s: AppViewServer; port: number }> {
  const s = new AppViewServer();
  servers.push(s);
  return { s, port: await s.listen() };
}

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

const directives = (csp: string) => new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...v]) => [name!, v]));
const theme = AgentViewThemeSchema.parse({ mode: "dark", variables: { "--bg": "#111", "--text": "#eee" } });

describe("a view the agent wrote, as the listener serves it", () => {
  it("is on a host of its own under the agent suffix, and nowhere else", async () => {
    const { s, port } = await boot();
    const { url, origin } = s.serveAgentView({ html: "<p>hi</p>", csp: agentViewCsp("abcdefghijklmnopqrstuv") });
    expect(origin).toMatch(new RegExp(`^http://[0-9a-f]{16}\\.agent-view\\.localhost:${port}$`));
    const u = new URL(url);
    expect((await get(port, u.pathname, u.host)).status).toBe(200);
    // The same token on an MCP view's host, or on Realm's loopback, is nothing.
    expect((await get(port, u.pathname, u.host.replace(".agent-view.", ".mcp-view."))).status).toBe(404);
    expect((await get(port, u.pathname, `127.0.0.1:${port}`)).status).toBe(404);
    s.release(url);
    expect((await get(port, u.pathname, u.host)).status).toBe(404);
  });

  it("carries Realm's fixed CSP as a header, and no DNS prefetching", async () => {
    const { s, port } = await boot();
    const page = agentViewPage("<meta http-equiv=\"Content-Security-Policy\" content=\"default-src *\"><p>hi</p>", theme);
    const { url } = s.serveAgentView(page);
    const u = new URL(url);
    const r = await get(port, u.pathname, u.host);
    const nonce = /nonce-([^']+)'/.exec(page.csp)![1]!;
    expect(r.headers["content-security-policy"]).toBe(agentViewCsp(nonce));
    expect(r.headers["x-dns-prefetch-control"]).toBe("off");
    expect(r.headers["referrer-policy"]).toBe("no-referrer");
  });
});

describe("the policy itself (DESIGN rule 2)", () => {
  const d = directives(AGENT_VIEW_CSP);
  it("reaches nothing: no 'self', no scheme, no host, no eval", () => {
    // THE MUTANT: add 'self' or https: anywhere and a view can call its own listener or the internet.
    for (const [name, values] of d) {
      for (const v of values) {
        expect(v, `${name} ${v}`).not.toMatch(/^'self'$|^https?:|^wss?:|^\*|^blob:|'unsafe-eval'|'wasm-unsafe-eval'|\.|localhost/);
      }
    }
    expect(d.get("default-src")).toEqual(["'none'"]);
    for (const name of ["connect-src", "frame-src", "child-src", "worker-src", "object-src", "base-uri", "form-action"]) expect(d.get(name), name).toEqual(["'none'"]);
    // THE MUTANT: 'unsafe-inline' back on script elements, and a javascript: child runs (CSP judges it by script-src-elem).
    expect(d.get("script-src")).toEqual(["'nonce-NONCE'"]);
    expect(d.get("script-src-elem")).toEqual(["'nonce-NONCE'"]);
    expect(d.get("script-src-attr")).toEqual(["'unsafe-inline'"]);
    expect(d.get("style-src")).toEqual(["'unsafe-inline'"]);
    for (const name of ["img-src", "font-src", "media-src"]) expect(d.get(name), name).toEqual(["data:"]);
    expect(d.get("sandbox")).toEqual(["allow-scripts"]);
  });
});

describe("the page a fragment is wrapped in", () => {
  it("starts in the theme it was given, before the fragment", () => {
    const html = agentViewDocument("<p id=x>hi</p>", theme);
    expect(html).toContain(`data-mode="dark"`);
    expect(html).toContain("--bg: #111;");
    expect(html.indexOf("--bg: #111;")).toBeLessThan(html.indexOf("<p id=x>"));
    // Realm's own script runs first, so a fragment that never closes its <script> cannot swallow it.
    expect(html.indexOf("realm-view:height")).toBeLessThan(html.indexOf("<p id=x>"));
  });

  it("takes out the tags that reach a host before script can stop them", () => {
    for (const tag of ['<link rel="preconnect" href="http://127.0.0.1:9/">', '<link rel=dns-prefetch href=//x.example>', '<LINK rel="prefetch" href="/x">',
      '<meta http-equiv="refresh" content="0;url=http://127.0.0.1:9/">', '<base href="http://127.0.0.1:9/">', '<li<link rel=preconnect href=//a>nk rel=prerender href=//b>']) {
      expect(stripReachingTags(`<p>a</p>${tag}<p>b</p>`), tag).not.toMatch(/<\s*(link|meta|base)\b/i);
    }
  });

  it("passes script and style text through byte for byte, and text with a spaced <", () => {
    // A comparison is not a tag: the old pattern took `< base && y >` out of the agent's script.
    const script = "<script>const base = 3; if (x < base && y > 3) go(); const s = '<link rel=preconnect href=//a>';</script>";
    const style = "<style>a::after { content: '<meta http-equiv=refresh>'; }</style>";
    const text = "<p>2 < base and 4 > 1</p>";
    expect(stripReachingTags(script + style + text)).toBe(script + style + text);
    expect(stripReachingTags(`${script}<link rel=preconnect href=//a>`)).toBe(script);
  });

  it("paints a primary button in the accent's fill, its text in the colour made for text on it", () => {
    expect(agentViewDocument("", theme)).toContain(":where(button.primary, input.primary) { background: var(--realm-accent-fill, var(--accent)); color: var(--on-accent); }");
  });

  it("lets no theme value end its declaration or its style element (DESIGN rule 6)", () => {
    const t = AgentViewThemeSchema.parse({ mode: "light", variables: { "--bg": "red;} body{background:url(http://x)}", "--text": "</style><script>1</script>", "--line": "#ccc", "not-a-var": "#000" } });
    expect(t.variables).toEqual({ "--line": "#ccc" });
  });
});

describe("the page's height and its load", () => {
  /** Realm's prelude from the served page, run against a stand-in window; returns what it posts and its listeners. */
  function prelude(height: () => number, scroller?: { scrollTop: number; clientHeight: number; scrollHeight: number }) {
    const script = /<script>([\s\S]*?)<\/script><\/head>/.exec(agentViewDocument("<p>hi</p>", theme))![1]!;
    const posted: unknown[] = [];
    const listeners: Record<string, (e?: unknown) => void> = {};
    let resized: (entries: unknown[]) => void = () => {};
    runInNewContext(script, {
      URL, Element: class {}, parent: { postMessage: (m: unknown) => posted.push(m) }, location: { href: "http://0123456789abcdef.agent-view.localhost:1/v/tok" },
      document: { scrollingElement: scroller, documentElement: { getBoundingClientRect: () => ({ height: height() }), setAttribute() {}, style: {} } },
      HTMLInputElement: class {}, MutationObserver: class { observe() {} },
      ResizeObserver: class { constructor(fn: (entries: unknown[]) => void) { resized = fn; } observe() {} },
      addEventListener: (type: string, fn: (e?: unknown) => void) => { listeners[type] = fn; },
    });
    return { posted, load: () => listeners.load!({}), resize: () => resized([{}]), scroll: () => listeners.scroll!({}), framed: () => listeners.resize!({}) };
  }

  it("marks the page's own load, even when the height has not changed", () => {
    const p = prelude(() => 120);
    p.resize();
    p.resize();
    expect(p.posted).toEqual([{ type: "realm-view:height", height: 120 }]);
    // THE MUTANT: skip an unchanged height on load and a view that drew before its load never marks it,
    // so Realm takes a view that stayed for one that left.
    p.load();
    expect(p.posted.at(-1)).toEqual({ type: "realm-view:height", height: 120, loaded: true });
  });

  it("says which ends have more past them, once each time that changes", () => {
    const page = { scrollTop: 0, clientHeight: 400, scrollHeight: 700 };
    const p = prelude(() => 700, page);
    const edges = () => p.posted.filter((m) => (m as { type: string }).type === "realm-view:edge").map((m) => (m as { more: string }).more);
    p.resize();
    for (const top of [0, 100, 150, 300]) { page.scrollTop = top; p.scroll(); }
    expect(edges()).toEqual(["end", "start end", "start"]);
    // Show all: the frame grows round the page, and nothing is past either end.
    Object.assign(page, { scrollTop: 0, clientHeight: 700 });
    p.framed();
    expect(edges().at(-1)).toBe("");
  });
});

describe("a link clicked in the view", () => {
  class Element { constructor(private readonly attrs: Record<string, string>) {} closest() { return this; } getAttribute(n: string) { return this.attrs[n] ?? null; } }

  /** Realm's prelude from the served page, run against a stand-in window, clicking an element with these attributes. */
  function clicked(attrs: Record<string, string>): boolean {
    const script = /<script>([\s\S]*?)<\/script><\/head>/.exec(agentViewDocument("<p>hi</p>", theme))![1]!;
    const listeners: Record<string, (e: unknown) => void> = {};
    runInNewContext(script, {
      Element, URL, parent: { postMessage() {} }, location: { href: "http://0123456789abcdef.agent-view.localhost:1/v/tok" },
      document: { documentElement: { getBoundingClientRect: () => ({ height: 1 }), setAttribute() {}, style: {} } },
      HTMLInputElement: class {}, MutationObserver: class { observe() {} },
      ResizeObserver: class { observe() {} }, addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn; },
    });
    let prevented = false;
    listeners.click!({ target: new Element(attrs), preventDefault: () => { prevented = true; } });
    return prevented;
  }

  it("goes nowhere when it would leave the page, so the view stays", () => {
    // THE MUTANT: drop the click listener and one click on an ordinary link commits an error page in the frame.
    for (const href of ["https://example.com/", "http://127.0.0.1:9/x", "/other", "?q=1", "mailto:a@b.c", "javascript:void 0", ""]) {
      expect(clicked({ href }), href).toBe(true);
    }
    expect(clicked({ "xlink:href": "https://example.com/" })).toBe(true);
  });

  it("still moves to a place in the same page", () => {
    expect(clicked({ href: "#totals" })).toBe(false);
    expect(clicked({})).toBe(false);
  });
});

describe("the nonce a view's scripts run with", () => {
  it("is on Realm's script and every script element in the markup, and new for each page", () => {
    const a = agentViewPage('<p>x</p><script>1</script><SCRIPT type="module">2</SCRIPT><style>.a{content:"<script>"}</style>', theme);
    const b = agentViewPage("<p>x</p>", theme);
    const nonce = /nonce-([^']+)'/.exec(a.csp)![1]!;
    expect(nonce).not.toBe(/nonce-([^']+)'/.exec(b.csp)![1]);
    expect(a.html.split("<style>.a")[0]!.match(/<script\b[^>]*>/gi)).toEqual([`<script nonce="${nonce}">`, `<script nonce="${nonce}">`, `<script nonce="${nonce}" type="module">`]);
    // Text inside a style that reads like a tag is left alone.
    expect(a.html).toContain('.a{content:"<script>"}');
  });

  it("goes first, so a nonce the fragment wrote is the one ignored", () => {
    expect(withNonce('<script nonce="mine">1</script>', "realm")).toBe('<script nonce="realm" nonce="mine">1</script>');
  });

  it("is refused when it is not one", () => {
    expect(() => agentViewCsp("'; script-src *")).toThrow();
  });
});

/** Every rule of the base, with its selector list; the media block's own rule is named apart. */
const baseRules = () => [...BASE_CSS.replace(/@media[^{]*\{([^{}]*\{[^}]*\})\s*\}/g, "").matchAll(/([^{}]+)\{[^}]*\}/g)].map((m) => m[1]!.trim()).filter(Boolean);
/** A selector with every `:where(…)` and pseudo-element taken out, and its combinators: what is left counts. */
const counted = (selector: string) => {
  let out = "";
  for (let i = 0; i < selector.length;) {
    if (selector.startsWith(":where(", i)) {
      let depth = 0;
      for (i += 6; i < selector.length; i++) { if (selector[i] === "(") depth++; else if (selector[i] === ")" && --depth === 0) { i++; break; } }
      continue;
    }
    out += selector[i++];
  }
  return out.replace(/::[\w-]+/g, "").replace(/[\s>,+~]/g, "");
};

describe("Realm's base for a view", () => {
  it("loses to anything the fragment says: every rule is inside :where()", () => {
    const rules = baseRules();
    expect(rules.length).toBeGreaterThan(60);
    // The one rule that counts is Realm's own wait for its fonts, on an attribute only Realm's script sets.
    const loud = rules.filter((r) => counted(r) !== "");
    expect(loud).toEqual([':root[data-fonts="waiting"] body']);
  });

  it("puts no pseudo-element inside :where(), where a browser drops it and the rule draws nothing", () => {
    const inside = (selector: string) => {
      let depth = 0;
      return [...selector].some((c, i) => { if (c === "(") depth++; else if (c === ")") depth--; return depth > 0 && selector.startsWith("::", i); });
    };
    expect(inside(":where(::selection)")).toBe(true);
    expect(baseRules().filter(inside)).toEqual([]);
  });

  it("paints no ground of its own, so the card under the frame is the view's ground", () => {
    expect(BASE_CSS).toContain(":where(html, body) { margin: 0; background: transparent; }");
    expect(BASE_CSS).not.toMatch(/background:\s*var\(--bg\)/);
  });

  it("sets type, heights and corners on Realm's own ladders", () => {
    const tokens = readFileSync(new URL("../../../desktop/src/renderer/src/theme/tokens/type.css", import.meta.url), "utf8") +
      readFileSync(new URL("../../../desktop/src/renderer/src/theme/tokens/spacing.css", import.meta.url), "utf8") +
      readFileSync(new URL("../../../desktop/src/renderer/src/theme/tokens/radius.css", import.meta.url), "utf8");
    const px = (name: string) => Number(new RegExp(`${name}:\\s*(\\d+)px`).exec(tokens)?.[1]);
    const sizes = ["--t-micro", "--t-meta", "--t-small", "--t-body", "--t-read", "--t-title-s", "--t-title", "--t-display"].map(px);
    const lines = sizes.map((_, i) => px(["--t-micro-line", "--t-meta-line", "--t-small-line", "--t-body-line", "--t-read-line", "--t-title-s-line", "--t-title-line", "--t-display-line"][i]!));
    expect(sizes.every(Number.isFinite)).toBe(true);
    for (const [, size] of BASE_CSS.matchAll(/font-size:\s*(\d+)px/g)) expect(sizes, `font-size ${size}`).toContain(Number(size));
    for (const [, size, line] of BASE_CSS.matchAll(/(\d+)px\/(\d+)px/g)) expect([size, line].map(Number), `${size}/${line}`).toEqual([Number(size), lines[sizes.indexOf(Number(size))]]);
    const heights = ["--h-xs", "--h-sm", "--h-md", "--h-lg"].map(px);
    for (const [, h] of BASE_CSS.matchAll(/(?:^|[\s;{])height:\s*(\d+)px/g)) if (Number(h) >= 20) expect(heights, `height ${h}`).toContain(Number(h));
    // A rung as Chromium's border draws it (the rung on its fitted curve), or the squircle's own radius (1.6 times its rung).
    const rungs = ["--r-xs", "--r-sm", "--r-md", "--r-lg", "--r-xl"].map(px);
    const allowed = [...rungs, ...rungs.map((r) => r * 1.6), 999];
    for (const [, r] of BASE_CSS.matchAll(/border-radius:\s*(\d+(?:\.\d+)?)px/g)) expect(allowed, `radius ${r}`).toContain(Number(r));
    expect(BASE_CSS).toContain("border-radius: 16px; corner-shape: superellipse(1.78)");
  });

  it("names on the page every class the agents are told about", () => {
    for (const name of ["row", "stack", "actions", "stat", "quiet", "card"]) expect(BASE_CSS).toContain(`:where(.${name})`);
  });
});

describe("the fonts and the theme a view is told", () => {
  type Face = { family: string; data: ArrayBuffer; descriptors: { weight: string; style: string } };
  /** The prelude of a page served in `font`, against a stand-in window; it hands back what the page did. */
  function page(font: string | null) {
    const t = AgentViewThemeSchema.parse({ mode: "dark", variables: font === null ? { "--text": "#eee" } : { "--text": "#eee", "--font": font } });
    const script = /<script>([\s\S]*?)<\/script><\/head>/.exec(agentViewDocument("<p>hi</p>", t))![1]!;
    const attrs = new Map<string, string>();
    const props = new Map<string, string>();
    const added: Face[] = [];
    const timers: (() => void)[] = [];
    const listeners: Record<string, (e: unknown) => void> = {};
    const parent = { postMessage() {} };
    runInNewContext(script, {
      URL, Element: class {}, parent, location: { href: "http://0123456789abcdef.agent-view.localhost:1/v/tok" }, Promise, ArrayBuffer,
      document: {
        documentElement: { getBoundingClientRect: () => ({ height: 1 }), setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k),
          style: { setProperty: (k: string, v: string) => props.set(k, v) } },
        fonts: { add: (f: Face) => added.push(f) },
      },
      FontFace: class { constructor(public family: string, public data: ArrayBuffer, public descriptors: { weight: string; style: string }) {} load() { return Promise.resolve(this); } },
      HTMLInputElement: class {}, MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
      setTimeout: (fn: () => void, ms: number) => { if (ms === FONT_WAIT_MS) timers.push(fn); },
      addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn; },
    });
    const tell = (data: unknown) => listeners.message!({ source: parent, data });
    return { attrs, props, added, timers, tell };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("waits, briefly, for a face it is handed as bytes, and shows once they are in", async () => {
    const p = page('"Inter", ui-sans-serif, system-ui, sans-serif');
    expect(p.attrs.get("data-fonts")).toBe("waiting");
    const data = new ArrayBuffer(8);
    p.tell({ type: AGENT_VIEW_THEME_MESSAGE, mode: "light", variables: { "--font": '"Inter", ui-sans-serif' }, fonts: [{ family: "Inter", weight: "100 900", style: "normal", data }, { family: "Nope", data: "not bytes" }] });
    // THE MUTANT: drop the fonts from the theme message and the view sits in the fallback face, hidden until the wait runs out.
    expect(p.added.map((f) => [f.family, f.data, f.descriptors.weight])).toEqual([["Inter", data, "100 900"]]);
    expect(p.props.get("--font")).toBe('"Inter", ui-sans-serif');
    await flush();
    expect(p.attrs.has("data-fonts")).toBe(false);
    // Told again (a theme change), the same face is not added twice.
    p.tell({ type: AGENT_VIEW_THEME_MESSAGE, mode: "light", variables: {}, fonts: [{ family: "Inter", weight: "100 900", style: "normal", data }] });
    expect(p.added).toHaveLength(1);
  });

  it("shows at once in a face the device already has, and after the wait when no fonts come", () => {
    expect(page("-apple-system, system-ui, sans-serif").attrs.has("data-fonts")).toBe(false);
    expect(page(null).attrs.has("data-fonts")).toBe(false);
    const p = page('"Inter", ui-sans-serif');
    expect(p.timers).toHaveLength(1);
    p.timers[0]!();
    expect(p.attrs.has("data-fonts")).toBe(false);
  });
});

describe("a slider in a view", () => {
  /** The prelude against a stand-in input whose `value` is an accessor, as the DOM's is. */
  function slider() {
    const script = /<script>([\s\S]*?)<\/script><\/head>/.exec(agentViewDocument("<p>hi</p>", theme))![1]!;
    class HTMLInputElement {
      type = "range"; min = "0"; max = "300"; #value = "120";
      readonly props = new Map<string, string>();
      readonly style = { setProperty: (k: string, v: string) => this.props.set(k, v) };
      get value() { return this.#value; }
      set value(v: string) { this.#value = String(v); }
    }
    const listeners: Record<string, ((e: unknown) => void)[]> = {};
    runInNewContext(script, {
      URL, Element: class {}, HTMLInputElement, parent: { postMessage() {} }, location: { href: "http://x.agent-view.localhost:1/v/t" },
      document: { documentElement: { getBoundingClientRect: () => ({ height: 1 }), setAttribute() {}, style: {} }, querySelectorAll: () => [] },
      MutationObserver: class { observe() {} }, ResizeObserver: class { observe() {} },
      addEventListener: (type: string, fn: (e: unknown) => void) => { (listeners[type] ??= []).push(fn); },
    });
    const fire = (type: string, e: unknown) => { for (const fn of listeners[type] ?? []) fn(e); };
    return { input: new HTMLInputElement(), fire };
  }

  it("fills its track to the value however the value is set: a drag, or the view's own script", () => {
    const { input, fire } = slider();
    fire("input", { target: input });
    expect(input.props.get("--realm-range")).toBe("40%");
    // THE MUTANT: follow only input events and Reset in the trip budget leaves each track where it was dragged.
    input.value = "300";
    expect(input.props.get("--realm-range")).toBe("100%");
  });
});
