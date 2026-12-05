import { describe, expect, it } from "vitest";
import { render, fireEvent, waitFor, act } from "@testing-library/react";
import { sessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session, teammate } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";

/** "Sending to <session>" under the prompter, once a draft is typed: a teammate's chat names the
 *  teammate, and wears its icon at the start of the line rather than the generic bubble. */
async function mount(home: boolean) {
  const mates = [teammate("captain", "s1", { name: "Release Captain", lead: true, homeSessionId: home ? "se1" : "se9" })];
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "idle", title: "Release Captain" })],
    items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Release Captain" })] },
    teammates: mates,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, teammates: { s1: mates },
    transcripts: { se1: { lastSeq: 1, t: reduceAll([sessionEvent("user_message", { text: "What's left?", attachments: [] })]) } } });
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={item("i1", "s1", { kind: "session", refId: "se1", title: "Release Captain" })} visible />
    </StoreContext.Provider>,
  );
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  fireEvent.change(document.querySelector(".composer-input")!, { target: { value: "Cut the release." } });
  await waitFor(() => expect(document.querySelector(".composer-target")).not.toBeNull());
  return document.querySelector(".composer-target")!;
}

describe("Sending to", () => {
  it("leads with the teammate's icon on its chat", async () => {
    const target = await mount(true);
    expect(target).toHaveTextContent("Sending to Release Captain");
    expect(target.firstElementChild).toHaveClass("composer-target-mark");
  });

  it("keeps the bubble on a session that is no teammate's chat", async () => {
    const target = await mount(false);
    expect(target.querySelector(".composer-target-mark")).toBeNull();
  });
});
