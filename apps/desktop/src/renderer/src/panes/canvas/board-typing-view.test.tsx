import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BoardSchema, type BoardApplyResult, type BoardOp, type BoardState, type BrowserInspection } from "@realm/contracts";

/* The server in miniature: a note and a screen, their files' text and hash, and what `canvas.apply` answers. */
const cards = [
  { id: "a00001", kind: "note", file: "cards/plan.md", title: "Plan", x: 0, y: 40, w: 300, h: 176 },
  { id: "e00001", kind: "screen", file: "cards/home.html", title: "Home", x: 400, y: 40, w: 160, h: 300 },
];
let files: Record<string, { text: string; hash: string }>;
const applied: BoardOp[] = [];
let answer: (op: BoardOp) => Partial<BoardApplyResult> | null = () => null;
let changed: ((e: { spaceId: string; board: string; rev: number; cards: string[]; broken: null }) => void) | null = null;
let saves = 0;
const seen = new Map<string, string>([["# Plan\n\nShip it.\n", "h0"]]);
/** While set, a `card.body` waits for it: a save still on its way. */
let held: Promise<void> | null = null;

vi.mock("../../rpc/client", () => ({
  rpc: () => ({
    on: (event: string, fn: typeof changed) => { if (event === "canvas.changed") changed = fn; return () => {}; },
    call: async (method: string, params: any) => {
      if (method === "canvas.read") return state(params.bodies);
      if (method === "canvas.select") return { ok: true };
      if (method === "canvas.cardPage") return { url: `http://k${params.card.replace(/\W/g, "")}.agent-view.localhost:1/`, origin: "" };
      if (method === "canvas.cardPicture") throw new Error("no window");
      if (method === "apps.release") return { ok: true };
      if (method === "canvas.apply") {
        applied.push(params.op);
        if (held && params.op.op === "card.body") await held;
        const given = answer(params.op);
        if (given) return { rev: 2, cards: [params.op.id], inverse: null, conflict: null, ...given };
        return write(params.op);
      }
      throw new Error(`unexpected ${method}`);
    },
  }),
}));

/** A `card.body` written through the base-hash guard, as the service does. */
function write(op: BoardOp): BoardApplyResult {
  if (op.op !== "card.body") return { rev: 2, cards: [], inverse: null, conflict: null };
  const id = op.id, now = files[id]!;
  if (op.baseHash !== now.hash) return { rev: 2, cards: [], inverse: null, conflict: { id, currentText: now.text, currentHash: now.hash } };
  // A hash names the text, as the service's does: writing a text back gives back its hash.
  const hash = Object.values(files).find((f) => f.text === op.text)?.hash ?? seen.get(op.text) ?? `h${++saves}`;
  seen.set(op.text, hash);
  files[id] = { text: op.text, hash };
  return { rev: 2, cards: [id], inverse: { op: "card.body", id, text: now.text, baseHash: hash }, conflict: null, hash };
}

/** The agent writes a card's file, and the board hears it. */
const agentWrites = (id: string, text: string, hash: string) => act(async () => {
  files[id] = { text, hash };
  changed?.({ spaceId: "s1", board: "boards/b.board", rev: 3, cards: [id], broken: null });
  await new Promise((r) => setTimeout(r, 0));
});

import { BoardView } from "./BoardView";
import { NOTE_PAUSE_MS } from "./board-typing";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";

function state(bodies: string[]): BoardState {
  return {
    board: "boards/b.board", rev: 1, comments: { threads: [], removed: [] }, tokens: null, broken: null, notices: [], selection: [],
    doc: BoardSchema.parse({ format: "realm-board/1", cards }),
    bodies: bodies.map((id) => ({ id, ...files[id]! })),
  };
}

let sized: { mockRestore: () => void }[] = [];
let boards = 0;
beforeEach(() => {
  files = { a00001: { text: "# Plan\n\nShip it.\n", hash: "h0" }, e00001: { text: "<h1>Home</h1>", hash: "s0" } };
  applied.length = 0;
  saves = 0;
  held = null;
  seen.clear();
  seen.set("# Plan\n\nShip it.\n", "h0");
  answer = () => null;
  sized = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000),
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(800),
  ];
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => true;
});
afterEach(() => { for (const s of sized) s.mockRestore(); });

const ground = () => document.querySelector<HTMLElement>(".board-ground")!;
const noteCard = () => document.querySelector<HTMLElement>('[data-card="a00001"]')!;
const field = () => document.querySelector<HTMLTextAreaElement>(".board-note-edit");
const bar = () => document.querySelector<HTMLElement>(".board-changed");
const bodies = () => applied.filter((op): op is Extract<BoardOp, { op: "card.body" }> => op.op === "card.body");
const edits = () => applied.filter((op): op is Extract<BoardOp, { op: "card.edit" }> => op.op === "card.edit");
const pause = () => new Promise((r) => setTimeout(r, NOTE_PAUSE_MS + 100));

async function open() {
  render(
    <StoreContext.Provider value={createAppStore(fakeApi())}>
      <BoardView spaceId="s1" documentsId="docs1" board={`/space/boards/t${++boards}.board`} path="boards/b.board" />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(noteCard().querySelector(".md")).not.toBeNull());
}

/** A double-click on the note, as the ground hears it: the press names the card, then the double-click. */
async function typeIntoNote() {
  doubleClickNote();
  await waitFor(() => expect(field()).not.toBeNull());
}
function doubleClickNote() {
  const face = noteCard().querySelector<HTMLElement>(".board-note")!;
  // The pointer is held by the ground, so the double-click lands there, after a press on the card.
  for (const [type, at] of [["pointerdown", face], ["pointerup", ground()]] as const) {
    fireEvent(at, new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 60 }));
  }
  fireEvent.doubleClick(ground());
}

const type = (text: string) => fireEvent.change(field()!, { target: { value: text } });

describe("typing in a note", () => {
  it("opens the note's Markdown in its own card, with the keyboard in it", async () => {
    await open();
    await typeIntoNote();
    expect(field()!.value).toBe("# Plan\n\nShip it.\n");
    expect(document.activeElement).toBe(field());
    expect(noteCard().style.width).toBe("300px");
    expect(noteCard().style.height).toBe("176px");
    expect(noteCard().querySelector(".md")).toBeNull();
  });

  it("saves as it is typed, a pause after the last key, each save naming the hash the last one answered", async () => {
    await open();
    await typeIntoNote();
    type("# Plan\n\nShip it today.\n");
    type("# Plan\n\nShip it today!\n");
    expect(bodies()).toHaveLength(0);
    await pause();
    expect(bodies()).toEqual([{ op: "card.body", id: "a00001", text: "# Plan\n\nShip it today!\n", baseHash: "h0" }]);
    type("# Plan\n\nShip it now!\n");
    await pause();
    expect(bodies()[1]).toEqual({ op: "card.body", id: "a00001", text: "# Plan\n\nShip it now!\n", baseHash: "h1" });
    expect(files.a00001!.text).toBe("# Plan\n\nShip it now!\n");
  });

  it("Escape saves at once and leaves, and one ⌘Z takes back the whole visit", async () => {
    await open();
    await typeIntoNote();
    type("# Plan\n\nA\n");
    await pause();
    type("# Plan\n\nAB\n");
    fireEvent.keyDown(field()!, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(field()).toBeNull());
    expect(files.a00001!.text).toBe("# Plan\n\nAB\n");
    expect(document.activeElement).toBe(ground());
    expect(noteCard().querySelector(".md")!.textContent).toContain("AB");
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(bodies()).toHaveLength(3));
    expect(bodies()[2]).toEqual({ op: "card.body", id: "a00001", text: "# Plan\n\nShip it.\n", baseHash: "h2" });
    expect(files.a00001!.text).toBe("# Plan\n\nShip it.\n");
  });

  it("a press outside saves and leaves too", async () => {
    await open();
    await typeIntoNote();
    type("# Plan\n\nOutside\n");
    fireEvent.blur(field()!);
    await waitFor(() => expect(field()).toBeNull());
    expect(files.a00001!.text).toBe("# Plan\n\nOutside\n");
  });

  it("a double-click while the note is still saving opens it again, with what was typed", async () => {
    await open();
    await typeIntoNote();
    let release = () => {};
    held = new Promise((r) => { release = r; });
    type("# Plan\n\nStill saving\n");
    fireEvent.keyDown(field()!, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(field()).toBeNull());
    doubleClickNote();
    held = null;
    release();
    await waitFor(() => expect(field()).not.toBeNull());
    expect(field()!.value).toBe("# Plan\n\nStill saving\n");
    type("# Plan\n\nStill saving, then more\n");
    await pause();
    expect(bodies().at(-1)).toEqual({ op: "card.body", id: "a00001", text: "# Plan\n\nStill saving, then more\n", baseHash: "h1" });
  });

  it("after ⌘Z, the note opens again from its file as it is now", async () => {
    await open();
    await typeIntoNote();
    type("# Plan\n\nTyped\n");
    fireEvent.keyDown(field()!, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(field()).toBeNull());
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(files.a00001!.text).toBe("# Plan\n\nShip it.\n"));
    // The service tells the board its file changed, as it does after any write.
    await agentWrites("a00001", files.a00001!.text, files.a00001!.hash);
    await waitFor(() => expect(noteCard().querySelector(".md")!.textContent).not.toContain("Typed"));
    await typeIntoNote();
    expect(field()!.value).toBe("# Plan\n\nShip it.\n");
    const undone = files.a00001!.hash;
    type("# Plan\n\nShip it again.\n");
    await pause();
    expect(bodies().at(-1)).toEqual({ op: "card.body", id: "a00001", text: "# Plan\n\nShip it again.\n", baseHash: undone });
    expect(bar()).toBeNull();
  });

  it("⌘Z right after Escape is the board's, though the pointer still rests where the field was", async () => {
    await open();
    await typeIntoNote();
    fireEvent.pointerOver(field()!);
    type("# Plan\n\nUnder a still pointer\n");
    fireEvent.keyDown(field()!, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(field()).toBeNull());
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(files.a00001!.text).toBe("# Plan\n\nShip it.\n"));
  });

  it("leaving without a change writes nothing and leaves nothing to undo", async () => {
    await open();
    await typeIntoNote();
    fireEvent.keyDown(field()!, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(field()).toBeNull());
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(bodies()).toHaveLength(0);
  });
});

describe("the agent changes a note being typed in", () => {
  async function agentChangedIt() {
    await open();
    await typeIntoNote();
    type("# Plan\n\nMine\n");
    await agentWrites("a00001", "# Plan\n\nTheirs\n", "agent1");
    await waitFor(() => expect(bar()).not.toBeNull());
  }

  it("writes nothing over it, says so on the card, and keeps the person's text in the field", async () => {
    await agentChangedIt();
    expect(bar()!.textContent).toContain("The agent changed this card");
    await pause();
    expect(bodies()).toHaveLength(0);
    expect(files.a00001!.text).toBe("# Plan\n\nTheirs\n");
    expect(field()!.value).toBe("# Plan\n\nMine\n");
    // Leaving is held until the choice is made: nothing the person typed goes quietly.
    fireEvent.keyDown(field()!, { key: "Escape", code: "Escape" });
    await new Promise((r) => setTimeout(r, 50));
    expect(field()).not.toBeNull();
  });

  it("a save that meets the agent's newer file is answered with the choice, not written", async () => {
    await open();
    await typeIntoNote();
    type("# Plan\n\nMine\n");
    files.a00001 = { text: "# Plan\n\nTheirs\n", hash: "agent1" };
    await pause();
    expect(bar()).not.toBeNull();
    expect(files.a00001!.text).toBe("# Plan\n\nTheirs\n");
  });

  it("Keep mine writes over the agent's file by its hash, and ⌘Z gives the agent's text back", async () => {
    await agentChangedIt();
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(bar()).toBeNull());
    expect(bodies()).toEqual([{ op: "card.body", id: "a00001", text: "# Plan\n\nMine\n", baseHash: "agent1" }]);
    expect(files.a00001!.text).toBe("# Plan\n\nMine\n");
    expect(document.activeElement).toBe(field());
    fireEvent.keyDown(field()!, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(field()).toBeNull());
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(files.a00001!.text).toBe("# Plan\n\nTheirs\n"));
  });

  it("the agent writing again while the choice is up: Keep mine names the newest, and one press writes", async () => {
    await agentChangedIt();
    await agentWrites("a00001", "# Plan\n\nTheirs again\n", "agent2");
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(bar()).toBeNull());
    expect(bodies()).toEqual([{ op: "card.body", id: "a00001", text: "# Plan\n\nMine\n", baseHash: "agent2" }]);
    expect(files.a00001!.text).toBe("# Plan\n\nMine\n");
  });

  it("Take theirs puts the agent's text in the field, writes nothing, and ⌘Z writes the person's back", async () => {
    await agentChangedIt();
    fireEvent.click(screen.getByRole("button", { name: "Take theirs" }));
    await waitFor(() => expect(bar()).toBeNull());
    expect(field()!.value).toBe("# Plan\n\nTheirs\n");
    expect(bodies()).toHaveLength(0);
    fireEvent.keyDown(field()!, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(field()).toBeNull());
    expect(bodies()).toHaveLength(0);
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(files.a00001!.text).toBe("# Plan\n\nMine\n"));
    expect(bodies()).toEqual([{ op: "card.body", id: "a00001", text: "# Plan\n\nMine\n", baseHash: "agent1" }]);
  });

  it("three visits in a row, as the live check makes them: ⌘Z after Keep mine, then after Take theirs", async () => {
    const z = () => fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    const esc = async () => { fireEvent.keyDown(field()!, { key: "Escape", code: "Escape" }); await waitFor(() => expect(field()).toBeNull()); };
    await open();
    await typeIntoNote();
    type("# Plan\n\nShip it.\nTyped");
    await pause();
    await esc();
    z();
    await waitFor(() => expect(files.a00001!.text).toBe("# Plan\n\nShip it.\n"));
    await agentWrites("a00001", files.a00001!.text, files.a00001!.hash);
    await typeIntoNote();
    type("# Plan\n\nShip it.\nMine.");
    await agentWrites("a00001", "# Plan\n\nTheirs\n", "agent1");
    await waitFor(() => expect(bar()).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(bar()).toBeNull());
    await esc();
    z();
    await waitFor(() => expect(files.a00001!.text).toBe("# Plan\n\nTheirs\n"));
    await agentWrites("a00001", files.a00001!.text, files.a00001!.hash);
    await typeIntoNote();
    expect(field()!.value).toBe("# Plan\n\nTheirs\n");
    type("# Plan\n\nTheirs\nAgain.");
    // The agent's write is heard only after the pause, so the save meets it first.
    files.a00001 = { text: "# Plan\n\nSecond\n", hash: "agent2" };
    await pause();
    await waitFor(() => expect(bar()).not.toBeNull());
    await agentWrites("a00001", "# Plan\n\nSecond\n", "agent2");
    fireEvent.click(screen.getByRole("button", { name: "Take theirs" }));
    await waitFor(() => expect(bar()).toBeNull());
    await esc();
    z();
    await waitFor(() => expect(files.a00001!.text).toBe("# Plan\n\nTheirs\nAgain."));
  });

  it("hearing its own save is not the agent", async () => {
    await open();
    await typeIntoNote();
    type("# Plan\n\nOurs\n");
    await pause();
    await agentWrites("a00001", files.a00001!.text, files.a00001!.hash);
    expect(bar()).toBeNull();
  });
});

/* ── A text in a screen ────────────────────────────────────────────────────────────────────────── */

const inspection: BrowserInspection = {
  parents: ["body"], source: null, leaf: true,
  styles: {
    type: { family: "system-ui", size: "15px", weight: "600", leading: "20px", tracking: "0px", align: "left" },
    colour: { ink: "rgb(0, 0, 0)", fill: "rgba(0, 0, 0, 0)" },
    spacing: { padding: "0px", margin: "0px" },
    shape: { radius: "0px", border: Array(4).fill("0px none rgb(0, 0, 0)") as BrowserInspection["styles"]["shape"]["border"], opacity: "1", shadow: "none" },
  },
};
const frame = () => document.querySelector<HTMLIFrameElement>('[data-card="e00001"] iframe');
const pick = (clicks: number) => ({ type: "realm-card:pick", clicks, selector: "body > h1", tag: "h1", rect: { x: 8, y: 8, w: 140, h: 30 }, text: "Home", inspection });
const fromPage = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent("message", { data, source: frame()!.contentWindow })); });
const ended = (text: string, kept = true) => ({ type: "realm-card:text", selector: "body > h1", was: "Home", text, kept });

/** Inside the screen, its heading picked, and a double-click on it: the board asks, then hands the page the keyboard. */
async function retyping() {
  await open();
  await waitFor(() => expect(frame()).toBeTruthy());
  fromPage(pick(1));
  fromPage(pick(2));
  fromPage(pick(1));
  await waitFor(() => expect(document.querySelector(".board-inspector")).not.toBeNull());
  ground().focus();
  const told = vi.spyOn(frame()!.contentWindow!, "postMessage");
  fromPage(pick(2));
  return told;
}

describe("typing a text in a screen", () => {
  it("asks whether the element can be typed in, then focuses the frame and tells the page to retype it", async () => {
    const told = await retyping();
    await waitFor(() => expect(told).toHaveBeenCalledWith({ type: "realm-card:retype", selector: "body > h1" }, "*"));
    expect(edits()).toEqual([{ op: "card.edit", id: "e00001", selector: "body > h1", text: { was: "Home", to: "Home", check: true } }]);
    expect(document.activeElement).toBe(frame());
  });

  it("Return or a press outside saves it through card.edit with the file's hash when the typing began, and the board takes the keyboard back", async () => {
    const told = await retyping();
    await waitFor(() => expect(told).toHaveBeenCalled());
    fromPage(ended("Welcome"));
    await waitFor(() => expect(edits()).toHaveLength(2));
    expect(edits()[1]).toEqual({ op: "card.edit", id: "e00001", selector: "body > h1", text: { was: "Home", to: "Welcome", base: "s0" } });
    expect(document.activeElement).toBe(ground());
    expect((screen.getByLabelText("Text") as HTMLInputElement).value).toBe("Welcome");
  });

  it("leaves the Ask box closed over the page's next line, until something else has been picked", async () => {
    const told = await retyping();
    expect(document.querySelector(".board-ask")).not.toBeNull();
    await waitFor(() => expect(told).toHaveBeenCalled());
    fromPage(ended("Welcome"));
    await waitFor(() => expect(edits()).toHaveLength(2));
    expect(document.querySelector(".board-inspector")).not.toBeNull();
    expect(document.querySelector(".board-ask")).toBeNull();
    fromPage({ ...pick(1), selector: "body > p", tag: "p", text: "Notes" });
    await waitFor(() => expect(document.querySelector(".board-ask")).not.toBeNull());
    fromPage(pick(1));
    await waitFor(() => expect(document.querySelector(".board-ask-target")!.getAttribute("title")).toBe("body > h1"));
  });

  it("Escape saves nothing, whatever the page says it holds", async () => {
    const told = await retyping();
    await waitFor(() => expect(told).toHaveBeenCalled());
    fromPage(ended("Welcome", false));
    await new Promise((r) => setTimeout(r, 50));
    expect(edits()).toHaveLength(1);
    expect(document.activeElement).toBe(ground());
  });

  it("an element the service refuses says why in the column, once, and the page is never told to retype", async () => {
    answer = (op) => (op.op === "card.edit" ? { refused: "This element holds more than text; ask the agent to change it.", cards: [] } : null);
    const told = await retyping();
    await waitFor(() => expect(document.querySelectorAll(".board-refused")).toHaveLength(1));
    expect(document.querySelector(".board-refused")!.textContent).toBe("This element holds more than text; ask the agent to change it.");
    expect(told).not.toHaveBeenCalledWith(expect.objectContaining({ type: "realm-card:retype" }), "*");
    expect(document.activeElement).toBe(ground());
  });

  it("a page cannot start typing while the keyboard is elsewhere", async () => {
    await open();
    await waitFor(() => expect(frame()).toBeTruthy());
    fromPage(pick(1));
    fromPage(pick(2));
    fromPage(pick(1));
    await waitFor(() => expect(document.querySelector(".board-inspector")).not.toBeNull());
    const fill = screen.getByLabelText("Fill");
    fill.focus();
    const told = vi.spyOn(frame()!.contentWindow!, "postMessage");
    fromPage(pick(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(told).not.toHaveBeenCalledWith(expect.objectContaining({ type: "realm-card:retype" }), "*");
    expect(edits()).toHaveLength(0);
    expect(document.activeElement).toBe(fill);
  });

  it("a text the page says was typed without being asked is not saved", async () => {
    await open();
    await waitFor(() => expect(frame()).toBeTruthy());
    fromPage(ended("Forged"));
    await new Promise((r) => setTimeout(r, 50));
    expect(edits()).toHaveLength(0);
  });

  it("holds the page's address while typing, so the agent's change does not load it under the person", async () => {
    const told = await retyping();
    await waitFor(() => expect(told).toHaveBeenCalled());
    const src = frame()!.getAttribute("src");
    await agentWrites("e00001", "<h1>Hello</h1><p>new</p>", "s9");
    expect(frame()!.getAttribute("src")).toBe(src);
  });

  it("the agent's change to the same text is the choice, and Keep mine names their text and newer hash", async () => {
    answer = (op) => op.op === "card.edit" && op.text?.base
      ? (op.text.base === "s0" ? { cards: [], conflict: { id: "e00001", currentText: "<h1>Hi</h1>", currentHash: "s9", theirs: "Hi" } } : { hash: "s10", inverse: { op: "card.edit", id: "e00001", selector: "body > h1", undo: { part: "inner", was: "Welcome", put: "Hi" } } })
      : null;
    const told = await retyping();
    await waitFor(() => expect(told).toHaveBeenCalled());
    fromPage(ended("Welcome"));
    await waitFor(() => expect(bar()).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    await waitFor(() => expect(bar()).toBeNull());
    expect(edits().at(-1)).toEqual({ op: "card.edit", id: "e00001", selector: "body > h1", text: { was: "Hi", to: "Welcome", base: "s9" } });
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(edits().at(-1)).toEqual({ op: "card.edit", id: "e00001", selector: "body > h1", undo: { part: "inner", was: "Welcome", put: "Hi" } }));
  });

  it("Take theirs writes nothing, and ⌘Z writes the person's text back over theirs", async () => {
    answer = (op) => op.op === "card.edit" && op.text?.base === "s0" && op.text.to !== op.text.was
      ? { cards: [], conflict: { id: "e00001", currentText: "<h1>Hi</h1>", currentHash: "s9", theirs: "Hi" } }
      : op.op === "card.edit" ? {} : null;
    const told = await retyping();
    await waitFor(() => expect(told).toHaveBeenCalled());
    fromPage(ended("Welcome"));
    await waitFor(() => expect(bar()).not.toBeNull());
    const sent = edits().length;
    fireEvent.click(screen.getByRole("button", { name: "Take theirs" }));
    await waitFor(() => expect(bar()).toBeNull());
    expect(edits()).toHaveLength(sent);
    fireEvent.keyDown(ground(), { key: "z", code: "KeyZ", metaKey: true });
    await waitFor(() => expect(edits().at(-1)).toEqual({ op: "card.edit", id: "e00001", selector: "body > h1", text: { was: "Hi", to: "Welcome", base: "s9" } }));
  });
});
