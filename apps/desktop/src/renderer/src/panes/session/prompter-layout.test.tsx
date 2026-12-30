import { describe, expect, it } from "vitest";
import { act, render } from "@testing-library/react";
import { sessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore, type PrompterLayout } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";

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
