import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {}, BrowserWindow: class {}, dialog: {}, ipcMain: { handle: () => {} }, ShareMenu: class {},
}));
const { SHARE_PAGE_MAX_CHARS, shareFileName, shareFolder, sharePath, sharePdf, withFaces } = await import("./share-pdf");

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))); });
const scratch = async () => { const d = await mkdtemp(join(tmpdir(), "share-pdf-test-")); dirs.push(d); return d; };

function deps(folder: string, platform = "darwin") {
  const shared: { path: string; at?: { x: number; y: number } }[] = [];
  return {
    shared,
    d: {
      folder, platform,
      print: vi.fn(async (html: string) => Buffer.from(`%PDF-1.7 ${html.length}`)),
      shareMenu: (path: string, _win: unknown, at?: { x: number; y: number }) => { shared.push({ path, at }); },
      askWhere: vi.fn(async (): Promise<string | null> => null),
    },
  };
}

describe("the shared PDF's name", () => {
  it("is the chat's title with nothing a folder or a share target refuses", () => {
    expect(shareFileName("Create PDF on Jesus Christ")).toBe("Create PDF on Jesus Christ.pdf");
    expect(shareFileName("a/b\\c:d*e?f\"g<h>i|j")).toBe("a b c d e f g h i j.pdf");
    expect(shareFileName("line\none\ttwo")).toBe("line one two.pdf");
    expect(shareFileName("../../etc/passwd")).toBe(".. etc passwd.pdf");
    expect(shareFileName("...hidden")).toBe("hidden.pdf");
    expect(shareFileName("  ")).toBe("Session.pdf");
    expect(shareFileName("x".repeat(300))).toBe(`${"x".repeat(120)}.pdf`);
  });

  it("never lands outside the share folder", async () => {
    const folder = await scratch();
    for (const title of ["../out", "/etc/passwd", "..", "a/../../b", "~/x"]) {
      expect(sharePath(folder, title)?.startsWith(`${folder}/`), title).toBe(true);
    }
  });

  it("is in a folder of this Realm's own under the temp folder", () => {
    expect(shareFolder("/Users/x/Library/Application Support/Realm", "/tmp")).toMatch(/^\/tmp\/realm-share-[0-9a-f]{10}$/);
    expect(shareFolder("/a", "/tmp")).not.toBe(shareFolder("/b", "/tmp"));
  });
});

describe("Share as PDF", () => {
  it("writes <title>.pdf into the share folder and opens the share sheet on it at the title", async () => {
    const folder = join(await scratch(), "share");
    const { d, shared } = deps(folder);
    const made = await sharePdf(d, { name: "Plan: the move", html: "<html><head></head><body>hi</body></html>", at: { x: 10.4, y: 20 }, zoom: 2 });
    expect(made).toEqual({ ok: true, path: join(folder, "Plan the move.pdf"), via: "menu" });
    expect((await readFile(join(folder, "Plan the move.pdf"), "utf8")).startsWith("%PDF-")).toBe(true);
    expect(shared).toEqual([{ path: join(folder, "Plan the move.pdf"), at: { x: 21, y: 40 } }]);
  });

  it("saves it where the person says where there is no share sheet, and nothing when they cancel", async () => {
    const folder = join(await scratch(), "share");
    const where = join(await scratch(), "Saved.pdf");
    const { d, shared } = deps(folder, "linux");
    d.askWhere.mockResolvedValueOnce(where);
    expect(await sharePdf(d, { name: "Saved", html: "<p>x</p>", zoom: 1 })).toEqual({ ok: true, path: where, via: "saved" });
    expect(d.askWhere).toHaveBeenCalledWith(undefined, "Saved.pdf");
    expect(await sharePdf(d, { name: "Saved", html: "<p>x</p>", zoom: 1 })).toBeNull();
    expect(shared).toEqual([]);
  });

  it("refuses what is not a name and a page", async () => {
    const { d } = deps(await scratch());
    expect(await sharePdf(d, { name: 1, html: "<p></p>", zoom: 1 })).toBeNull();
    expect(await sharePdf(d, { name: "x", html: null, zoom: 1 })).toBeNull();
    expect(await sharePdf(d, { name: "x", html: "a".repeat(SHARE_PAGE_MAX_CHARS + 1), zoom: 1 })).toBeNull();
    expect(d.print).not.toHaveBeenCalled();
  });

  it("says a failed print rather than sharing nothing", async () => {
    const { d, shared } = deps(await scratch());
    d.print.mockRejectedValueOnce(new Error("printing failed"));
    expect(await sharePdf(d, { name: "x", html: "<p></p>", zoom: 1 })).toEqual({ ok: false, reason: "printing failed" });
    expect(shared).toEqual([]);
  });

  it("puts the faces in the page's head", () => {
    expect(withFaces("<html><head><title>t</title></head><body></body></html>", "@font-face{}"))
      .toBe("<html><head><title>t</title><style>@font-face{}</style></head><body></body></html>");
  });
});
