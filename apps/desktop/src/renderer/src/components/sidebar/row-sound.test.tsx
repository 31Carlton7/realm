import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MediaFile } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, profile, session, space, teammate } from "../../state/store.test-fakes";
import { setBrowserBridgesForTests } from "../../panes/browser/browser-client";
import { fakeBrowserBridges } from "../../panes/browser/browser-bridges.test-fakes";
import { resetMediaCache } from "../../panes/session/media/use-media";
import { MediaSessionContext } from "../viewer/open";
import { VideoPlayer } from "../video/VideoPlayer";
import { Sidebar } from "./Sidebar";

/**
 * A session or teammate making sound wears a speaker left of its row's time: a page among its tabs
 * playing, or a video in its transcript playing with the sound on.
 */

const listeners = new Set<(s: BrowserViewState) => void>();
const sound = (id: string, s: { audible: boolean; muted: boolean }) => act(() => {
  for (const cb of listeners) cb({ id, url: "https://example.com/", title: "Page", loading: false, canGoBack: false, canGoForward: false, device: null, favicon: null, error: null, ready: true, ...s });
});

beforeEach(() => {
  localStorage.clear(); resetMediaCache(); listeners.clear();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("realm", { media: { stat: vi.fn(async () => []), poster: vi.fn(async () => null) } });
  setBrowserBridgesForTests(fakeBrowserBridges({ host: { onState: (cb: (s: BrowserViewState) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; } } }));
});
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); vi.unstubAllGlobals(); });

const sessionItem = (id: string, title: string) => item(`i-${id}`, "s1", { kind: "session", refId: id, title });

async function mount(extra: React.ReactNode = null) {
  const api = fakeApi({
    profiles: [profile("p1", "Work")],
    spaces: [space("s1", "p1", "Versed")],
    items: { s1: [sessionItem("mine", "Alpha"), sessionItem("home-cto", "cto"),
      item("i-br", "s1", { kind: "browser", refId: "br", title: "Radio" }), item("i-br2", "s1", { kind: "browser", refId: "br2", title: "Docs" })] },
    sessions: [session("mine", "s1", { title: "Alpha", activityAt: Date.now() - 3 * 3_600_000 }), session("home-cto", "s1", { title: "cto", teammateId: "cto", teammateHome: true })],
    teammates: [teammate("cto", "s1", { name: "cto", homeSessionId: "home-cto" })],
  });
  const store = createAppStore(api); await store.getState().boot();
  await act(() => store.getState().refreshTeammates());
  render(<StoreContext.Provider value={store}><Sidebar />{extra}</StoreContext.Provider>);
  await waitFor(() => expect(api.calls).toContain("listAllItems"));
  return store;
}

const row = (name: RegExp) => screen.findByRole("button", { name });
const speaker = async (name: RegExp) => (await row(name)).querySelector(".item-trail .item-sound");

describe("a sidebar row's speaker", () => {
  it("shows on a session while a page among its tabs plays, left of its time, and not while that tab is muted", async () => {
    // THE MUTANTS: no speaker at all, one drawn after the time, one for a page of another session,
    // or one that stays while the tab is muted and nothing can be heard.
    const store = await mount();
    await act(() => store.getState().openItem("i-mine"));
    await act(() => store.getState().openInSidePane("mine", "i-br"));
    expect(await speaker(/^Alpha/)).toBeNull();
    sound("br", { audible: true, muted: false });
    await waitFor(async () => expect(await speaker(/^Alpha/)).not.toBeNull());
    expect(await row(/^Alpha/)).toHaveAccessibleName(/playing sound$/);
    const trail = (await row(/^Alpha/)).querySelector(".item-trail")!;
    expect(trail.firstElementChild).toHaveClass("item-sound");
    expect(trail.textContent).toBe("3h");
    expect(await speaker(/^cto/)).toBeNull();
    sound("br", { audible: true, muted: true });
    await waitFor(async () => expect(await speaker(/^Alpha/)).toBeNull());
  });

  it("stays on a session whose tabs are put away with it while the page plays on", async () => {
    // THE MUTANT: reading only the panel on screen, so opening another session hides the one playing.
    const store = await mount();
    await act(() => store.getState().openItem("i-mine"));
    await act(() => store.getState().openInSidePane("mine", "i-br"));
    sound("br", { audible: true, muted: false });
    await act(() => store.getState().openItem("i-home-cto"));
    await act(() => store.getState().openInSidePane("home-cto", "i-br2"));
    await waitFor(async () => expect(await speaker(/^Alpha/)).not.toBeNull());
    expect(await speaker(/^cto/)).toBeNull();
  });

  it("shows on a teammate while a page among its home session's tabs plays", async () => {
    const store = await mount();
    await act(() => store.getState().openItem("i-home-cto"));
    await act(() => store.getState().openInSidePane("home-cto", "i-br2"));
    sound("br2", { audible: true, muted: false });
    await waitFor(async () => expect(await speaker(/^cto/)).not.toBeNull());
    expect(await row(/^cto/)).toHaveAccessibleName(/playing sound$/);
  });

  it("shows on a session while a video in it plays with the sound on, and goes when it is muted or paused", async () => {
    // THE MUTANTS: a video that never reports, one that reports for no session, or a speaker that
    // outlives the sound.
    const clip: MediaFile = { path: "/tmp/render.mp4", mime: "video/mp4", kind: "video", size: 1000 };
    await mount(<MediaSessionContext.Provider value="mine"><VideoPlayer file={clip} variant="pane" /></MediaSessionContext.Provider>);
    const video = document.querySelector("video")!;
    const player = document.querySelector<HTMLElement>(".video-player")!;
    expect(await speaker(/^Alpha/)).toBeNull();
    fireEvent.play(video);
    await waitFor(async () => expect(await speaker(/^Alpha/)).not.toBeNull());
    fireEvent.keyDown(player, { key: "m" });
    await waitFor(async () => expect(await speaker(/^Alpha/)).toBeNull());
    fireEvent.keyDown(player, { key: "m" });
    await waitFor(async () => expect(await speaker(/^Alpha/)).not.toBeNull());
    fireEvent.pause(video);
    await waitFor(async () => expect(await speaker(/^Alpha/)).toBeNull());
  });
});
