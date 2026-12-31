import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { GUIDE_MAX_BYTES } from "@realm/contracts";
import { DocumentPreviewServer, GUIDE_CSP, defaultKatexDir, defaultVisNetworkDir, injectHelpers, localizeVisNetwork, wantsKatex } from "./preview";
import { GUIDE_BOOT, GUIDE_CSS } from "./guide-runtime";
import { makePdf } from "./test-pdf";

const servers: DocumentPreviewServer[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await s.close(); });

async function boot(katexDir?: string | null, visNetworkDir?: string | null, quickLook?: ConstructorParameters<typeof DocumentPreviewServer>[0]["quickLook"]) {
  const root = tempDir("realm-preview-");
  const s = new DocumentPreviewServer({ rootOf: (id) => (id === "ws1" ? root : null), katexDir, visNetworkDir, quickLook });
  servers.push(s);
  const port = await s.listen();
  const get = async (path: string, init?: RequestInit) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, init);
    return { status: r.status, headers: r.headers, text: await r.text() };
  };
  return { s, root, port, get, base: `/p/${s.token}` };
}

describe("DocumentPreviewServer", () => {
  it("serves a guide with the runtime injected and its own strict CSP", async () => {
    const { root, get, base } = await boot(null);
    writeFileSync(join(root, "g.html"), "<!doctype html><html><head><title>t</title></head><body><script>1</script></body></html>");
    const r = await get(`${base}/ws1/g.html`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(r.headers.get("content-security-policy")).toBe(GUIDE_CSP);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.text).toContain(`<script defer src="${base}/_realm/guide.js"></script>`);
    expect(r.text).toContain(`<link rel="stylesheet" href="${base}/_realm/guide.css">`);
    expect(r.text).not.toContain("katex"); // no opt-in meta → no KaTeX
    // Injected BEFORE </head>, so the author's own head content stays first.
    expect(r.text.indexOf("<title>t</title>")).toBeLessThan(r.text.indexOf("guide.js"));
  });

  it("refuses a bad or missing token, and a path that escapes the workspace", async () => {
    const { root, get, base } = await boot(null);
    writeFileSync(join(root, "g.html"), "<p>hi</p>");
    expect((await get(`/p/nope/ws1/g.html`)).status).toBe(404);
    expect((await get(`/ws1/g.html`)).status).toBe(404);
    expect((await get(`${base}/ws1/..%2F..%2Fetc%2Fpasswd`)).status).toBe(400);
    expect((await get(`${base}/ws1/%2Fetc%2Fpasswd`)).status).toBe(400);
    expect((await get(`${base}/other/g.html`)).status).toBe(404); // unknown workspace
    expect((await get(`${base}/ws1/missing.html`)).status).toBe(404);
  });

  it("frames a recorded file under _viewer by its absolute path, and nothing else", async () => {
    const elsewhere = tempDir("realm-viewer-");
    const guide = join(elsewhere, "ch3 guide.html");
    writeFileSync(guide, "<!doctype html><html><head></head><body><h1>Ch3</h1></body></html>");
    writeFileSync(join(elsewhere, "secret.html"), "<p>no</p>");
    const s = new DocumentPreviewServer({ rootOf: () => null, katexDir: null, visNetworkDir: null, viewerReads: (abs) => abs === guide });
    servers.push(s);
    await s.listen();
    const url = s.viewerUrlFor(guide);
    const r = await fetch(url);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toBe(GUIDE_CSP);
    expect(await r.text()).toContain("guide.js");
    expect((await fetch(url.replace("ch3%20guide.html", "secret.html"))).status).toBe(404);
    // A relative path under _viewer has no root to resolve against.
    expect((await fetch(url.replace(/_viewer\/.*/, "_viewer/ch3%20guide.html"))).status).toBe(404);
  });

  it("serves a compiled LaTeX PDF under _latex from the builds folder, and nothing else under the home", async () => {
    const home = tempDir("realm-latex-home-");
    const builds = join(home, "latex", "builds");
    mkdirSync(join(builds, "abc", "current"), { recursive: true });
    writeFileSync(join(builds, "abc", "current", "main.pdf"), makePdf(["Paper"]));
    writeFileSync(join(builds, "abc", "current", "main.log"), "the log");
    writeFileSync(join(home, "realm.db"), "not for the renderer");
    writeFileSync(join(home, "secret.pdf"), makePdf(["Not a build"]));
    symlinkSync(join(home, "secret.pdf"), join(builds, "abc", "current", "link.pdf"));
    const s = new DocumentPreviewServer({ rootOf: () => null, katexDir: null, visNetworkDir: null, latexBuilds: builds });
    servers.push(s);
    const port = await s.listen();
    const get = (rel: string) => fetch(`http://127.0.0.1:${port}/p/${s.token}/_latex/${rel}`);
    const pdf = await get("abc/current/main.pdf");
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect((await get("abc/current/main.log")).status).toBe(404);
    expect((await get("..%2F..%2Frealm.db")).status).toBe(404);
    expect((await get("..%2F..%2Fsecret.pdf")).status).toBe(400);
    expect((await get("abc/current/link.pdf")).status).toBe(404);
    expect((await get(`%2F${encodeURIComponent(join(home, "secret.pdf").slice(1))}`)).status).toBe(400);
    expect((await fetch(`http://127.0.0.1:${port}/p/${s.token}/_latex/${join(home, "secret.pdf")}`)).status).toBe(404);
    // A server with no builds folder serves nothing under the owner.
    const none = new DocumentPreviewServer({ rootOf: () => null, katexDir: null, visNetworkDir: null });
    servers.push(none);
    const p2 = await none.listen();
    expect((await fetch(`http://127.0.0.1:${p2}/p/${none.token}/_latex/abc/current/main.pdf`)).status).toBe(404);
  });

  it("streams a PDF and other assets with their MIME type and no injection", async () => {
    const { root, get, base } = await boot(null);
    mkdirSync(join(root, "slides"));
    writeFileSync(join(root, "slides", "l4.pdf"), makePdf(["Hello"]));
    writeFileSync(join(root, "fig.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
    const pdf = await get(`${base}/ws1/slides/l4.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(pdf.text.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf.headers.get("content-security-policy")).toBeNull();
    const svg = await get(`${base}/ws1/fig.svg`);
    expect(svg.headers.get("content-type")).toBe("image/svg+xml");
    expect(svg.text).not.toContain("guide.js");
  });

  it("serves an 11.6 MB page, the size the owner hit, and refuses one past the HTML ceiling", async () => {
    const { root, get, base } = await boot(null);
    writeFileSync(join(root, "page.html"), `<p>${"x".repeat(11_600_000)}</p>`);
    writeFileSync(join(root, "huge.html"), "x".repeat(GUIDE_MAX_BYTES + 1));
    expect((await get(`${base}/ws1/page.html`, { method: "HEAD" })).status).toBe(200);
    expect((await get(`${base}/ws1/huge.html`, { method: "HEAD" })).status).toBe(413);
  });

  it("answers HEAD without a body and rejects other methods", async () => {
    const { root, get, base } = await boot(null);
    writeFileSync(join(root, "g.html"), "<p>hi</p>");
    const head = await get(`${base}/ws1/g.html`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.text).toBe("");
    expect((await get(`${base}/ws1/g.html`, { method: "POST" })).status).toBe(405);
  });

  it("serves the runtime helpers, and KaTeX only when a distribution is configured", async () => {
    const { get, base } = await boot(null);
    const js = await get(`${base}/_realm/guide.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(js.text).toContain("realm-guide:attempt");
    expect((await get(`${base}/_realm/guide.css`)).text).toContain(".rg-quiz");
    expect((await get(`${base}/_realm/katex/katex.min.js`)).status).toBe(404);
    expect((await get(`${base}/_realm/nope.js`)).status).toBe(404);
  });

  it("with the vendored KaTeX, injects it for an opted-in guide and serves the files and fonts", async () => {
    const katex = defaultKatexDir();
    expect(katex).not.toBeNull();
    const { root, get, base } = await boot(katex);
    writeFileSync(join(root, "m.html"), '<html><head><meta name="realm-helpers" content="katex"></head><body>$x$</body></html>');
    const r = await get(`${base}/ws1/m.html`);
    expect(r.text).toContain(`${base}/_realm/katex/katex.min.js`);
    expect(r.text).toContain(`${base}/_realm/katex/auto-render.min.js`);
    expect(r.text).toContain(`${base}/_realm/katex/katex.min.css`);
    // KaTeX before the runtime, so renderMathInElement exists when the runtime's init runs.
    expect(r.text.indexOf("auto-render.min.js")).toBeLessThan(r.text.indexOf("guide.js"));
    expect((await get(`${base}/_realm/katex/katex.min.js`)).status).toBe(200);
    expect((await get(`${base}/_realm/katex/katex.min.css`)).headers.get("content-type")).toContain("text/css");
    expect((await get(`${base}/_realm/katex/auto-render.min.js`)).status).toBe(200);
    expect((await get(`${base}/_realm/katex/fonts/KaTeX_Main-Regular.woff2`)).status).toBe(200);
    expect((await get(`${base}/_realm/katex/README.md`)).status).toBe(404); // not a listing of the package
    expect((await get(`${base}/_realm/katex/fonts/..%2Fkatex.js`)).status).toBe(404);
  });

  it("with the vendored vis-network, points a graphify graph at it and serves the bundle", async () => {
    const vis = defaultVisNetworkDir();
    expect(vis).not.toBeNull();
    const { root, get, base } = await boot(null, vis);
    // The one script tag graphify's generated graph.html carries.
    writeFileSync(join(root, "graph.html"), '<html><head><script src="https://unpkg.com/vis-network@9.1.6/standalone/umd/vis-network.min.js"></script></head><body><div id="g"></div></body></html>');
    const r = await get(`${base}/ws1/graph.html`);
    expect(r.text).toContain(`<script src="${base}/_realm/vis-network/vis-network.min.js"></script>`);
    // The mutant this kills is leaving the CDN URL in place: GUIDE_CSP is default-src 'none', so
    // the bundle never loads and the graph renders blank rather than failing loudly.
    expect(r.text).not.toContain("unpkg.com");
    const bundle = await get(`${base}/_realm/vis-network/vis-network.min.js`);
    expect(bundle.status).toBe(200);
    expect(bundle.headers.get("content-type")).toContain("javascript");
    expect(bundle.text).toContain("vis");
  });

  it("leaves a remote bundle alone when there is no vendored copy to point at", async () => {
    const { root, get, base } = await boot(null, null);
    writeFileSync(join(root, "graph.html"), '<html><head><script src="https://unpkg.com/vis-network@9.1.6/standalone/umd/vis-network.min.js"></script></head></html>');
    const r = await get(`${base}/ws1/graph.html`);
    // Rewriting to a helper route that 404s would be worse than leaving the URL: the page would
    // break identically, but the reason would no longer be visible in the markup.
    expect(r.text).toContain("unpkg.com");
    expect((await get(`${base}/_realm/vis-network/vis-network.min.js`)).status).toBe(404);
  });

  it("serves a format Realm cannot edit as the picture macOS renders of it", async () => {
    // Streaming the `.docx` itself would hand the frame a zip it can only offer to download — the
    // "opens in the OS, not in Realm" outcome the preview path exists to replace.
    const png = Buffer.from("\x89PNG\r\n\x1a\n-render");
    const { root, get, base } = await boot(null, null, {
      render: async (_abs, outDir) => { writeFileSync(join(outDir, "out.png"), png); },
    });
    writeFileSync(join(root, "report.docx"), "PK\x03\x04 not really a zip");
    const r = await get(`${base}/ws1/report.docx`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.text).toContain("-render");
  });

  it("says it has no preview rather than answering with the file's own bytes", async () => {
    // The named mutant: falling through to the byte-streaming path when the generator declines. The
    // frame would then show a download prompt for a document the pane claimed it could display.
    const { root, get, base } = await boot(null, null, { render: async () => { /* writes nothing */ } });
    writeFileSync(join(root, "locked.pptx"), "encrypted");
    const r = await get(`${base}/ws1/locked.pptx`);
    expect(r.status).toBe(415);
    expect(r.text).not.toContain("encrypted");
  });

  it("info() and urlFor() describe the listener; info() throws before listen", () => {
    const s = new DocumentPreviewServer({ rootOf: () => null, katexDir: null });
    expect(() => s.info()).toThrow(/not listening/);
    expect(s.token.length).toBeGreaterThan(16);
  });

  it("urlFor encodes each path segment", async () => {
    const { s, port, base } = await boot(null);
    expect(s.urlFor("ws1", "guides/cache coherence.html")).toBe(`http://127.0.0.1:${port}${base}/ws1/guides/cache%20coherence.html`);
  });
});

describe("localizeVisNetwork", () => {
  const src = (html: string) => localizeVisNetwork(html, "/b");

  it("rewrites the src whatever version or CDN the generator pinned", () => {
    // graphify moves its pin between releases, so matching the exact 9.1.6 URL would silently stop
    // working on the next upgrade — the mutant a version-pinned regex would introduce.
    expect(src('<script src="https://unpkg.com/vis-network@9.1.6/standalone/umd/vis-network.min.js"></script>'))
      .toBe('<script src="/b/vis-network/vis-network.min.js"></script>');
    expect(src('<script src="https://cdn.jsdelivr.net/npm/vis-network@10.0.1/peer/umd/vis-network.min.js"></script>'))
      .toBe('<script src="/b/vis-network/vis-network.min.js"></script>');
  });

  it("drops the subresource integrity hash, which no longer describes what is being served", () => {
    // Exactly what graphify writes, newlines and all. Keeping `integrity` here was the first version of
    // this function: every string assertion passed and the browser still refused the script, because the
    // digest pins the CDN build's bytes and the vendored build is a different one.
    const real = '<script src="https://unpkg.com/vis-network@9.1.6/standalone/umd/vis-network.min.js"\n'
      + '        integrity="sha384-Ux6phic9PEHJ38YtrijhkzyJ8yQlH8i/+buBR8s3mAZOJrP1gwyvAcIYl3GWtpX1"\n'
      + '        crossorigin="anonymous">';
    const out = src(real);
    expect(out).toBe('<script src="/b/vis-network/vis-network.min.js">');
    expect(out).not.toContain("integrity");
    expect(out).not.toContain("crossorigin");
  });

  it("keeps the tag's unrelated attributes", () => {
    expect(src('<script defer src="https://unpkg.com/vis-network@9.1.6/x.js" id="vis"></script>'))
      .toBe('<script defer src="/b/vis-network/vis-network.min.js" id="vis"></script>');
  });

  it("leaves every other script alone", () => {
    const inline = "<script>const nodes = [];</script>";
    expect(src(inline)).toBe(inline);
    const other = '<script src="https://unpkg.com/d3@7/dist/d3.min.js"></script>';
    expect(src(other)).toBe(other);
    // A same-origin path that merely mentions the name is already local; rewriting it would break
    // a guide that ships its own copy.
    const local = '<script src="./vendor/vis-network.min.js"></script>';
    expect(src(local)).toBe(local);
  });
});

describe("injectHelpers / wantsKatex", () => {
  it("injects after <head>, or at the top when there is no head", () => {
    expect(injectHelpers("<html><head><title>x</title><body>b</body></html>", "/b", { katex: false }))
      .toMatch(/<head>\n<script>[^]*<\/script>\n<link[^]*guide\.js"><\/script><title>x<\/title>/);
    expect(injectHelpers("<p>bare</p>", "/b", { katex: false })).toMatch(/^<script>\(function \(\) \{[^]*<\/script>\n<link rel="stylesheet" href="\/b\/guide\.css">/);
  });
  it("puts the boot first in the head, ahead of the guide's own scripts, and the rest where they always went", () => {
    /* A guide's script reads its storage as it runs; the boot that stands storage in has to run first.
       THE MUTANT: inject the boot with the other tags, before </head>. The head's own script runs
       first, finds no storage, and starts the guide from nothing. */
    const html = '<!doctype html><html><head><meta charset="utf-8"><script>var S = localStorage.getItem("k");</script><title>t</title></head><body></body></html>';
    const out = injectHelpers(html, "/b", { katex: false });
    const boot = out.indexOf(GUIDE_BOOT), own = out.indexOf("var S = localStorage");
    expect(boot).toBeGreaterThan(out.indexOf("<head>"));
    expect(boot).toBeLessThan(own);
    expect(out.indexOf("guide.js")).toBeGreaterThan(out.indexOf("<title>t</title>"));
    expect(out.indexOf("guide.js")).toBeLessThan(out.indexOf("</head>"));
    expect(out.startsWith("<!doctype html>")).toBe(true);
  });
  it("reads the meta regardless of attribute order and case", () => {
    expect(wantsKatex('<META content="mermaid katex" NAME="realm-helpers">')).toBe(true);
    expect(wantsKatex('<meta name="realm-helpers" content="mermaid">')).toBe(false);
    expect(wantsKatex('<meta name="other" content="katex">')).toBe(false);
    expect(wantsKatex("<p>katex</p>")).toBe(false);
  });
});

describe("the guide stylesheet draws from the theme", () => {
  /** What is stated outside `:root` is drawn from the --rg-* variables the pane fills with the theme. */
  const drawn = GUIDE_CSS.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\n)\s*:root\s*\{[^}]*\}/g, "").replace(/@media[^{]*\{\s*:root\s*\{[^}]*\}\s*\}/g, "");

  it("states no colour of its own beside the fallbacks", () => {
    expect(drawn).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(drawn).not.toMatch(/\brgba?\(/);
  });

  it("casts no shadow and draws no corner as a bare number", () => {
    expect(drawn).not.toMatch(/box-shadow\s*:\s*(?!none)/);
    expect(drawn).not.toMatch(/border-radius\s*:[^;]*\b\d+px/);
  });

  it("falls back to Realm's default dark under a dark system and answers to the pane's colour scheme", () => {
    expect(GUIDE_CSS).toContain("prefers-color-scheme: dark");
    expect(GUIDE_CSS).toContain("--rg-accent-fill");
  });
});
