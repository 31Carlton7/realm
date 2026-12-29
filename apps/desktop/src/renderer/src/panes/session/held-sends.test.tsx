import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComputerState, Host, SessionHeld } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";

const here: Host = { id: "local", kind: "mac", driver: null, name: "This Mac", machine: "Studio · M4 Max", region: null, state: null, pauseKind: null, available: true };
const box: Host = { id: "h4", kind: "cloud", driver: { name: "Google Cloud", logo: "gcp" }, name: "lab-box", machine: null, region: null, state: "paused", pauseKind: "stop", available: true };

afterEach(cleanup);

/** A session on lab-box, holding one message for it. */
async function open(held: SessionHeld) {
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "idle", title: "Train the model", host: "h4" })],
    items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Train the model" })] },
    sessionHeld: { se1: held },
    computerStates: { h4: { id: "h4", name: "lab-box", status: "stopped" } as ComputerState },
  });
  api.listHosts = async () => [here, box];
  const store = createAppStore(api);
  await store.getState().boot();
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={item("i1", "s1", { kind: "session", refId: "se1", title: "Train the model" })} visible />
    </StoreContext.Provider>,
  );
  return { api, store };
}

const sends = [{ id: "o1", text: "Retrain on last week's data", createdAt: 1 }];

describe("a message held for a session's computer", () => {
  it("shows the message as waiting to send, and says its stopped computer is stopped with Start", async () => {
    await open({ hostId: "h4", stopped: true, sends });
    const bubble = await waitFor(() => {
      const b = document.querySelector(".msg-held");
      expect(b).not.toBeNull();
      return b!;
    });
    expect(bubble.textContent).toContain("Retrain on last week's data");
    expect(bubble.textContent).toContain("Waiting to send");
    const note = await waitFor(() => {
      const n = document.querySelector(".composer-host-note");
      expect(n).not.toBeNull();
      return n!;
    });
    expect(note.textContent).toContain("lab-box is stopped.");
    expect(screen.getByRole("button", { name: "Start lab-box" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Start lab-box" }).textContent).toBe("Start");
    expect(screen.getByRole("button", { name: "Start lab-box" }).className).toBe("btn sm");
  });

  it("starts the computer only when Start is pressed", async () => {
    const { api } = await open({ hostId: "h4", stopped: true, sends });
    const start = await screen.findByRole("button", { name: "Start lab-box" });
    expect(api.calls.some((c) => c.startsWith("computerStart"))).toBe(false);
    fireEvent.click(start);
    await waitFor(() => expect(api.calls).toContain("computerStart:h4"));
  });

  it("says nothing about stopping for a running computer it cannot reach, and still shows the message waiting", async () => {
    await open({ hostId: "h4", stopped: false, sends });
    await waitFor(() => expect(document.querySelector(".msg-held")?.textContent).toContain("Waiting to send"));
    expect(document.querySelector(".composer-host-note")).toBeNull();
    expect(screen.queryByRole("button", { name: "Start lab-box" })).toBeNull();
  });

  it("takes the line and the bubble away once the message is sent", async () => {
    const { store } = await open({ hostId: "h4", stopped: true, sends });
    await screen.findByRole("button", { name: "Start lab-box" });
    act(() => store.getState().applySessionHeld("se1", { hostId: "h4", stopped: false, sends: [] }));
    await waitFor(() => expect(document.querySelector(".msg-held")).toBeNull());
    expect(document.querySelector(".composer-host-note")).toBeNull();
  });
});
