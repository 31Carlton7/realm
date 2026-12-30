import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BoardSchema, type BoardOp, type BoardState, type FigmaJob } from "@realm/contracts";

/* The server in miniature: an empty board, a connected Figma, and the progress events a test sends. */
let cards: { id: string; kind: string; file?: string; title: string; x: number; y: number; w: number; h: number }[] = [];
const applied: BoardOp[] = [];
const called: { method: string; params: any }[] = [];
let latestJob: FigmaJob | null = null;
const listeners = new Set<(j: FigmaJob) => void>();

vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: (event: string, fn: (j: FigmaJob) => void) => {
      if (event !== "canvas.figma.progress") return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    call: async (method: string, params: any) => {
      called.push({ method, params });
      if (method === "canvas.read") return state();
      if (method === "canvas.select") return { ok: true };
      if (method === "canvas.libraries") return { notices: [], libraries: [] };
      if (method === "canvas.figmaJob") return latestJob;
      if (method === "canvas.figmaStatus") return { connected: true, handle: "ada" };
      if (method === "canvas.figmaLook") {
        return { file: { key: "AbCdEfGhIjKl", name: "Kit", version: null, lastModified: null }, linked: { id: "3:1", name: "Home", kind: "frame", width: 390, height: 844 },
          pages: [{ id: "0:1", name: "Screens", picks: [{ id: "3:1", name: "Home", kind: "frame", width: 390, height: 844 }] }] };
      }
      if (method === "canvas.figmaImport") return { job: "j1" };
      if (method === "canvas.apply") {
        applied.push(params.op);
        if (params.op.op === "card.remove") cards = cards.filter((c) => !params.op.ids.includes(c.id));
        return { rev: 3, cards: [], inverse: null, conflict: null };
      }
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

import { BoardView } from "./BoardView";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

const BOARD = "/space/boards/f.board";
const LINK = "https://www.figma.com/design/AbCdEfGhIjKl/Kit?node-id=3-1";

function state(): BoardState {
  return {
    board: "boards/f.board", rev: 1, comments: { threads: [], removed: [] }, tokens: null, broken: null, notices: [], selection: [],
    doc: BoardSchema.parse({ format: "realm-board/1", cards }), bodies: [],
  };
}
const job = (j: Partial<FigmaJob>): FigmaJob => ({
  job: "j1", spaceId: "s1", board: BOARD, state: "running", step: "Reading the file", done: 0, total: 0, waitUntil: null, result: null, error: null, ...j,
});
const progress = (j: FigmaJob) => act(() => { for (const fn of listeners) fn(j); });
const ground = () => document.querySelector<HTMLElement>(".board-ground")!;
const row = () => document.querySelector<HTMLButtonElement>(".board-figma-row")!;

let restore: { mockRestore: () => void }[] = [];
beforeEach(() => {
  cards = [];
  applied.length = 0;
  called.length = 0;
  latestJob = null;
  listeners.clear();
  restore = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800),
  ];
});
afterEach(() => { for (const s of restore) s.mockRestore(); });

async function open(library = true) {
  render(
    <StoreContext.Provider value={createAppStore(fakeApi())}>
      <BoardView spaceId="s1" documentsId="docs1" board={BOARD} path="boards/f.board" />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(ground()).toBeTruthy());
  await waitFor(() => expect(called.some((c) => c.method === "canvas.figmaJob")).toBe(true));
  if (library) {
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    await waitFor(() => expect(row()).toBeTruthy());
  }
}

describe("bringing a Figma file onto a board", () => {
  it("the Library's row opens the sheet; closed while the job runs, the row shows it and opens it again", async () => {
    await open();
    expect(row().textContent).toBe("Bring in from Figma");
    fireEvent.click(row());
    const dialog = await screen.findByRole("dialog", { name: "Bring in from Figma" });

    progress(job({ step: "Drawing pictures", done: 2, total: 5 }));
    expect(await within(dialog).findByText("2 of 5")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(row().textContent).toBe("Bringing in from Figma2 of 5");

    progress(job({ state: "waiting", step: "Figma asked Realm to wait. Going on at 14:05." }));
    expect(row().textContent).toBe("Bringing in from FigmaWaiting on Figma");
    fireEvent.click(row());
    expect(await screen.findByText("Figma asked Realm to wait. Going on at 14:05.")).toBeTruthy();
  });

  it("a board opened while an import runs finds it", async () => {
    latestJob = job({ step: "Reading 3 components and 1 frame" });
    await open();
    await waitFor(() => expect(row().getAttribute("aria-label")).toBe("Bringing in from Figma: Reading 3 components and 1 frame"));
  });

  it("a link pasted onto the board opens the sheet with the link in it, and a paste of anything else does nothing", async () => {
    await open(false);
    ground().focus();
    fireEvent.paste(ground(), { clipboardData: { getData: () => "just words" } });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.paste(ground(), { clipboardData: { getData: () => LINK } });
    const field = await screen.findByLabelText("Link to a Figma file, a page or a frame") as HTMLInputElement;
    expect(field.value).toBe(LINK);
    await waitFor(() => expect(called.find((c) => c.method === "canvas.figmaLook")?.params).toEqual({ link: LINK }));
    expect(await screen.findByRole("button", { name: "Bring in 1 screen" })).toBeTruthy();
  });

  it("Done selects the new screens, and one ⌘Z takes them back off", async () => {
    await open(false);
    ground().focus();
    fireEvent.paste(ground(), { clipboardData: { getData: () => LINK } });
    fireEvent.click(await screen.findByRole("button", { name: "Bring in 1 screen" }));
    await waitFor(() => expect(called.find((c) => c.method === "canvas.figmaImport")?.params).toEqual({ spaceId: "s1", board: BOARD, link: LINK, nodes: ["3:1"], keep: "board" }));

    progress(job({}));
    cards = [{ id: "c00001", kind: "screen", file: "cards/c00001.html", title: "Home", x: 0, y: 0, w: 390, h: 844 }];
    const undo: BoardOp = { op: "card.remove", ids: ["c00001"] };
    progress(job({ state: "done", step: "Done", result: {
      library: { id: "kit", name: "Kit", keep: "board" }, cards: ["c00001"], undo: [undo], notices: [], calls: 3,
      reports: [{ kind: "screen", name: "Home", node: "3:1", outcome: "added", islands: [], fontsUsed: [], fontsMissing: [], drawnOut: [], unlinked: [], leftOut: [] }],
    } }));
    expect(await screen.findByText("1 screen is on your board.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(document.querySelector('[data-sel="c00001"]')).toBeTruthy());

    ground().focus();
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(applied).toEqual([undo]));
  });
});
