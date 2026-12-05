import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Rail } from "./sidebar/Rail";
import { WhatsNewBridge, WhatsNewSheet } from "./WhatsNewSheet";
import { StoreContext, createAppStore, useApp } from "../state/store";
import { appCommands } from "../keys/commands";
import { fakeApi, type FakeData } from "../state/store.test-fakes";

const NEWS: WhatsNew = {
  version: "2.1.0",
  url: "https://realm.computer/changelog",
  notes: { version: "2.1.0", date: "2026-10-12", groups: [
    { title: "Teams", items: [[{ text: "A space can have a team." }]] },
    { title: "Sessions", items: [[{ text: "Unread sessions", strong: true }, { text: " show a bold title." }]] },
  ] },
  earlier: [
    { version: "2.0.3", date: "2026-10-06", groups: [
      { title: null, items: [[{ text: "Splits arrive." }]] },
      { title: "New", items: [[{ text: "Splits.", strong: true }, { text: " Open two sessions " }, { text: "side", code: true }, { text: " by side." }]] },
    ] },
    { version: "2.0.2", date: null, groups: [{ title: "Fixed", items: [[{ text: "A crash on quit." }]] }] },
  ],
};

let bridge: { notes: ReturnType<typeof vi.fn>; claim: ReturnType<typeof vi.fn>; seen: ReturnType<typeof vi.fn> };
function setBridge(owed: boolean, news: WhatsNew = NEWS) {
  bridge = { notes: vi.fn(async () => news), claim: vi.fn(async () => owed), seen: vi.fn(async () => {}) };
  (window as { realm?: unknown }).realm = { whatsNew: bridge };
}
beforeEach(() => setBridge(false));
afterEach(() => { cleanup(); delete (window as { realm?: unknown }).realm; });

/** The rail, the bridge that opens the sheet after an update, and the sheet when the store has it up. */
function Harness() {
  const open = useApp((s) => s.sheet?.kind === "whats-new");
  return <><Rail /><WhatsNewBridge />{open && <WhatsNewSheet />}</>;
}
async function mount(over: FakeData = {}) {
  const store = createAppStore(fakeApi(over));
  await store.getState().boot();
  render(<StoreContext.Provider value={store}><Harness /></StoreContext.Provider>);
  return store;
}
const dialog = () => screen.findByRole("dialog", { name: "What's new" });

describe("What's new", () => {
  it("sits at the foot of the rail directly above the profile button, an icon with a name and a tooltip", async () => {
    await mount();
    const foot = document.querySelector(".rail-foot")!;
    const buttons = within(foot as HTMLElement).getAllByRole("button");
    const at = buttons.findIndex((b) => b.getAttribute("aria-label") === "What's new");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(buttons[at + 1]).toHaveAttribute("aria-haspopup", "menu"); // the person: their page and Settings
    expect(buttons[at + 1]).toBe(buttons[buttons.length - 1]);
    expect(buttons[at]).toHaveAttribute("title");
    expect(buttons[at]!.textContent).toBe("");
  });

  it("reopens the notes from the button: the header picture, the version, the list and the changelog link", async () => {
    await mount();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    const sheet = await dialog();
    expect(sheet.querySelector(".wn-hero img.wn-mark")).not.toBeNull();
    expect(within(sheet).getByRole("heading", { level: 1 })).toHaveTextContent("What’s new in Realm 2.1.0");
    const current = within(sheet).getByRole("region", { name: "Realm 2.1.0" });
    expect(within(current).getByRole("heading", { level: 2 })).toHaveTextContent("Realm 2.1.0");
    expect(current.querySelector("time")).toHaveTextContent("October 12, 2026");
    expect(current.querySelector("time")).toHaveAttribute("datetime", "2026-10-12");
    expect(within(current).getByRole("heading", { level: 3, name: "Teams" })).toBeInTheDocument();
    const items = within(current).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toEqual(["A space can have a team.", "Unread sessions show a bold title."]);
    expect(within(sheet).getByText("Unread sessions").tagName).toBe("STRONG");
    const link = within(sheet).getByRole("link", { name: "See the full changelog" });
    expect(link).toHaveAttribute("href", NEWS.url);
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("lists every earlier release below this one, newest first, so the whole changelog scrolls in one list", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    const sheet = await dialog();
    const scroller = sheet.querySelector(".wn-list")!;
    expect([...scroller.querySelectorAll(":scope > .wn-notes h2")].map((h) => h.textContent)).toEqual(["Realm 2.1.0", "Realm 2.0.3", "Realm 2.0.2"]);
    const older = within(sheet).getByRole("region", { name: "Realm 2.0.3" });
    expect(older.querySelector("time")).toHaveTextContent("October 6, 2026");
    expect(older.querySelector(".wn-lede")).toHaveTextContent("Splits arrive.");
    expect(within(sheet).getByRole("region", { name: "Realm 2.0.2" }).querySelector("time")).toBeNull();
    expect(sheet.querySelectorAll(".wn-pager, .wn-dot")).toHaveLength(0);
  });

  /* A bold lead that is a sentence is the change's title; a bold name inside a sentence is not. */
  it("sets a change whose bold lead is a sentence as its title over its body", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    const older = within(await dialog()).getByRole("region", { name: "Realm 2.0.3" });
    const item = within(older).getByRole("listitem");
    expect(item.querySelector(":scope > b")).toHaveTextContent(/^Splits$/);
    expect(item.querySelector(":scope > p")!.textContent).toBe("Open two sessions side by side.");
    expect(within(item).getByText("side").tagName).toBe("CODE");
    const name = within(within(await dialog()).getByRole("region", { name: "Realm 2.1.0" })).getByText("Unread sessions");
    expect(name.tagName).toBe("STRONG");
    expect(name.closest("li")!.querySelector(":scope > b")).toBeNull();
  });

  it("shows the opening line as the lede and keeps it out of the list", async () => {
    setBridge(false, { ...NEWS, notes: { version: "2.1.0", date: null, groups: [
      { title: null, items: [[{ text: "Teams arrive." }]] },
      { title: "Sessions", items: [[{ text: "Unread sessions." }]] },
    ] } });
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    const sheet = await dialog();
    const current = within(sheet).getByRole("region", { name: "Realm 2.1.0" });
    expect(current.querySelector(".wn-lede")).toHaveTextContent("Teams arrive.");
    expect(within(current).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Unread sessions."]);
  });

  it("offers Watch the tour only when the release names a tour, and the release's own picture when it ships one", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    expect(within(await dialog()).queryByRole("link", { name: /Watch the tour/ })).toBeNull();
    cleanup();
    setBridge(false, { ...NEWS, notes: { ...NEWS.notes!, tour: "https://realm.computer/tour.mp4", image: "https://realm.computer/art.png" } });
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    const sheet = await dialog();
    expect(within(sheet).getByRole("link", { name: /Watch the tour/ })).toHaveAttribute("href", "https://realm.computer/tour.mp4");
    expect((sheet.querySelector(".wn-hero") as HTMLElement).style.getPropertyValue("--wn-art")).toBe('url("https://realm.computer/art.png")');
  });

  it("shows a release's stages as cards at the head of its list, and only that release's", async () => {
    setBridge(false, { ...NEWS, version: "3.0.0", notes: { ...NEWS.notes!, version: "3.0.0", tour: "https://realm.computer/tour.mp4", duration: "0:35" } });
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    const sheet = await dialog();
    expect(sheet).toHaveAttribute("data-layout", "list");
    expect(within(sheet).getByRole("button", { name: /Watch the tour/ })).toHaveTextContent("0:35");
    const current = within(sheet).getByRole("region", { name: "Realm 3.0.0" });
    const cards = current.querySelectorAll(".wn-card");
    expect(cards).toHaveLength(5);
    expect([...cards].map((c) => c.querySelector("h3")!.textContent)).toEqual(["Open any tool call", "See each sub-agent’s work", "Ultra effort for Claude", "See what you attached", "Find the right file"]);
    expect(cards[4]!.querySelector(".wn-stage-library")).not.toBeNull();
    expect(within(current).getAllByRole("listitem")).toHaveLength(2);
    expect(within(sheet).getByRole("region", { name: "Realm 2.0.3" }).querySelector(".wn-card")).toBeNull();
  });

  async function openStages(layout?: string) {
    setBridge(false, { ...NEWS, version: "3.0.0", notes: { ...NEWS.notes!, version: "3.0.0", tour: "https://realm.computer/tour.mp4", duration: "0:35", layout } });
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    return dialog();
  }

  describe("the tour", () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] }));
    afterEach(() => vi.useRealTimers());
    const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

    it("plays the stages as chapters on a clock, pauses, resumes, and goes back to the list", async () => {
      const sheet = await openStages();
      fireEvent.click(within(sheet).getByRole("button", { name: /Watch the tour/ }));
      expect(sheet).toHaveAttribute("data-layout", "film");
      expect(sheet).toHaveAttribute("data-playing");
      expect(within(sheet).getAllByRole("button", { name: /^\d:\d\d/ })).toHaveLength(5);
      expect(within(sheet).getByRole("button", { name: "Pause the tour" })).toBeInTheDocument();
      expect(within(sheet).getByRole("heading", { name: "Open any tool call" })).toBeInTheDocument();
      tick(7100);
      expect(within(sheet).getByRole("heading", { name: "See each sub-agent’s work" })).toBeInTheDocument();
      expect(sheet.querySelector(".wn-transport time")!.textContent).toBe("0:07 / 0:35");
      expect(sheet.querySelector('[data-segment="0"] b')).toHaveStyle("--progress: 1");
      expect(sheet.querySelector<HTMLElement>(".wn-progress")!.style.gridTemplateColumns).toBe("repeat(5, minmax(0, 1fr))");
      fireEvent.click(within(sheet).getByRole("button", { name: "Pause the tour" }));
      expect(sheet).not.toHaveAttribute("data-playing");
      tick(3000);
      expect(sheet.querySelector(".wn-transport time")!.textContent).toBe("0:07 / 0:35");
      expect(within(sheet).getByRole("button", { name: "Resume the tour" })).toBeInTheDocument();
      fireEvent.click(within(sheet).getByRole("button", { name: /Claude Ultra/ }));
      expect(sheet.querySelector(".wn-transport time")!.textContent).toBe("0:14 / 0:35");
      expect(within(sheet).getByRole("heading", { name: "Ultra effort for Claude" })).toBeInTheDocument();
      fireEvent.click(within(sheet).getByRole("button", { name: "Back to the list" }));
      expect(sheet).toHaveAttribute("data-layout", "list");
      expect(sheet.querySelectorAll(".wn-card")).toHaveLength(5);
    });

    it("ends on the last chapter and offers to replay it", async () => {
      const sheet = await openStages();
      fireEvent.click(within(sheet).getByRole("button", { name: /Watch the tour/ }));
      tick(35500);
      expect(sheet).not.toHaveAttribute("data-playing");
      expect(sheet.querySelector(".wn-transport time")!.textContent).toBe("0:35 / 0:35");
      expect(within(sheet).getByRole("heading", { name: "Find the right file" })).toBeInTheDocument();
      fireEvent.click(within(sheet).getByRole("button", { name: "Replay the tour" }));
      expect(within(sheet).getByRole("heading", { name: "Open any tool call" })).toBeInTheDocument();
      expect(sheet).toHaveAttribute("data-playing");
    });

    it("opens straight on the tour, unstarted and with no way back, when the release says film", async () => {
      const sheet = await openStages("film");
      expect(sheet).toHaveAttribute("data-layout", "film");
      expect(sheet).not.toHaveAttribute("data-playing");
      expect(within(sheet).getByRole("button", { name: "Watch the tour" })).toBeInTheDocument();
      expect(within(sheet).queryByRole("button", { name: "Back to the list" })).toBeNull();
    });
  });

  it("marks the version seen when it is closed", async () => {
    const store = await mount();
    fireEvent.click(screen.getByRole("button", { name: "What's new" }));
    fireEvent.click(within(await dialog()).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(store.getState().sheet).toBeNull());
    expect(bridge.seen).toHaveBeenCalledTimes(1);
  });

  it("opens on its own once after an update", async () => {
    setBridge(true);
    await mount();
    await dialog();
    expect(bridge.claim).toHaveBeenCalledTimes(1);
  });

  it("does not open on its own when main owes nothing", async () => {
    await mount();
    await waitFor(() => expect(bridge.claim).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not ask while first run is up — an update never lands there", async () => {
    setBridge(true);
    await mount({ spaces: [] });
    await new Promise((r) => setTimeout(r, 20));
    expect(bridge.claim).not.toHaveBeenCalled();
  });

  it("says so honestly when the changelog has no section for this version", async () => {
    setBridge(true, { ...NEWS, version: "2.1.2", notes: null });
    await mount();
    const sheet = await dialog();
    expect(within(sheet).getByRole("heading", { level: 1 })).toHaveTextContent("Realm 2.1.2");
    const current = sheet.querySelector(".wn-notes")!;
    expect(current.querySelector("h2")).toHaveTextContent("Realm 2.1.2");
    expect(within(current as HTMLElement).queryByRole("list")).toBeNull();
    expect(within(current as HTMLElement).getByText(/notes for this version are in the full changelog/)).toBeInTheDocument();
    expect(within(sheet).getByRole("region", { name: "Realm 2.0.3" })).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: "See the full changelog" })).toBeInTheDocument();
  });

  it("is a command, so Help ▸ What's New and a keybinding open it too", async () => {
    const store = await mount();
    appCommands(store)["app.whatsNew"]!();
    await dialog();
  });

  it("draws no button where there is no bridge to read the notes from", async () => {
    delete (window as { realm?: unknown }).realm;
    await mount();
    expect(screen.queryByRole("button", { name: "What's new" })).toBeNull();
  });
});
