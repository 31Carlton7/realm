import { describe, expect, it } from "vitest";
import { render, fireEvent, waitFor, act } from "@testing-library/react";
import { sessionEvent } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session, teammate } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";

/** Under the prompter nothing repeats where a draft will go: the pane already names its session, and
 *  "Sending to <session>" was taken out (12-05). */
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
  await waitFor(() => expect(document.querySelector(".composer-understrip")).not.toBeNull());
}

describe("Sending to", () => {
  it.each([true, false])("is not drawn under a typed draft (teammate chat: %s)", async (home) => {
    await mount(home);
    expect(document.querySelector(".composer-target")).toBeNull();
    expect(document.querySelector(".composer-understrip")).not.toHaveTextContent(/Sending to/);
  });
});
