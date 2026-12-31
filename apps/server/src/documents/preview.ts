import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { createReadStream } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { dirname, extname, join, resolve, sep } from "node:path";
import { documentMaxBytes, isPreviewKind } from "@realm/contracts";
import { RpcError } from "../store/rows";
import { resolveInRoot } from "./paths";
import { GUIDE_BOOT, GUIDE_CSS, GUIDE_JS } from "./guide-runtime";
import { QuickLookRenderer, type QuickLookDeps } from "./quicklook";

/**
 * The document preview server (Plan 22 W1): a loopback HTTP listener the documents pane frames
 * `.html` guides and `.pdf` files from.
 *
 * Why a server at all, when the pane already has the file's text in a buffer? Because of how CSP
 * inherits. A `srcdoc`/`blob:`/`data:` frame inherits the RENDERER's policy — `script-src 'self'`,
 * which forbids the inline script every self-contained guide is made of. A document loaded from a
 * real origin gets its own policy from its own response headers, so this server hands each guide a
 * strict one of its own: scripts and styles inline or from this origin only, no network at all
 * (`connect-src 'none'`), no forms. The frame is additionally `sandbox`ed by the pane, so the
 * guide's origin is opaque — it cannot read the app, the app's cookies, or another guide.
 *
 * URL shape: `/p/<token>/<documentsId>/<relative path>`. The token is minted once per server boot
 * (every boot invalidates every old URL; there is nothing to persist) and is a PATH segment rather
 * than a query parameter so a guide's relative assets — `<img src="fig.png">` — resolve under the same
 * prefix without the guide knowing the token exists. `<documentsId>` maps to a workspace root through
 * the same `resolveInRoot` guard the RPC surface uses, so a URL can no more escape the checkout than
 * a tab can. Helper assets live under the reserved `_realm/` segment beside the workspaces.
 *
 * What is injected into an `.html` response: the runtime's boot, inline and first (`GUIDE_BOOT`), the
 * guide stylesheet and runtime (always — all three are inert on a page that uses none of the markup
 * and keeps nothing), and KaTeX only when the document opts in with
 * `<meta name="realm-helpers" content="katex">`. Nothing is injected into any other type.
 *
 * `.html` is additionally REWRITTEN to point any remote vis-network bundle at the vendored copy
 * (`localizeVisNetwork`). That one is not opt-in, because the documents it rescues are generated:
 * graphify rewrites its `graph.html` on every `graphify update`, so a `realm-helpers` meta tag we
 * asked the user to add would be gone by the next extraction.
 */
export type PreviewDeps = {
  /** Workspace id → absolute root, or null when no such workspace. */
  rootOf(documentsId: string): string | null;
  /** Whether that workspace may read this absolute path outside its root — a file a session recorded
   *  or one opened into its tabs by name (`DocumentService.readsOutside`). Absent, nothing outside a
   *  root is served. */
  readsOutside?(documentsId: string, abs: string): boolean;
  /** Whether that workspace may read this absolute path as an asset beside an outside page it has
   *  open: the page's own folder and below (`DocumentService.readsBesidePage`). */
  readsBesidePage?(documentsId: string, abs: string): Promise<boolean>;
  /** Whether the media viewer may frame this absolute path: a file a session or the Library recorded
   *  (`DocumentService.viewerReads`). Served under the reserved `_viewer` owner, which has no root. */
  viewerReads?(abs: string): boolean;
  /** `<REALM_HOME>/latex/builds`, where the LaTeX compiles put their PDFs (latex/compile.ts). Served
   *  under the reserved `_latex` owner, PDFs only and nothing outside it; absent, that owner is a 404.
   *  The token here is every page's, so what guards a PDF is its build folder's name: secret, and
   *  one per space and paper (`LatexCompiler.paper`), handed only to the windows of Realm. */
  latexBuilds?: string | null;
  /** Directory holding `katex.min.js`, `katex.min.css`, `contrib/`, `fonts/`; null disables KaTeX. */
  katexDir?: string | null;
  /** Directory holding `vis-network.min.js`; null leaves a remote bundle URL alone. */
  visNetworkDir?: string | null;
  /** Test seam for the Quick Look path: production leaves this alone and shells out to `qlmanage`,
   *  which would otherwise make the suite depend on which generators this Mac has installed. */
  quickLook?: QuickLookDeps;
};

/** The owner segment the media viewer frames a file under: no workspace, only absolute paths. */
const VIEWER_OWNER = "_viewer";
/** The owner segment a compiled LaTeX PDF is framed under, by its path inside `latexBuilds`. */
export const LATEX_OWNER = "_latex";

const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8", tsv: "text/tab-separated-values; charset=utf-8",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp",
  avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon",
  pdf: "application/pdf",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf",
  mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4",
};

/** The policy every served guide runs under. `'self'` is this loopback origin — the helpers. */
export const GUIDE_CSP = [
  "default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data:", "media-src 'self' data: blob:",
  "connect-src 'none'", "form-action 'none'", "base-uri 'none'",
].join("; ");

/** Locate the vendored KaTeX distribution, or null if the package is not resolvable (a trimmed install). */
export function defaultKatexDir(): string | null {
  try {
    // `process.getBuiltinModule` rather than `import { createRequire } from "node:module"`: the
    // server bundle's banner (tsup.config.ts) already declares that exact import for the CJS deps
    // it inlines, and a second top-level `createRequire` is a SyntaxError in the built ESM — one
    // the source-level test suite can never see. Caught by the live check.
    const { createRequire } = process.getBuiltinModule("node:module") as typeof import("node:module");
    const req = createRequire(import.meta.url);
    return dirname(req.resolve("katex/dist/katex.min.js"));
  } catch {
    return null;
  }
}

/** Locate the vendored vis-network UMD bundle, or null if it is not resolvable. See `defaultKatexDir`. */
export function defaultVisNetworkDir(): string | null {
  try {
    const { createRequire } = process.getBuiltinModule("node:module") as typeof import("node:module");
    const req = createRequire(import.meta.url);
    return dirname(req.resolve("vis-network/standalone/umd/vis-network.min.js"));
  } catch {
    return null;
  }
}

export class DocumentPreviewServer {
  private server: HttpServer | null = null;
  /** Quick Look renders for the formats Realm cannot edit. Held by the server so its cache lives as
   *  long as the listener, and is dropped with it. */
  private readonly quickLook: QuickLookRenderer;
  private port: number | null = null;
  readonly token: string;
  private readonly katexDir: string | null;
  private readonly visNetworkDir: string | null;

  constructor(private d: PreviewDeps) {
    this.token = randomBytes(18).toString("base64url");
    this.katexDir = d.katexDir === undefined ? defaultKatexDir() : d.katexDir;
    this.visNetworkDir = d.visNetworkDir === undefined ? defaultVisNetworkDir() : d.visNetworkDir;
    this.quickLook = new QuickLookRenderer(d.quickLook);
  }

  async listen(): Promise<number> {
    this.server = createServer((req, res) => void this.handle(req, res).catch((e) => {
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
      res.end(`preview: ${e instanceof Error ? e.message : String(e)}`);
    }));
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = this.server.address();
    this.port = typeof addr === "object" && addr && addr.port > 0 ? addr.port : null;
    if (this.port === null) throw new Error("document preview: the listener bound without a usable TCP port");
    return this.port;
  }

  info(): { port: number; token: string } {
    if (this.port === null) throw new RpcError("UNAVAILABLE", "the document preview server is not listening");
    return { port: this.port, token: this.token };
  }

  /** The frame URL for one document — what `documents.previewInfo` lets the renderer compute itself. */
  urlFor(documentsId: string, relPath: string): string {
    const { port, token } = this.info();
    return `http://127.0.0.1:${port}/p/${token}/${documentsId}/${relPath.split("/").map(encodeURIComponent).join("/")}`;
  }

  /** The media viewer's frame URL for a file outside every workspace, by its absolute path. */
  viewerUrlFor(abs: string): string {
    const { port, token } = this.info();
    return `http://127.0.0.1:${port}/p/${token}/${VIEWER_OWNER}/${abs.split("/").map(encodeURIComponent).join("/")}`;
  }

  async close(): Promise<void> {
    this.quickLook.clear();
    const s = this.server; this.server = null; this.port = null;
    if (!s) return;
    s.closeAllConnections?.();
    await new Promise<void>((r) => s.close(() => r()));
  }

  // ---------------------------------------------------------------- request handling

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    if (req.method !== "GET" && req.method !== "HEAD") return this.fail(res, 405, "method not allowed");
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const parts = url.pathname.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return "\0"; } });
    // /p/<token>/<owner>/<path...>
    if (parts.length < 3 || parts[0] !== "p" || !this.tokenMatches(parts[1]!)) return this.fail(res, 404, "not found");
    const owner = parts[2]!;
    const rel = parts.slice(3).join("/");
    if (owner === "_realm") return this.serveHelper(res, rel);
    if (owner === LATEX_OWNER) return this.serveLatexPdf(req, res, url.pathname, rel);
    const viewing = owner === VIEWER_OWNER;
    const root = viewing ? null : this.d.rootOf(owner);
    if (!viewing && !root) return this.fail(res, 404, "no such workspace");
    /* A tab outside the space is its absolute path, and the pane writes it into the URL as it does any
       tab, so it arrives as an empty segment after the owner: `/p/<token>/<owner>//tmp/render.png`.
       That one is served only if the workspace already holds it — the same file the pane may read —
       or if it sits in the folder of an outside page the workspace has open, which is where that
       page's relative stylesheets, scripts and pictures resolve to. */
    const outside = new RegExp(`^/p/[^/]+/[^/]+//`).test(url.pathname) ? `/${rel}` : null;
    let abs: string;
    if (outside !== null) {
      const reads = viewing ? this.d.viewerReads?.(outside)
        : this.d.readsOutside?.(owner, outside) || await this.d.readsBesidePage?.(owner, outside);
      if (!reads || outside.includes("\0")) return this.fail(res, 404, "not found");
      abs = outside;
    } else {
      if (root === null) return this.fail(res, 404, "not found");
      try { abs = resolveInRoot(root, rel); } catch { return this.fail(res, 400, "bad path"); }
    }
    let st;
    try { st = await stat(abs); } catch { return this.fail(res, 404, "not found"); }
    if (!st.isFile()) return this.fail(res, 404, "not found");
    const ext = extname(abs).slice(1).toLowerCase();
    const mime = MIME[ext] ?? "application/octet-stream";
    /* A format Realm has no editor for, served as a picture of itself (quicklook.ts). It goes ahead
       of the byte-streaming path below because streaming a `.docx` to a frame would hand the browser
       a zip it can only offer to download — which is the "opens in the OS, not in Realm" outcome
       this replaces. A generator that declined answers 415 rather than an empty image: the pane can
       say "macOS could not preview this" and offer to open it elsewhere, which a blank frame cannot.
       A picture the browser draws itself (a `MIME` entry) is streamed as it is, as an `<img>` in a
       guide or a Markdown file wants it: whole, animated, and without a Quick Look render per file. */
    if (isPreviewKind(abs) && !mime.startsWith("image/")) {
      const png = await this.quickLook.png(abs);
      if (!png) return this.fail(res, 415, "no preview available for this file");
      res.writeHead(200, { "content-type": "image/png", "content-length": png.length });
      res.end(req.method === "HEAD" ? undefined : png);
      return;
    }
    if (ext === "html" || ext === "htm") {
      if (st.size > documentMaxBytes(abs)) return this.fail(res, 413, "document too large to preview");
      const raw = await readFile(abs, "utf8");
      const base = `/p/${this.token}/_realm`;
      const html = this.visNetworkDir === null ? raw : localizeVisNetwork(raw, base);
      const body = injectHelpers(html, base, { katex: this.katexDir !== null && wantsKatex(raw) });
      res.writeHead(200, { "content-type": mime, "content-security-policy": GUIDE_CSP, "content-length": Buffer.byteLength(body) });
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }
    res.writeHead(200, { "content-type": mime, "content-length": st.size, "accept-ranges": "none" });
    if (req.method === "HEAD") { res.end(); return; }
    createReadStream(abs).on("error", () => res.destroy()).pipe(res);
  }

  /** A compiled PDF, by its path inside the builds folder. The renderer reads it through this server
   *  rather than off its own disk because the server may be on another machine. Nothing else under
   *  `<REALM_HOME>` is reachable: PDFs only, inside the folder once symlinks are followed. */
  private async serveLatexPdf(req: IncomingMessage, res: ServerResponse, pathname: string, rel: string): Promise<void> {
    const builds = this.d.latexBuilds;
    if (!builds || new RegExp("^/p/[^/]+/[^/]+//").test(pathname) || extname(rel).toLowerCase() !== ".pdf") return this.fail(res, 404, "not found");
    let abs: string;
    try { abs = resolveInRoot(builds, rel); } catch { return this.fail(res, 400, "bad path"); }
    const [real, root] = await Promise.all([realpath(abs).catch(() => null), realpath(builds).catch(() => null)]);
    if (real === null || root === null || !real.startsWith(root + sep)) return this.fail(res, 404, "not found");
    let st;
    try { st = await stat(real); } catch { return this.fail(res, 404, "not found"); }
    if (!st.isFile()) return this.fail(res, 404, "not found");
    res.writeHead(200, { "content-type": MIME.pdf!, "content-length": st.size, "accept-ranges": "none" });
    if (req.method === "HEAD") { res.end(); return; }
    createReadStream(real).on("error", () => res.destroy()).pipe(res);
  }

  private async serveHelper(res: ServerResponse, rel: string): Promise<void> {
    res.setHeader("cache-control", "public, max-age=600");
    if (rel === "guide.js") return this.text(res, "text/javascript; charset=utf-8", GUIDE_JS);
    if (rel === "guide.css") return this.text(res, "text/css; charset=utf-8", GUIDE_CSS);
    if (rel === "vis-network/vis-network.min.js" && this.visNetworkDir) {
      const file = join(this.visNetworkDir, "vis-network.min.js");
      let st;
      try { st = await stat(file); } catch { return this.fail(res, 404, "not found"); }
      res.writeHead(200, { "content-type": MIME.js!, "content-length": st.size });
      createReadStream(file).on("error", () => res.destroy()).pipe(res);
      return;
    }
    if (rel.startsWith("katex/") && this.katexDir) {
      const sub = rel.slice("katex/".length);
      // Only the three entry files and the fonts directory — never a listing of the package.
      const allowed = sub === "katex.min.js" || sub === "katex.min.css" || sub === "auto-render.min.js" || /^fonts\/[A-Za-z0-9_.-]+$/.test(sub);
      if (!allowed) return this.fail(res, 404, "not found");
      const file = sub === "auto-render.min.js" ? join(this.katexDir, "contrib", sub) : join(this.katexDir, sub);
      const rootAbs = resolve(this.katexDir);
      if (!resolve(file).startsWith(rootAbs + sep)) return this.fail(res, 404, "not found");
      let st;
      try { st = await stat(file); } catch { return this.fail(res, 404, "not found"); }
      const ext = extname(file).slice(1).toLowerCase();
      res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream", "content-length": st.size });
      createReadStream(file).on("error", () => res.destroy()).pipe(res);
      return;
    }
    return this.fail(res, 404, "not found");
  }

  private text(res: ServerResponse, type: string, body: string): void {
    res.writeHead(200, { "content-type": type, "content-length": Buffer.byteLength(body) });
    res.end(body);
  }

  private fail(res: ServerResponse, code: number, msg: string): void {
    res.writeHead(code, { "content-type": "text/plain; charset=utf-8" });
    res.end(msg);
  }

  private tokenMatches(t: string): boolean {
    const a = Buffer.from(t), b = Buffer.from(this.token);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}

/** `<meta name="realm-helpers" content="… katex …">`, case-insensitive, attribute order free. */
export function wantsKatex(html: string): boolean {
  const m = /<meta\s+[^>]*name\s*=\s*["']realm-helpers["'][^>]*>/i.exec(html);
  if (!m) return false;
  const content = /content\s*=\s*["']([^"']*)["']/i.exec(m[0])?.[1] ?? "";
  return /\bkatex\b/i.test(content);
}

/**
 * Point a remote vis-network bundle at the vendored copy, so a graphify `graph.html` draws instead of
 * rendering blank. Its only script tag is a CDN one (`https://unpkg.com/vis-network@9.1.6/...`), which
 * `default-src 'none'` in GUIDE_CSP refuses — and relaxing the policy to let it through would give every
 * previewed document the network back, which is the one thing the sandbox is for.
 *
 * `integrity` and `crossorigin` are dropped along with the URL, and that is the whole subtlety here:
 * graphify ships an SRI hash of the CDN bytes, so leaving it on a tag now pointing at a DIFFERENT build
 * makes the digest false by construction and the browser blocks the script — the same blank graph, one
 * layer further down. `crossorigin` is what SRI requires and is meaningless same-origin, so it goes too.
 *
 * Matched by URL shape rather than by exact pin, because the version graphify requests moves with its
 * releases; the served bundle is whatever `vis-network` resolves to in this install. Every other
 * attribute survives, and so does every other script on the page.
 */
export function localizeVisNetwork(html: string, base: string): string {
  return html.replace(
    /<script\b[^>]*\bsrc\s*=\s*["']https?:\/\/[^"']*vis-network[^"']*\.js["'][^>]*>/gi,
    (tag) => tag
      .replace(/\bsrc\s*=\s*["'][^"']*["']/i, `src="${base}/vis-network/vis-network.min.js"`)
      .replace(/\s+integrity\s*=\s*["'][^"']*["']/gi, "")
      .replace(/\s+crossorigin(\s*=\s*["'][^"']*["'])?/gi, ""),
  );
}

/**
 * Add the runtime (and KaTeX, if asked for) to a document. Before `</head>` when there is one, after
 * the opening `<head>` otherwise, and at the very top when the document has no head at all — every
 * shape a hand-written or agent-written guide can take still gets the runtime. All tags are `defer`
 * and in order, so `renderMathInElement` exists by the time the runtime's DOMContentLoaded init runs.
 *
 * The boot is the exception, and goes as early as the head allows: inline, right after `<head>`. It
 * has to run before any script of the guide's own, which reads its storage as it starts — and a
 * guide's scripts can sit in its head. Inline because a fetched script, even from this origin, is a
 * round trip the parser would wait on in every guide.
 */
export function injectHelpers(html: string, base: string, o: { katex: boolean }): string {
  const boot = `<script>${GUIDE_BOOT}</script>`;
  const tags = [
    `<link rel="stylesheet" href="${base}/guide.css">`,
    ...(o.katex ? [
      `<link rel="stylesheet" href="${base}/katex/katex.min.css">`,
      `<script defer src="${base}/katex/katex.min.js"></script>`,
      `<script defer src="${base}/katex/auto-render.min.js"></script>`,
    ] : []),
    `<script defer src="${base}/guide.js"></script>`,
  ].join("\n");
  const openHead = /<head(\s[^>]*)?>/i.exec(html);
  const closeHead = /<\/head\s*>/i.exec(html);
  if (openHead && closeHead && closeHead.index > openHead.index) {
    const at = openHead.index + openHead[0].length;
    return `${html.slice(0, at)}\n${boot}${html.slice(at, closeHead.index)}${tags}\n${html.slice(closeHead.index)}`;
  }
  if (closeHead) return `${html.slice(0, closeHead.index)}${boot}\n${tags}\n${html.slice(closeHead.index)}`;
  if (openHead) { const at = openHead.index + openHead[0].length; return `${html.slice(0, at)}\n${boot}\n${tags}${html.slice(at)}`; }
  return `${boot}\n${tags}\n${html}`;
}
