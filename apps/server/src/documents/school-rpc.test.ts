import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { progressSidecarPath } from "@realm/contracts";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";

const apps: App[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close().catch(() => {}); });

async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: any) => void>(); const events: any[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else events.push(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<any>((res) => { const id = String(++n); pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  return { call, events, close: () => ws.close() };
}

async function setup() {
  const home = tempDir("realm-home-");
  const app = await createApp({ home, port: 0 }); apps.push(app);
  const c = await client(app.port);
  const prof = (await c.call("profiles.create", { name: "School" })).result;
  const space = (await c.call("spaces.create", { profileId: prof.id, name: "MAT 226" })).result;
  const { documentsId, itemId } = (await c.call("documents.create", { spaceId: space.id })).result;
  const ws = (await c.call("documents.get", { documentsId })).result;
  const env = (await c.call("environments.list", { spaceId: space.id })).result.find((e: any) => e.id === ws.environmentId);
  return { app, c, space, documentsId, itemId, env, root: env.path as string };
}

describe("documents.previewInfo — the frame URL's ingredients", () => {
  it("answers a port and token, and the served guide carries the runtime", async () => {
    const { c, documentsId, root } = await setup();
    const info = (await c.call("documents.previewInfo", {})).result;
    expect(info.port).toBeGreaterThan(0);
    expect(typeof info.token).toBe("string");
    await mkdir(join(root, "guides"), { recursive: true });
    await writeFile(join(root, "guides", "g.html"), "<html><head></head><body><p>hi</p></body></html>");
    const r = await fetch(`http://127.0.0.1:${info.port}/p/${info.token}/${documentsId}/guides/g.html`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("guide.js");
    // A workspace id that does not exist is a 404, not a path into anything.
    expect((await fetch(`http://127.0.0.1:${info.port}/p/${info.token}/01ARZ3NDEKTSV4RRFFQ69G5FAV/guides/g.html`)).status).toBe(404);
    c.close();
  });
});

describe("documents.openPath", () => {
  it("adds the tab, makes it active, broadcasts, and reuses the one workspace", async () => {
    const { c, space, documentsId, itemId, env, root } = await setup();
    await writeFile(join(root, "notes.md"), "# n");
    await writeFile(join(root, "other.md"), "# o");
    await c.call("documents.setTabs", { documentsId, openPaths: ["other.md"], activePath: "other.md" });
    const r = (await c.call("documents.openPath", { spaceId: space.id, path: "notes.md" })).result;
    expect(r).toEqual({ documentsId, itemId, environmentId: env.id, path: "notes.md", line: null });
    const ws = (await c.call("documents.get", { documentsId })).result;
    expect(ws.openPaths).toEqual(["other.md", "notes.md"]);
    expect(ws.activePath).toBe("notes.md");
    await waitFor(() => c.events.some((e) => e.event === "documents.openRequested"));
    expect(c.events.find((e) => e.event === "documents.openRequested").payload).toEqual({ spaceId: space.id, environmentId: env.id, documentsId, itemId, path: "notes.md" });
    // Opening an already-open tab does not duplicate it.
    await c.call("documents.openPath", { spaceId: space.id, path: "other.md" });
    expect((await c.call("documents.get", { documentsId })).result.openPaths).toEqual(["other.md", "notes.md"]);
    c.close();
  });

  it("opens an image of several megabytes — it is only looked at, never read here", async () => {
    // THE MUTANT: read the file to open it. Before openPath was stat-only, 13 of 28 docs_open calls on
    // a PNG, JPG or PDF over 2 MB came back TOO_LARGE.
    const { c, space, documentsId, root } = await setup();
    await writeFile(join(root, "photo.png"), Buffer.alloc(3 * 1024 * 1024));
    const r = await c.call("documents.openPath", { spaceId: space.id, path: "photo.png" });
    expect(r.error).toBeUndefined();
    expect((await c.call("documents.get", { documentsId })).result.activePath).toBe("photo.png");
    c.close();
  });

  it("refuses a missing file and a folder", async () => {
    const { c, space, root } = await setup();
    expect((await c.call("documents.openPath", { spaceId: space.id, path: "nope.md" })).error?.code).toBe("NOT_FOUND");
    expect((await c.call("documents.openPath", { spaceId: space.id, path: "../x.md" })).error?.code).toBe("NOT_FOUND");
    await mkdir(join(root, "folder.md"));
    expect((await c.call("documents.openPath", { spaceId: space.id, path: "folder.md" })).error?.code).toBe("BAD_PATH");
    c.close();
  });

  it("takes an ABSOLUTE path inside the root and relativizes it onto the tab strip", async () => {
    /* What an agent writes into its prose is absolute — `/Users/…/scholarships/PROFILE.md` — and the
       transcript's clickable paths hand that straight here. Asking the caller to know the workspace
       root first would be asking it to reimplement `relInRoot`. `openPaths` stays relative. */
    const { c, space, documentsId, root } = await setup();
    await writeFile(join(root, "deep.md"), "# d");
    const r = (await c.call("documents.openPath", { spaceId: space.id, path: join(root, "deep.md") })).result;
    // …and says so: the tab's own name is what a line to reveal is keyed on, and the caller had only
    // the absolute path it sent.
    expect(r.path).toBe("deep.md");
    const ws = (await c.call("documents.get", { documentsId })).result;
    expect(ws.openPaths).toEqual(["deep.md"]);
    expect(ws.activePath).toBe("deep.md");
    c.close();
  });

  it("takes a ~/ path the same way — the form agents write most often", async () => {
    // THE MUTANT: hand `~/…` on as relative. It lands under the root as a folder named `~` and the
    // transcript's Open answers "no such file" for a file that is right there.
    const { c, space, documentsId, root } = await setup();
    await writeFile(join(root, "tilde.md"), "# t");
    const was = process.env.HOME;
    process.env.HOME = dirname(root); // `os.homedir()` reads it on every call
    try {
      const r = await c.call("documents.openPath", { spaceId: space.id, path: `~/${basename(root)}/tilde.md` });
      expect(r.error).toBeUndefined();
    } finally { process.env.HOME = was; }
    expect((await c.call("documents.get", { documentsId })).result.activePath).toBe("tilde.md");
    c.close();
  });

  it("opens a file an agent made OUTSIDE the space as an absolute, read-only tab the pane can read", async () => {
    // THE MUTANT: keep refusing "outside this workspace". Everything an agent renders into /tmp or
    // ~/Downloads then came back as an error, and the agent told the user it could not show it.
    const { c, space, documentsId } = await setup();
    const made = tempDir("realm-made-");
    const report = join(made, "réport 1.md");
    await writeFile(report, "# made in /tmp");
    const r = (await c.call("documents.openPath", { spaceId: space.id, path: report })).result;
    expect(r.path).toBe(report);
    expect((await c.call("documents.get", { documentsId })).result.activePath).toBe(report);
    expect((await c.call("documents.read", { documentsId, path: report })).result.text).toBe("# made in /tmp");
    // …and nothing outside is ever written through the pane.
    const read = (await c.call("documents.read", { documentsId, path: report })).result;
    expect((await c.call("documents.write", { documentsId, path: report, text: "x", baseHash: read.hash })).error?.code).toBe("BAD_PATH");
    c.close();
  });

  it("reads a path as an agent writes it: relative to the session's directory, a file:// URL, a line", async () => {
    const { c, space } = await setup();
    const cwd = tempDir("realm-cwd-");
    await writeFile(join(cwd, "plot.py"), "print(1)\n");
    const rel = (await c.call("documents.openPath", { spaceId: space.id, path: "plot.py:12", base: cwd })).result;
    expect(rel).toMatchObject({ path: join(cwd, "plot.py"), line: 12 });
    const url = (await c.call("documents.openPath", { spaceId: space.id, path: `file://${join(cwd, "plot.py")}` })).result;
    expect(url.path).toBe(join(cwd, "plot.py"));
    c.close();
  });

  it("keeps the deliberate limit: a file that holds a secret is not opened from outside the space", async () => {
    const { c, space } = await setup();
    const dir = tempDir("realm-keys-");
    await mkdir(join(dir, ".ssh"));
    await writeFile(join(dir, ".ssh", "id_ed25519"), "-----BEGIN-----");
    const err = (await c.call("documents.openPath", { spaceId: space.id, path: join(dir, ".ssh", "id_ed25519") })).error;
    expect(err?.code).toBe("BAD_PATH");
    expect(err?.message).toContain("holds a secret");
    c.close();
  });

  it("serves an outside picture to the pane's preview only once the workspace holds it", async () => {
    // The pane writes an outside tab into the frame URL as it writes any tab: `/p/<token>/<id>//tmp/…`.
    const { c, space, documentsId } = await setup();
    const info = (await c.call("documents.previewInfo", {})).result;
    const made = tempDir("realm-made-");
    await writeFile(join(made, "chart.pdf"), "%PDF-1.4");
    const url = `http://127.0.0.1:${info.port}/p/${info.token}/${documentsId}/${join(made, "chart.pdf")}`;
    expect((await fetch(url)).status).toBe(404);
    await c.call("documents.openPath", { spaceId: space.id, path: join(made, "chart.pdf") });
    expect((await fetch(url)).status).toBe(200);
    c.close();
  });
});

describe("an outside page's own folder (#1233)", () => {
  async function outsidePage() {
    const s = await setup();
    const info = (await s.c.call("documents.previewInfo", {})).result;
    const parent = tempDir("realm-site-");
    const dir = join(parent, "site");
    await mkdir(join(dir, "vendor"), { recursive: true });
    await writeFile(join(dir, "page.html"), `<link rel="stylesheet" href="style.css"><script src="vendor/app.js"></script>`);
    await writeFile(join(dir, "style.css"), "body{color:red}");
    await writeFile(join(dir, "vendor", "app.js"), "1");
    await writeFile(join(dir, ".env"), "KEY=1");
    await writeFile(join(parent, "beside.css"), "x");
    await mkdir(join(parent, "site2"));
    await writeFile(join(parent, "site2", "next.css"), "x");
    await writeFile(join(parent, "site2", "notes.md"), "# n");
    const at = (abs: string) => `http://127.0.0.1:${info.port}/p/${info.token}/${s.documentsId}/${abs}`;
    return { ...s, parent, dir, at };
  }

  it("serves the page's sibling assets, in its folder and below, once the page is open", async () => {
    // THE MUTANT: serve outside paths only by exact match. The page loads and every <link>, <script>
    // and <img> beside it is a 404, so the user sees an unstyled page.
    const { c, space, dir, at } = await outsidePage();
    expect((await fetch(at(join(dir, "style.css")))).status).toBe(404);
    await c.call("documents.openPath", { spaceId: space.id, path: join(dir, "page.html") });
    expect((await fetch(at(join(dir, "page.html")))).status).toBe(200);
    const css = await fetch(at(join(dir, "style.css")));
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");
    expect(css.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await fetch(at(join(dir, "vendor", "app.js")))).status).toBe(200);
    c.close();
  });

  it("serves nothing above the folder, elsewhere, through a symlink out, or that holds a secret", async () => {
    const { c, space, parent, dir, at } = await outsidePage();
    const elsewhere = tempDir("realm-elsewhere-");
    await writeFile(join(elsewhere, "other.css"), "x");
    await symlink(join(elsewhere, "other.css"), join(dir, "link.css"));
    await c.call("documents.openPath", { spaceId: space.id, path: join(dir, "page.html") });
    expect((await fetch(at(join(dir, "style.css")))).status).toBe(200);
    // `..` spelled so the URL parser keeps it for the server to see.
    expect((await fetch(at(`${dir}/%2E%2E/beside.css`))).status).toBe(404);
    expect((await fetch(at(join(parent, "beside.css")))).status).toBe(404);
    expect((await fetch(at(join(parent, "site2", "next.css")))).status).toBe(404);
    expect((await fetch(at(join(elsewhere, "other.css")))).status).toBe(404);
    expect((await fetch(at(join(dir, "link.css")))).status).toBe(404);
    expect((await fetch(at(join(dir, ".env")))).status).toBe(404);
    c.close();
  });

  it("grants a folder only from an open .html page, not from any other outside tab", async () => {
    const { c, space, parent, at } = await outsidePage();
    await c.call("documents.openPath", { spaceId: space.id, path: join(parent, "site2", "notes.md") });
    expect((await fetch(at(join(parent, "site2", "notes.md")))).status).toBe(200);
    expect((await fetch(at(join(parent, "site2", "next.css")))).status).toBe(404);
    c.close();
  });

  it("grants nothing from a page inside the space, whose tab is a relative path", async () => {
    // Resolved as written, `page.html`'s folder is the server's own working directory.
    const { c, space, root, at } = await outsidePage();
    await writeFile(join(root, "page.html"), "<p>in</p>");
    await writeFile(join(process.cwd(), ".realm-1233-probe.txt"), "x");
    try {
      await c.call("documents.openPath", { spaceId: space.id, path: "page.html" });
      expect((await fetch(at(join(process.cwd(), ".realm-1233-probe.txt")))).status).toBe(404);
    } finally { await rm(join(process.cwd(), ".realm-1233-probe.txt"), { force: true }); }
    c.close();
  });

  it("stops serving the folder once the page's tab is closed", async () => {
    const { c, space, documentsId, dir, at } = await outsidePage();
    await c.call("documents.openPath", { spaceId: space.id, path: join(dir, "page.html") });
    expect((await fetch(at(join(dir, "style.css")))).status).toBe(200);
    await c.call("documents.setTabs", { documentsId, openPaths: [], activePath: null });
    expect((await fetch(at(join(dir, "style.css")))).status).toBe(404);
    c.close();
  });

  it("grants no folder from a page opened in the home folder", async () => {
    // A page saved straight into ~ would otherwise hand the frame the whole home folder.
    const { c, space, dir, at } = await outsidePage();
    const was = process.env.HOME;
    process.env.HOME = dir;
    try {
      await c.call("documents.openPath", { spaceId: space.id, path: join(dir, "page.html") });
      expect((await fetch(at(join(dir, "page.html")))).status).toBe(200);
      expect((await fetch(at(join(dir, "style.css")))).status).toBe(404);
    } finally { process.env.HOME = was; }
    c.close();
  });
});

describe("an outside Markdown file's pictures (#1621)", () => {
  async function outsideNote() {
    const s = await setup();
    const info = (await s.c.call("documents.previewInfo", {})).result;
    const parent = tempDir("realm-notes-");
    const dir = join(parent, "notes");
    await mkdir(join(dir, "img"), { recursive: true });
    await writeFile(join(dir, "note.md"), "![x](shot.png)");
    await writeFile(join(dir, "shot.png"), "png");
    await writeFile(join(dir, "img", "deep.webp"), "webp");
    await writeFile(join(dir, "notes.txt"), "text");
    await writeFile(join(dir, "data.json"), "{}");
    await writeFile(join(dir, ".env"), "KEY=1");
    await writeFile(join(parent, "up.png"), "png");
    const at = (abs: string) => `http://127.0.0.1:${info.port}/p/${info.token}/${s.documentsId}/${abs}`;
    return { ...s, parent, dir, at };
  }

  it("serves a picture beside the open file, and in a folder under it", async () => {
    // THE MUTANT: grant a folder from an open .html page only. Every picture in the note is broken.
    const { c, space, dir, at } = await outsideNote();
    expect((await fetch(at(join(dir, "shot.png")))).status).toBe(404);
    await c.call("documents.openPath", { spaceId: space.id, path: join(dir, "note.md") });
    const shot = await fetch(at(join(dir, "shot.png")));
    expect(shot.status).toBe(200);
    expect(shot.headers.get("content-type")).toBe("image/png");
    expect(await shot.text()).toBe("png");
    expect((await fetch(at(join(dir, "img", "deep.webp")))).status).toBe(200);
    c.close();
  });

  it("serves nothing but pictures from the file's folder", async () => {
    const { c, space, dir, at } = await outsideNote();
    await c.call("documents.openPath", { spaceId: space.id, path: join(dir, "note.md") });
    for (const name of ["notes.txt", "data.json", ".env"]) expect((await fetch(at(join(dir, name)))).status, name).toBe(404);
    c.close();
  });

  it("serves no picture above the folder or elsewhere on disk", async () => {
    const { c, space, parent, dir, at } = await outsideNote();
    await c.call("documents.openPath", { spaceId: space.id, path: join(dir, "note.md") });
    expect((await fetch(at(`${dir}/%2E%2E/up.png`))).status).toBe(404);
    expect((await fetch(at(join(parent, "up.png")))).status).toBe(404);
    expect((await fetch(at("/etc/passwd"))).status).toBe(404);
    expect((await fetch(at(`${dir}/%2E%2E/%2E%2E/%2E%2E/%2E%2E/%2E%2E/%2E%2E/etc/passwd`))).status).toBe(404);
    c.close();
  });

  it("serves no symlink in the folder that points out of it, or at a file that is not a picture", async () => {
    const { c, space, dir, at } = await outsideNote();
    const elsewhere = tempDir("realm-elsewhere-");
    await writeFile(join(elsewhere, "other.png"), "png");
    await symlink(join(elsewhere, "other.png"), join(dir, "out.png"));
    await symlink(join(dir, "notes.txt"), join(dir, "text.png"));
    await c.call("documents.openPath", { spaceId: space.id, path: join(dir, "note.md") });
    expect((await fetch(at(join(dir, "shot.png")))).status).toBe(200);
    expect((await fetch(at(join(dir, "out.png")))).status).toBe(404);
    expect((await fetch(at(join(dir, "text.png")))).status).toBe(404);
    c.close();
  });

  it("stops serving the pictures once the file's tab is closed", async () => {
    const { c, space, documentsId, dir, at } = await outsideNote();
    await c.call("documents.openPath", { spaceId: space.id, path: join(dir, "note.md") });
    expect((await fetch(at(join(dir, "shot.png")))).status).toBe(200);
    await c.call("documents.setTabs", { documentsId, openPaths: [], activePath: null });
    expect((await fetch(at(join(dir, "shot.png")))).status).toBe(404);
    c.close();
  });
});

describe("documents.progressRead / progressRecord", () => {
  it("starts empty, folds attempts into a hidden sidecar beside the guide, and survives a bad sidecar", async () => {
    const { c, documentsId, root } = await setup();
    await mkdir(join(root, "guides"), { recursive: true });
    await writeFile(join(root, "guides", "g.html"), "<p>g</p>");
    expect((await c.call("documents.progressRead", { documentsId, path: "guides/g.html" })).result).toEqual({ version: 1, topics: {} });
    const a = (await c.call("documents.progressRecord", { documentsId, path: "guides/g.html", topic: "limits", correct: 2, total: 4 })).result;
    expect(a.topics.limits).toMatchObject({ best: 0.5, last: 0.5 });
    const b = (await c.call("documents.progressRecord", { documentsId, path: "guides/g.html", topic: "limits", correct: 4, total: 4 })).result;
    expect(b.topics.limits).toMatchObject({ best: 1, last: 1 });
    expect(b.topics.limits.attempts).toHaveLength(2);
    const sidecar = join(root, progressSidecarPath("guides/g.html"));
    expect(JSON.parse(await readFile(sidecar, "utf8"))).toEqual(b);
    // The sidecar is hidden from the picker.
    const entries = (await c.call("documents.list", { documentsId, dir: "guides" })).result.entries;
    expect(entries.map((e: any) => e.name)).toEqual(["g.html"]);
    // Sidecar corruption is not fatal: it reads as empty and the next record starts over.
    await writeFile(sidecar, "{not json");
    expect((await c.call("documents.progressRead", { documentsId, path: "guides/g.html" })).result).toEqual({ version: 1, topics: {} });
    // correct is clamped to total; a zero total is rejected by the schema.
    const clamped = (await c.call("documents.progressRecord", { documentsId, path: "guides/g.html", topic: "t", correct: 9, total: 3 })).result;
    expect(clamped.topics.t.last).toBe(1);
    expect((await c.call("documents.progressRecord", { documentsId, path: "guides/g.html", topic: "t", correct: 0, total: 0 })).error?.code).toBe("INVALID_PARAMS");
    c.close();
  });

  it("keeps a guide's own storage beside its attempts, and an attempt and a storage write never drop each other", async () => {
    const { c, documentsId, root } = await setup();
    await mkdir(join(root, "guides"), { recursive: true });
    await writeFile(join(root, "guides", "g.html"), "<p>g</p>");
    const sidecar = join(root, progressSidecarPath("guides/g.html"));
    // Nothing kept, nothing attempted: no sidecar is made just to say so.
    expect((await c.call("documents.progressStorage", { documentsId, path: "guides/g.html", storage: {} })).result).toEqual({ ok: true });
    await expect(readFile(sidecar, "utf8")).rejects.toThrow();

    /* Fired together. Each reads the sidecar and writes it back; unqueued, whichever wrote second
       would put back the sidecar as it read it, without the other's change.
       THE MUTANT: run `rewriteSidecar`'s body without the per-sidecar chain. */
    await Promise.all([
      c.call("documents.progressRecord", { documentsId, path: "guides/g.html", topic: "t", correct: 1, total: 2 }),
      c.call("documents.progressStorage", { documentsId, path: "guides/g.html", storage: { course: "{\"done\":3}" } }),
      c.call("documents.progressRecord", { documentsId, path: "guides/g.html", topic: "u", correct: 2, total: 2 }),
    ]);
    const read = (await c.call("documents.progressRead", { documentsId, path: "guides/g.html" })).result;
    expect(Object.keys(read.topics).sort()).toEqual(["t", "u"]);
    expect(read.storage).toEqual({ course: "{\"done\":3}" });
    expect(JSON.parse(await readFile(sidecar, "utf8"))).toEqual(read);

    // An attempt keeps the storage; clearing the storage keeps the attempts.
    await c.call("documents.progressRecord", { documentsId, path: "guides/g.html", topic: "t", correct: 2, total: 2 });
    expect((await c.call("documents.progressRead", { documentsId, path: "guides/g.html" })).result.storage).toEqual({ course: "{\"done\":3}" });
    await c.call("documents.progressStorage", { documentsId, path: "guides/g.html", storage: {} });
    const cleared = JSON.parse(await readFile(sidecar, "utf8"));
    expect(cleared.storage).toBeUndefined();
    expect(cleared.topics.t.attempts).toHaveLength(2);
    // Past a guide's allowance the write is refused rather than trimmed.
    expect((await c.call("documents.progressStorage", { documentsId, path: "guides/g.html", storage: { big: "x".repeat(1_000_001) } })).error?.code).toBe("INVALID_PARAMS");
    c.close();
  });

  it("the sidecar write is Realm's own and does not echo as an external change", async () => {
    const { c, documentsId, root } = await setup();
    await writeFile(join(root, "g.html"), "<p>g</p>");
    await c.call("documents.setTabs", { documentsId, openPaths: ["g.html"], activePath: "g.html" });
    await c.call("documents.read", { documentsId, path: "g.html" });
    await c.call("documents.progressRecord", { documentsId, path: "g.html", topic: "t", correct: 1, total: 1 });
    await new Promise((r) => setTimeout(r, 150));
    expect(c.events.filter((e) => e.event === "documents.fileChanged")).toEqual([]);
    c.close();
  });
});
