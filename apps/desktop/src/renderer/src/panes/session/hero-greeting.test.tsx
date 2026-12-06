import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { sessionEvent, type Environment, type SessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { heroGreeting } from "./greeting";
import { SessionPane } from "./SessionPane";

/** A session id whose greeting addresses the person by name — the fake host's user is "Carlton" — so
 *  the nod, which answers only to the person's name now, has something to answer to. */
const namedSeed = (): string => {
  for (let i = 0; ; i++) {
    const id = `se${i}`;
    if (heroGreeting({ spaceName: "Versed", userName: "Carlton", seed: id }).some((p) => p.em && !p.place)) return id;
  }
};
const env = (id: string, kind: Environment["kind"], path: string): Environment =>
  ({ id, spaceId: "s1", path, branch: null, kind, portBlockStart: null, createdAt: 0, updatedAt: 0 });

/**
 * The greeting nods when its emphasised word is clicked. `greeting.test.ts` proves which sentence a
 * session gets; this proves the one unadvertised thing the line does, and — the part that actually
 * matters for something nobody is told about — that it stays out of the way: it answers only to the
 * emphasised word, it leaves no mark behind once it has run, and it is reachable by nothing else.
 *
 * What the animation LOOKS like is not assertable here (jsdom has no animation clock); §6's shared
 * `prefers-reduced-motion` kill is what takes the motion away, and styles.test.ts pins both.
 */
async function mountHero(o: { id?: string; cwd?: string; environmentId?: string; environments?: Environment[] } = {}) {
  const id = o.id ?? namedSeed();
  const it0 = item("i9", "s1", { kind: "session", refId: id, title: "s" });
  const api = fakeApi({
    sessions: [session(id, "s1", { status: "idle", agentKind: "fake", ...(o.cwd ? { cwd: o.cwd } : {}), ...(o.environmentId ? { environmentId: o.environmentId } : {}) })],
    items: { s1: [it0] },
    environments: o.environments ? { s1: o.environments } : {},
  });
  const store = createAppStore(api);
  await store.getState().boot();
  // No events anywhere: an empty transcript is what puts the prompter in its hero state, which is
  // the only state the greeting exists in.
  store.setState({ sessionStatus: { [id]: "idle" } });
  render(<StoreContext.Provider value={store}><SessionPane item={it0} visible /></StoreContext.Provider>);
  const line = screen.getByText((_, el) => el?.className === "hero-greeting") as HTMLElement;
  return Object.assign(line, { store });
}

describe("the greeting's place is a link to the space's page", () => {
  /* Codex names the project in its empty state and links it; Realm's line named the space and nodded
     when it was clicked. THE MUTANTS: leave it an <em> (a word that looks like a name and goes
     nowhere), or name the space when the session is working somewhere else entirely. */
  it("is a real button — keyboard-reachable — that opens the space's page", async () => {
    const line = await mountHero({ id: "se1" });
    const link = line.querySelector<HTMLButtonElement>(".hero-greeting-place")!;
    expect(link.tagName).toBe("BUTTON");
    expect(link).toHaveAttribute("type", "button");
    expect(link.tabIndex).toBe(0);
    expect(link).toHaveTextContent("Versed");
    expect(link).toHaveAccessibleName("Versed");
    expect(link).toHaveAttribute("title", "Open Versed");
    fireEvent.click(link);
    expect(line.store.getState().pageOverlay).toEqual({ kind: "space-page", refId: "s1", spaceId: "s1" });
    // A link is not the nod: clicking where the line goes leaves the flourish alone.
    expect(line).not.toHaveAttribute("data-nod");
  });

  it("names the checkout instead when the session is not in the space's own folder, and still leads to the space", async () => {
    const line = await mountHero({ id: "se1", cwd: "/Users/me/code/stora-platform", environmentId: "e-co",
      environments: [env("e-primary", "primary", "/tmp"), env("e-co", "checkout", "/Users/me/code/stora-platform")] });
    const link = await waitFor(() => {
      const el = line.querySelector<HTMLButtonElement>(".hero-greeting-place")!;
      if (el.textContent !== "stora-platform") throw new Error(`still ${el.textContent}`);
      return el;
    });
    expect(link).toHaveAttribute("title", "Open Versed");
    fireEvent.click(link);
    expect(line.store.getState().pageOverlay).toEqual({ kind: "space-page", refId: "s1", spaceId: "s1" });
  });

  it("once the environments have loaded, their kind decides — the space's own folder is the space, whatever its path says", async () => {
    // The space's row says /tmp; its primary checkout is somewhere else on disk. The kind is the
    // authority: a path compared by string is only the stand-in for before it has arrived.
    const line = await mountHero({ id: "se1", cwd: "/Volumes/Work/versed", environmentId: "e-primary",
      environments: [env("e-primary", "primary", "/Volumes/Work/versed")] });
    await waitFor(() => expect(line.store.getState().environments["e-primary"]).toBeDefined());
    expect(line.querySelector(".hero-greeting-place")).toHaveTextContent("Versed");
  });

  it("before the environments have loaded, the paths decide — a worktree is named by its own folder", async () => {
    const line = await mountHero({ id: "se1", cwd: "/tmp/worktrees/fix-the-mapper/" });
    expect(line.querySelector(".hero-greeting-place")).toHaveTextContent("fix-the-mapper");
  });
});

describe("the hero greeting nods back", () => {
  it("marks the line when the emphasised word is clicked, and clears the mark when the nod ends", async () => {
    const line = await mountHero();
    const em = line.querySelector("em")!;
    expect(em).toBeInTheDocument(); // the person's name — the space's is a link now
    expect(line).not.toHaveAttribute("data-nod");
    fireEvent.click(em);
    expect(line).toHaveAttribute("data-nod");
    // Nothing survives the flourish: no state, no timer, and nothing for a later assertion to trip on.
    fireEvent.animationEnd(line);
    expect(line).not.toHaveAttribute("data-nod");
  });

  it("ignores a click on the rest of the line — the plain words are not a control", async () => {
    const line = await mountHero();
    fireEvent.click(line);
    expect(line).not.toHaveAttribute("data-nod");
  });

  it("re-arms, so the second click nods as well as the first", async () => {
    // The mark has to come OFF before it goes back on: re-adding an attribute the element already
    // carries changes nothing, and the animation would play once and never again.
    const line = await mountHero();
    const em = line.querySelector("em")!;
    fireEvent.click(em);
    fireEvent.animationEnd(line);
    fireEvent.click(em);
    expect(line).toHaveAttribute("data-nod");
  });
});

describe("the greeting is one run of text", () => {
  it("puts the whole sentence in a single child, so flex does not eat the space before the name", async () => {
    // The box is a flex container. Rendering each run as its own child makes each one an anonymous
    // flex item, and an item's leading and trailing spaces collapse away — "…working on inRealm?".
    const line = await mountHero();
    expect(line.childNodes).toHaveLength(1);
    const span = line.firstChild as HTMLElement;
    expect(span.tagName).toBe("SPAN");
    expect(span.querySelector("em, .hero-greeting-place")).toBeInTheDocument();
    expect(span.textContent).toMatch(/ \S+\?$|\. *$/);
  });
});

describe("the greeting steps aside for a picker that opens over it", () => {
  /* The `/` list climbs out of the card and over the line, which sits 20px above it, so the line's
     last row was cut by the list's top edge. jsdom has no layout to measure the overlap, so this
     holds the mark the stylesheet hides the line on (styles.test.ts holds the rule), placing the
     card where the popover's own placement puts the list above it or, with no room, below it.
     THE mutants: drop the mark, leave it on after the list has gone, or hide the line when the
     list went below the card and was in nobody's way. */
  const type = (box: HTMLElement, text: string) =>
    fireEvent.change(box, { target: { value: text, selectionStart: text.length, selectionEnd: text.length } });
  const anchorAt = (y: number) =>
    vi.spyOn(HTMLTextAreaElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(200, y, 600, 40));
  afterEach(() => vi.restoreAllMocks());

  it("marks the line while the / list is up above the card, and clears the mark when it closes", async () => {
    anchorAt(600);
    const line = await mountHero({ id: "se1" });
    const box = screen.getByRole("textbox", { name: /message/i });
    expect(line).not.toHaveAttribute("data-yield");
    type(box, "/");
    expect(document.querySelector(".slash-picker")).not.toBeNull();
    expect(line).toHaveAttribute("data-yield");
    type(box, "");
    expect(document.querySelector(".slash-picker")).toBeNull();
    expect(line).not.toHaveAttribute("data-yield");
  });

  it("leaves the line alone when the list has no room above and opens below the card", async () => {
    anchorAt(0);
    const line = await mountHero({ id: "se1" });
    type(screen.getByRole("textbox", { name: /message/i }), "/");
    expect(document.querySelector(".slash-picker")).not.toBeNull();
    expect(line).not.toHaveAttribute("data-yield");
  });

  /* The model picker opens upward from its chip in the card's control row, so on a new session it
     covered the line's rows with the line drawn on top of them. */
  const chipAt = (y: number) => {
    const rect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.matches('button[aria-label="Model"]') ? new DOMRect(700, y, 120, 28) : rect.call(this);
    });
  };

  it("marks the line while the model picker is up above the chip, and clears it once the picker has gone", async () => {
    chipAt(600);
    const line = await mountHero({ id: "se1" });
    const chip = screen.getByRole("button", { name: "Model" });
    fireEvent.click(chip);
    expect(document.querySelector(".model-picker")).not.toBeNull();
    expect(line).toHaveAttribute("data-yield");
    fireEvent.click(chip);
    await waitFor(() => expect(document.querySelector(".model-picker")).toBeNull());
    // The picker leaves after its exit fade, and the line is handed back by its unmount effect,
    // which React may run a beat after the node is gone.
    await waitFor(() => expect(line).not.toHaveAttribute("data-yield"));
  });

  it("leaves the line alone when the model picker has no room above and opens below the chip", async () => {
    chipAt(0);
    const line = await mountHero({ id: "se1" });
    fireEvent.click(screen.getByRole("button", { name: "Model" }));
    expect(document.querySelector(".model-picker")).not.toBeNull();
    expect(line).not.toHaveAttribute("data-yield");
  });
});

describe("a session with history opens docked, before its events arrive", () => {
  /* A transcript not read yet is empty, which is not a session with nothing in it: the row's
     `lastEventSeq` says there is a log to read, and until it lands the pane waits docked, as it will
     sit once the transcript draws. THE MUTANTS: decide from the transcript alone (the greeting shows
     while the page is held), or from the row alone (a log read back with nothing to draw never gets
     its greeting). */
  async function mountHeld(lastEventSeq: number, log: SessionEvent[] = [sessionEvent("user_message", { text: "hello there", attachments: [] })]) {
    const id = "se1";
    const it0 = item("i9", "s1", { kind: "session", refId: id, title: "s" });
    const events = lastEventSeq > 0 ? log.map((event, i) => ({ seq: lastEventSeq - log.length + 1 + i, sessionId: id, event })) : [];
    const api = fakeApi({ sessions: [session(id, "s1", { status: "idle", agentKind: "fake", lastEventSeq })], items: { s1: [it0] }, sessionEvents: { [id]: events } });
    let release = () => {};
    const tail = api.sessionTail;
    api.sessionTail = async (...a) => { await new Promise<void>((r) => { release = r; }); return tail(...a); };
    const store = createAppStore(api);
    await store.getState().boot();
    store.setState({ sessionStatus: { [id]: "idle" } });
    render(<StoreContext.Provider value={store}><SessionPane item={it0} visible /></StoreContext.Provider>);
    return { pane: document.querySelector<HTMLElement>(".session-pane")!, release: () => act(async () => { release(); }) };
  }

  it("shows no greeting or hero picture while the first page is held, and stays docked when it lands", async () => {
    const { pane, release } = await mountHeld(1);
    expect(pane).toHaveAttribute("data-composer", "docked");
    expect(pane.querySelector(".hero-greeting")).toBeNull();
    expect(pane.querySelector(".hero-backdrop:not([data-phase=chat])")).toBeNull();
    await release();
    await waitFor(() => expect(pane).toHaveTextContent("hello there"));
    expect(pane).toHaveAttribute("data-composer", "docked");
  });

  it("greets a brand-new session at once, without waiting for its read", async () => {
    const { pane } = await mountHeld(0);
    expect(pane).toHaveAttribute("data-composer", "hero");
    expect(pane.querySelector(".hero-greeting")).not.toBeNull();
  });

  it("lets the transcript decide once it is read: a log with nothing to draw still greets", async () => {
    // The handshake, the adapter's idle on boot and its ended on close: none of them draws a block.
    const { pane, release } = await mountHeld(3, [
      sessionEvent("init", { providerSessionId: "p1", model: "m", tools: [], cwd: "/w" }),
      sessionEvent("status", { status: "idle" }),
      sessionEvent("status", { status: "ended" }),
    ]);
    expect(pane).toHaveAttribute("data-composer", "docked");
    await release();
    await waitFor(() => expect(pane).toHaveAttribute("data-composer", "hero"));
    expect(pane.querySelector(".hero-greeting")).not.toBeNull();
  });
});
