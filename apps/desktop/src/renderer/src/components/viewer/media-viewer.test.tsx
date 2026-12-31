import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mediaUrl, sessionEvent, type MediaFile } from "@realm/contracts";
import { MediaStrip } from "../../panes/session/media/MediaView";
import { resetMediaCache } from "../../panes/session/media/use-media";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session, type FakeData } from "../../state/store.test-fakes";
import { MediaViewer } from "./MediaViewer";
import { composeMarks } from "./markup";
import { MediaSessionContext } from "./open";
import { VIEWER_SLOT } from "../../state/viewer";
import { fitScale, stepZoom } from "./zoom";

// jsdom has no canvas to draw marks into, so the copy is made by a stand-in that says what it was given
// — a pasted file, with no path, which is the shape a drawn picture reaches the prompter in.
vi.mock("./markup", async (actual) => ({
  ...(await actual<typeof import("./markup")>()),
  composeMarks: vi.fn(async () => Object.assign(new File([new Uint8Array(4)], "hero-marked.png", { type: "image/png" }),
    { arrayBuffer: async () => new ArrayBuffer(4) })),
}));

/**
 * The media viewer as a person meets it: opened from a picture, walked with the arrows, zoomed, and
 * asked about in the prompter docked under it. Every test names the one-line change that would make
 * it fail.
 */

const media = (path: string, kind: MediaFile["kind"] = "image"): MediaFile =>
  ({ path, kind, size: 2048, mime: kind === "video" ? "video/mp4" : "image/png" });

/** The preload bridge: `known` is the media on disk; `stats` answers `files.stat` by path, and a
 *  path it does not name is a file that is there with a modification time of 1. */
function bridge(known: MediaFile[], stats: Record<string, { size: number; mtimeMs: number } | null> = {}) {
  const realm = {
    media: {
      stat: vi.fn(async (c: readonly string[]) => c.map((p) => known.find((f) => f.path === p) ?? null)),
      poster: vi.fn(async () => null), reveal: vi.fn(), open: vi.fn(),
    },
    files: {
      stat: vi.fn(async (path: string) => (path in stats ? stats[path]! && { path, ...stats[path]! } : { path, size: 2048, mtimeMs: 1 })),
      preview: vi.fn(async () => "data:image/png;base64,UEFHRQ=="),
      reveal: vi.fn(async () => true), saveCopy: vi.fn(async () => null), fileManagerIcon: vi.fn(async () => null),
    },
    attachmentThumbnail: vi.fn(async () => null),
    openAttachment: vi.fn(async () => undefined),
  };
  vi.stubGlobal("realm", realm);
  return realm;
}

async function mount(files: MediaFile[], over: FakeData = {}) {
  const api = fakeApi({
    items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead", title: "Logo rework" })] },
    sessions: [session("lead", "s1", { title: "Logo rework", cwd: "/work" })],
    ...over,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  const ui = render(
    <StoreContext.Provider value={store}>
      <MediaSessionContext.Provider value="lead"><MediaStrip files={files} /></MediaSessionContext.Provider>
      <MediaViewer />
    </StoreContext.Provider>,
  );
  return { api, store, ui };
}

const viewerEl = () => screen.queryByRole("dialog");
const stageImg = () => viewerEl()?.querySelector<HTMLImageElement>("img.media-viewer-img") ?? null;
/** jsdom decodes nothing, so a picture's load is told: its own pixels, then the load event. */
const loaded = (img: HTMLImageElement, w = 400, h = 300) => {
  Object.defineProperty(img, "naturalWidth", { value: w, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: h, configurable: true });
  fireEvent.load(img);
};
const prompter = () => within(viewerEl()!).getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;

beforeEach(() => { resetMediaCache(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("opening a file", () => {
  it("opens a message's picture in the one viewer, by name, and Escape closes it", async () => {
    bridge([media("/work/hero.png")]);
    await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    expect(await screen.findByRole("dialog", { name: "hero.png" })).toBeInTheDocument();
    // The picture through the media scheme, versioned by its modification time.
    await waitFor(() => expect(stageImg()).toHaveAttribute("src", `${mediaUrl("/work/hero.png")}?v=1`));
    fireEvent.keyDown(prompter(), { key: "Escape" });
    await waitFor(() => expect(viewerEl()).toBeNull());
  });

  it("closes on ⌘W, the frontmost thing over the whole window, rather than a pane under it", async () => {
    bridge([media("/work/hero.png")]);
    const { api } = await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    await screen.findByRole("dialog", { name: "hero.png" });
    fireEvent.keyDown(prompter(), { key: "w", metaKey: true });
    await waitFor(() => expect(viewerEl()).toBeNull());
    expect(api.calls.some((c) => c.startsWith("closeItem") || c.startsWith("deleteItem"))).toBe(false);
  });

  it("puts the keyboard in the prompter, so a question can be typed at once", async () => {
    bridge([media("/work/hero.png")]);
    await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    await screen.findByRole("dialog", { name: "hero.png" });
    expect(document.activeElement).toBe(prompter());
  });

  it("lets an open menu inside it answer its own Escape", async () => {
    // THE MUTANT: drop the open-popup guard. Escape would close the viewer out from under the menu
    // it was meant to close — design.md: Escape answers in mount order.
    bridge([media("/work/hero.png")]);
    await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    const dialog = await screen.findByRole("dialog", { name: "hero.png" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "More actions" }));
    await screen.findByRole("menu");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(viewerEl()).not.toBeNull();
  });

  it("gives way to a surface opened over the window while it is up, which would otherwise open under it", async () => {
    // ⌘K over the viewer would put the palette — and the keyboard — behind a full-window overlay.
    // THE MUTANT: leave the viewer up; the palette opens where nobody can see it.
    bridge([media("/work/hero.png")]);
    const { store } = await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    await screen.findByRole("dialog", { name: "hero.png" });
    act(() => store.setState({ paletteOpen: true }));
    await waitFor(() => expect(store.getState().viewer).toBeNull());
  });

  it("opens over a page that is already up, and stays", async () => {
    // The Library is a page; a tile on it opens the viewer over it, and that page is not a newer one.
    bridge([media("/work/hero.png")]);
    const { store } = await mount([media("/work/hero.png")]);
    act(() => store.setState({ pageOverlay: { kind: "library-page", refId: "library", spaceId: "s1" } }));
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    await screen.findByRole("dialog", { name: "hero.png" });
    await new Promise((r) => setTimeout(r, 20));
    expect(store.getState().viewer).not.toBeNull();
  });

  it("hides the workspace's own video frames while it is up — a video layer paints over any overlay", async () => {
    bridge([media("/work/hero.png")]);
    await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    await screen.findByRole("dialog");
    expect(document.body.dataset["mediaViewer"]).toBe("");
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(document.body.dataset["mediaViewer"]).toBeUndefined());
  });
});

describe("walking the siblings", () => {
  const three = [media("/work/a.png"), media("/work/b.png"), media("/work/c.png")];

  it("walks the strip's files with → and ←, and says where it is", async () => {
    bridge(three);
    await mount(three);
    fireEvent.click(await screen.findByRole("button", { name: "Open b.png larger" }));
    const dialog = await screen.findByRole("dialog", { name: "b.png" });
    expect(within(dialog).getByText(/2 of 3/)).toBeInTheDocument();
    fireEvent.keyDown(prompter(), { key: "ArrowRight" });
    expect(await screen.findByRole("dialog", { name: "c.png" })).toBeInTheDocument();
    // At the end the next button is spent, not gone: the same control, saying there is no more.
    expect(within(viewerEl()!).getByRole("button", { name: "Next file" })).toBeDisabled();
    fireEvent.click(within(viewerEl()!).getByRole("button", { name: "Previous file" }));
    expect(await screen.findByRole("dialog", { name: "b.png" })).toBeInTheDocument();
  });

  it("leaves the arrows to the caret once a word is being edited", async () => {
    // THE MUTANT: walk on every arrow. A person fixing a typo in their question would be thrown to
    // another file, and their question with it.
    bridge(three);
    await mount(three);
    fireEvent.click(await screen.findByRole("button", { name: "Open a.png larger" }));
    await screen.findByRole("dialog", { name: "a.png" });
    fireEvent.change(prompter(), { target: { value: "warmer" } });
    fireEvent.keyDown(prompter(), { key: "ArrowRight" });
    expect(screen.getByRole("dialog", { name: "a.png" })).toBeInTheDocument();
  });
});

describe("zooming a picture", () => {
  it("fits, steps with − and +, and the readout goes between fit and actual size", async () => {
    bridge([media("/work/hero.png")]);
    await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    await waitFor(() => expect(stageImg()).not.toBeNull());
    loaded(stageImg()!);
    const zoom = within(screen.getByRole("group", { name: "Zoom" }));
    // jsdom lays nothing out, so the box is empty and fit is the picture's own size.
    expect(zoom.getByRole("button", { name: "100%" })).toBeInTheDocument();
    fireEvent.click(zoom.getByRole("button", { name: "Zoom in" }));
    expect(zoom.getByRole("button", { name: "125%" })).toBeInTheDocument();
    expect(stageImg()).toHaveStyle({ width: "500px", height: "375px" });
    fireEvent.click(zoom.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(zoom.getByRole("button", { name: "Zoom out" }));
    expect(zoom.getByRole("button", { name: "75%" })).toBeInTheDocument();
    fireEvent.click(zoom.getByRole("button", { name: "75%" }));
    expect(zoom.getByRole("button", { name: "100%" })).toBeInTheDocument();
  });

  it("takes + and 0 from the keyboard, but never from a field being typed in", async () => {
    bridge([media("/work/hero.png")]);
    await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    await waitFor(() => expect(stageImg()).not.toBeNull());
    loaded(stageImg()!);
    const zoom = within(screen.getByRole("group", { name: "Zoom" }));
    fireEvent.keyDown(prompter(), { key: "+" });
    expect(zoom.getByRole("button", { name: "100%" })).toBeInTheDocument();
    fireEvent.keyDown(viewerEl()!, { key: "+" });
    expect(zoom.getByRole("button", { name: "125%" })).toBeInTheDocument();
    fireEvent.keyDown(viewerEl()!, { key: "0" });
    expect(zoom.getByRole("button", { name: "100%" })).toBeInTheDocument();
  });
});

describe("the zoom arithmetic", () => {
  it("fits inside the box and never blows a small picture up", () => {
    expect(fitScale({ w: 4000, h: 3000 }, { w: 800, h: 600 })).toBe(0.2);
    // THE MUTANT: drop the `1` from the min — an icon fitted to a window is a smear.
    expect(fitScale({ w: 64, h: 64 }, { w: 800, h: 600 })).toBe(1);
  });

  it("always moves a step, from wherever the scale is", () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(0.2, 1)).toBe(0.25);
    expect(stepZoom(0.25, -1)).toBe(0.1);
    expect(stepZoom(8, 1)).toBe(8);
  });
});

describe("files that are not media", () => {
  it("shows a PDF as macOS renders it, at the window's size — and never puts it to the media gate", async () => {
    const realm = bridge([]);
    const { store } = await mount([]);
    act(() => store.getState().openViewer({ files: [{ path: "/work/brief.pdf" }], sessionId: "lead" }));
    await screen.findByRole("dialog", { name: "brief.pdf" });
    await waitFor(() => expect(realm.files.preview).toHaveBeenCalledWith("/work/brief.pdf", "page"));
    await waitFor(() => expect(stageImg()).toHaveAttribute("alt", "Preview of brief.pdf"));
    expect(realm.media.stat).not.toHaveBeenCalled();
  });

  it("says plainly when macOS has no picture of the file, rather than an empty frame", async () => {
    const realm = bridge([]);
    realm.files.preview.mockResolvedValue(null as unknown as string);
    const { store } = await mount([]);
    act(() => store.getState().openViewer({ files: [{ path: "/work/data.bin" }] }));
    expect(await screen.findByText("macOS has no preview for data.bin.")).toBeInTheDocument();
  });

  /* THE mutants: the row missing from the menu a transcript's file card opens into, offered for a
     file it cannot typeset, or sent with another path. */
  it("offers Download as PDF in its menu for a text file, and not for a PDF", async () => {
    const realm = bridge([]);
    const savePdf = vi.fn(async () => null);
    Object.assign(realm.files, { savePdf });
    const { store } = await mount([]);
    const rows = async () => {
      fireEvent.click(await screen.findByRole("button", { name: "More actions" }));
      return within(await screen.findByRole("menu")).getAllByRole("menuitem").map((b) => b.querySelector(".menu-label")!.textContent);
    };
    act(() => store.getState().openViewer({ files: [{ path: "/work/notes.md" }] }));
    expect(await rows()).toEqual(["Get info", "Open with the default app", "Download as PDF…", "Copy path"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /^Download as PDF/ }));
    expect(savePdf).toHaveBeenCalledWith("/work/notes.md");
    act(() => store.getState().openViewer({ files: [{ path: "/work/brief.pdf" }] }));
    await screen.findByRole("dialog", { name: "brief.pdf" });
    expect(await rows()).not.toContain("Download as PDF…");
  });

  /* THE mutant: drop the row from the viewer's ⋯. The pixels are the stage's own, so the popover says
     them without decoding the picture a second time. */
  it("opens Get info from its ⋯, with the picture's pixels, and Escape closes only the info", async () => {
    bridge([media("/work/hero.png")]);
    await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    const dialog = await screen.findByRole("dialog", { name: "hero.png" });
    await waitFor(() => expect(stageImg()).not.toBeNull());
    loaded(stageImg()!, 1600, 900);
    const more = await within(dialog).findByRole("button", { name: "More actions" });
    fireEvent.click(more);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Get info" }));
    const info = await screen.findByRole("dialog", { name: "Info for hero.png" });
    await waitFor(() => expect(within(info).getByText("1600 × 900")).toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(info));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Info for hero.png" })).toBeNull());
    expect(viewerEl()).not.toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("says a file that has gone is gone, and offers nothing that would fail", async () => {
    bridge([], { "/work/gone.png": null });
    const { store } = await mount([]);
    act(() => store.getState().openViewer({ files: [{ path: "/work/gone.png" }] }));
    expect(await screen.findByText("No longer on disk")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reveal in Finder" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });
});

describe("the prompter docked under it", () => {
  async function openAndAsk(over: FakeData = {}, known = [media("/work/hero.png")]) {
    const realm = bridge(known);
    const m = await mount([media("/work/hero.png")], over);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    await screen.findByRole("dialog", { name: "hero.png" });
    fireEvent.change(prompter(), { target: { value: "Make the sky warmer" } });
    fireEvent.keyDown(prompter(), { key: "Enter" });
    await waitFor(() => expect(m.api.sent).toHaveLength(1));
    return { ...m, realm };
  }
  /** The session's agent doing its turn: the question landing, then the answer. */
  const answer = (store: ReturnType<typeof createAppStore>, text: string, seq = 1) => act(() => {
    store.getState().applySessionEvent({ seq, sessionId: "lead", ephemeral: false,
      event: sessionEvent("user_message", { text: "Make the sky warmer", attachments: [{ path: "/work/hero.png", mime: "image/png" }] }) });
    store.getState().applySessionEvent({ seq: seq + 1, sessionId: "lead", ephemeral: false, event: sessionEvent("assistant_text", { messageId: "m1", text }) });
  });

  /** The foot's third mode, where the session the message goes to is chosen. */
  const toSession = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole("radio", { name: "Send to session" }));

  it("asks the session the picture came from, with the picture attached", async () => {
    const { api } = await openAndAsk();
    expect(api.sent[0]).toEqual({ id: "lead", text: "Make the sky warmer", attachments: [{ path: "/work/hero.png", mime: "image/png" }] });
    // Ask is where it starts, and names no session: the answer is read here.
    expect(within(viewerEl()!).getByRole("radio", { name: "Ask" })).toHaveAttribute("aria-checked", "true");
    expect(within(viewerEl()!).queryByRole("button", { name: /Sending to/ })).toBeNull();
  });

  it("sends an edit as a request for a new version of the picture", async () => {
    // THE MUTANT: send Edit's words as they were typed, which reads to the agent as a question.
    bridge([media("/work/hero.png")]);
    const { api, store } = await mount([]);
    act(() => store.getState().openViewer({ sessionId: "lead", files: [{ path: "/work/hero.png" }] }));
    const dialog = await screen.findByRole("dialog", { name: "hero.png" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "Edit" }));
    fireEvent.change(prompter(), { target: { value: "make the sky warmer" } });
    fireEvent.keyDown(prompter(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.text).toBe("Edit hero.png: make the sky warmer Save the result as a new image beside the original and give its path.");
    // An edit is answered on the file, as a question is.
    expect(viewerEl()).not.toBeNull();
  });

  it("sends to the session and goes there", async () => {
    // THE MUTANT: stay on the file, as Ask does, so the message went somewhere the person cannot see.
    bridge([media("/work/hero.png")]);
    const { api, store } = await mount([]);
    act(() => store.getState().openViewer({ sessionId: "lead", files: [{ path: "/work/hero.png" }] }));
    const dialog = await screen.findByRole("dialog", { name: "hero.png" });
    toSession(dialog);
    expect(within(dialog).getByRole("button", { name: /Sending to Logo rework/ })).toBeInTheDocument();
    fireEvent.change(prompter(), { target: { value: "Use this one" } });
    fireEvent.keyDown(prompter(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.id).toBe("lead");
    await waitFor(() => expect(viewerEl()).toBeNull());
  });

  it("changes where the question goes from the foot's list, and can aim at a new session", async () => {
    bridge([media("/banner/wallpaper.png")]);
    const { store } = await mount([], {
      sessions: [session("lead", "s1", { title: "Logo rework", cwd: "/work" }), session("other", "s2", { title: "Banner" })],
      items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead" })], s2: [item("i-other", "s2", { kind: "session", refId: "other" })] },
    });
    await act(() => store.getState().refreshAllSessions());
    act(() => store.getState().openViewer({ sessionId: "lead", files: [{ path: "/banner/wallpaper.png",
      from: { sessionId: "other", spaceId: "s2", sessionTitle: "Banner", kind: "output" } }] }));
    const dialog = await screen.findByRole("dialog", { name: "wallpaper.png" });
    toSession(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: /Sending to Logo rework/ }));
    fireEvent.click(within(dialog).getByRole("menuitemradio", { name: /Banner/ }));
    expect(within(dialog).getByRole("button", { name: /Sending to Banner/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Sending to Banner/ }));
    fireEvent.click(within(dialog).getByRole("menuitemradio", { name: /New session in/ }));
    expect(within(dialog).getByRole("button", { name: /Sending to New session in/ })).toBeInTheDocument();
  });

  it("asks main nothing about the prompter's stand-in session before a new one exists (#951)", async () => {
    // THE MUTANT: the prompter's agents row reads sub-agents and delegated runs for the session it is
    // handed — with no session yet, the viewer's slot key, which main refuses as no ULID.
    bridge([media("/work/hero.png")]);
    const { api, store } = await mount([]);
    act(() => store.getState().openViewer({ sessionId: "lead", files: [{ path: "/work/hero.png" }] }));
    const dialog = await screen.findByRole("dialog", { name: "hero.png" });
    toSession(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: /Sending to Logo rework/ }));
    fireEvent.click(within(dialog).getByRole("menuitemradio", { name: /New session in/ }));
    fireEvent.click(within(dialog).getByRole("radio", { name: "Ask" }));
    fireEvent.change(prompter(), { target: { value: "What is this?" } });
    fireEvent.keyDown(prompter(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.id).not.toBe(VIEWER_SLOT);
    expect(api.calls.filter((c) => c.split(":").includes(VIEWER_SLOT))).toEqual([]);
  });

  it("names the session that opened it over the one that made the file, and sends there", async () => {
    // A session's Documents tab opening a Library picture another session made. THE MUTANT: name
    // and ask the maker — the label reads like the session the person is in, and the turn runs
    // somewhere they cannot see.
    bridge([media("/banner/wallpaper.png")]);
    const { store, api } = await mount([], {
      sessions: [session("lead", "s1", { title: "Logo rework", cwd: "/work" }), session("other", "s2", { title: "Banner" })],
      items: { s1: [item("i-lead", "s1", { kind: "session", refId: "lead" })], s2: [item("i-other", "s2", { kind: "session", refId: "other" })] },
    });
    await act(() => store.getState().refreshAllSessions());
    act(() => store.getState().openViewer({ sessionId: "lead", files: [{ path: "/banner/wallpaper.png",
      from: { sessionId: "other", spaceId: "s2", sessionTitle: "Banner", kind: "output" } }] }));
    const dialog = await screen.findByRole("dialog", { name: "wallpaper.png" });
    toSession(dialog);
    expect(within(dialog).getByRole("button", { name: /Sending to Logo rework/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Ask" }));
    fireEvent.change(prompter(), { target: { value: "Make it warmer" } });
    fireEvent.keyDown(prompter(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.id).toBe("lead");
  });

  it("draws the answer above the prompter, and only this viewer's part of the session", async () => {
    // THE MUTANT: render the whole transcript. A session of forty turns would bury the one answer.
    const { store } = await openAndAsk({ sessionEvents: { lead: [
      { seq: 1, sessionId: "lead", event: sessionEvent("user_message", { text: "An earlier question", attachments: [] }) },
      { seq: 2, sessionId: "lead", event: sessionEvent("assistant_text", { messageId: "m0", text: "An earlier answer" }) },
    ] } });
    answer(store, "Warmer it is.", 3);
    const thread = await waitFor(() => { const t = viewerEl()!.querySelector(".answer-band"); expect(t).not.toBeNull(); return t!; });
    await waitFor(() => expect(thread.textContent).toContain("Warmer it is."));
    expect(thread.textContent).not.toContain("An earlier answer");
  });

  it("answers on the file and leaves going to the session to a button", async () => {
    // THE MUTANT: reveal the session on send. The owner, 12-04: stay where we are.
    const { store } = await openAndAsk();
    answer(store, "Warmer it is.", 3);
    const band = await waitFor(() => { const t = viewerEl()!.querySelector<HTMLElement>(".answer-band"); expect(t).not.toBeNull(); return t!; });
    expect(viewerEl()).not.toBeNull();
    // A session the person already has: nothing to save, one way to it.
    expect(within(band).queryByRole("button", { name: /Save as a session/ })).toBeNull();
    fireEvent.click(within(band).getByRole("button", { name: /Open session/ }));
    expect(viewerEl()).toBeNull();
  });

  it("offers to save a session its question made, and stays on the file when it is saved", async () => {
    // THE MUTANT: show the kept session's one button for an unlisted one, which leaves no way to keep it.
    bridge([media("/x/orphan.png")]);
    const { store, api } = await mount([]);
    act(() => store.getState().openViewer({ files: [{ path: "/x/orphan.png" }], spaceId: "s1" }));
    await screen.findByRole("dialog", { name: "orphan.png" });
    fireEvent.change(prompter(), { target: { value: "What is this?" } });
    fireEvent.keyDown(prompter(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    const sid = store.getState().viewer!.started!;
    act(() => {
      store.getState().applySessionEvent({ seq: 1, sessionId: sid, ephemeral: false, event: sessionEvent("user_message", { text: "What is this?", attachments: [] }) });
      store.getState().applySessionEvent({ seq: 2, sessionId: sid, ephemeral: false, event: sessionEvent("assistant_text", { messageId: "m1", text: "A test card." }) });
    });
    const band = await waitFor(() => { const t = viewerEl()!.querySelector<HTMLElement>(".answer-band"); expect(t?.textContent).toContain("A test card."); return t!; });
    expect(band.textContent).toContain("Not saved");
    expect(within(band).getByRole("button", { name: /Open in new session/ })).toBeInTheDocument();
    fireEvent.click(within(band).getByRole("button", { name: /Save as a session/ }));
    await waitFor(() => expect(api.calls).toContain(`keepSession:${sid}=s1`));
    await waitFor(() => expect(within(viewerEl()!).getByText("Saved")).toBeInTheDocument());
    expect(within(viewerEl()!).getByRole("button", { name: /Open session/ })).toBeInTheDocument();
  });

  it("puts a new version the answer names on the stage, with the original one step back", async () => {
    const { store } = await openAndAsk({}, [media("/work/hero.png"), media("/work/hero-warm.png")]);
    answer(store, "Saved the warmer one as `hero-warm.png`.");
    expect(await screen.findByRole("dialog", { name: "hero-warm.png" })).toBeInTheDocument();
    expect(within(viewerEl()!).getByText(/2 of 2/)).toBeInTheDocument();
    fireEvent.click(within(viewerEl()!).getByRole("button", { name: "Previous file" }));
    expect(await screen.findByRole("dialog", { name: "hero.png" })).toBeInTheDocument();
  });

  it("offers a picture rewritten in place behind Refresh for latest, and changes nothing until it is pressed", async () => {
    // THE MUTANTS: stat once at open (the agent overwrites hero.png and no pill ever comes), and the
    // stage reading the newest version itself (the picture changes under the person).
    const { store, realm } = await openAndAsk();
    await waitFor(() => expect(stageImg()?.getAttribute("src")).toMatch(/\?v=1$/));
    realm.files.stat.mockImplementation(async (path: string) => ({ path, size: 4096, mtimeMs: 2 }));
    act(() => store.getState().applySessionStatus("lead", "running"));
    act(() => store.getState().applySessionStatus("lead", "idle"));
    const pill = await within(viewerEl()!).findByRole("button", { name: "Refresh for latest" });
    expect(stageImg()?.getAttribute("src")).toMatch(/\?v=1$/);
    fireEvent.click(pill);
    await waitFor(() => expect(stageImg()?.getAttribute("src")).toMatch(/\?v=2$/));
    expect(within(viewerEl()!).queryByRole("button", { name: "Refresh for latest" })).toBeNull();
  });

  it("puts the pill away on its ×, and keeps the version shown", async () => {
    // THE MUTANT: the × refreshing as well, or doing nothing.
    const { store, realm } = await openAndAsk();
    await waitFor(() => expect(stageImg()?.getAttribute("src")).toMatch(/\?v=1$/));
    realm.files.stat.mockImplementation(async (path: string) => ({ path, size: 4096, mtimeMs: 2 }));
    act(() => store.getState().applySessionStatus("lead", "running"));
    act(() => store.getState().applySessionStatus("lead", "idle"));
    fireEvent.click(await within(viewerEl()!).findByRole("button", { name: "Keep this version" }));
    await waitFor(() => expect(within(viewerEl()!).queryByRole("button", { name: "Refresh for latest" })).toBeNull());
    expect(stageImg()?.getAttribute("src")).toMatch(/\?v=1$/);
  });

  it("adds no files of its own: the one on show goes, and nothing is shown or dropped beside it", async () => {
    // One picture is what this prompter is about. THE MUTANT: the file as a chip, or a drop taken in,
    // which reads as a prompter for several files.
    bridge([media("/work/hero.png")]);
    const { store } = await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    const dialog = await screen.findByRole("dialog", { name: "hero.png" });
    expect(dialog.querySelector(".media-viewer-chat .composer-attachments")).toBeNull();
    const file = Object.assign(new File([new Uint8Array(4)], "palette.png", { type: "image/png" }), { path: "/ref/palette.png" }) as unknown as File;
    const drag = { dataTransfer: { files: [file], items: [{ kind: "file" }], types: ["Files"] } };
    fireEvent.dragEnter(dialog, drag);
    fireEvent.drop(dialog, drag);
    expect(store.getState().pendingAttachments[VIEWER_SLOT] ?? []).toEqual([]);
  });

  it("holds the card's level and speed for the session a first question starts, with none to ask", async () => {
    // The card is drawn for the session the send will make, so it answers for that session too.
    // THE MUTANT: drop its presses while there is no session, as this prompter once did.
    bridge([media("/x/orphan.png")]);
    const { store, api } = await mount([]);
    act(() => store.getState().openViewer({ files: [{ path: "/x/orphan.png",
      from: { sessionId: "deleted", spaceId: "s2", sessionTitle: "Gone", kind: "output" } }] }));
    const dialog = await screen.findByRole("dialog", { name: "orphan.png" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Model" }));
    fireEvent.keyDown(await screen.findByRole("slider", { name: "Effort" }), { key: "End" });
    await waitFor(() => expect(screen.getByRole("slider", { name: "Effort" })).toHaveAttribute("aria-valuetext", "Max"));
    fireEvent.click(screen.getByRole("button", { name: "Fast mode" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Fast mode" })).toHaveAttribute("aria-pressed", "true"));
    // The picker is a dialog of its own, still open: the viewer's box is found inside the viewer.
    const box = within(dialog).getByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "What is this?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(store.getState().sessions[api.sent[0]!.id]).toMatchObject({ effort: "max", fastMode: true });
  });

  it("says when there is no session to ask, and which space the first question starts one in", async () => {
    bridge([media("/x/orphan.png")]);
    const { store } = await mount([]);
    act(() => store.getState().openViewer({ files: [{ path: "/x/orphan.png",
      from: { sessionId: "deleted", spaceId: "s2", sessionTitle: "Gone", kind: "output" } }] }));
    const dialog = await screen.findByRole("dialog", { name: "orphan.png" });
    toSession(dialog);
    expect(within(dialog).getByText("New session in Homework")).toBeInTheDocument();
    expect(within(dialog).getByText(/that session is gone/)).toBeInTheDocument();
  });
});

describe("marking up a picture", () => {
  /** jsdom implements no PointerEvent; a MouseEvent under its name carries the fields React reads. */
  const pointer = (target: Element, type: string, x: number, y: number) =>
    fireEvent(target, new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
  async function openMarkable() {
    const realm = bridge([media("/work/hero.png")]);
    const m = await mount([media("/work/hero.png")]);
    fireEvent.click(await screen.findByRole("button", { name: "Open hero.png larger" }));
    await waitFor(() => expect(stageImg()).not.toBeNull());
    loaded(stageImg()!);
    return { ...m, realm };
  }
  const frame = () => viewerEl()!.querySelector(".media-viewer-frame")!;
  const marksDrawn = () => viewerEl()!.querySelectorAll(".media-viewer-marks polyline").length;
  const draw = (from: [number, number], to: [number, number]) => {
    pointer(frame(), "pointerdown", ...from);
    pointer(frame(), "pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    pointer(frame(), "pointermove", ...to);
    pointer(frame(), "pointerup", ...to);
  };

  it("draws with the pen down, in the picture's own pixels, and takes the last mark back", async () => {
    const { store } = await openMarkable();
    const zoom = within(screen.getByRole("group", { name: "Zoom" }));
    fireEvent.click(zoom.getByRole("button", { name: "Mark up" }));
    expect(zoom.getByRole("button", { name: "Mark up" })).toHaveAttribute("aria-pressed", "true");
    draw([10, 10], [60, 40]);
    expect(marksDrawn()).toBe(1);
    // Fit is 100% in a box jsdom never lays out, so the picture's pixels are the screen's here.
    expect(store.getState().viewer!.marking!.marks[0]!.points.at(-1)).toEqual([60, 40]);
    // THE MUTANT: no pen — a drag is a pan, and nothing is drawn.
    fireEvent.click(within(screen.getByRole("group", { name: "Markup" })).getByRole("button", { name: "Undo" }));
    expect(marksDrawn()).toBe(0);
  });

  it("draws each tool in the colour picked, and undo takes the newest back", async () => {
    const { store } = await openMarkable();
    fireEvent.click(within(screen.getByRole("group", { name: "Zoom" })).getByRole("button", { name: "Mark up" }));
    const bar = within(screen.getByRole("group", { name: "Markup" }));
    fireEvent.click(bar.getByRole("button", { name: "Box" }));
    fireEvent.click(bar.getByRole("button", { name: "Blue" }));
    expect(bar.getByRole("button", { name: "Box" })).toHaveAttribute("aria-pressed", "true");
    draw([60, 40], [10, 20]);
    fireEvent.click(bar.getByRole("button", { name: "Arrow" }));
    fireEvent.click(bar.getByRole("button", { name: "Green" }));
    draw([100, 100], [140, 120]);
    const marks = () => store.getState().viewer!.marking!.marks;
    // An arrow or a box is its two ends, not every point the pointer passed.
    expect(marks().map((m) => [m.tool, m.colour, m.points])).toEqual([
      ["box", "blue", [[60, 40], [10, 20]]], ["arrow", "green", [[100, 100], [140, 120]]],
    ]);
    expect(viewerEl()!.querySelector(".media-viewer-marks rect")).toHaveAttribute("x", "10");
    fireEvent.click(bar.getByRole("button", { name: "Undo" }));
    expect(marks().map((m) => m.tool)).toEqual(["box"]);
  });

  it("types text where the picture was clicked, and Escape there drops the words, not the viewer", async () => {
    const { store } = await openMarkable();
    fireEvent.click(within(screen.getByRole("group", { name: "Zoom" })).getByRole("button", { name: "Mark up" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Markup" })).getByRole("button", { name: "Text" }));
    pointer(frame(), "pointerdown", 30, 40);
    const field = within(viewerEl()!).getByRole("textbox", { name: "Text on the picture" });
    fireEvent.change(field, { target: { value: "Warmer" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(store.getState().viewer!.marking!.marks.at(-1)).toMatchObject({ tool: "text", text: "Warmer", points: [[30, 40]] });
    pointer(frame(), "pointerdown", 80, 80);
    fireEvent.change(within(viewerEl()!).getByRole("textbox", { name: "Text on the picture" }), { target: { value: "never mind" } });
    fireEvent.keyDown(within(viewerEl()!).getByRole("textbox", { name: "Text on the picture" }), { key: "Escape" });
    expect(viewerEl()).not.toBeNull();
    expect(within(viewerEl()!).queryByRole("textbox", { name: "Text on the picture" })).toBeNull();
    expect(store.getState().viewer!.marking!.marks).toHaveLength(1);
  });

  it("saves the marked copy through the save dialog's bridge", async () => {
    const { realm, store } = await openMarkable();
    const saveImage = vi.fn(async () => "/Users/me/Downloads/hero-marked.png");
    Object.assign(realm.files, { saveImage });
    fireEvent.click(within(screen.getByRole("group", { name: "Zoom" })).getByRole("button", { name: "Mark up" }));
    draw([10, 10], [60, 40]);
    fireEvent.click(within(screen.getByRole("group", { name: "Markup" })).getByRole("button", { name: "Save copy" }));
    await waitFor(() => expect(saveImage).toHaveBeenCalledWith(expect.any(Uint8Array), "hero-marked.png"));
    await waitFor(() => expect(store.getState().toasts.at(-1)?.text).toBe("Saved hero-marked.png"));
    // Saving is a copy: the marks stay to send or to save again.
    expect(marksDrawn()).toBe(1);
  });

  it("puts the pen away without putting the marks away, and draws nothing while it is away", async () => {
    await openMarkable();
    const zoom = within(screen.getByRole("group", { name: "Zoom" }));
    fireEvent.click(zoom.getByRole("button", { name: "Mark up" }));
    draw([10, 10], [60, 40]);
    fireEvent.click(zoom.getByRole("button", { name: "Mark up" }));
    expect(zoom.getByRole("button", { name: "Mark up" })).toHaveAttribute("aria-pressed", "false");
    draw([70, 70], [90, 90]);
    expect(marksDrawn()).toBe(1);
  });

  it("sends a copy with the marks on it beside the file, says so first, and then puts the marks away", async () => {
    const { api } = await openMarkable();
    fireEvent.click(within(screen.getByRole("group", { name: "Zoom" })).getByRole("button", { name: "Mark up" }));
    draw([10, 10], [60, 40]);
    expect(within(viewerEl()!).getByText("· with your marks, as hero-marked.png")).toBeInTheDocument();
    fireEvent.change(prompter(), { target: { value: "Brighten what I circled" } });
    fireEvent.keyDown(prompter(), { key: "Enter" });
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(vi.mocked(composeMarks)).toHaveBeenCalledWith("/work/hero.png", { w: 400, h: 300 }, [expect.objectContaining({ points: expect.any(Array) })]);
    expect(api.sent[0]!.attachments.map((a) => a.path)).toEqual(["/work/hero.png", "/realm-home/tmp/attachments/aa-hero-marked.png"]);
    await waitFor(() => expect(marksDrawn()).toBe(0));
  });

  it("keeps the words, and sends nothing, when the copy cannot be made", async () => {
    // A question about "the part I circled" without the circle is not the question that was asked.
    const { api, store } = await openMarkable();
    vi.mocked(composeMarks).mockResolvedValueOnce(null);
    fireEvent.click(within(screen.getByRole("group", { name: "Zoom" })).getByRole("button", { name: "Mark up" }));
    draw([10, 10], [60, 40]);
    fireEvent.change(prompter(), { target: { value: "Brighten what I circled" } });
    fireEvent.keyDown(prompter(), { key: "Enter" });
    await waitFor(() => expect(store.getState().toasts.at(-1)?.text).toMatch(/could not be drawn/));
    expect(api.sent).toHaveLength(0);
    expect(prompter().value).toBe("Brighten what I circled");
    expect(marksDrawn()).toBe(1);
  });

  it("takes Escape out of the pen first, keeping the marks, and out of the viewer only after", async () => {
    // THE MUTANT: close on the first Escape — a key pressed to stop drawing throws the drawing away.
    await openMarkable();
    const zoom = within(screen.getByRole("group", { name: "Zoom" }));
    fireEvent.click(zoom.getByRole("button", { name: "Mark up" }));
    draw([10, 10], [60, 40]);
    fireEvent.keyDown(prompter(), { key: "Escape" });
    expect(viewerEl()).not.toBeNull();
    expect(zoom.getByRole("button", { name: "Mark up" })).toHaveAttribute("aria-pressed", "false");
    expect(marksDrawn()).toBe(1);
    fireEvent.keyDown(prompter(), { key: "Escape" });
    await waitFor(() => expect(viewerEl()).toBeNull());
  });

  it("does not close on a stray click beside a picture that has marks on it", async () => {
    await openMarkable();
    fireEvent.click(within(screen.getByRole("group", { name: "Zoom" })).getByRole("button", { name: "Mark up" }));
    draw([10, 10], [60, 40]);
    fireEvent.click(viewerEl()!.querySelector(".media-viewer-canvas")!);
    expect(viewerEl()).not.toBeNull();
  });
});

