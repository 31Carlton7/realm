import { afterEach, describe, expect, it } from "vitest";
import { request } from "node:http";
import { runInNewContext } from "node:vm";
import { AGENT_VIEW_CSP, AgentViewThemeSchema, agentViewCsp } from "@realm/contracts";
import { AppViewServer } from "./server";
import { agentViewDocument, agentViewPage, stripReachingTags, withNonce } from "./agent-view";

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

  it("paints a primary button's text in the colour made for text on the accent", () => {
    expect(agentViewDocument("", theme)).toContain("button.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent");
  });

  it("lets no theme value end its declaration or its style element (DESIGN rule 6)", () => {
    const t = AgentViewThemeSchema.parse({ mode: "light", variables: { "--bg": "red;} body{background:url(http://x)}", "--text": "</style><script>1</script>", "--line": "#ccc", "not-a-var": "#000" } });
    expect(t.variables).toEqual({ "--line": "#ccc" });
  });
});

describe("the page's height and its load", () => {
  /** Realm's prelude from the served page, run against a stand-in window; returns what it posts and its listeners. */
  function prelude(height: () => number) {
    const script = /<script>([\s\S]*?)<\/script><\/head>/.exec(agentViewDocument("<p>hi</p>", theme))![1]!;
    const posted: unknown[] = [];
    const listeners: Record<string, (e?: unknown) => void> = {};
    let resized: (entries: unknown[]) => void = () => {};
    runInNewContext(script, {
      URL, Element: class {}, parent: { postMessage: (m: unknown) => posted.push(m) }, location: { href: "http://0123456789abcdef.agent-view.localhost:1/v/tok" },
      document: { documentElement: { getBoundingClientRect: () => ({ height: height() }), setAttribute() {}, style: {} } },
      ResizeObserver: class { constructor(fn: (entries: unknown[]) => void) { resized = fn; } observe() {} },
      addEventListener: (type: string, fn: (e?: unknown) => void) => { listeners[type] = fn; },
    });
    return { posted, load: () => listeners.load!({}), resize: () => resized([{}]) };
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
