import { describe, expect, it } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import type { AgentKind } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";

/**
 * When Send is off. Nothing to send means no text the agent would read and no attachment it would
 * take; spaces are not text, and a picture the agent drops on the floor is not something to send.
 * The look of the off state is styles.test.ts's; this is which state the button is in.
 */
async function mount(agentKind: AgentKind) {
  const it0 = item("i9", "s1", { kind: "session", refId: "se1", title: "s" });
  const api = fakeApi({ sessions: [session("se1", "s1", { status: "idle", agentKind })], items: { s1: [it0] } });
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } } });
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={it0} visible />
    </StoreContext.Provider>,
  );
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  return { api, store };
}

const send = () => screen.getByRole("button", { name: "Send" });
const box = () => screen.getByRole("textbox", { name: /message/i });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const enter = () => fireEvent.keyDown(box(), { key: "Enter" });
const picture = { path: "/tmp/header.png", mime: "image/png", name: "header.png", size: 1 };

describe("the send button's disabled state", () => {
  it("stays off for spaces and line breaks alone, and comes on with a word", async () => {
    await mount("claude");
    expect(send()).toBeDisabled();
    type("   \n\t ");
    expect(send()).toBeDisabled();
    type("  fix it ");
    expect(send()).toBeEnabled();
  });

  it.each([["no text", ""], ["spaces only", "   "]])("sends an attachment the agent takes with %s: the button is on and Enter sends it", async (_, text) => {
    const { api, store } = await mount("claude");
    act(() => { store.setState({ pendingAttachments: { se1: [picture] } }); });
    if (text) type(text);
    await waitFor(() => expect(send()).toBeEnabled());
    enter();
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.attachments).toMatchObject([{ path: picture.path, mime: picture.mime }]);
  });

  it("sends a square with no picture and no text: a code file alone turns Send on, and a click sends it", async () => {
    const { api, store } = await mount("claude");
    const code = { path: "/tmp/server.ts", mime: "text/plain", name: "server.ts", size: 1 };
    act(() => { store.setState({ pendingAttachments: { se1: [code] } }); });
    await waitFor(() => expect(document.querySelector(".composer-files .attach-tile")).not.toBeNull());
    expect(box()).toHaveValue("");
    await waitFor(() => expect(send()).toBeEnabled());
    fireEvent.click(send());
    await waitFor(() => expect(api.sent).toHaveLength(1));
    expect(api.sent[0]!.attachments).toMatchObject([{ path: code.path, mime: code.mime }]);
  });

  it("stays off for an attachment the agent would drop, with no text", async () => {
    const { api, store } = await mount("fake");
    act(() => { store.setState({ pendingAttachments: { se1: [picture] } }); });
    await waitFor(() => expect(send().getAttribute("title") ?? "").toMatch(/ignores these attachments/));
    expect(send()).toBeDisabled();
    enter();
    await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
    expect(api.sent).toHaveLength(0);
    type("look at this");
    expect(send()).toBeEnabled();
  });
});
