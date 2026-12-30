import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { sessionEvent } from "@realm/contracts";
import { HomeGroups } from "./HomeGroups";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, profile, session, space, type FakeData } from "../../state/store.test-fakes";
import { parsePhoneCard, phoneCardShown, type PhoneCard } from "./phone-card";

/** Home's iPhone card: who sees it, and that it stays away once it is put away or a phone is paired. */

beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const due: PhoneCard = { at: "due" };

describe("phoneCardShown", () => {
  it("shows only once the first session has had an answer", () => {
    expect(phoneCardShown({ card: due, home: "plain", phones: 0 })).toBe(true);
    expect(phoneCardShown({ card: { at: "waiting", sessionId: "s" }, home: "plain", phones: 0 })).toBe(false);
  });
  it("never shows to someone who set Realm up before this version", () => {
    expect(phoneCardShown({ card: null, home: "plain", phones: 0 })).toBe(false);
  });
  it("never shows under the plain greeting", () => {
    expect(phoneCardShown({ card: due, home: "greeting", phones: 0 })).toBe(false);
  });
  it("is gone once a phone is paired, or once it is put away", () => {
    expect(phoneCardShown({ card: due, home: "plain", phones: 1 })).toBe(false);
    expect(phoneCardShown({ card: { at: "done" }, home: "plain", phones: 0 })).toBe(false);
  });
  it("reads only the shapes it writes", () => {
    expect(parsePhoneCard({ at: "waiting", sessionId: "s1" })).toEqual({ at: "waiting", sessionId: "s1" });
    expect(parsePhoneCard({ at: "due" })).toEqual(due);
    expect(parsePhoneCard({ at: "waiting" })).toBeNull();
    expect(parsePhoneCard("due")).toBeNull();
    expect(parsePhoneCard(null)).toBeNull();
  });
});

async function mount(over: Partial<FakeData> = {}) {
  const api = fakeApi({
    profiles: [profile("p1", "Me")], spaces: [space("s1", "p1", "Main")],
    items: { s1: [item("i-here", "s1", { kind: "session", refId: "here", title: "Fresh" })] },
    sessions: [session("here", "s1", { title: "Fresh" })],
    ...over,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().refreshAllItems();
  await store.getState().openItem("i-here");
  const view = render(<StoreContext.Provider value={store}><HomeGroups /></StoreContext.Provider>);
  return { api, store, view };
}
const card = () => screen.queryByRole("region", { name: "Pair an iPhone" });

describe("Home's iPhone card", () => {
  it("sits under the groups on Home, alone when nothing waits", async () => {
    await mount({ settings: { "ui.phoneCard": due } });
    const home = screen.getByRole("region", { name: "What's waiting" });
    expect(within(home).getByRole("region", { name: "Pair an iPhone" })).toBeInTheDocument();
    expect(within(card()!).getAllByRole("button")).toHaveLength(2);
  });

  it("comes after every group, so it never pushes what needs an answer down", async () => {
    await mount({
      settings: { "ui.phoneCard": due },
      sessions: [session("here", "s1", { title: "Fresh" }), session("broke", "s1", { title: "Deploy", status: "error", lastEventSeq: 4, seenSeq: 0 })],
      items: { s1: [item("i-here", "s1", { kind: "session", refId: "here", title: "Fresh" }), item("i-broke", "s1", { kind: "session", refId: "broke", title: "Deploy" })] },
    });
    const home = screen.getByRole("region", { name: "What's waiting" });
    expect(home.lastElementChild).toBe(card());
    expect(home.children.length).toBeGreaterThan(1);
  });

  it("is not drawn for a home set up before this version, or under the plain greeting", async () => {
    await mount();
    expect(card()).toBeNull();
    cleanup();
    await mount({ settings: { "ui.phoneCard": due, "ui.home": "greeting" } });
    expect(card()).toBeNull();
  });

  it("put away, it stays away after a restart, for the whole app", async () => {
    /* THE mutant: the dismissal kept in the window's state, so the next launch shows it again. */
    const { api } = await mount({ settings: { "ui.phoneCard": due } });
    fireEvent.click(within(card()!).getByRole("button", { name: "Don’t show again" }));
    await waitFor(() => expect(card()).toBeNull());
    expect(api.data.settings["ui.phoneCard"]).toEqual({ at: "done" });
    cleanup();
    const again = createAppStore(api);
    await again.getState().boot();
    render(<StoreContext.Provider value={again}><HomeGroups /></StoreContext.Provider>);
    expect(card()).toBeNull();
  });

  it("goes for good once a phone is paired, even one paired in Settings", async () => {
    const { api } = await mount({ settings: { "ui.phoneCard": due } });
    expect(card()).toBeInTheDocument();
    cleanup();
    api.data.remote = { ...api.data.remote, phones: [{ phoneId: "ph1", name: "Phone", model: "iPhone17,1", addedAt: 1, lastSeen: 1 }] };
    const again = createAppStore(api);
    await again.getState().boot();
    render(<StoreContext.Provider value={again}><HomeGroups /></StoreContext.Provider>);
    await waitFor(() => expect(api.data.settings["ui.phoneCard"]).toEqual({ at: "done" }));
    expect(card()).toBeNull();
  });

  it("opens the pairing that exists: the TestFlight invite, then scan and approve in the same dialog", async () => {
    const { api, store } = await mount({ settings: { "ui.phoneCard": due } });
    fireEvent.click(within(card()!).getByRole("button", { name: "Pair…" }));
    const install = screen.getByRole("dialog", { name: "Get Realm on your iPhone" });
    expect(within(install).getByRole("link")).toHaveAttribute("href", "https://testflight.apple.com/join/YJEqF6ZM");
    expect(api.calls).not.toContain("startRemotePairing");
    fireEvent.click(within(install).getByRole("button", { name: "Realm is installed" }));
    const scan = await screen.findByRole("dialog", { name: "Scan the pairing code" });
    expect(within(scan).getByRole("img", { name: "Pairing code" })).toHaveClass("pair-code");
    const request = { requestId: "proof-phone", windowId: api.data.remote.pairing!.windowId, name: "My phone", model: "iPhone17,1" };
    api.data.remoteRequests[request.requestId] = request;
    act(() => store.getState().applyPairRequest(request));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Pair My phone?" })).getByRole("button", { name: "Approve pairing" }));
    const done = await screen.findByRole("dialog", { name: "iPhone paired" });
    expect(api.calls).toContain("answerRemotePairing:proof-phone=true");
    fireEvent.click(within(done).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(api.data.settings["ui.phoneCard"]).toEqual({ at: "done" }));
    expect(card()).toBeNull();
  });
});

describe("the card's place in setup", () => {
  it("waits on setup's first session, and is due once that session has had an answer", async () => {
    /* THE mutants: due as soon as setup ends (before any answer), or due on the person's own message. */
    const api = fakeApi({ spaces: [], items: {} });
    const store = createAppStore(api);
    await store.getState().boot();
    await store.getState().completeOnboarding({ name: "Home", agentKind: "claude", folder: null, icon: "package", color: "#387ff2" });
    const id = store.getState().onboardingSessionId!;
    expect(store.getState().phoneCard).toEqual({ at: "waiting", sessionId: id });
    expect(api.data.settings["ui.phoneCard"]).toEqual({ at: "waiting", sessionId: id });
    act(() => store.getState().applySessionEvent({ sessionId: id, seq: 1, ephemeral: false, event: sessionEvent("user_message", { text: "hi", attachments: [] }) }));
    expect(store.getState().phoneCard?.at).toBe("waiting");
    act(() => store.getState().applySessionEvent({ sessionId: id, seq: 2, ephemeral: false, event: sessionEvent("assistant_text", { messageId: "m1", text: "Hello." }) }));
    await waitFor(() => expect(api.data.settings["ui.phoneCard"]).toEqual({ at: "due" }));
  });
});
