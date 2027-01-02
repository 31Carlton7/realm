import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Item } from "@realm/contracts";

/** Same rpc mock as documents-pane.test.tsx, extended so the test can fire `documents.openRequested`. */
const listeners = new Map<string, Set<(p: any) => void>>();
vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: (event: string, cb: (p: any) => void) => {
      let set = listeners.get(event); if (!set) { set = new Set(); listeners.set(event, set); }
      set.add(cb);
      return () => set!.delete(cb);
    },
  }),
}));
const fire = (event: string, p: unknown) => { act(() => { for (const cb of [...(listeners.get(event) ?? [])]) cb(p); }); };

/* pdf.js itself never loads in jsdom: importing it is slow enough to time a test out, and it draws
   nothing here. pdf-view.test.tsx drives the viewer against a fake of this seam. */
vi.mock("./pdf-source", () => ({
  PdfOpenError: class extends Error {},
  openPdf: () => ({ promise: new Promise(() => {}), cancel: () => {} }),
}));

import { DocumentsPane } from "./DocumentsPane";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item } from "../../state/store.test-fakes";

const DOCS_ID = "docs1";
const ENV = "env-s1";
const paneItem: Item = item("i1", "s1", { kind: "documents", title: "Documents", refId: DOCS_ID });

function renderPane(files: Record<string, string>, openPaths: string[] = [], activePath: string | null = null, extra: Parameters<typeof fakeApi>[0] = {}) {
  const api = fakeApi({
    documentWorkspaces: { [DOCS_ID]: { id: DOCS_ID, spaceId: "s1", environmentId: ENV, openPaths, activePath, createdAt: 0, updatedAt: 0 } },
    documentFiles: { [DOCS_ID]: { ...files } },
    ...extra,
  });
  const store = createAppStore(api);
  const r = render(<StoreContext.Provider value={store}><DocumentsPane item={paneItem} visible /></StoreContext.Provider>);
  return { api, store, ...r };
}

beforeEach(() => { listeners.clear(); });
afterEach(() => { vi.useRealTimers(); });

describe("DocumentsPane — html guides (Plan 22)", () => {
  it("opens a guide in Preview: a sandboxed frame onto the preview server, with the file's hash as version", async () => {
    const { api } = renderPane({ "guides/g.html": "<p>hi</p>" }, ["guides/g.html"], "guides/g.html");
    const frame = await screen.findByTitle("Guide preview of guides/g.html") as HTMLIFrameElement;
    await waitFor(() => expect(api.calls).toContain("previewInfo"));
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms allow-popups allow-modals");
    expect(frame.src).toMatch(/^http:\/\/127\.0\.0\.1:4321\/p\/tok\/docs1\/guides\/g\.html\?v=/);
    expect(screen.getByRole("button", { name: "Preview" })).toHaveAttribute("aria-pressed", "true");
  });

  it("Source shows the HTML for editing, and a save re-versions the frame", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api } = renderPane({ "g.html": "<p>hi</p>" }, ["g.html"], "g.html");
    await screen.findByTitle("Guide preview of g.html");
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    const ta = await screen.findByLabelText("Edit g.html");
    expect(ta).toHaveValue("<p>hi</p>");
    fireEvent.change(ta, { target: { value: "<p>edited</p>" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    await waitFor(() => expect(api.calls).toContain("writeDocument:docs1:g.html"));
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    const frame = await screen.findByTitle("Guide preview of g.html") as HTMLIFrameElement;
    expect(decodeURIComponent(frame.src)).toContain("?v=h:13:<p>edited</p>");
  });

  it("answers the runtime's ready and attempt messages through the progress sidecar, only from its own frame", async () => {
    const { api } = renderPane({ "g.html": "<p>hi</p>" }, ["g.html"], "g.html");
    const frame = await screen.findByTitle("Guide preview of g.html") as HTMLIFrameElement;
    const posted: unknown[] = [];
    Object.defineProperty(frame, "contentWindow", { value: { postMessage: (m: unknown) => posted.push(m) } });
    const from = (source: unknown, data: unknown) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, source: source as Window })); });
    from(frame.contentWindow, { type: "realm-guide:ready" });
    await waitFor(() => expect(api.calls).toContain("readGuideProgress:docs1:g.html"));
    await waitFor(() => expect(posted).toEqual([{ type: "realm-guide:progress", progress: { version: 1, topics: {} } }]));
    from(frame.contentWindow, { type: "realm-guide:attempt", topic: "caches", correct: 3, total: 4 });
    await waitFor(() => expect(api.calls).toContain("recordGuideAttempt:docs1:g.html:caches:3/4"));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect((posted[1] as any).progress.topics.caches).toMatchObject({ best: 0.75, last: 0.75 });
    // A message from some other window is ignored, and so is a malformed attempt.
    from({}, { type: "realm-guide:attempt", topic: "x", correct: 1, total: 1 });
    from(frame.contentWindow, { type: "realm-guide:attempt", topic: "", correct: 1, total: 1 });
    from(frame.contentWindow, { type: "realm-guide:attempt", topic: "t", correct: 1, total: 0 });
    await new Promise((r) => setTimeout(r, 20));
    expect(api.calls.filter((c) => c.startsWith("recordGuideAttempt"))).toHaveLength(1);
  });

  it("remembers where a guide was left and hands the offset back on its next ready", async () => {
    /* The frame is cross-origin: `scroll-memory.ts` works by touching an element, and there is no
       element here to touch. So the runtime reports its own offset and is told it back — this is
       the whole mechanism, and the pane half of it is what this pins.
       THE MUTANT: remember it but never send it. Every reading position survives in a Map nothing
       reads, and a reader comes back to the top of the guide having been told nothing went wrong. */
    const { unmount } = renderPane({ "g.html": "<p>hi</p>" }, ["g.html"], "g.html");
    const frame = await screen.findByTitle("Guide preview of g.html") as HTMLIFrameElement;
    const posted: unknown[] = [];
    Object.defineProperty(frame, "contentWindow", { value: { postMessage: (m: unknown) => posted.push(m) } });
    const from = (source: unknown, data: unknown) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, source: source as Window })); });

    from(frame.contentWindow, { type: "realm-guide:ready" });
    // Nothing remembered yet, so ready answers with progress and nothing else.
    await waitFor(() => expect(posted.some((m) => (m as any).type === "realm-guide:progress")).toBe(true));
    expect(posted.some((m) => (m as any).type === "realm-guide:scroll")).toBe(false);

    from(frame.contentWindow, { type: "realm-guide:scroll", top: 640 });
    // A number from another window is not this guide's position.
    from({}, { type: "realm-guide:scroll", top: 99999 });
    unmount();

    const again = renderPane({ "g.html": "<p>hi</p>" }, ["g.html"], "g.html");
    const frame2 = await screen.findByTitle("Guide preview of g.html") as HTMLIFrameElement;
    const posted2: unknown[] = [];
    Object.defineProperty(frame2, "contentWindow", { value: { postMessage: (m: unknown) => posted2.push(m) } });
    act(() => { window.dispatchEvent(new MessageEvent("message", { data: { type: "realm-guide:ready" }, source: frame2.contentWindow as Window })); });
    await waitFor(() => expect(posted2).toContainEqual({ type: "realm-guide:scroll", top: 640 }));
    expect(again.api.calls.length).toBeGreaterThan(0);
  });

  /** A frame whose posts can be recorded, and a way to post from it as its runtime would. */
  async function guideFrame(path: string) {
    const frame = await screen.findByTitle(`Guide preview of ${path}`) as HTMLIFrameElement;
    const posted: any[] = [];
    Object.defineProperty(frame, "contentWindow", { value: { postMessage: (m: unknown) => posted.push(m) } });
    const from = (data: unknown, source: unknown = frame.contentWindow) =>
      act(() => { window.dispatchEvent(new MessageEvent("message", { data, source: source as Window })); });
    return { frame, posted, from };
  }
  const envelopeOf = (frame: HTMLIFrameElement) => JSON.parse(frame.getAttribute("name") || "null");

  it("keeps what the guide was in the middle of, and makes the next frame with it as its name", async () => {
    /* A switch away unmounts the frame and a switch back makes a new one, with a guide that starts from
       nothing unless it is handed its state before its own scripts run — which the frame's name is.
       THE MUTANT: drop `name={info?.name}` from the iframe. The state is kept, nothing reaches the
       guide, and it comes back blank. */
    const { unmount } = renderPane({ "g.html": "<p>hi</p>" }, ["g.html"], "g.html");
    const first = await guideFrame("g.html");
    expect(envelopeOf(first.frame)).toBeNull();
    const state = { v: 1, hash: "#u-2", widgets: { "q0:abc": { a: [[1]], k: 0 }, "c1:def": 1 }, local: { course: "{\"done\":3}" } };
    first.from({ type: "realm-guide:state", doc: "docs1/g.html", state });
    first.from({ type: "realm-guide:scroll", top: 700 });
    unmount();

    renderPane({ "g.html": "<p>hi</p>" }, ["g.html"], "g.html");
    const again = await guideFrame("g.html");
    expect(envelopeOf(again.frame)).toEqual({ k: "realm-guide-state", doc: "docs1/g.html", state: { ...state, top: 700 } });
  });

  it("keeps a guide's state under its own path, and not a page the frame was navigated to", async () => {
    const { unmount } = renderPane({ "g.html": "<p>hi</p>", "h.html": "<p>h</p>" }, ["g.html", "h.html"], "g.html");
    const g = await guideFrame("g.html");
    // A link inside g.html took the frame to h.html: its state is h's, and this tab is g's.
    g.from({ type: "realm-guide:state", doc: "docs1/h.html", state: { v: 1, widgets: { "d0:x": 1 } } });
    // Not a state at all: the frame is a page an agent wrote, and is not trusted with the shape.
    g.from({ type: "realm-guide:state", doc: "docs1/g.html", state: { v: 1, local: { n: 5 } } });
    unmount();
    renderPane({ "g.html": "<p>hi</p>", "h.html": "<p>h</p>" }, ["g.html", "h.html"], "g.html");
    expect(envelopeOf((await guideFrame("g.html")).frame)).toBeNull();
  });

  it("answers a ready that came up without its state with the pane's copy, once; a seeded one with progress only", async () => {
    const { unmount } = renderPane({ "g.html": "<p>hi</p>" }, ["g.html"], "g.html");
    const state = { v: 1, widgets: { "s0:abc": 2 } };
    (await guideFrame("g.html")).from({ type: "realm-guide:state", doc: "docs1/g.html", state });
    unmount();

    renderPane({ "g.html": "<p>hi</p>" }, ["g.html"], "g.html");
    const f = await guideFrame("g.html");
    f.from({ type: "realm-guide:ready", doc: "docs1/g.html", seeded: true });
    await waitFor(() => expect(f.posted.map((m) => m.type)).toEqual(["realm-guide:progress"]));
    // The frame's guide lost its name (a link away and back): the copy goes once, and only once — a
    // guide that keeps losing it is not reloaded with it forever.
    f.from({ type: "realm-guide:ready", doc: "docs1/g.html", seeded: false });
    f.from({ type: "realm-guide:ready", doc: "docs1/g.html", seeded: false });
    await waitFor(() => expect(f.posted.filter((m) => m.type === "realm-guide:progress")).toHaveLength(3));
    expect(f.posted.filter((m) => m.type === "realm-guide:restore")).toEqual([{ type: "realm-guide:restore", state }]);
    // A ready from a page the frame navigated to is not answered with this guide's state.
    f.from({ type: "realm-guide:ready", doc: "docs1/other.html", seeded: false });
    await new Promise((r) => setTimeout(r, 10));
    expect(f.posted.filter((m) => m.type === "realm-guide:restore")).toHaveLength(1);
  });

  it("seeds a guide this run has not shown from its sidecar, and writes the guide's storage back to it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api } = renderPane({ "g.html": "<p>hi</p>" }, ["g.html"], "g.html", {
      guideProgress: { "docs1:g.html": { version: 1, topics: {}, storage: { course: "{\"done\":7}" } } },
    });
    const f = await guideFrame("g.html");
    expect(envelopeOf(f.frame)).toEqual({ k: "realm-guide-state", doc: "docs1/g.html", state: { v: 1, local: { course: "{\"done\":7}" } } });
    // What goes to the frame as progress is the topics, not the storage.
    f.from({ type: "realm-guide:ready", doc: "docs1/g.html", seeded: true });
    await waitFor(() => expect(f.posted).toEqual([{ type: "realm-guide:progress", progress: { version: 1, topics: {} } }]));

    // A state that leaves storage as the sidecar has it writes nothing; one that changes it writes,
    // once, after the burst settles.
    f.from({ type: "realm-guide:state", doc: "docs1/g.html", state: { v: 1, local: { course: "{\"done\":7}" }, widgets: { "d0:x": 1 } } });
    f.from({ type: "realm-guide:state", doc: "docs1/g.html", state: { v: 1, local: { course: "{\"done\":8}" } } });
    f.from({ type: "realm-guide:state", doc: "docs1/g.html", state: { v: 1, local: { course: "{\"done\":9}" } } });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(api.calls.filter((c) => c.startsWith("writeGuideStorage:"))).toEqual(["writeGuideStorage:docs1:g.html:{\"course\":\"{\\\"done\\\":9}\"}"]);
  });

  it("offers Guide among the new-document kinds, and creating one needs no name up front", async () => {
    const { api } = renderPane({});
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Study guide" }));
    await waitFor(() => expect(api.calls).toContain("createDocumentFile:docs1:Untitled guide.html"));
  });
});

describe("DocumentsPane — pdf (Plan 22)", () => {
  /* Realm draws a PDF itself now (PdfView.tsx; its own suite is pdf-view.test.tsx). What this file
     still holds is the pane's half: a PDF is never read as text, never framed, and has no Source. */
  it("shows a PDF in Realm's own viewer: no text is read, no frame, no Source toggle", async () => {
    const { api } = renderPane({}, ["slides/l4.pdf"], "slides/l4.pdf");
    await screen.findByRole("region", { name: "PDF l4.pdf" });
    const loader = screen.getByRole("status", { name: "Loading preview" });
    expect(loader.querySelector(".spinner")).toBeTruthy();
    expect(loader.textContent).toBe("");
    expect(document.querySelector("iframe")).toBeNull();
    await waitFor(() => expect(api.calls).toContain("previewInfo"));
    expect(api.calls.some((c) => c.startsWith("readDocument:"))).toBe(false);
    expect(screen.queryByRole("button", { name: "Source" })).toBeNull();
  });

  it("the picker lets a PDF be opened", async () => {
    renderPane({ "slides/l4.pdf": "" });
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "A file in this folder…" }));
    const row = await screen.findByRole("button", { name: /l4\.pdf/ });
    expect(row).toBeEnabled();
  });
});

describe("DocumentsPane — open requests (Plan 22)", () => {
  it("opens the requested tab when the event names this workspace, and ignores other workspaces", async () => {
    const { api } = renderPane({ "a.md": "# A", "lectures/l.md": "# L" }, ["a.md"], "a.md");
    await screen.findByRole("tab", { name: /^a\b/ });
    fire("documents.openRequested", { spaceId: "s1", environmentId: ENV, documentsId: "other", itemId: "i9", path: "lectures/l.md" });
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("tab", { name: /^l\b/ })).toBeNull();
    fire("documents.openRequested", { spaceId: "s1", environmentId: ENV, documentsId: DOCS_ID, itemId: "i1", path: "lectures/l.md" });
    const tab = await screen.findByRole("tab", { name: /^l\b/ });
    expect(tab).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(api.calls).toContain("readDocument:docs1:lectures/l.md"));
  });
});
