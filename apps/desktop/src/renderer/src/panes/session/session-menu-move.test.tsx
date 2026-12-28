import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Environment } from "@realm/contracts";
import type { MenuItem } from "../../components/Menu";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session, teammate, type FakeData } from "../../state/store.test-fakes";
import { useSessionMenuItems } from "./SessionPane";

const env = (id: string, kind: Environment["kind"], branch: string | null): Environment =>
  ({ id, spaceId: "s1", path: kind === "primary" ? "/tmp" : `/tmp/wt/${id}`, branch, kind, portBlockStart: 41000, createdAt: 0, updatedAt: 0 });

async function seed(started: boolean, data: FakeData = {}) {
  const api = fakeApi({
    items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Fix the build" })] },
    sessions: [session("se1", "s1", { environmentId: "e1", lastEventSeq: started ? 3 : 0 })],
    environments: { s1: [env("e1", "primary", null), env("e2", "worktree", "realm/other")] },
    ...data,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().refreshEnvironments("s1");
  const wrapper = ({ children }: { children: ReactNode }) => <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
  const { result } = renderHook(() => useSessionMenuItems(store.getState().items.find((i) => i.refId === "se1")!, 10), { wrapper });
  return { store, result };
}

type Sub = Extract<MenuItem, { kind: "submenu" }>;
const moveTo = (rows: MenuItem[]) => rows.find((r) => r.kind === "submenu" && r.label === "Move to") as Sub | undefined;
const labels = (rows: MenuItem[]) => rows.map((r) => ("label" in r ? String(r.label) : r.kind));

describe("Move to in the session's ⋯ menu", () => {
  it("lists the checkout chip's targets for a started session, beside Share", async () => {
    const { result } = await seed(true);
    expect(labels(result.current).slice(0, 2)).toEqual(["Share as web page…", "Move to"]);
    const rows = moveTo(result.current)!.items;
    expect(labels(rows).slice(1)).toEqual(["realm/other"]);
    expect(rows.map((r) => ("checked" in r ? r.checked : undefined))).toEqual([true, undefined]);
  });

  it("opens the Move sheet with the picked target, and does nothing for the checkout it is already in", async () => {
    const { store, result } = await seed(true);
    const [here, other] = moveTo(result.current)!.items as Extract<MenuItem, { onSelect: () => void }>[];
    act(() => { here!.onSelect(); });
    expect(store.getState().sheet).toBeNull();
    act(() => { other!.onSelect(); });
    expect(store.getState().sheet).toEqual({ kind: "move-session", sessionId: "se1", to: { kind: "environment", environmentId: "e2" } });
  });

  it("is not offered before the first message, where the chip switches the checkout outright", async () => {
    const { result } = await seed(false);
    expect(moveTo(result.current)).toBeUndefined();
  });

  it("is not offered for a teammate's session", async () => {
    const { store, result } = await seed(true);
    expect(moveTo(result.current)).toBeDefined();
    act(() => { store.setState({ teammates: { s1: [teammate("t1", "s1", { homeSessionId: "se1" })] } }); });
    expect(moveTo(result.current)).toBeUndefined();
  });

  it("is not offered while a move is waiting", async () => {
    const { store, result } = await seed(true);
    expect(moveTo(result.current)).toBeDefined();
    act(() => { store.setState({ pendingMoves: { se1: { kind: "worktree" } } }); });
    expect(moveTo(result.current)).toBeUndefined();
  });
});
