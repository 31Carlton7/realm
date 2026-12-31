import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { sessionEvent, type DiffSummary } from "@realm/contracts";
import { StoreContext, createAppStore, type PickedAttachment, type PrompterLayout } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/**
 * Settings ▸ General ▸ Prompter layout. One row, under is the default: the settings row stands under
 * the card, with no Working pill and the checkout only until the first message. Classic keeps the
 * strip; One row keeps the settings in a second row inside the card. A layout picked by hand stays.
 */
async function mount(layout: unknown) {
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "idle" })],
    settings: layout === undefined ? {} : { "ui.prompterLayout": layout },
  });
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={item("i9", "s1", { kind: "session", refId: "se1", title: "s" })} visible />
    </StoreContext.Provider>,
  );
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  return { store };
}

const firstMessage = (store: Awaited<ReturnType<typeof mount>>["store"]) => act(() => {
  store.setState({ transcripts: { se1: { lastSeq: 1, t: reduceAll([sessionEvent("user_message", { text: "go", attachments: [] })]) } } });
});
const run = (store: Awaited<ReturnType<typeof mount>>["store"]) => act(() => store.getState().applySessionStatus("se1", "running"));
const dock = () => document.querySelector(".composer-dock")!;
const settingsRow = () => document.querySelector(".composer-settings");
const checkout = () => document.querySelector('[title^="Workspace:"]');
const working = () => document.querySelector(".composer-status");

describe("the prompter layout setting", () => {
  it.each([[undefined], ["sideways"]])("is One row, under when the setting is %s", async (stored) => {
    const { store } = await mount(stored);
    expect(store.getState().prompterLayout).toBe<PrompterLayout>("one-row-below");
    expect(dock()).toHaveAttribute("data-prompter", "one-row-below");
    expect(settingsRow()).toHaveAttribute("data-place", "ground");
  });

  it("keeps a saved Classic", async () => {
    const { store } = await mount("classic");
    expect(store.getState().prompterLayout).toBe<PrompterLayout>("classic");
    expect(dock()).not.toHaveAttribute("data-prompter");
    expect(settingsRow()).toBeNull();
  });

  it("keeps Classic's checkout and Working pill", async () => {
    const { store } = await mount("classic");
    firstMessage(store);
    expect(checkout()).not.toBeNull();
    run(store);
    expect(working()).toHaveTextContent("Working");
  });
});

describe("One row, under", () => {
  it("shows the checkout on row 2 after the device until the first message, then drops it", async () => {
    const { store } = await mount("one-row-below");
    const row = settingsRow()!;
    expect(row).toHaveAttribute("data-place", "ground");
    const chip = checkout()!;
    expect(chip.closest(".composer-settings")).toBe(row);
    // Left group: it sits before the right group (the model and the meter), never inside it.
    expect(chip.closest(".understrip-end")).toBeNull();
    expect(row.querySelector(".understrip-pr-slot")).toBeNull();
    firstMessage(store);
    expect(checkout()).toBeNull();
    expect(settingsRow()).not.toBeNull();
  });

  it("draws no Working pill while a turn runs", async () => {
    const { store } = await mount("one-row-below");
    firstMessage(store);
    run(store);
    expect(document.querySelector(".composer-send")).toHaveAttribute("data-state", "stop");
    expect(working()).toBeNull();
  });
});

describe("One row", () => {
  it("keeps the row inside the card, the checkout after the first message, and the Working pill", async () => {
    const { store } = await mount("one-row");
    expect(settingsRow()).toHaveAttribute("data-place", "card");
    expect(settingsRow()!.closest(".composer")).not.toBeNull();
    firstMessage(store);
    expect(checkout()!.closest(".composer-settings-where")).not.toBeNull();
    run(store);
    expect(working()).toHaveTextContent("Working");
  });
});

describe("attachment gutter across prompter layouts", () => {
  const shot = (n: number): PickedAttachment => ({ path: `/x/img-${n}.png`, mime: "image/png", name: `img-${n}.png`, size: 1 });

  it.each<[PrompterLayout, boolean]>([
    ["one-row-below", true],
    ["one-row", true],
    ["classic", false],
  ])("exposes the gutter hook on %s (%s) with attachments and multi-line draft directly under .composer", async (layout, expectsGutter) => {
    vi.stubGlobal("realm", { attachmentThumbnail: vi.fn(async () => null) });
    const { store } = await mount(layout);
    act(() => {
      store.setState({
        drafts: { se1: "Line one\nLine two\nLine three" },
        pendingAttachments: { se1: [shot(1), shot(2)] },
        draftTabs: { se1: [{ itemId: "t1", kind: "browser", title: "Spec", favicon: "", url: "https://example.com", card: { itemId: "t1", kind: "browser", title: "Spec", url: "https://example.com", bytes: 512, truncated: false } }] },
      });
    });
    const d = dock();
    const card = d.querySelector(":scope > .composer")!;
    if (expectsGutter) expect(d).toHaveAttribute("data-prompter", layout);
    else expect(d).not.toHaveAttribute("data-prompter");
    expect(card.querySelector(":scope > .composer-files")).not.toBeNull();
    expect(card.querySelector(":scope > .composer-tabs")).not.toBeNull();
    expect(Boolean(card.querySelector(":scope > .composer-line"))).toBe(expectsGutter);
  });

  it("accounts for the wider + gutter padding when folding overflowing attachments on narrow panes", async () => {
    vi.stubGlobal("realm", { attachmentThumbnail: vi.fn(async () => null) });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    // 382px row: 46px left gutter + 14px right inset leaves 322px (fits 3 tiles + "+2", whereas 14px or 0px left fits all 5).
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("composer-files") ? 382 : 0;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const width = this.parentElement?.classList.contains("composer-files") ? 64 : 0;
      return { width, height: width, left: 0, top: 0, right: width, bottom: width, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
      const cs = real(el);
      if (!el.classList.contains("composer-files")) return cs;
      return new Proxy(cs, {
        get: (t, k) => (k === "paddingLeft" ? "46px" : k === "paddingRight" ? "14px" : k === "columnGap" ? "8px" : Reflect.get(t, k)),
      });
    });

    const { store } = await mount("one-row-below");
    act(() => {
      store.setState({ pendingAttachments: { se1: [shot(1), shot(2), shot(3), shot(4), shot(5)] } });
    });
    const more = await screen.findByRole("button", { name: "Show 2 more attachments" });
    expect(more.textContent).toBe("+2");
    expect(document.querySelectorAll(".composer-files > .composer-attach-item:not([data-overflow])")).toHaveLength(3);

    fireEvent.click(more);
    expect(document.querySelector(".composer-files")).toHaveAttribute("data-expanded");
    expect(document.querySelectorAll(".composer-files > .composer-attach-item:not([data-overflow])")).toHaveLength(5);
  });
});

describe("compact tray pill beside Review across prompter layouts", () => {
  const diff: DiffSummary = {
    root: "/tmp", branch: "feat/x", totalFiles: 22, truncated: false,
    files: [{ path: "src/app.ts", oldPath: null, status: "modified", staged: false, unstaged: true, binary: false, additions: 3, deletions: 1 }],
  };
  const fyi = {
    id: "fyi-1", text: "From @review: Ready.", attachments: [], ts: 1, held: false, fyi: true as const,
    from: { sessionId: "h1", title: "@review", teammateId: "t1" },
  };

  it.each<PrompterLayout>(["one-row-below", "one-row", "classic"])(
    "seats the compact tray pill beside Review in %s, hides it while open, and works with Review absent",
    async (layout) => {
      const { store } = await mount(layout);
      act(() => {
        store.setState({
          diffs: { "/tmp": diff },
          sessionQueues: { se1: [fyi] },
        });
      });
      const over = document.querySelector(".composer-overstrip")!;
      expect(over.querySelector(".what-changed")).not.toBeNull();
      const trayPill = over.querySelector<HTMLButtonElement>(".prompter-stack-pill")!;
      expect(trayPill).not.toBeNull();
      expect(trayPill).toHaveAccessibleName("1 FYI");
      expect(document.querySelector(".prompter-stack")).not.toHaveAttribute("data-open");

      // Opening hides the compact pill while leaving Review above the expanded sheet.
      fireEvent.click(trayPill);
      expect(document.querySelector(".prompter-stack")).toHaveAttribute("data-open");
      expect(document.querySelector(".prompter-stack-pill")).toBeNull();
      expect(document.querySelector(".composer-overstrip .what-changed")).not.toBeNull();

      // Closing restores the compact pill beside Review.
      fireEvent.click(document.querySelector(".prompter-stack-line")!);
      expect(document.querySelector(".prompter-stack")).not.toHaveAttribute("data-open");
      expect(document.querySelector(".composer-overstrip .prompter-stack-pill")).not.toBeNull();

      // Review absent: compact tray pill stands alone in .composer-overstrip; opening removes the empty over-strip.
      act(() => { store.setState({ diffs: { "/tmp": null } }); });
      expect(document.querySelector(".composer-overstrip .what-changed")).toBeNull();
      const soloPill = document.querySelector<HTMLButtonElement>(".composer-overstrip .prompter-stack-pill")!;
      expect(soloPill).not.toBeNull();
      fireEvent.click(soloPill);
      expect(document.querySelector(".composer-overstrip")).toBeNull();
      expect(document.querySelector(".prompter-stack")).toHaveAttribute("data-open");
    },
  );
});
