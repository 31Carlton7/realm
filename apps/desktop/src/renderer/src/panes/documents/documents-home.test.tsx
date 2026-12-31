import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { findLeafOfItem, sessionEvent, type DocumentEntry, type Environment, type LibraryEntry, type MeetingNotesFile } from "@realm/contracts";

// The pane listens on the rpc singleton for file changes, which needs a real server port.
const rpcListeners = new Map<string, Set<(payload: unknown) => void>>();
const broadcast = (event: string, payload: unknown) => { for (const cb of rpcListeners.get(event) ?? []) cb(payload); };
vi.mock("../../rpc/client", () => ({ rpc: () => ({ on: (event: string, cb: (payload: unknown) => void) => {
  const listeners = rpcListeners.get(event) ?? new Set();
  rpcListeners.set(event, listeners.add(cb));
  return () => { listeners.delete(cb); };
} }) }));

import { DocumentsPane } from "./DocumentsPane";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { exited } from "../../components/popover-exit.test-fakes";
import { MediaViewer } from "../../components/viewer/MediaViewer";
import { resetCardPreviews } from "./card-preview";
import { forgetDocumentViews, forgetHomeBrowses, recallHomeBrowse } from "./view-memory";
import { DocumentsHome, forgetHomeSections } from "./DocumentsHome";
import { cascaded } from "../../test-utils/cascade";

/**
 * The documents pane's home (DocumentsHome.tsx): what a pane beside a session shows before a file
 * is open — the session's files, the Library's, search, New — and what each row does.
 */

const ROOT = "/Users/ada/work/yooo";
const ENV: Environment = { id: "env-s1", spaceId: "s1", path: ROOT, branch: "main", kind: "primary", portBlockStart: null, createdAt: 0, updatedAt: 0 };
const docsItem = item("i-docs", "s1", { kind: "documents", title: "Documents · yooo", refId: "docs1" });

/** One row of the Library index: a file a session wrote (`output`) or was given (`upload`). */
const art = (id: string, sessionId: string, path: string, ts: number, extra: Partial<LibraryEntry> = {}): LibraryEntry => {
  const name = path.split("/").pop()!;
  return { id, sessionId, spaceId: "s1", kind: "output", path, name, ext: name.split(".").pop()!.toLowerCase(), ts,
    sessionTitle: sessionId === "lead" ? "Pricing page" : "Onboarding copy", agentKind: "fake", ...extra };
};

/** The pane as a tab of the lead session's side pane — the way its bar's Documents button opens it —
 *  or, with `owned: false`, as a pane of its own. */
async function mount(o: { librarySeenSince?: number; paneRoot?: string; meetingNotes?: MeetingNotesFile[]; artifacts?: LibraryEntry[]; addedProfiles?: Record<string, string>; files?: Record<string, string>; checkout?: string[]; owned?: boolean; settings?: Record<string, unknown>; entries?: Record<string, DocumentEntry[]> } = {}) {
  const api = fakeApi({
    items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Pricing page" }), docsItem] },
    sessions: [session("lead", "s1", { environmentId: ENV.id, cwd: o.paneRoot ?? ROOT, title: "Pricing page" })],
    environments: { s1: [{ ...ENV, path: o.paneRoot ?? ROOT }] },
    documentWorkspaces: { docs1: { id: "docs1", spaceId: "s1", environmentId: ENV.id, openPaths: [], activePath: null, createdAt: 0, updatedAt: 0 } },
    documentFiles: { docs1: { ...o.files } },
    artifacts: o.artifacts ?? [],
    meetingNotes: { s1: { root: ROOT, notes: o.meetingNotes ?? [] } },
    addedProfiles: o.addedProfiles ?? {},
    projectFiles: { hits: (o.checkout ?? []).map((path) => ({ path, score: 1, segments: [{ text: path, match: false }] })), source: "git", truncated: false },
    ...(o.settings ? { settings: o.settings } : {}),
    ...(o.librarySeenSince !== undefined ? { librarySeenSince: o.librarySeenSince } : {}),
  });
  // A checkout with folders in it, listed one folder at a time as the server lists them.
  if (o.entries) {
    const entries = o.entries;
    api.listDocumentEntries = async (documentsId, dir) => { api.calls.push(`listDocumentEntries:${documentsId}:${dir}`); return entries[dir] ?? []; };
  }
  const store = createAppStore(api);
  await store.getState().boot();
  if (o.owned !== false) {
    await store.getState().openItem("i-lead");
    await store.getState().openInSidePane("lead", "i-docs");
  } else {
    await store.getState().openItem("i-docs");
  }
  const ui = render(<StoreContext.Provider value={store}><DocumentsPane item={docsItem} visible /><MediaViewer /></StoreContext.Provider>);
  return { api, store, ui };
}

/** The file names a section lists, in order. */
const namesIn = async (section: string) => {
  const region = await screen.findByRole("region", { name: section });
  return [...region.querySelectorAll(".nm")].map((n) => n.textContent);
};
/** Pick a side of the home's switch. */
const showSide = async (side: "This session" | "Library") => { fireEvent.click(await screen.findByRole("radio", { name: new RegExp(`^${side}`) })); };
const rowFor = (name: string) => [...document.querySelectorAll<HTMLButtonElement>(".library-open")].find((b) => b.closest("[data-entry]")?.querySelector(".nm")?.textContent === name)!;

/* The code editor and the PDF reader are split out of the pane's chunk, and their first import is a
   transform of CodeMirror and of pdf.js. Taken once here, so the first test to open one times the pane
   and not the import (#622). The PDF test ends at its tab, with the reader still importing: left cold,
   pdf.js evaluates in the next test and holds the thread past its one-second wait. */
beforeAll(() => Promise.all([import("./CodeEditor"), import("./PdfView")]), 60_000);
beforeEach(() => { vi.useRealTimers(); forgetHomeSections(); });
afterEach(() => cleanup());

describe("the documents home", () => {
  it("lists the space's meetings, newest first, under their own head, and opens one as a tab", async () => {
    const { api } = await mount({
      meetingNotes: [{ path: "meetings/2026-11-20 1405 Launch sync.md", modifiedAt: 2_000 }, { path: "meetings/2026-11-19 0900 Standup.md", modifiedAt: 1_000 }],
      artifacts: [art("a1", "other", `${ROOT}/old.md`, 50)],
      files: { "meetings/2026-11-20 1405 Launch sync.md": "# Launch sync\n" },
    });
    // THE MUTANTS: the section dropped, or the list sorted by name ascending.
    expect(await namesIn("Meetings")).toEqual(["2026-11-20 1405 Launch sync.md", "2026-11-19 0900 Standup.md"]);
    expect(await namesIn("Library")).toEqual(["old.md"]);
    fireEvent.click(rowFor("2026-11-20 1405 Launch sync.md"));
    await waitFor(() => expect(api.calls).toContain("readDocument:docs1:meetings/2026-11-20 1405 Launch sync.md"));
  });

  it("shows no Meetings head for a space with none, and lists a meeting once when a session also wrote it", async () => {
    const first = await mount({ artifacts: [art("a1", "other", `${ROOT}/old.md`, 50)] });
    await namesIn("Library");
    expect(screen.queryByRole("region", { name: "Meetings" })).toBeNull();
    first.ui.unmount();

    await mount({
      meetingNotes: [{ path: "meetings/2026-11-20 1405 Launch sync.md", modifiedAt: 2_000 }],
      artifacts: [art("a1", "lead", "meetings/2026-11-20 1405 Launch sync.md", 300)],
    });
    expect(await namesIn("This session")).toEqual(["2026-11-20 1405 Launch sync.md"]);
    expect(screen.queryByRole("region", { name: "Meetings" })).toBeNull();
  });

  it("opens a meeting from a pane rooted at a worktree by where the file is, in the space's folder", async () => {
    const worktree = "/Users/ada/work/worktrees/pricing";
    const file = `${ROOT}/meetings/2026-11-20 1405 Launch sync.md`;
    const { api } = await mount({
      paneRoot: worktree,
      meetingNotes: [{ path: "meetings/2026-11-20 1405 Launch sync.md", modifiedAt: 2_000 }],
      files: { [file]: "# Launch sync\n" },
    });
    expect(await namesIn("Meetings")).toEqual(["2026-11-20 1405 Launch sync.md"]);
    fireEvent.click(rowFor("2026-11-20 1405 Launch sync.md"));
    await waitFor(() => expect(api.calls).toContain(`readDocument:docs1:${file}`));
    expect(api.calls).not.toContain("readDocument:docs1:meetings/2026-11-20 1405 Launch sync.md");
  });

  it("narrows the meetings to the ones a search names", async () => {
    await mount({ meetingNotes: [{ path: "meetings/2026-11-20 1405 Launch sync.md", modifiedAt: 2_000 }, { path: "meetings/2026-11-19 0900 Standup.md", modifiedAt: 1_000 }] });
    await namesIn("Meetings");
    fireEvent.change(screen.getByLabelText("Search files"), { target: { value: "standup" } });
    await waitFor(async () => expect(await namesIn("Meetings")).toEqual(["2026-11-19 0900 Standup.md"]));
  });

  it("lists a meeting that ends while the home is up, for its own space only", async () => {
    const { api } = await mount({ artifacts: [art("a1", "other", `${ROOT}/old.md`, 50)] });
    await namesIn("Library");
    const listed = vi.spyOn(api, "listMeetingNotes");
    listed.mockResolvedValue({ root: ROOT, notes: [{ path: "meetings/2026-11-20 1405 Launch sync.md", modifiedAt: 2_000 }] });
    act(() => broadcast("meetings.notesProgress", { meetingId: "m1", spaceId: "elsewhere", path: "meetings/x.md", stage: "saved" }));
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole("region", { name: "Meetings" })).toBeNull();
    act(() => broadcast("meetings.notesProgress", { meetingId: "m1", spaceId: "s1", path: "meetings/2026-11-20 1405 Launch sync.md", stage: "summarising" }));
    expect(await namesIn("Meetings")).toEqual(["2026-11-20 1405 Launch sync.md"]);
  });

  it("lists what this session made and was given, then the Library's — each file once", async () => {
    await mount({ artifacts: [
      art("a1", "lead", "notes/plan.md", 100),
      art("a2", "lead", "notes/plan.md", 300),
      art("a3", "lead", "/Users/ada/Downloads/brief.pdf", 200, { kind: "upload" }),
      art("a4", "other", `${ROOT}/old.md`, 50),
      // The same file as the session's own plan, written by another session as an absolute path.
      art("a5", "other", `${ROOT}/notes/plan.md`, 40),
    ] });
    // THE MUTANTS: the session filter dropped (the Library's old.md listed as this session's), or the
    // per-file collapse dropped (plan.md twice).
    expect(await namesIn("This session")).toEqual(["plan.md", "brief.pdf"]);
    const session = screen.getByRole("region", { name: "This session" });
    expect([...session.querySelectorAll(".meta")].map((d) => d.textContent)).toEqual(["Markdown · from Pricing page", "PDF · from Pricing page"]);
    // One list at a time: the Library is the other side of the switch, and lists every file it holds.
    expect(screen.queryByRole("region", { name: "Library" })).toBeNull();
    await showSide("Library");
    expect(await namesIn("Library")).toEqual(["plan.md", "brief.pdf", "old.md", "plan.md"]);
    expect(within(screen.getByRole("region", { name: "Library" })).getAllByText("from Onboarding copy")).toHaveLength(2);
  });

  it("lists a file the person added under the Library, as Added — and one added from the page over it, at once", async () => {
    /* One index, whichever surface reads it. THE mutant: the home asks again only when its session
       moves, so a file added from the Library page over this pane is missing until the agent next
       writes something. */
    const scan: LibraryEntry = { id: "f1", sessionId: null, spaceId: null, kind: "added", path: "/realm-home/library/p1/scan.pdf", name: "scan.pdf",
      ext: "pdf", ts: 90, sessionTitle: null, agentKind: null };
    const { store } = await mount({ artifacts: [scan], addedProfiles: { f1: "p1" } });
    expect(await namesIn("Library")).toEqual(["scan.pdf"]);
    expect(rowFor("scan.pdf").getAttribute("aria-label")).toContain("Added by you");
    await act(async () => { await store.getState().addLibraryFiles("p1", ["/Users/ada/Desktop/brief.md"]); });
    await waitFor(async () => expect(await namesIn("Library")).toEqual(["brief.md", "scan.pdf"]));
  });

  it("lists a picture the server found after the turn settled, though the transcript grew no block", async () => {
    const artifacts = [art("a1", "lead", "notes/plan.md", 100)];
    const { store } = await mount({ artifacts });
    // The session's transcript, as its own pane beside this one has it loaded.
    await act(() => store.getState().openSession("lead"));
    expect(await namesIn("This session")).toEqual(["plan.md"]);
    // The sweep's event lands after the settle and indexes the picture server-side.
    artifacts.push(art("a9", "lead", "/Users/ada/Realm/work/versed/decks/v1/01.png", 500));
    const made = { settledAt: 400, files: [{ path: "/Users/ada/Realm/work/versed/decks/v1/01.png", size: 9 }], totalFiles: 1 };
    act(() => store.getState().applySessionEvent({ seq: 9000, sessionId: "lead", event: sessionEvent("files_made", made, 450), ephemeral: false }));
    // THE mutant: the beat counting blocks alone, which a side-channel event never adds to.
    await waitFor(async () => expect(await namesIn("This session")).toEqual(["01.png", "plan.md"]));
  });

  it("says, in a brand-new session, that the agent's files will appear here — and still lists the Library", async () => {
    await mount({ artifacts: [art("a4", "other", `${ROOT}/old.md`, 50)] });
    // A session with no files yet opens on the Library.
    expect(await namesIn("Library")).toEqual(["old.md"]);
    await showSide("This session");
    const session = await screen.findByRole("region", { name: "This session" });
    expect(session.textContent).toContain("Files the agent writes or edits in this session, and files you attach to a message, appear here.");
  });

  it("opens a file inside the checkout as a tab of the pane", async () => {
    const { api } = await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100)], files: { "notes/plan.md": "# Plan\n" } });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(rowFor("plan.md"));
    await waitFor(() => expect(api.calls).toContain("readDocument:docs1:notes/plan.md"));
    expect(await screen.findByRole("tab", { name: /^plan/ })).toHaveAttribute("aria-selected", "true");
    // The home steps aside for the file, and stays one tab away.
    expect(screen.queryByRole("region", { name: "This session" })).toBeNull();
    expect(screen.getByRole("button", { name: "Files" })).toBeTruthy();
  });

  it("opens a file the pane cannot reach in the media viewer, which does not offer the pane", async () => {
    // A download the user attached: outside the checkout, so no tab could hold it. THE MUTANT: open
    // it as a tab anyway — the server refuses the path and the click ends in an error.
    const { api } = await mount({ artifacts: [art("a3", "lead", "/Users/ada/Downloads/brief.docx", 200, { kind: "upload" })] });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(rowFor("brief.docx"));
    expect(await screen.findByRole("dialog", { name: "brief.docx" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open in the documents pane" })).toBeNull();
    expect(api.calls.some((c) => c.startsWith("readDocument:"))).toBe(false);
  });

  it("opens a PDF from outside the space in the pane's PDF reader, not the media viewer (#1182)", async () => {
    // THE MUTANT: an outside PDF back to the viewer — a still of its first page instead of the reader.
    await mount({ artifacts: [art("a3", "lead", "/Users/ada/Downloads/brief.pdf", 200, { kind: "upload" })] });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(rowFor("brief.pdf"));
    expect(await screen.findByRole("tab", { name: /^brief/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a markdown file the session wrote OUTSIDE the space in the pane, rendered and read-only", async () => {
    /* The report: a REPORT.md in another worktree opened as Quick Look's grey picture of its source.
       THE MUTANTS: route an outside file to the viewer again (a dialog, no read), or open it editable
       (a toolbar, a contenteditable surface, a rename button, a "Saved" that claims a write). */
    const report = "/Users/ada/work/other-worktree/.verify/tool-rejection/REPORT.md";
    const { api } = await mount({ artifacts: [art("a1", "lead", report, 100)], files: { [report]: "# Tool rejection\n\nThe card **lands**.\n" } });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(rowFor("REPORT.md"));
    await waitFor(() => expect(api.calls).toContain(`readDocument:docs1:${report}`));
    expect(await screen.findByRole("tab", { name: /^REPORT/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("dialog")).toBeNull();
    const surface = await waitFor(() => {
      const el = document.querySelector(".documents-editor .ProseMirror");
      if (!el?.querySelector("h1")) throw new Error("not drawn yet");
      return el;
    });
    expect(surface.querySelector("h1")!.textContent).toBe("Tool rejection");
    expect(surface.getAttribute("contenteditable")).toBe("false");
    expect(screen.queryByRole("button", { name: "Bold" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Read-only");
    expect(screen.getByText("~/work/other-worktree/.verify/tool-rejection").title).toMatch(/^Outside this space/);
    expect(document.querySelector(".documents-outside")).toBeNull();
    expect(document.querySelector("button.documents-name")).toBeNull();
  });

  it("opens source the session wrote outside the space highlighted and read-only, and never writes it", async () => {
    // THE MUTANT: a CodeEditor built without its read-only facets — the edit lands and autosaves.
    const script = "/Users/ada/work/other-worktree/apps/desktop/scripts/teams-vault-live.mjs";
    const { api, ui } = await mount({ artifacts: [art("a1", "lead", script, 100)], files: { [script]: "export const a = 1;\n" } });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(rowFor("teams-vault-live.mjs"));
    const view = await waitFor(() => {
      const el = ui.container.querySelector(".cm-editor") as HTMLElement | null;
      const v = el ? EditorView.findFromDOM(el) : null;
      if (!v) throw new Error("no editor yet");
      return v;
    });
    expect(view.state.readOnly).toBe(true);
    expect(view.state.doc.toString()).toBe("export const a = 1;\n");
    expect(screen.getByRole("status").textContent).toBe("Read-only");
    await new Promise((r) => setTimeout(r, 800));
    expect(api.calls.some((c) => c.startsWith("writeDocument:"))).toBe(false);
  });

  it("says in the pane why an outside file cannot be shown, never an empty editor", async () => {
    // Recorded, then gone from disk. THE MUTANT: the read's failure left to an error far from the row.
    const gone = "/Users/ada/work/other-worktree/NOTES.md";
    await mount({ artifacts: [art("a1", "lead", gone, 100)] });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(rowFor("NOTES.md"));
    const note = await waitFor(() => { const n = document.querySelector(".empty-state[role=status]"); if (!n) throw new Error("no note"); return n; });
    expect(note.textContent).toContain("NOTES.md could not be read");
    expect(within(note as HTMLElement).getByRole("button", { name: "Show in Finder" })).toBeTruthy();
    expect(within(note as HTMLElement).getByRole("button", { name: "Open with the default app" })).toBeTruthy();
    expect(document.querySelector(".documents-editor")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a picture here, as a tab on the viewer's stage, inside the checkout or out of it", async () => {
    /* The owner, 12-05: the same picture from this list as from a session's, inside the right pane.
       THE MUTANT: the old exclusion back in `opensHere` sends a picture to the window viewer instead. */
    const { api, store } = await mount({ artifacts: [art("a4", "lead", "shots/hero.png", 300), art("a5", "lead", "/Users/ada/Realm/library/shot.png", 200)] });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(rowFor("hero.png"));
    expect(await screen.findByRole("tab", { name: /^hero/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(document.querySelector(".documents-editor .media-viewer-stage")).not.toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(store.getState().viewer).toBeNull();
    expect(api.calls.some((c) => c.startsWith("readDocument:"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    fireEvent.click(await waitFor(() => { const row = rowFor("shot.png"); if (!row) throw new Error("no row"); return row; }));
    expect(await screen.findByRole("tab", { name: /^shot/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("adds a file to the next message to the session, and takes it back out", async () => {
    const { store } = await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100)] });
    await screen.findByRole("region", { name: "This session" });
    const add = screen.getByRole("button", { name: "Add plan.md to the next message" });
    expect(add).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(add);
    // Through the prompter's own attachments, at the file's absolute path — not a list of its own.
    await waitFor(() => expect(store.getState().pendingAttachments.lead?.map((a) => a.path)).toEqual([`${ROOT}/notes/plan.md`]));
    expect(add).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(add);
    await waitFor(() => expect(store.getState().pendingAttachments.lead).toEqual([]));
  });

  it("takes a file the person added back out of the Library from its row — its menu or Delete — and nothing else", async () => {
    /* The same file offers the same things from every list that shows it. THE mutants: a menu with no
       Remove for an added file here, a Remove offered on the session's own file, or Delete that leaves
       the keyboard on nothing. */
    const scan: LibraryEntry = { id: "f1", sessionId: null, spaceId: null, kind: "added", path: "/realm-home/library/p1/scan.pdf", name: "scan.pdf",
      ext: "pdf", ts: 90, sessionTitle: null, agentKind: null };
    const memo: LibraryEntry = { ...scan, id: "f2", path: "/realm-home/library/p1/memo.md", name: "memo.md", ext: "md", ts: 80 };
    const { api, store } = await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100), scan, memo], addedProfiles: { f1: "p1", f2: "p1" } });
    await showSide("Library");
    expect(await namesIn("Library")).toEqual(["plan.md", "scan.pdf", "memo.md"]);
    const labels = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((b) => b.querySelector(".menu-label")!.textContent);
    fireEvent.contextMenu(rowFor("plan.md"));
    expect(labels(await screen.findByRole("menu", { name: "plan.md" }))).toEqual(["Open", "Reveal in Finder", "Copy path"]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    // The row's file is in the next message, and goes out of it with the file.
    fireEvent.click(screen.getByRole("button", { name: "Add scan.pdf to the next message" }));
    await waitFor(() => expect(store.getState().pendingAttachments.lead?.map((a) => a.path)).toEqual(["/realm-home/library/p1/scan.pdf"]));
    fireEvent.contextMenu(rowFor("scan.pdf"));
    fireEvent.click(await screen.findByRole("menuitem", { name: /^Remove from Library/ }));
    await waitFor(async () => expect(await namesIn("Library")).toEqual(["plan.md", "memo.md"]));
    expect(api.calls).toContain("removeLibraryFiles:p1:/realm-home/library/p1/scan.pdf");
    expect(store.getState().pendingAttachments.lead).toEqual([]);
    // Delete on the row in focus does the same, and the keyboard moves on rather than falling to the page.
    rowFor("memo.md").focus();
    fireEvent.keyDown(rowFor("memo.md"), { key: "Backspace" });
    await waitFor(async () => expect(await namesIn("Library")).toEqual(["plan.md"]));
    await waitFor(() => expect(document.activeElement).toBe(rowFor("plan.md")));
    // …onto the session's own file, which Delete leaves alone.
    fireEvent.keyDown(rowFor("plan.md"), { key: "Backspace" });
    expect(api.calls.filter((c) => c.startsWith("removeLibraryFiles:"))).toHaveLength(2);
  });

  /* THE mutants: the row missing for a text file, offered for a PDF it cannot typeset, or sent with a
     path other than the card's. */
  it("offers Download as PDF after Reveal for a text file, where the bridge has it", async () => {
    const savePdf = vi.fn(async () => null);
    vi.stubGlobal("realm", { files: { savePdf } });
    const scan: LibraryEntry = { id: "f1", sessionId: null, spaceId: null, kind: "added", path: "/realm-home/library/p1/scan.pdf", name: "scan.pdf",
      ext: "pdf", ts: 90, sessionTitle: null, agentKind: null };
    await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100), scan], addedProfiles: { f1: "p1" } });
    await showSide("Library");
    expect(await namesIn("Library")).toEqual(["plan.md", "scan.pdf"]);
    const labels = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((b) => b.querySelector(".menu-label")!.textContent);
    fireEvent.contextMenu(rowFor("plan.md"));
    expect(labels(await screen.findByRole("menu", { name: "plan.md" }))).toEqual(["Open", "Reveal in Finder", "Download as PDF…", "Copy path"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /^Download as PDF/ }));
    expect(savePdf).toHaveBeenCalledWith(`${ROOT}/notes/plan.md`);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.contextMenu(rowFor("scan.pdf"));
    expect(labels(await screen.findByRole("menu", { name: "scan.pdf" }))).not.toContain("Download as PDF…");
    vi.unstubAllGlobals();
  });

  it("in a pane of its own, lists no session and offers nothing to add a file to", async () => {
    await mount({ owned: false, artifacts: [art("a1", "lead", "notes/plan.md", 100)] });
    expect(await namesIn("Library")).toEqual(["plan.md"]);
    expect(screen.queryByRole("region", { name: "This session" })).toBeNull();
    expect(screen.queryByRole("button", { name: /to the next message/ })).toBeNull();
  });

  it("keeps Open the Library beside its head when the Library's head also names the columns (#1091)", async () => {
    // THE MUTANT: the button left as a cell of the column grid, where it wraps into the icon column.
    await mount({ owned: false, artifacts: [art("a1", "lead", "notes/plan.md", 100)] });
    const open = await screen.findByRole("button", { name: "Open the Library" });
    expect(open.closest(".lib-h")).toHaveClass("cols");
    expect(open.parentElement).toHaveClass("lbl");
  });

  it("searches every list and the checkout's names, and Return opens the first", async () => {
    const { api } = await mount({
      artifacts: [art("a1", "lead", "notes/plan.md", 100), art("a4", "other", `${ROOT}/old.md`, 50)],
      files: { "notes/plan.md": "# Plan\n" },
      checkout: ["notes/plan.md", "docs/planning.md"],
    });
    await screen.findByRole("region", { name: "This session" });
    const field = screen.getByRole("searchbox", { name: "Search files" });
    fireEvent.change(field, { target: { value: "plan" } });
    // The side not shown says what it found, and one click shows it.
    fireEvent.click(await screen.findByRole("button", { name: "2 in Library" }));
    expect(api.calls).toContain("libraryArtifacts:all:any:any:plan");
    expect(api.calls).toContain(`projectFiles:${ROOT}:plan`);
    // The checkout's own names, under the folder's name, minus the file the Library already lists.
    expect(await namesIn("In yooo")).toEqual(["planning.md"]);
    expect(await namesIn("Library")).toEqual(["plan.md"]);
    await showSide("This session");
    await screen.findByRole("region", { name: "This session" });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("readDocument:docs1:notes/plan.md"));
  });

  it("offers to make a typed name nothing here has, and Return makes exactly it", async () => {
    const { api } = await mount();
    const field = await screen.findByRole("searchbox", { name: "Search files" });
    fireEvent.change(field, { target: { value: "launch.md" } });
    expect(await screen.findByText("Create launch.md")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("createDocumentFile:docs1:launch.md"));
    expect(await screen.findByRole("tab", { name: /^launch/ })).toHaveAttribute("aria-selected", "true");
    // Named already: the name field is for a file still called "untitled".
    expect(screen.queryByLabelText("Document name")).toBeNull();
  });

  it("goes back to the home from an open file, and back to the file from its tab", async () => {
    await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100)], files: { "notes/plan.md": "# Plan\n" } });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(rowFor("plan.md"));
    const tab = await screen.findByRole("tab", { name: /^plan/ });
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    expect(await screen.findByRole("region", { name: "This session" })).toBeTruthy();
    expect(tab).toHaveAttribute("aria-selected", "false");
    fireEvent.click(within(tab).getByTitle("notes/plan.md"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "This session" })).toBeNull());
    expect(tab).toHaveAttribute("aria-selected", "true");
  });
});

describe("New › Code file…", () => {
  const openPrompt = async () => {
    await exited();
    fireEvent.click(await screen.findByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Code file…" }));
    return within(await screen.findByRole("dialog", { name: "New code file" }));
  };

  it("names the file by its language, and opens it in the code editor still to be named", async () => {
    const { api } = await mount();
    const prompt = await openPrompt();
    const name = prompt.getByRole("textbox", { name: "File name" }) as HTMLInputElement;
    expect(name.value).toBe("untitled.ts");
    // Picking a language rewrites the extension; the name is what decides the editor.
    fireEvent.click(prompt.getByRole("option", { name: /Python/ }));
    expect(name.value).toBe("untitled.py");
    expect(prompt.getByRole("option", { name: /Python/ })).toHaveAttribute("aria-selected", "true");
    expect(prompt.getByText("Opens in the code editor as Python")).toBeTruthy();
    fireEvent.click(prompt.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(api.calls).toContain("createDocumentFile:docs1:untitled.py"));
    // Opened, in the code editor, with the name field up — "untitled" is a name nobody chose.
    await waitFor(() => expect(document.querySelector(".documents-code")).not.toBeNull());
    expect(await screen.findByLabelText("Document name")).toHaveFocus();
  });

  it("takes a whole typed name as it is, and refuses one the folder already has", async () => {
    const { api } = await mount({ files: { "server.go": "package main\n" } });
    const prompt = await openPrompt();
    const name = () => prompt.getByRole("textbox", { name: "File name" }) as HTMLInputElement;
    fireEvent.change(name(), { target: { value: "server.go" } });
    // THE MUTANT: no check against the folder, and Create overwrites… or, at the server, fails with
    // an error the prompt never warned of.
    expect(prompt.getByText("server.go is already in this folder.")).toBeTruthy();
    expect(prompt.getByRole("button", { name: "Create" })).toBeDisabled();
    fireEvent.change(name(), { target: { value: "client.go" } });
    expect(prompt.getByRole("option", { name: /^Go/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(name(), { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("createDocumentFile:docs1:client.go"));
    expect(screen.queryByLabelText("Document name")).toBeNull();
  });
});

describe("asked from outside the pane", () => {
  it("⌘P puts the keyboard in the home's search, even from an open file", async () => {
    const { store } = await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100)], files: { "notes/plan.md": "# Plan\n" } });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(rowFor("plan.md"));
    await screen.findByRole("tab", { name: /^plan/ });
    // The keyboard is in the session beside it, as it is when ⌘P is pressed from the prompter.
    act(() => store.getState().focusLeaf(findLeafOfItem(store.getState().layout!, "i-lead")!.id));
    await act(() => store.getState().findInDocuments());
    await waitFor(() => expect(screen.getByRole("searchbox", { name: "Search files" })).toHaveFocus());
    // Taken, so the same pane mounting again later is not asked twice.
    expect(store.getState().documentsAsk).toBeNull();
  });

  it("shows a file at the line asked for, by the one route into the pane", async () => {
    const { store, ui } = await mount({ files: { "src/greet.ts": "one\ntwo\nthree\n" } });
    await screen.findByRole("searchbox", { name: "Search files" });
    await act(() => store.getState().openDocumentPath("src/greet.ts", ENV.id, null, { line: 2 }));
    const view = await waitFor(() => {
      const el = ui.container.querySelector(".cm-editor") as HTMLElement | null;
      const v = el ? EditorView.findFromDOM(el) : null;
      if (!v) throw new Error("no editor yet");
      return v;
    });
    await waitFor(() => expect(view.state.doc.lineAt(view.state.selection.main.anchor).number).toBe(2));
  });
});

/** The cards a section lays out, by name, in order. */
const cardsIn = async (section: string) => {
  const region = await screen.findByRole("region", { name: section });
  return [...region.querySelectorAll(".nm")].map((n) => n.textContent);
};
const cardFor = (name: string) => [...document.querySelectorAll<HTMLButtonElement>(".library-open")]
  .find((b) => b.closest("[data-entry]")?.querySelector(".nm")?.textContent === name)!;

describe("the documents home as a grid", () => {
  afterEach(() => { vi.unstubAllGlobals(); resetCardPreviews(); });

  it("switches to cards from the head and remembers it, so the next launch opens on them", async () => {
    // THE MUTANTS: the control sets the view without writing it, or boot reads the key back as rows.
    const { api } = await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100)] });
    expect(await namesIn("This session")).toEqual(["plan.md"]);
    fireEvent.click(screen.getByRole("button", { name: "Grid" }));
    expect(await cardsIn("This session")).toEqual(["plan.md"]);
    await waitFor(() => expect(api.calls).toContain("setSetting:ui.documentsView=grid"));
    cleanup();

    await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100)], settings: { "ui.documentsView": "grid" } });
    expect(await cardsIn("This session")).toEqual(["plan.md"]);
    expect(screen.getByRole("button", { name: "Grid" })).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector(".li")).toBeNull();
  });

  it("lays the cards across the pane's width when it opens on the grid, not one to a row", async () => {
    /* The scroller is drawn only once the lists arrive, after the loading mark. THE MUTANT: the
       columns measured on mount, when there is no scroller yet, and never again — every card on its
       own row until the view is switched away and back. */
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("docs-home-scroll") ? 700 : 0;
    });
    await mount({ artifacts: [art("a1", "lead", "a.md", 300), art("a2", "lead", "b.md", 200)], settings: { "ui.documentsView": "grid" } });
    expect(await cardsIn("This session")).toEqual(["a.md", "b.md"]);
    await waitFor(() => expect(document.querySelector<HTMLElement>(".docs-home-scroll")!.style.getPropertyValue("--cols")).toBe("4"));
    vi.restoreAllMocks();
  });

  it("opens from a card what its row opens: a document and a picture as the pane's tabs, a video in the viewer", async () => {
    /* One file, one way in, whichever view shows it. THE MUTANT: the card's click wired to something
       other than the row's `open` — the viewer for everything, or the tab for a video. */
    const { api, store } = await mount({
      artifacts: [art("a1", "lead", "notes/plan.md", 100), art("a4", "lead", "shots/hero.png", 300), art("a6", "lead", "shots/clip.mp4", 200)],
      files: { "notes/plan.md": "# Plan\n" }, settings: { "ui.documentsView": "grid" },
    });
    expect(await cardsIn("This session")).toEqual(["hero.png", "clip.mp4", "plan.md"]);
    fireEvent.click(cardFor("clip.mp4"));
    expect(await screen.findByRole("dialog", { name: "clip.mp4" })).toBeTruthy();
    expect(store.getState().viewer).toMatchObject({ sessionId: "lead", files: [{ path: `${ROOT}/shots/clip.mp4`, inPane: true }] });
    act(() => store.getState().closeViewer());
    fireEvent.click(cardFor("plan.md"));
    await waitFor(() => expect(api.calls).toContain("readDocument:docs1:notes/plan.md"));
    expect(await screen.findByRole("tab", { name: /^plan/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    fireEvent.click(await waitFor(() => { const card = cardFor("hero.png"); if (!card) throw new Error("no card"); return card; }));
    expect(await screen.findByRole("tab", { name: /^hero/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("walks the cards with the arrow keys, and goes up from the first row to the search", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    await mount({ artifacts: [art("a1", "lead", "a.md", 300), art("a2", "lead", "b.md", 200)], settings: { "ui.documentsView": "grid" } });
    expect(await cardsIn("This session")).toEqual(["a.md", "b.md"]);
    // jsdom lays nothing out, so the two cards are placed by hand: one row, a beside b.
    const place = (el: Element, left: number) => { el.getBoundingClientRect = () => ({ left, top: 0, width: 100, height: 120, right: left + 100, bottom: 120, x: left, y: 0, toJSON: () => ({}) }); };
    place(cardFor("a.md"), 0);
    place(cardFor("b.md"), 112);
    cardFor("a.md").focus();
    fireEvent.keyDown(cardFor("a.md"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(cardFor("b.md"));
    fireEvent.keyDown(cardFor("b.md"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Search files" }));
  });
});

describe("the documents home's filter and sort", () => {
  const files = () => [art("a1", "lead", "notes/plan.md", 100), art("a2", "lead", "shots/hero.png", 300), art("a3", "lead", "brief.pdf", 200)];

  it("narrows every list to the kind chosen in Filter, and says so on the button", async () => {
    // THE MUTANTS: the choice not reaching the lists, or reaching only one of them.
    await mount({ artifacts: files() });
    expect(await namesIn("This session")).toEqual(["hero.png", "brief.pdf", "plan.md"]);
    fireEvent.click(screen.getByRole("button", { name: "Filter" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: /^PDFs/ }));
    expect(await namesIn("This session")).toEqual(["brief.pdf"]);
    expect(screen.getByRole("button", { name: "Filter, 1 active" })).toHaveClass("on");
    fireEvent.click(screen.getByRole("button", { name: "Remove PDFs" }));
    expect(await namesIn("This session")).toEqual(["hero.png", "brief.pdf", "plan.md"]);
  });

  it("orders every list by the sort chosen, and keeps the choice for the space", async () => {
    // THE MUTANT: the order applied but never kept, so the pane reopens on Modified.
    await mount({ artifacts: files() });
    await screen.findByRole("region", { name: "This session" });
    fireEvent.click(screen.getByRole("button", { name: "Sort" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Name" }));
    expect(await namesIn("This session")).toEqual(["brief.pdf", "hero.png", "plan.md"]);
    expect(recallHomeBrowse("s1")).toMatchObject({ kind: "all", sort: "name" });
  });
});

describe("the documents home's folders, drop and remembered choices", () => {
  beforeEach(() => forgetHomeBrowses());

  it("makes a folder from the bar, named in place", async () => {
    // THE MUTANT: New folder opens a field that never reaches the server.
    const { api } = await mount({ artifacts: [art("a1", "lead", "plan.md", 100)] });
    fireEvent.click(await screen.findByRole("button", { name: "New folder" }));
    const field = await screen.findByRole("textbox", { name: "Folder name" });
    fireEvent.change(field, { target: { value: "Reports" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("createDocumentFolder:docs1:Reports"));
  });

  it("adds a file dropped on the empty library's drop area to the space's documents", async () => {
    // THE MUTANT: a drop area that draws a dashed box and takes nothing.
    const { api } = await mount({});
    const drop = await screen.findByRole("group", { name: "Drop files to add them to the Library" });
    const file = Object.assign(new File(["x"], "notes.pdf"), { path: "/Users/ada/Desktop/notes.pdf" });
    fireEvent.drop(drop, { dataTransfer: { files: [file], types: ["Files"] } });
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("addLibraryFiles:") && c.endsWith("/Users/ada/Desktop/notes.pdf"))).toBe(true));
  });

  it("keeps a space's filter and sort across a restart, and reads them back", async () => {
    // THE MUTANTS: the choice written under no space, or never read back at boot.
    const { api } = await mount({ artifacts: [art("a1", "lead", "plan.md", 100)] });
    fireEvent.click(await screen.findByRole("button", { name: "Sort" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Size" }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("setSetting:ui.documentsBrowse="))).toBe(true));
    cleanup();
    forgetHomeBrowses();
    await mount({ artifacts: [art("a1", "lead", "plan.md", 100)], settings: { "ui.documentsBrowse": { s1: { sort: "size", reversed: true } } } });
    fireEvent.click(await screen.findByRole("button", { name: "Sort" }));
    await waitFor(() => expect(screen.getByRole("menuitemcheckbox", { name: "Size" })).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByRole("menuitemcheckbox", { name: "Smallest first" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("the documents home's new files", () => {
  it("marks what was made since the Library was last looked at, and counts it in the bar", async () => {
    // THE MUTANTS: the dot drawn for every file, or the count taken from the whole list.
    await mount({ librarySeenSince: 150, artifacts: [art("a1", "lead", "old.md", 100), art("a2", "lead", "fresh.md", 200)] });
    await waitFor(() => expect(screen.getByText(/2 items · 1 new/)).toBeTruthy());
    expect(rowFor("fresh.md").closest("[data-entry]")!.querySelector(".nd")).not.toBeNull();
    expect(rowFor("old.md").closest("[data-entry]")!.querySelector(".nd")).toBeNull();
  });
});

const dir = (path: string): DocumentEntry => ({ path, name: path.split("/").pop()!, isDir: true, size: 0 });
const file = (path: string): DocumentEntry => ({ path, name: path.split("/").pop()!, isDir: false, size: 10 });
const CHECKOUT: Record<string, DocumentEntry[]> = {
  "": [dir("reports"), file("README.md")],
  reports: [dir("reports/old"), file("reports/q3.md")],
  "reports/old": [file("reports/old/q2.md")],
};
const crumb = () => [...document.querySelectorAll(".lib-crumb .seg")].map((n) => n.textContent);

describe("the documents home's folders, opened in place", () => {
  beforeEach(() => forgetHomeBrowses());

  it("opens a folder in the pane, and walks back, forward and up the crumb", async () => {
    // THE MUTANTS: a folder handed to the Finder, as it was; Back or Forward walking nowhere; the
    // crumb's Library leaving the folder on screen.
    await mount({ artifacts: [art("a1", "lead", "plan.md", 100)], entries: CHECKOUT, files: { "reports/q3.md": "# Q3" } });
    // The space's folders are listed on the Library side of the switch.
    await showSide("Library");
    const back = await screen.findByRole("button", { name: "Back" });
    const forward = screen.getByRole("button", { name: "Forward" });
    expect(back).toBeDisabled();
    fireEvent.click(await screen.findByRole("button", { name: "reports" }));
    expect(await namesIn("Files")).toEqual(["q3.md"]);
    expect(crumb()).toEqual(["Library", "reports"]);
    expect(screen.queryByRole("region", { name: "This session" })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: "old" }));
    expect(await namesIn("Files")).toEqual(["q2.md"]);
    expect(crumb()).toEqual(["Library", "reports", "old"]);

    fireEvent.click(back);
    await waitFor(() => expect(crumb()).toEqual(["Library", "reports"]));
    expect(await namesIn("Files")).toEqual(["q3.md"]);
    expect(forward).not.toBeDisabled();
    fireEvent.click(forward);
    await waitFor(() => expect(crumb()).toEqual(["Library", "reports", "old"]));
    expect(forward).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    expect(await namesIn("Library")).toEqual(["plan.md"]);
    expect(crumb()).toEqual(["Library"]);
  });

  it("opens a file from a folder as a tab of the pane", async () => {
    // THE MUTANT: the folder's rows drawn with no way to open them.
    const { api } = await mount({ entries: CHECKOUT, artifacts: [art("a1", "lead", "plan.md", 100)], files: { "reports/q3.md": "# Q3" } });
    await showSide("Library");
    fireEvent.click(await screen.findByRole("button", { name: "reports" }));
    await namesIn("Files");
    fireEvent.click(rowFor("q3.md"));
    await waitFor(() => expect(api.calls).toContain("readDocument:docs1:reports/q3.md"));
  });

  it("makes a new folder inside the folder on screen", async () => {
    // THE MUTANT: the folder made at the top of the checkout, whatever folder is open.
    const { api } = await mount({ entries: CHECKOUT, artifacts: [art("a1", "lead", "plan.md", 100)] });
    await showSide("Library");
    fireEvent.click(await screen.findByRole("button", { name: "reports" }));
    await namesIn("Files");
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    const field = await screen.findByRole("textbox", { name: "Folder name" });
    fireEvent.change(field, { target: { value: "Drafts" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("createDocumentFolder:docs1:reports/Drafts"));
  });

  it("lists the checkout's folders when the Library has no file yet", async () => {
    // THE MUTANT: the empty Library's welcome drawn over a checkout of folders, leaving none to open.
    await mount({ entries: CHECKOUT, artifacts: [] });
    fireEvent.click(await screen.findByRole("button", { name: "reports" }));
    expect(await namesIn("Files")).toEqual(["q3.md"]);
    expect(screen.queryByText("Nothing in this library yet")).toBeNull();
  });

  it("lists every file of an open folder, with nothing folded away", async () => {
    // THE MUTANT: a folder folded to the home's eight rows, which left nothing in it to scroll.
    const many = Array.from({ length: 20 }, (_, i) => file(`reports/r${String(i).padStart(2, "0")}.md`));
    await mount({ entries: { "": [dir("reports")], reports: many }, artifacts: [art("a1", "lead", "plan.md", 100)] });
    await showSide("Library");
    fireEvent.click(await screen.findByRole("button", { name: "reports" }));
    expect(await namesIn("Files")).toHaveLength(20);
    expect(screen.queryByRole("button", { name: "Show all 20" })).toBeNull();
  });

  it("draws a folder as one line, its mark with no tile, in rows and in cards", async () => {
    // THE MUTANTS: the folder's tile back in either view, or cards drawing it as a filled card again.
    for (const view of ["list", "grid"] as const) {
      const { ui } = await mount({ entries: CHECKOUT, artifacts: [art("a1", "lead", "plan.md", 100)], settings: { "ui.documentsView": view } });
      await showSide("Library");
      const line = (await screen.findByRole("button", { name: "reports" })).closest("[role=listitem]")!;
      expect(line.className).toBe("li folder");
      expect(line.querySelector(".file-mark")?.getAttribute("data-mark")).toBe("folder");
      expect(line.querySelector(".ft, .gf, .txt")).toBeNull();
      await waitFor(() => expect(line.querySelector(".n")?.firstChild?.textContent).toBe("2"));
      expect(line.parentElement!.className).toBe(view === "grid" ? "lib-folders" : "lib-rows");
      ui.unmount();
    }
  });

  it("names the columns over the first files, never over the folders", async () => {
    // THE MUTANTS: the Folders head taking the labels again, or using up the first head so the files
    // below get none. A folder's count would then read as a Modified value.
    for (const at of ["reports", "reports/old"]) {
      forgetDocumentViews();
      const { ui } = await mount({ entries: CHECKOUT, artifacts: [art("a1", "lead", "plan.md", 100)], settings: { "ui.documentsView": "list" } });
      await showSide("Library");
      fireEvent.click(await screen.findByRole("button", { name: "reports" }));
      if (at === "reports/old") fireEvent.click(await screen.findByRole("button", { name: "old" }));
      await waitFor(() => expect(crumb().join("/")).toBe(`Library/${at}`));
      const files = (await screen.findByRole("region", { name: "Files" })).querySelector(".lib-h")!;
      expect(files.className, at).toBe("lib-h cols");
      expect(files.textContent, at).toContain("Modified");
      const folders = screen.queryByRole("region", { name: "Folders" });
      // reports holds the folder old; old holds no folder at all.
      expect(folders === null, at).toBe(at === "reports/old");
      expect(folders?.querySelector(".lib-h.cols") ?? null, at).toBeNull();
      ui.unmount();
    }
  });

  it("counts an empty folder as 0 rather than leaving its count out", async () => {
    // THE MUTANT: `!!folder.items`, which drops the 0 and leaves an empty folder looking unread.
    await mount({ entries: { "": [dir("empty")], empty: [] }, artifacts: [art("a1", "lead", "plan.md", 100)] });
    await showSide("Library");
    const line = (await screen.findByRole("button", { name: "empty" })).closest("[role=listitem]")!;
    await waitFor(() => expect(line.querySelector(".n")?.firstChild?.textContent).toBe("0"));
  });

  it("says what a folder's count counts to a screen reader, and shows only the number", async () => {
    // THE MUTANT: the hidden word dropped, so a screen reader hears a bare number.
    await mount({ entries: { "": [dir("one"), dir("two")], one: [file("one/a.md")], two: [file("two/a.md"), file("two/b.md")] }, artifacts: [art("a1", "lead", "plan.md", 100)] });
    await showSide("Library");
    const count = async (name: string) => (await screen.findByRole("button", { name })).closest("[role=listitem]")!.querySelector(".n");
    await waitFor(async () => expect((await count("two"))?.textContent).toBe("2 items"));
    expect((await count("one"))?.textContent).toBe("1 item");
    expect((await count("two"))?.querySelector(".visually-hidden")?.textContent).toBe(" items");
    expect((await count("two"))?.firstChild?.textContent).toBe("2");
  });

  it("opens the naming field in cards as it does in rows", async () => {
    // THE MUTANT: New folder in cards opening no field.
    const { api } = await mount({ entries: CHECKOUT, artifacts: [art("a1", "lead", "plan.md", 100)], settings: { "ui.documentsView": "grid" } });
    fireEvent.click(await screen.findByRole("button", { name: "New folder" }));
    const field = await screen.findByRole("textbox", { name: "Folder name" });
    expect(field.closest(".lib-folders")).not.toBeNull();
    fireEvent.change(field, { target: { value: "Reports" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("createDocumentFolder:docs1:Reports"));
  });

  it("says a folder is empty rather than showing nothing", async () => {
    await mount({ entries: { "": [dir("empty")] }, artifacts: [art("a1", "lead", "plan.md", 100)] });
    await showSide("Library");
    fireEvent.click(await screen.findByRole("button", { name: "empty" }));
    expect(await screen.findByText("This folder is empty.")).toBeTruthy();
  });
});

describe("the documents home's first look", () => {
  it("shows the grid loader, not Realm's mark, while its lists are on the way", async () => {
    // THE MUTANTS: an empty pane under the bar until the lists land, and the mark back in its place.
    await mount({ artifacts: [art("a1", "lead", "plan.md", 100)] });
    const loading = await screen.findByRole("status", { name: "Loading files" });
    expect(loading.querySelector(".spinner")?.querySelectorAll(".spinner-cell")).toHaveLength(9);
    expect(loading.querySelector("svg")).toBeNull();
    await namesIn("This session");
    expect(screen.queryByRole("status", { name: "Loading files" })).toBeNull();
  });

  it("holds its scroller to the room the pane has, so the list and the grid scroll", async () => {
    // jsdom lays nothing out, so the cascade is read instead. THE MUTANT is the bug as shipped: the
    // Library page's `.library-items .lib-scroll { flex: 1 0 auto }` out-weighing the home's own rule,
    // which grew the scroller to its content and left nothing to scroll. docs-library-live.mjs measures it.
    const { store } = await mount({ artifacts: [art("a1", "lead", "plan.md", 100)] });
    for (const view of ["list", "grid"] as const) {
      await act(() => store.getState().setDocumentsView(view));
      await namesIn("This session");
      const scroller = document.querySelector(".docs-home-scroll")!;
      expect(cascaded(scroller, "overflow-y"), view).toBe("auto");
      expect(cascaded(scroller, "flex-shrink"), view).not.toBe("0");
      expect(cascaded(scroller, "flex-basis"), view).not.toBe("auto");
      expect(cascaded(scroller, "min-height"), view).toBe("0");
      const home = scroller.closest(".docs-home")!;
      expect(cascaded(home, "display")).toBe("flex");
      expect(cascaded(home, "flex-direction")).toBe("column");
      expect(cascaded(home, "min-height")).toBe("0");
    }
  });
});

describe("the documents home's asks of the server (#1214)", () => {
  const browses = (calls: string[]) => calls.filter((c) => c.startsWith("browseLibrary:")).length;

  it("opens the Library visit while the lists are still on the way, so the lists wait on one round trip after them, not two", async () => {
    const { api } = await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100)] });
    api.delays.libraryArtifacts = 2000;
    // THE mutant: the visit opened only once the lists are back, a second round trip before they show.
    await waitFor(() => expect(api.calls).toContain("openLibrary:p1"));
    expect(browses(api.calls)).toBe(0);
  });

  it("asks the Library again only when the session touches a file, not on every block or status change", async () => {
    const { api, store } = await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100)] });
    await act(() => store.getState().openSession("lead"));
    await waitFor(() => expect(browses(api.calls)).toBeGreaterThan(0));
    await act(() => new Promise((r) => setTimeout(r, 300)));
    const settled = browses(api.calls);
    // THE mutant: the beat counting every block, or the status in the effect's inputs.
    for (let seq = 100; seq < 110; seq++) {
      act(() => store.getState().applySessionEvent({ seq, sessionId: "lead", event: sessionEvent("assistant_text", { messageId: `m${seq}`, text: "working" }), ephemeral: false }));
      act(() => store.setState((s) => ({ sessionStatus: { ...s.sessionStatus, lead: seq % 2 ? "running" : "idle" } })));
      await act(() => new Promise((r) => setTimeout(r, 150)));
    }
    expect(browses(api.calls)).toBe(settled);
    act(() => store.getState().applySessionEvent({ seq: 200, sessionId: "lead", event: sessionEvent("tool_call", { toolUseId: "w1", name: "Write", input: { file_path: `${ROOT}/notes/next.md` }, parentToolUseId: null }), ephemeral: false }));
    await waitFor(() => expect(browses(api.calls)).toBe(settled + 1));
  });

  it("keeps one ask out at a time, and runs the ones wanted meanwhile as one after it", async () => {
    const { api, store } = await mount({ artifacts: [art("a1", "lead", "notes/plan.md", 100)] });
    await waitFor(() => expect(browses(api.calls)).toBeGreaterThan(0));
    await act(() => new Promise((r) => setTimeout(r, 300)));
    const settled = browses(api.calls);
    api.delays.browseLibrary = 1000;
    // THE mutant: an ask per change, each one browsing the whole Library while the last is still out.
    for (let i = 0; i < 4; i++) {
      act(() => store.setState((s) => ({ libraryRevision: s.libraryRevision + 1 })));
      await act(() => new Promise((r) => setTimeout(r, 150)));
    }
    await act(() => new Promise((r) => setTimeout(r, 2500)));
    expect(browses(api.calls)).toBe(settled + 2);
  });
});

describe("the documents home's switch between this session and the Library", () => {
  const switchCounts = () => screen.getAllByRole("radio").map((r) => r.closest("label")!.textContent);

  it("opens on this session when it has files, and keeps the side last picked in this pane", async () => {
    // THE MUTANTS: always opening on one side, or forgetting the pick when the pane is drawn again.
    await mount({ artifacts: [art("a1", "lead", "plan.md", 100), art("a4", "other", `${ROOT}/old.md`, 50)] });
    expect(await namesIn("This session")).toEqual(["plan.md"]);
    expect(screen.getByRole("radio", { name: /^This session/ })).toBeChecked();
    await showSide("Library");
    expect(await namesIn("Library")).toEqual(["plan.md", "old.md"]);
    cleanup();
    await mount({ artifacts: [art("a1", "lead", "plan.md", 100), art("a4", "other", `${ROOT}/old.md`, 50)] });
    expect(await namesIn("Library")).toEqual(["plan.md", "old.md"]);
    expect(screen.queryByRole("region", { name: "This session" })).toBeNull();
  });

  it("counts every file the index holds, not the page it loaded, and ends a short list in Show all", async () => {
    // THE MUTANT: a count of the rows loaded, which stops at the page size of 60.
    const artifacts = Array.from({ length: 75 }, (_, i) => art(`b${i}`, "other", `${ROOT}/f${i}.md`, 1000 - i));
    await mount({ artifacts });
    await namesIn("Library");
    expect(switchCounts()).toEqual(["This session0", "Library75"]);
    // Folded to its first rows, the list ends in the index's total; the rest are on the Library page.
    expect(screen.getByRole("button", { name: "Show all 75" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Library" }).querySelectorAll(".nm")).toHaveLength(8);
  });

  it("says how many a search found on the side not shown, and switches to it", async () => {
    // THE MUTANT: a search that only covers the side on screen, and a bare "No file matches".
    await mount({ artifacts: [art("a1", "lead", "plan.md", 100), art("a4", "other", `${ROOT}/budget.md`, 50), art("a5", "other", `${ROOT}/budget-2.md`, 40)] });
    await namesIn("This session");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search files" }), { target: { value: "budget" } });
    expect(await screen.findByText("No file matches “budget”.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "2 in Library" }));
    expect(await namesIn("Library")).toEqual(["budget.md", "budget-2.md"]);
    expect(switchCounts()).toEqual(["This session0", "Library2"]);
  });

  it("opens every file a session holds in place, page by page, when it has more than one page", async () => {
    // THE MUTANT: Show all leaving the index's other pages out (`total > files.length` taken as false).
    const artifacts = Array.from({ length: 110 }, (_, i) => art(`s${i}`, "lead", `notes/s${String(i).padStart(3, "0")}.md`, 2000 - i));
    await mount({ artifacts: [...artifacts, art("o1", "other", `${ROOT}/old.md`, 10)] });
    await namesIn("This session");
    expect(switchCounts()).toEqual(["This session110", "Library111"]);
    fireEvent.click(screen.getByRole("button", { name: "Show all 110" }));
    // This session's own files, every one of them, and nothing from the Library's.
    await waitFor(async () => expect(await namesIn("This session")).toHaveLength(110));
    expect(await namesIn("This session")).not.toContain("old.md");
    expect(screen.getByRole("button", { name: "Show fewer" })).toBeTruthy();
  });

  it("opens every match of a search in place, the search still on", async () => {
    // THE MUTANT: the same, under a search: Show all dropping the pages past the first.
    const reports = Array.from({ length: 75 }, (_, i) => art(`r${i}`, "other", `${ROOT}/report-${i}.md`, 1000 - i));
    await mount({ artifacts: [art("a1", "lead", "plan.md", 2000), art("o1", "other", `${ROOT}/old.md`, 10), ...reports] });
    await namesIn("This session");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search files" }), { target: { value: "report" } });
    fireEvent.click(await screen.findByRole("button", { name: "75 in Library" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show all 75" }));
    await waitFor(async () => expect(await namesIn("Library")).toHaveLength(75));
    expect(await namesIn("Library")).not.toContain("old.md");
  });

  it("ends a list in Show all only when there is more to show", async () => {
    // THE MUTANT: `files.length <= limit` read as `<`, a Show all over a list already whole.
    await mount({ artifacts: Array.from({ length: 8 }, (_, i) => art(`s${i}`, "lead", `notes/s${i}.md`, 100 - i)) });
    expect(await namesIn("This session")).toHaveLength(8);
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
  });

  it("gives the Library one number during a search: the link, the switch and the head agree", async () => {
    // THE MUTANT: any one of the Library's lists left out of the count the three share.
    await mount({
      artifacts: [art("a1", "lead", "plan.md", 100), art("a4", "other", `${ROOT}/budget.md`, 50)],
      checkout: ["budget-plan.md"], entries: { "": [dir("budget-notes")], "budget-notes": [] },
    });
    await namesIn("This session");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search files" }), { target: { value: "budget" } });
    fireEvent.click(await screen.findByRole("button", { name: "3 in Library" }));
    await namesIn("Library");
    expect(switchCounts()).toEqual(["This session0", "Library3"]);
    expect(screen.getByText(/^3 items/)).toBeTruthy();
  });

  it("says a search found one file in this session, from the Library side", async () => {
    // THE MUTANT: the link drawn only past one match (`> 1`), so a single match is hidden.
    await mount({ artifacts: [art("a1", "lead", "budget-a.md", 100), art("a4", "other", `${ROOT}/old.md`, 50)] });
    await showSide("Library");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search files" }), { target: { value: "budget" } });
    fireEvent.click(await screen.findByRole("button", { name: "1 in this session" }));
    expect(await namesIn("This session")).toEqual(["budget-a.md"]);
  });

  it("follows its tab into another session's run: that session's own side, never this one's", async () => {
    // THE MUTANTS: the side opened from the last session's lists before the new ones are back, or one
    // pick kept for the pane whichever session it serves.
    const { store } = await mount({ artifacts: [art("b1", "other", `${ROOT}/old.md`, 50), art("b2", "third", `${ROOT}/draft.md`, 40)] });
    cleanup();
    const home = (sessionId: string) => (
      <StoreContext.Provider value={store}>
        <DocumentsHome spaceId="s1" documentsId="docs1" root={ROOT} sessionId={sessionId} searchAsk={0} folder="" onFolder={() => {}} onOpen={() => {}} onNewKind={() => {}}
          onNewFile={() => {}} onBrowse={() => {}} taken={async () => new Set()} />
      </StoreContext.Provider>
    );
    // A session with no files opens on the Library…
    const ui = render(home("lead"));
    await namesIn("Library");
    // …and the session its tab moves to, which has one, opens on its own.
    ui.rerender(home("other"));
    expect(await namesIn("This session")).toEqual(["old.md"]);
    await showSide("Library");
    await namesIn("Library");
    ui.rerender(home("third"));
    expect(await namesIn("This session")).toEqual(["draft.md"]);
  });

  it("draws no switch in a pane with no session: just the Library under its head", async () => {
    // THE MUTANT: the switch drawn with a session side that has nothing to list.
    await mount({ owned: false, artifacts: [art("a4", "other", `${ROOT}/old.md`, 50)] });
    expect(await namesIn("Library")).toEqual(["old.md"]);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByRole("region", { name: "Library" }).querySelector(".lib-h")?.textContent).toContain("Library1");
  });
});

describe("the documents home's Show all through a refresh", () => {
  /* Every pager on screen, so a test can bring the end of a list into view: jsdom lays nothing out. */
  const pagers = new Set<IntersectionObserverCallback>();
  const inert = globalThis.IntersectionObserver;
  beforeEach(() => {
    pagers.clear();
    // A sort picked in one test stays the space's for the next until forgotten.
    forgetHomeBrowses();
    globalThis.IntersectionObserver = class {
      constructor(private seen: IntersectionObserverCallback) {}
      observe() { pagers.add(this.seen); }
      disconnect() { pagers.delete(this.seen); }
      unobserve() {}
      takeRecords() { return []; }
    } as unknown as typeof IntersectionObserver;
  });
  afterEach(() => { globalThis.IntersectionObserver = inert; });
  const seeEnd = () => act(() => { for (const seen of [...pagers]) seen([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver); });
  const rest = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

  /* A session's files, newest first: `s000` the newest. */
  const sessionFiles = (n: number) => Array.from({ length: n }, (_, i) => art(`s${String(i).padStart(3, "0")}`, "lead", `notes/s${String(i).padStart(3, "0")}.md`, 5000 - i));
  const keysIn = () => [...screen.getByRole("region", { name: "This session" }).querySelectorAll<HTMLElement>("[data-entry]")].map((r) => r.dataset["entry"]);
  /** Show all on a session of `n` files, paged in until it holds `rows`. */
  async function paged(n: number, rows: number) {
    const { api, store } = await mount({ artifacts: sessionFiles(n) });
    const limits: number[] = [];
    // Answered as the index stood when asked, then held `slow` ms on the way back, as a busy server's are.
    let slow = 0;
    // A test can park every answer after it is read, to let each one back when it chooses.
    let park: (() => Promise<void>) | null = null;
    const ask = api.libraryArtifacts;
    api.libraryArtifacts = async (q) => {
      limits.push(q.limit ?? 0);
      const held = slow;
      const page = await ask(q);
      await new Promise((r) => setTimeout(r, held));
      await park?.();
      return page;
    };
    // The paths each Library facts lookup asks for.
    const facts: number[] = [];
    const browse = api.browseLibrary;
    api.browseLibrary = async (q) => {
      if (q.paths) facts.push(q.paths.length);
      return browse(q);
    };
    await namesIn("This session");
    fireEvent.click(screen.getByRole("button", { name: `Show all ${n}` }));
    while (keysIn().length < rows) {
      const had = keysIn().length;
      await seeEnd();
      await waitFor(() => expect(keysIn().length).toBeGreaterThan(had));
    }
    return { api, limits, facts, slowDown: (ms: number) => { slow = ms; }, parkAnswers: (fn: (() => Promise<void>) | null) => { park = fn; }, beat: () => act(() => store.setState((s) => ({ libraryRevision: s.libraryRevision + 1 }))) };
  }

  it("keeps every row a list has paged in through a refresh, with the files that came and went meanwhile", async () => {
    // THE MUTANT: the refresh asking one page again, so a beat folds the list back to its first 100,
    // or keeps rows past that page as they were, a file taken out of the Library still listed. Or the
    // facts for every row asked in one browse, past the 200 paths the contract takes, so it answers none.
    const { api, limits, facts, beat } = await paged(330, 300);
    const held = keysIn();
    facts.length = 0;
    api.data.artifacts.push(art("new1", "lead", "notes/new.md", 9000));
    api.data.artifacts = api.data.artifacts.filter((a) => a.id !== "s250");
    await beat();
    await waitFor(() => expect(keysIn()).toHaveLength(300));
    await rest(400);
    expect(keysIn()).toEqual(["new1", ...held.filter((k) => k !== "s250")]);
    // Past 200 rows the refresh walks the index in reads the contract allows.
    expect(Math.max(...limits)).toBeLessThanOrEqual(200);
    expect(facts.reduce((sum, n) => sum + n, 0)).toBeGreaterThanOrEqual(300);
    expect(Math.max(...facts)).toBeLessThanOrEqual(200);
  });

  it("loses no row and lists none twice when a refresh comes back after a page asked before it", async () => {
    // THE MUTANT: the refresh's answer taken alone, dropping the page that landed while it was out.
    const { api, parkAnswers, beat } = await paged(300, 200);
    // Every answer is held until let back: the page asked first, then the refresh's, in that order,
    // with no clock deciding which comes back first.
    const held: Array<() => void> = [];
    parkAnswers(() => new Promise<void>((back) => { held.push(back); }));
    await seeEnd();
    await waitFor(() => expect(held).toHaveLength(1));
    api.data.artifacts.push(art("new1", "lead", "notes/new.md", 9000));
    await beat();
    // The refresh asks once its debounce has rested: its first read is parked behind the page's.
    await waitFor(() => expect(held.length).toBeGreaterThanOrEqual(2));
    held.shift()!();
    await waitFor(() => expect(keysIn()).toHaveLength(300));
    // The page is in; now the refresh's reads come back, and every read after them.
    parkAnswers(null);
    for (const back of held.splice(0)) back();
    await waitFor(() => expect(keysIn()[0]).toBe("new1"));
    const keys = keysIn();
    expect(keys).toHaveLength(301);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(["new1", ...sessionFiles(300).map((a) => a.id)]);
  });

  it("loses no row and lists none twice when a page asked before a refresh comes back after it", async () => {
    // THE MUTANTS: the page thrown away because a refresh began while it was out (the old generation
    // guard), or a file touched while the page was out listed twice, at the top and in the page.
    const { api, slowDown, beat } = await paged(300, 200);
    slowDown(800);
    await seeEnd();
    await rest(50);
    slowDown(0);
    api.data.artifacts.push(art("s250-again", "lead", "notes/s250.md", 9000));
    await beat();
    await rest(2000);
    const names = await namesIn("This session");
    expect(new Set(names).size).toBe(names.length);
    expect(keysIn()).toEqual(["s250-again", ...sessionFiles(300).map((a) => a.id).filter((id) => id !== "s250")]);
  });

  it("starts a new search from its first page", async () => {
    // THE MUTANT: a refresh keeping the pages of the search before it.
    await paged(300, 200);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search files" }), { target: { value: "s" } });
    await rest(600);
    expect(keysIn()).toHaveLength(100);
  });

  it("with a name sort, adds a page's rows below the ones shown, never above them", async () => {
    // THE MUTANT: the whole list sorted again as each page lands, so f100.md lands between f10.md and f11.md.
    const files = Array.from({ length: 300 }, (_, i) => art(`s${String(i).padStart(3, "0")}`, "lead", `notes/f${i}.md`, 5000 - i));
    await mount({ artifacts: files });
    await namesIn("This session");
    fireEvent.click(screen.getByRole("button", { name: "Sort" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Name" }));
    fireEvent.click(screen.getByRole("button", { name: "Show all 300" }));
    await waitFor(() => expect(keysIn()).toHaveLength(100));
    const first = keysIn();
    await seeEnd();
    await waitFor(() => expect(keysIn()).toHaveLength(200));
    expect(keysIn().slice(0, 100)).toEqual(first);
    // Each page is in the sort chosen within itself.
    const byName = (a: LibraryEntry, b: LibraryEntry) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    expect(keysIn().slice(100)).toEqual(files.slice(100, 200).sort(byName).map((a) => a.id));
  });

  it("oldest first, adds a page's rows below the ones shown, never above them", async () => {
    // THE MUTANT: Modified taken as the index's own order whichever way it runs, so each page, older
    // than the last, lands above the rows already shown.
    const files = sessionFiles(300);
    await mount({ artifacts: files });
    await namesIn("This session");
    fireEvent.click(screen.getByRole("button", { name: "Sort" }));
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Oldest first" }));
    fireEvent.click(screen.getByRole("button", { name: "Show all 300" }));
    await waitFor(() => expect(keysIn()).toHaveLength(100));
    const first = keysIn();
    expect(first).toEqual(files.slice(0, 100).map((a) => a.id).reverse());
    await seeEnd();
    await waitFor(() => expect(keysIn()).toHaveLength(200));
    expect(keysIn().slice(0, 100)).toEqual(first);
    expect(keysIn().slice(100)).toEqual(files.slice(100, 200).map((a) => a.id).reverse());
  });
});

describe("the pane's one Back and Forward, through folders and files", () => {
  beforeEach(() => { forgetHomeBrowses(); forgetDocumentViews(); });
  const shownFile = () => document.querySelector(".documents-head .documents-name")?.textContent ?? null;
  const headCrumb = () => [...document.querySelectorAll(".documents-crumb .seg")].map((n) => n.textContent);
  const back = () => screen.getByRole("button", { name: "Back" });
  const forward = () => screen.getByRole("button", { name: "Forward" });
  /** home → reports → q3.md → the home's top → plan.md */
  const walkIn = async () => {
    const mounted = await mount({ entries: CHECKOUT, artifacts: [art("a1", "lead", "plan.md", 100)], files: { "reports/q3.md": "# Q3", "plan.md": "# Plan" } });
    await showSide("Library");
    fireEvent.click(await screen.findByRole("button", { name: "reports" }));
    await namesIn("Files");
    fireEvent.click(rowFor("q3.md"));
    await waitFor(() => expect(shownFile()).toBe("q3"));
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    await showSide("Library");
    fireEvent.click(rowFor("plan.md"));
    await waitFor(() => expect(shownFile()).toBe("plan"));
    return mounted;
  };

  it("walks back through a file, a folder of the home and the home, and forward again", async () => {
    // THE MUTANTS: the home's folders kept out of the pane's history, a second pair of buttons in the
    // home, or a new place after Back keeping the stops that were ahead.
    await walkIn();
    expect(screen.getAllByRole("button", { name: "Back" })).toHaveLength(1);
    expect(forward()).toBeDisabled();
    fireEvent.click(back());
    await waitFor(() => expect(crumb()).toEqual(["Library"]));
    fireEvent.click(back());
    await waitFor(() => expect(shownFile()).toBe("q3"));
    fireEvent.click(back());
    await waitFor(() => expect(crumb()).toEqual(["Library", "reports"]));
    fireEvent.click(forward());
    await waitFor(() => expect(shownFile()).toBe("q3"));
    expect(forward()).not.toBeDisabled();
    // Somewhere new from here drops the home and plan.md that were ahead.
    fireEvent.click(screen.getByRole("button", { name: "reports" }));
    await waitFor(() => expect(crumb()).toEqual(["Library", "reports"]));
    expect(forward()).toBeDisabled();
  });

  it("takes ⌘[ and ⌘] from the pane, and leaves them to a field", async () => {
    // THE MUTANTS: the keys not handled, or handled inside text, where the code editor indents.
    await walkIn();
    const pane = document.querySelector<HTMLElement>(".documents-pane")!;
    fireEvent.keyDown(pane, { key: "[", code: "BracketLeft", metaKey: true });
    await waitFor(() => expect(crumb()).toEqual(["Library"]));
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "Search files" }), { key: "]", code: "BracketRight", metaKey: true });
    expect(crumb()).toEqual(["Library"]);
    fireEvent.keyDown(pane, { key: "]", code: "BracketRight", metaKey: true });
    await waitFor(() => expect(shownFile()).toBe("plan"));
  });

  it("leaves ⌘[ and ⌘] to the window when there is no stop to go to, and takes them when there is", async () => {
    // THE MUTANTS: preventDefault before looking for a stop (the chord is swallowed on a fresh pane and at
    // either end, so the window's pane.navBack never runs), or the stop check dropped (the chord
    // is let through even where the pane can walk).
    await walkIn();
    const pane = document.querySelector<HTMLElement>(".documents-pane")!;
    const reached: boolean[] = [];
    const onWindow = (e: KeyboardEvent) => { reached.push(e.defaultPrevented); };
    window.addEventListener("keydown", onWindow);
    try {
      const press = (key: "[" | "]") => fireEvent.keyDown(pane, { key, code: key === "[" ? "BracketLeft" : "BracketRight", metaKey: true });
      // At the forward end: ] has no stop, so it is not taken and reaches the window.
      expect(press("]")).toBe(true);
      expect(reached).toEqual([false]);
      // [ has a stop: taken, and the window sees it already handled.
      expect(press("[")).toBe(false);
      expect(reached).toEqual([false, true]);
      await waitFor(() => expect(crumb()).toEqual(["Library"]));
      // Walk to the first stop: [ passes through there too.
      for (let i = 0; i < 6 && !back().hasAttribute("disabled"); i++) fireEvent.click(back());
      expect(back()).toBeDisabled();
      reached.length = 0;
      expect(press("[")).toBe(true);
      expect(reached).toEqual([false]);
    } finally { window.removeEventListener("keydown", onWindow); }
  });

  it("passes ⌘[ and ⌘] through on a fresh pane with a single stop", async () => {
    // THE MUTANT: preventDefault before looking for a stop.
    await mount({ entries: CHECKOUT, artifacts: [art("a1", "lead", "plan.md", 100)], files: { "plan.md": "# Plan" } });
    await showSide("Library");
    const pane = document.querySelector<HTMLElement>(".documents-pane")!;
    expect(fireEvent.keyDown(pane, { key: "[", code: "BracketLeft", metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(pane, { key: "]", code: "BracketRight", metaKey: true })).toBe(true);
  });

  it("keeps the history's stop on a file through its rename", async () => {
    // THE MUTANT: `setHistory(renameStops(...))` dropped from the rename, leaving the stop on a name
    // that no longer exists, so Forward steps over the file.
    await walkIn();
    fireEvent.click(await screen.findByTitle(/click to rename/));
    const field = screen.getByLabelText("Document name");
    fireEvent.change(field, { target: { value: "roadmap" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(shownFile()).toBe("roadmap"));
    fireEvent.click(back());
    await waitFor(() => expect(crumb()).toEqual(["Library"]));
    fireEvent.click(forward());
    await waitFor(() => expect(shownFile()).toBe("roadmap"));
  });

  it("steps over a file whose tab was closed", async () => {
    // THE MUTANT: Back landing on a closed file, reopening a tab the reader closed.
    await walkIn();
    fireEvent.click(screen.getByRole("button", { name: "Close q3.md" }));
    fireEvent.click(back());
    await waitFor(() => expect(crumb()).toEqual(["Library"]));
    fireEvent.click(back());
    await waitFor(() => expect(crumb()).toEqual(["Library", "reports"]));
  });

  it("says a folder deleted since it was visited is gone, rather than empty", async () => {
    // THE MUTANT: a listing refused as NOT_FOUND shown as a folder with nothing in it.
    const { api } = await walkIn();
    const list = api.listDocumentEntries;
    api.listDocumentEntries = async (documentsId, at) => {
      if (at === "reports") throw Object.assign(new Error("no such directory: reports"), { code: "NOT_FOUND" });
      return list(documentsId, at);
    };
    fireEvent.click(back());
    fireEvent.click(back());
    fireEvent.click(back());
    await waitFor(() => expect(crumb()).toEqual(["Library", "reports"]));
    expect(await screen.findByText("reports is no longer on disk.")).toBeInTheDocument();
    expect(screen.queryByText("This folder is empty.")).toBeNull();
    expect(screen.queryByText("0 items")).toBeNull();
  });

  it("says where a file lives, and opens its folders in the home", async () => {
    // THE MUTANTS: no crumb, a crumb that opens the wrong folder, or a crumb click that leaves no stop.
    await mount({ entries: CHECKOUT, artifacts: [art("a1", "lead", "plan.md", 100)], files: { "reports/old/q2.md": "# Q2" } });
    await showSide("Library");
    fireEvent.click(await screen.findByRole("button", { name: "reports" }));
    fireEvent.click(await screen.findByRole("button", { name: "old" }));
    await namesIn("Files");
    fireEvent.click(rowFor("q2.md"));
    await waitFor(() => expect(shownFile()).toBe("q2"));
    expect(headCrumb()).toEqual(["Library", "reports", "old"]);
    fireEvent.click(screen.getByRole("button", { name: "reports" }));
    await waitFor(() => expect(crumb()).toEqual(["Library", "reports"]));
    fireEvent.click(back());
    await waitFor(() => expect(shownFile()).toBe("q2"));
  });

  it("starts the file's crumb at the Library, which opens the home's top on the Library side", async () => {
    // THE MUTANTS: the first step named for the space's folder ("yooo"), or its click leaving the home
    // on This session.
    await mount({ entries: CHECKOUT, artifacts: [art("a1", "lead", "plan.md", 100)], files: { "reports/q3.md": "# Q3" } });
    await showSide("Library");
    fireEvent.click(await screen.findByRole("button", { name: "reports" }));
    await namesIn("Files");
    fireEvent.click(rowFor("q3.md"));
    await waitFor(() => expect(shownFile()).toBe("q3"));
    expect(headCrumb()).toEqual(["Library", "reports"]);
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    await showSide("This session");
    fireEvent.click(back());
    await waitFor(() => expect(shownFile()).toBe("q3"));
    fireEvent.click(within(document.querySelector<HTMLElement>(".documents-crumb")!).getByRole("button", { name: "Library" }));
    await waitFor(() => expect(crumb()).toEqual(["Library"]));
    expect(await namesIn("Library")).toEqual(["plan.md"]);
  });
});

describe("the home's crumb in a deep folder", () => {
  beforeEach(() => { forgetHomeBrowses(); forgetDocumentViews(); });
  const DEEP: Record<string, DocumentEntry[]> = {
    "": [dir("lectures")],
    lectures: [dir("lectures/2024")],
    "lectures/2024": [dir("lectures/2024/fall")],
    "lectures/2024/fall": [file("lectures/2024/fall/notes.md")],
  };

  it("folds the folders between into …, a menu of them, as the file's crumb does", async () => {
    // THE MUTANT: the home drawing every folder itself, as it did, which cut each to a letter or two.
    await mount({ entries: DEEP, artifacts: [art("a1", "lead", "plan.md", 100)] });
    await showSide("Library");
    for (const name of ["lectures", "2024", "fall"]) fireEvent.click(await screen.findByRole("button", { name }));
    await waitFor(() => expect(crumb()).toEqual(["Library", "…", "fall"]));
    const fold = screen.getByRole("button", { name: "2 more folders" });
    fireEvent.click(fold);
    const menu = await screen.findByRole("menu", { name: "Folders" });
    expect(within(menu).getAllByRole("menuitem").map((r) => r.querySelector(".menu-label")!.textContent)).toEqual(["lectures", "2024"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "2024" }));
    await waitFor(() => expect(crumb()).toEqual(["Library", "lectures", "2024"]));
  });
});
