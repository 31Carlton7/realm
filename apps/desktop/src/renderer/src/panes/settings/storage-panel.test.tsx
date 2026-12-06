import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { StorageEntry, StorageReport } from "@realm/contracts";
import { createAppStore, StoreContext } from "../../state/store";
import { fakeApi, type FakeData } from "../../state/store.test-fakes";
import { StoragePanel } from "./StoragePanel";

/**
 * Settings ▸ Storage. What must die: a cleanup that runs without asking, a confirm that takes an
 * entry the row said stays, a total that is not the rows', and browser data cleared by anything but
 * the app.
 */

afterEach(() => { cleanup(); delete (window as { realm?: unknown }).realm; });

const MB = 1024 ** 2, GB = 1024 ** 3;
const entry = (o: Partial<StorageEntry> & { id: string }): StorageEntry =>
  ({ label: o.id, path: `/home/${o.id}`, detail: null, bytes: 100 * MB, freedBytes: 100 * MB, keptBecause: null, keep: [], ...o });

const REPORT: StorageReport = {
  measuredAt: 1, method: "extents",
  items: [
    { kind: "database", path: "/home/realm.db", bytes: 955 * MB, freedBytes: 120 * MB, note: null, keep: [], entries: [entry({ id: "free-pages", label: "Unused pages", bytes: 120 * MB, freedBytes: 120 * MB })] },
    { kind: "worktrees", path: "/home/worktrees", bytes: Math.round(5.3 * GB), freedBytes: 250 * MB, note: null, keep: [], entries: [
      entry({ id: "env-a", label: "realm/fix-a", bytes: 900 * MB, freedBytes: 200 * MB }),
      entry({ id: "env-b", label: "realm/fix-b", bytes: 800 * MB, freedBytes: 60 * MB }),
      entry({ id: "env-c", label: "realm/wip", bytes: GB, freedBytes: 300 * MB, keptBecause: "Has 2 uncommitted files" }),
    ] },
    { kind: "browser", path: "/ud/Partitions", bytes: Math.round(2.7 * GB), freedBytes: 728 * MB, note: null, keep: [], entries: [entry({ id: "browser", label: "Work", detail: "persist:browser", bytes: 728 * MB, freedBytes: 728 * MB })] },
    { kind: "backups", path: "/home/backups", bytes: 0, freedBytes: 0, note: null, keep: [], entries: [] },
  ],
};

async function mount(over: FakeData = {}) {
  const api = fakeApi({ storageReport: REPORT, ...over });
  const store = createAppStore(api);
  await store.getState().boot();
  render(<StoreContext.Provider value={store}><StoragePanel /></StoreContext.Provider>);
  await screen.findByText(/Realm keeps/);
  return { api, store };
}

const cleanRow = (kind: string) => document.querySelector(`[data-storage-clean="${kind}"]`) as HTMLElement;

describe("Settings ▸ Storage", () => {
  it("draws where the total goes as one bar, a slice per kind that holds anything, in the chart palette", async () => {
    await mount();
    const slices = [...document.querySelectorAll<HTMLElement>(".sm-split > span")];
    // Backups hold nothing, so they get no sliver; the rest are as wide as their share.
    expect(slices.map((s) => s.style.background)).toEqual(["var(--series-1)", "var(--series-2)", "var(--series-3)"]);
    expect(slices.map((s) => Number(s.style.flexGrow))).toEqual([955 * MB, Math.round(5.3 * GB), Math.round(2.7 * GB)]);
    const key = screen.getByRole("list", { name: "Where it goes" });
    expect(within(key).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Realm's database955 MB", "Worktrees5.3 GB", "Browser data2.7 GB"]);
  });

  it("totals the rows, and says how much of it can be given back", async () => {
    await mount();
    expect(screen.getByText(/Realm keeps/).textContent).toBe("Realm keeps 8.9 GB on disk");
    expect(screen.getByText("1.1 GB of it can be given back below")).toBeInTheDocument();
    expect(within(cleanRow("worktrees")).getByText("2 worktrees, 250 MB")).toBeInTheDocument();
    expect(within(cleanRow("database")).getByText("120 MB")).toBeInTheDocument();
  });

  it("offers no button for a row with nothing to take", async () => {
    await mount();
    expect(within(cleanRow("backups")).getByRole("button", { name: "Delete…" })).toBeDisabled();
    expect(within(cleanRow("backups")).getByText("No backups")).toBeInTheDocument();
  });

  it("asks first, listing what goes and what stays, and takes only what it listed", async () => {
    const { api } = await mount();
    fireEvent.click(within(cleanRow("worktrees")).getByRole("button", { name: "Remove…" }));
    const sheet = screen.getByRole("dialog", { name: "Remove these worktrees?" });
    expect(api.calls.some((c) => c.startsWith("storageClean"))).toBe(false);
    const listed = within(sheet).getAllByRole("listitem").map((li) => li.getAttribute("data-entry"));
    expect(listed).toEqual(["env-a", "env-b"]);
    expect(within(sheet).getByText("Frees 250 MB in all")).toBeInTheDocument();
    expect(within(sheet).getByText("Stays: realm/wip: Has 2 uncommitted files.")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Remove 2 worktrees" }));
    await waitFor(() => expect(api.calls).toContain("storageClean:worktrees:env-a,env-b"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.calls).toContain("storageReport:true");
    await waitFor(() => expect(within(cleanRow("worktrees")).getByText("Removed 2 worktrees")).toBeInTheDocument());
  });

  it("does nothing on Cancel", async () => {
    const { api } = await mount();
    fireEvent.click(within(cleanRow("database")).getByRole("button", { name: "Compact…" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Compact realm.db?" })).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.calls.some((c) => c.startsWith("storageClean"))).toBe(false);
  });

  it("clears browser data through the app, by partition, never through the server", async () => {
    const asked: string[][] = [];
    (window as { realm?: unknown }).realm = { storage: { clearServiceWorkers: async (p: string[]) => { asked.push(p); return p; } } };
    const { api } = await mount();
    fireEvent.click(within(cleanRow("browser")).getByRole("button", { name: "Clear…" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear 1 profile" }));
    await waitFor(() => expect(asked).toEqual([["persist:browser"]]));
    expect(api.calls.some((c) => c.startsWith("storageClean"))).toBe(false);
    await waitFor(() => expect(within(cleanRow("browser")).getByText("Cleared 1 profile")).toBeInTheDocument());
  });

  it("says a profile the app could not clear stays", async () => {
    (window as { realm?: unknown }).realm = { storage: { clearServiceWorkers: async () => [] } };
    await mount();
    fireEvent.click(within(cleanRow("browser")).getByRole("button", { name: "Clear…" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Clear 1 profile" }));
    await waitFor(() => expect(within(cleanRow("browser")).getByText("1 profile kept: It could not be cleared")).toBeInTheDocument());
  });

  it("holds every cleanup while a measurement is out", async () => {
    const { api } = await mount();
    let release!: () => void;
    api.storageReport = () => new Promise((r) => { release = () => r(REPORT); });
    fireEvent.click(screen.getByRole("button", { name: "Measure again" }));
    await waitFor(() => expect(within(cleanRow("worktrees")).getByRole("button", { name: "Remove…" })).toBeDisabled());
    release();
    await waitFor(() => expect(within(cleanRow("worktrees")).getByRole("button", { name: "Remove…" })).toBeEnabled());
  });
});
