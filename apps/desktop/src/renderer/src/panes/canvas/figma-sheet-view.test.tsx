import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { figmaSinceLine, type FigmaJob, type FigmaLookResult, type FigmaReport, type FigmaStatus } from "@realm/contracts";
import { FigmaSheet, type FigmaApi, type Latest, type PickDraft } from "./FigmaSheet";

vi.mock("../../rpc/client", () => ({ rpc: () => ({ on: () => () => {}, call: async () => null }) }));

const LINK = "https://www.figma.com/design/AbCdEfGhIjKl/Kit?node-id=2-1";
const pick = (id: string, name: string, kind: "component_set" | "component" | "frame", w: number | null = 100, h: number | null = 40) => ({ id, name, kind, width: w, height: h });
const LOOK: FigmaLookResult = {
  file: { key: "AbCdEfGhIjKl", name: "Kit", version: "7", lastModified: null },
  linked: pick("2:1", "Chip", "component"),
  pages: [
    { id: "0:1", name: "Components", picks: [pick("2:1", "Chip", "component"), pick("1:1", "Button", "component_set", 400, 40)] },
    { id: "0:2", name: "Screens", picks: [pick("3:1", "Home", "frame", 390, 844)] },
  ],
};

const report = (r: Partial<FigmaReport> & { name: string; node: string }): FigmaReport => ({
  kind: "component", outcome: "new", islands: [], fontsUsed: [], fontsMissing: [], drawnOut: [], unlinked: [], leftOut: [], ...r,
});
const job = (j: Partial<FigmaJob> = {}): FigmaJob => ({
  job: "j1", spaceId: "s1", board: "b", state: "running", step: "Reading the file", done: 0, total: 0, waitUntil: null, result: null, error: null, ...j,
});
const done = (reports: FigmaReport[], notices: string[] = []) => job({
  state: "done", step: "Done",
  result: { library: { id: "kit", name: "Kit", keep: "board" }, cards: ["c00001"], undo: [], reports, notices, calls: 4 },
});

function fakeApi(o: { connected?: boolean; handle?: string | null; look?: () => Promise<FigmaLookResult> } = {}) {
  let status: FigmaStatus = { connected: o.connected ?? true, handle: o.handle === undefined ? "ada" : o.handle };
  const api = {
    status: vi.fn(async () => status),
    connect: vi.fn(async (token: string) => {
      if (token !== "figd_good") throw new Error("Figma did not accept that token. Make a new one and paste it here.");
      return (status = { connected: true, handle: "ada" });
    }),
    disconnect: vi.fn(async () => (status = { connected: false, handle: null })),
    look: vi.fn(o.look ?? (async () => LOOK)),
    start: vi.fn(async () => ({ job: "j2" })),
    cancel: vi.fn(async () => ({ cancelled: true })),
    refresh: vi.fn(async (_target: { library: string } | { card: string }) => ({ job: "j3", since: null as string | null })),
  } satisfies FigmaApi;
  return api;
}

/** The sheet with its draft held as the board's hook holds it. */
function show(api: FigmaApi, the: FigmaJob | null = null, start: Partial<PickDraft> = {}, seen: string | null = null) {
  const calls = { close: vi.fn(), done: vi.fn(), take: vi.fn(async (_node: string) => {}) };
  let draft: PickDraft = { link: "", look: null, ticked: new Set(), keep: "board", ...start };
  const view = (j: FigmaJob | null) => (
    <FigmaSheet api={api} job={j} seen={seen} draft={draft} onDraft={(d) => { draft = d; utils.rerender(view(current)); }}
      onClose={calls.close} onDone={calls.done} onTakeFigmas={calls.take} />
  );
  let current = the;
  const utils = render(view(the));
  return { ...calls, setJob: (j: FigmaJob | null) => { current = j; utils.rerender(view(j)); }, draft: () => draft };
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
afterEach(cleanup);

describe("Connect", () => {
  it("says what the token is for and where it stays, names Figma's two boxes, and connects", async () => {
    const api = fakeApi({ connected: false });
    show(api);
    await screen.findByText("Realm reads your file with a token you make in Figma. It stays on this Mac, in your Keychain.");
    expect(screen.getByText("File content").tagName).toBe("B");
    expect(screen.getByText("Library content").tagName).toBe("B");
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    fireEvent.click(button(/Open Figma’s settings/));
    expect(open.mock.calls[0]![0]).toBe("https://www.figma.com/settings");
    open.mockRestore();

    fireEvent.change(screen.getByLabelText("Token"), { target: { value: "figd_good" } });
    fireEvent.click(button("Connect"));
    await waitFor(() => expect(api.connect).toHaveBeenCalledWith("figd_good"));
    // Pick, with the link field holding the keyboard.
    const link = await screen.findByLabelText("Link to a Figma file, a page or a frame");
    expect(document.activeElement).toBe(link);
    expect(screen.getByText("Connected as ada")).toBeTruthy();
  });

  it("says what went wrong as a status row, never red words, and keeps nothing it was refused", async () => {
    const api = fakeApi({ connected: false });
    show(api);
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Paste the token Figma made for you first.");
    expect(api.connect).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Token"), { target: { value: "figd_wrong" } });
    fireEvent.submit(document.getElementById("figma-connect")!);
    const row = await screen.findByText("Figma did not accept that token. Make a new one and paste it here.");
    expect(row.closest(".figma-status")!.querySelector("svg")).toBeTruthy();
    expect(row.closest(".figma-status")!.getAttribute("role")).toBe("alert");
    expect(screen.getByLabelText("Token")).toBeTruthy();
  });
});

describe("Pick", () => {
  it("lists each page's components then frames with their sizes, ticks the linked one, and says what the button will do", async () => {
    show(fakeApi(), null, { link: LINK });
    await screen.findByText("Kit");
    expect([...document.querySelectorAll(".figma-page")].map((p) => [p.querySelector("h4")!.textContent, [...p.querySelectorAll(".figma-row")].map((r) => r.textContent)])).toEqual([
      ["Components", ["Chip100 × 40", "Button400 × 40"]],
      ["Screens", ["Home390 × 844"]],
    ]);
    const chip = screen.getByRole("checkbox", { name: /Chip/ }) as HTMLInputElement;
    expect(chip.checked).toBe(true);
    expect(button("Bring in 1 component")).toBeTruthy();
    // No search field for three things.
    expect(screen.queryByLabelText("Search this file")).toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: /All components/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Home/ }));
    expect(button("Bring in 2 components and 1 screen")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /All components/ }));
    expect(button("Bring in 1 screen")).toBeTruthy();
  });

  it("Return brings in what is ticked, where it was asked to go", async () => {
    const api = fakeApi();
    show(api, null, { link: LINK });
    await screen.findByText("Kit");
    fireEvent.click(screen.getByLabelText("Every board on this Mac"));
    fireEvent.submit(document.getElementById("figma-pick")!);
    await waitFor(() => expect(api.start).toHaveBeenCalledWith({ link: LINK, nodes: ["2:1"], keep: "mine" }));
  });

  it("offers a search past twelve things, which narrows every page", async () => {
    const many: FigmaLookResult = { ...LOOK, linked: null, pages: [{ id: "0:1", name: "Icons", picks: Array.from({ length: 13 }, (_, i) => pick(`9:${i}`, i === 4 ? "Arrow" : `Icon ${i}`, "component")) }] };
    show(fakeApi({ look: async () => many }), null, { link: LINK });
    fireEvent.change(await screen.findByLabelText("Search this file"), { target: { value: "arrow" } });
    expect([...document.querySelectorAll(".figma-page .figma-row")].map((r) => r.textContent)).toEqual(["Arrow100 × 40"]);
    expect(button("Bring in")).toHaveProperty("disabled", true);
  });

  it("a link Figma refuses, a start the server refuses and a failed import each say so in a status row", async () => {
    const api = fakeApi({ look: async () => { throw new Error("That is a prototype link. Open the design file in Figma and copy its link instead."); } });
    show(api, null, { link: "https://www.figma.com/proto/AbCdEfGhIjKl/Kit" });
    expect((await screen.findByRole("alert")).textContent).toContain("That is a prototype link.");
    cleanup();

    const busy = fakeApi();
    busy.start.mockRejectedValueOnce(new Error("An import into this board is already running."));
    show(busy, null, { link: LINK });
    await screen.findByText("Kit");
    fireEvent.submit(document.getElementById("figma-pick")!);
    expect((await screen.findByRole("alert")).textContent).toBe("An import into this board is already running.");
    cleanup();

    show(fakeApi(), job({ state: "failed", step: "Failed", error: "Figma refused the token: it has expired. Make a new one." }), { link: LINK });
    expect((await screen.findByRole("alert")).textContent).toBe("Figma refused the token: it has expired. Make a new one.");
    cleanup();

    show(fakeApi(), job({ state: "cancelled", step: "Cancelled" }), { link: LINK });
    expect((await screen.findByRole("alert")).textContent).toBe("The import was cancelled before anything was written.");
  });

  it("Escape closes the sheet", async () => {
    const s = show(fakeApi(), null);
    await screen.findByLabelText("Link to a Figma file, a page or a frame");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(s.close).toHaveBeenCalled();
  });

  it("Disconnect asks once in the foot, then forgets the token and goes back to Connect", async () => {
    const api = fakeApi();
    show(api);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(screen.getByText("Disconnect Figma? Realm forgets the token on this Mac.")).toBeTruthy();
    fireEvent.click(button("Keep"));
    expect(api.disconnect).not.toHaveBeenCalled();
    fireEvent.click(button("Disconnect"));
    fireEvent.click(button("Disconnect"));
    await screen.findByLabelText("Token");
    expect(api.disconnect).toHaveBeenCalledTimes(1);
  });
});

describe("Working", () => {
  it("says the job's step and count, draws a bar only where there is a total, and cancels", async () => {
    const api = fakeApi();
    const s = show(api, job({ step: "Reading 2 components and 1 frame" }));
    expect((await screen.findByText("Reading 2 components and 1 frame")).getAttribute("role")).toBe("status");
    expect(screen.queryByRole("progressbar")).toBeNull();

    s.setJob(job({ step: "Drawing pictures", done: 3, total: 12 }));
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("3");
    expect(screen.getByText("3 of 12")).toBeTruthy();

    s.setJob(job({ state: "waiting", step: "Figma asked Realm to wait. Going on at 14:05.", waitUntil: 1 }));
    expect(screen.getByText("Figma asked Realm to wait. Going on at 14:05.")).toBeTruthy();

    fireEvent.click(button("Cancel import"));
    expect(api.cancel).toHaveBeenCalledWith("j1");
    // Closed while it runs, the sheet only closes: the job is the server's.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(s.close).toHaveBeenCalled();
    expect(s.done).not.toHaveBeenCalled();
  });
});

describe("Done", () => {
  it("says what landed and nothing more when there is nothing to know", async () => {
    const s = show(fakeApi(), done([report({ name: "Chip", node: "2:1" }), report({ name: "Home", node: "3:1", kind: "screen", outcome: "added" })]));
    expect((await screen.findByText("1 component and 1 screen are on your board.")).closest("[role=status]")).toBeTruthy();
    expect(document.querySelector(".figma-group")).toBeNull();
    fireEvent.click(button("Done"));
    expect(s.done).toHaveBeenCalledWith(expect.objectContaining({ job: "j1" }));
  });

  it("lists, grouped, what came in as a picture, missing fonts, kept edits, what Figma lost and what could not stay linked", async () => {
    const s = show(fakeApi(), done([
      report({ name: "Chip", node: "2:1", outcome: "kept" }),
      report({ name: "Badge", node: "4:1", islands: [{ node: "4:2", name: "Glow", reason: "a blend mode CSS cannot draw" }], fontsMissing: ["SF Pro Rounded"] }),
      report({ name: "Toast", node: "5:1", outcome: "gone" }),
      report({ name: "Card", node: "6:1", unlinked: [{ node: "6:2", name: "Avatar", reason: "its component is in another file" }] }),
    ], ["tokens.json was edited here since the last import, so Realm kept it as it is."]));
    await screen.findByText("2 new components, 1 kept because you changed it here.");
    expect([...document.querySelectorAll(".figma-group h4")].map((h) => h.textContent)).toEqual([
      "Came in as a picture", "Fonts this Mac does not have", "Kept as you changed it", "Gone from Figma and kept", "Could not stay linked", "Also",
    ]);
    expect(screen.getByText("Badge, Glow")).toBeTruthy();
    expect(screen.getByText("a blend mode CSS cannot draw")).toBeTruthy();
    expect(screen.getByText("SF Pro Rounded")).toBeTruthy();
    // One action, on the kept one only.
    expect(screen.getAllByRole("button", { name: "Take Figma’s" })).toHaveLength(1);
    fireEvent.click(button("Take Figma’s"));
    expect(s.take).toHaveBeenCalledWith("2:1");
  });

  it("says why when Take Figma’s could not start, and clears it on the next press", async () => {
    const s = show(fakeApi(), done([report({ name: "Chip", node: "2:1", outcome: "kept" })]));
    await screen.findByText("1 kept because you changed it here.");
    s.take.mockRejectedValueOnce(new Error("An import is already running on this board."));
    fireEvent.click(button("Take Figma’s"));
    expect((await screen.findByText("An import is already running on this board.")).closest("[role=alert]")).toBeTruthy();
    fireEvent.click(button("Take Figma’s"));
    expect(screen.queryByText("An import is already running on this board.")).toBeNull();
  });

  it("closed with Escape is the same as Done, and a Done already shown is not shown again", async () => {
    const s = show(fakeApi(), done([report({ name: "Chip", node: "2:1" })]));
    await screen.findByText(/on your board/);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(s.done).toHaveBeenCalled();
    cleanup();
    show(fakeApi(), done([report({ name: "Chip", node: "2:1" })]), {}, "j1");
    await screen.findByLabelText("Link to a Figma file, a page or a frame");
  });
});

describe("Get the latest", () => {
  const latestSheet = (latest: Latest | null, o: { connected?: boolean } = {}, the: FigmaJob | null = null) => {
    const api = fakeApi(o);
    const calls = { close: vi.fn(), connected: vi.fn() };
    const view = (l: Latest | null, j: FigmaJob | null) => (
      <FigmaSheet api={api} job={j} seen={null} draft={{ link: "", look: null, ticked: new Set(), keep: "board" }} onDraft={() => {}} latest={l}
        onConnected={calls.connected} onClose={calls.close} onDone={() => {}} onTakeFigmas={async () => {}} />
    );
    const utils = render(view(latest, the));
    return { api, ...calls, set: (l: Latest | null, j: FigmaJob | null = the) => utils.rerender(view(l, j)) };
  };

  it("says Figma is being asked, then goes to Working when the job starts", async () => {
    const s = latestSheet({ state: "asking" });
    expect(await screen.findByText("Asking Figma what changed")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Get the latest from Figma" })).toBeTruthy();
    s.set(null, job({ step: "Reading 2 components and 1 frame" }));
    expect(await screen.findByText("Reading 2 components and 1 frame")).toBeTruthy();
  });

  it("with the file as it was, says since when, and Done closes it", async () => {
    const s = latestSheet({ state: "same", since: "2026-12-30T17:12:00Z" });
    expect((await screen.findByText(figmaSinceLine("2026-12-30T17:12:00Z"))).closest("[role=status]")).toBeTruthy();
    fireEvent.click(button("Done"));
    expect(s.close).toHaveBeenCalled();
  });

  it("says a refusal in a status row", async () => {
    latestSheet({ state: "refused", why: "That library did not come from Figma." });
    expect((await screen.findByText("That library did not come from Figma.")).closest("[role=alert]")).toBeTruthy();
  });

  it("signed out, shows Connect, and goes on once Figma is connected", async () => {
    const s = latestSheet({ state: "connect" }, { connected: false });
    fireEvent.change(await screen.findByPlaceholderText("figd_…"), { target: { value: "figd_good" } });
    fireEvent.click(button("Connect"));
    await waitFor(() => expect(s.connected).toHaveBeenCalledTimes(1));
  });
});

describe("off a Mac", () => {
  afterEach(() => { delete (window as { realm?: unknown }).realm; });
  it("calls it this computer everywhere", async () => {
    (window as { realm?: unknown }).realm = { platform: "linux" };
    show(fakeApi({ connected: false }));
    await screen.findByText("Realm reads your file with a token you make in Figma. It stays on this computer, in a file only you can read.");
    cleanup();
    show(fakeApi(), null, { link: LINK, look: LOOK });
    await screen.findByLabelText("Every board on this computer");
    fireEvent.click(button("Disconnect"));
    expect(screen.getByText("Disconnect Figma? Realm forgets the token on this computer.")).toBeTruthy();
    cleanup();
    show(fakeApi(), done([report({ name: "Badge", node: "4:1", fontsMissing: ["SF Pro Rounded"] })]));
    expect(await screen.findByText("Fonts this computer does not have")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\bMac\b/);
  });
});

describe("the sheet's size", () => {
  it("is one box for all four steps", async () => {
    const s = show(fakeApi(), null);
    await screen.findByLabelText("Link to a Figma file, a page or a frame");
    const box = document.querySelector(".figma-sheet")!;
    s.setJob(job());
    await act(async () => {});
    expect(document.querySelector(".figma-sheet")).toBe(box);
    expect(box.getAttribute("data-view")).toBe("working");
  });
});
