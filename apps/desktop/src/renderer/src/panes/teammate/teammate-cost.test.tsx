import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TeammateUsage, TeammateUsagePart } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, space, teammate, type FakeData } from "../../state/store.test-fakes";
import { CostSection, TeamCost } from "./TeammateCost";

afterEach(cleanup);

const part = (costUsd: number, sessions = 1, extra: Partial<TeammateUsagePart> = {}): TeammateUsagePart =>
  ({ costUsd, estimatedUsd: 0, sessions, unmeasuredSessions: 0, unpricedModels: [], unsplitTokens: 0, ...extra });
const wakes = { person: 1, teammate: 3, reports: 0, clock: 0, session: 0, goal: 0 };
const cto = teammate("cto", "s1", { name: "CTO", homeSessionId: "home-cto" });
const scout = teammate("scout", "s1", { name: "Scout" });
const rover = teammate("rover", "s1", { name: "Rover" });

async function storeWith(teammateUsage: FakeData["teammateUsage"]) {
  const api = fakeApi({ spaces: [space("s1", "p1", "Atlas")], teammates: [cto, scout, rover], teammateUsage });
  const store = createAppStore(api); await store.getState().boot();
  return { api, store };
}
async function mountSection(usage: Partial<TeammateUsage>) {
  const made = await storeWith({ cto: usage });
  render(<StoreContext.Provider value={made.store}><CostSection teammate={cto} now={0} /></StoreContext.Provider>);
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  return made;
}
const figures = () => [...document.querySelectorAll(".tm-cost-row")].map((r) => [r.querySelector(".tm-cost-label > span")!.textContent, r.querySelector(".tm-cost-value")!.textContent]);

describe("a teammate's meter", () => {
  it("says what its chat and its sessions came to, who woke it, and the new text it took in", async () => {
    await mountSection({ chat: part(1.2), tasks: part(0.4, 2), wakes, newTokens: 1_200_000 });
    expect(figures()).toEqual([["Total", "$1.60"], ["Its chat", "$1.20"], ["2 sessions it started", "$0.40"], ["Woken", "4 times"], ["New text its chat took in", "1.2M tokens"]]);
    expect(screen.getByText("3 by teammates, 1 by you")).toBeInTheDocument();
  });

  it("says a teammate that did nothing cost nothing, for the range picked", async () => {
    await mountSection({});
    expect(screen.getByText("CTO did nothing today, so it cost nothing.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "7 days" }));
    await screen.findByText("CTO did nothing in the last 7 days, so it cost nothing.");
  });

  it("never draws an unknown cost as nothing, and says what is missing", async () => {
    await mountSection({ chat: part(0, 1, { unmeasuredSessions: 1 }), tasks: part(0.4), wakes, newTokens: null });
    expect(figures().map((f) => f[1])).toEqual(["$0.40 or more", "not reported", "$0.40", "4 times", "not reported"]);
    expect(screen.getByText("Not all of it is counted: 1 session ran on an engine that reports no usage.")).toBeInTheDocument();
  });

  it("names a turn that dwarfs its day and opens the chat at it", async () => {
    const { store } = await mountSection({ chat: part(1), wakes, newTokens: 1200, heavyTurn: { sessionId: "home-cto", seq: 42, ts: Date.now(), by: "clock", text: "Check the inbox", newTokens: 900_000, dayTokens: 1_200_000 } });
    const reveal = vi.fn(async () => true);
    act(() => store.setState({ revealPrompt: reveal }));
    fireEvent.click(screen.getByRole("button", { name: /One turn took in 900K of today's 1.2M tokens.*Check the inbox/ }));
    await waitFor(() => expect(reveal).toHaveBeenCalledWith("home-cto", "s1", 42));
  });

  it("does not show one range's figures under another's name while they are read", async () => {
    const { store } = await mountSection({ chat: part(1.2), wakes, newTokens: 1 });
    act(() => store.setState({ teammateUsage: () => new Promise(() => {}) }));
    fireEvent.click(screen.getByRole("radio", { name: "30 days" }));
    expect(figures()[0]).toEqual(["Total", "–"]);
  });
});

describe("the team by cost", () => {
  it("ranks the dearest first, chat and sessions together, and opens one on a click", async () => {
    const { store } = await storeWith({ cto: { chat: part(1), tasks: part(0, 0), wakes }, scout: { chat: part(0.5), tasks: part(2, 3), wakes } });
    const openTeammate = vi.fn(async () => {});
    act(() => store.setState({ openTeammate }));
    render(<StoreContext.Provider value={store}><TeamCost spaceId="s1" members={[rover, cto, scout]} /></StoreContext.Provider>);
    const row = await screen.findByRole("button", { name: "Open Scout, $2.50" });
    expect([...document.querySelectorAll(".tm-cost-rank button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Open Scout, $2.50", "Open CTO, $1.00", "Open Rover, $0.00"]);
    expect(within(row).getByText("Chat $0.50 · 3 sessions $2.00 · woken 4 times")).toBeInTheDocument();
    expect(screen.getByText("Did nothing today")).toBeInTheDocument();
    fireEvent.click(row);
    await waitFor(() => expect(openTeammate).toHaveBeenCalledWith("scout"));
  });
});
