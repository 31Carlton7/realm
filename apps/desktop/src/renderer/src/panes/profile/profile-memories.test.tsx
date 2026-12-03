import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PAGE_REF_IDS, type MemoryLibraryFile } from "@realm/contracts";
import { ProfilePage } from "./ProfilePage";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, type FakeData } from "../../state/store.test-fakes";

const REPO = "realm-repo-profile-p1";
const memory = (title: string, type: string | null, o: Partial<MemoryLibraryFile> = {}): MemoryLibraryFile => ({
  id: `${REPO}:${title}.md`, sourceId: REPO, path: `/x/${title}.md`, rel: `${title}.md`, displayPath: `/x/${title}.md`, title, description: `About ${title}`, type,
  folder: null, index: false, notLoaded: 0, updatedAt: Date.now() - 2 * 86_400_000, size: 10, match: null,
  text: "", body: "", frontmatter: [], links: [], readBy: [], external: false, writable: true, deletable: true, note: null, ...o,
});
const FILES = [memory("Role", "user"), memory("Commit narrowly", "feedback"), memory("Ship when green", "feedback"), memory("Acme API", "project"), memory("Dashboard", "reference"),
  memory("MEMORY", null, { index: true })];

async function openMemory(overrides: FakeData = {}) {
  const api = fakeApi({ memoryFiles: FILES, ...overrides }); const store = createAppStore(api); await store.getState().boot();
  render(<StoreContext.Provider value={store}><ProfilePage item={item("pg", "s1", { kind: "profile-page", title: "Profile", refId: PAGE_REF_IDS["profile-page"] })} visible /></StoreContext.Provider>);
  fireEvent.click(screen.getByRole("radio", { name: "Memory" }));
  await screen.findByRole("button", { name: /^Open Role in the Library/ });
  return { api, store };
}

const chip = (name: RegExp) => screen.getByRole("button", { name });

describe("ProfilePage · Memory · the memories", () => {
  it("draws one row per memory, without the index, and counts the header and every chip from them", async () => {
    await openMemory();
    expect(screen.getAllByRole("button", { name: /in the Library$/ })).toHaveLength(5);
    const header = screen.getByText("Memories").parentElement!;
    expect(within(header).getByText("5")).toBeInTheDocument();
    expect(chip(/^All/)).toHaveTextContent("All 5");
    expect(chip(/^About you/)).toHaveTextContent("About you 1");
    expect(chip(/^Feedback/)).toHaveTextContent("Feedback 2");
    expect(chip(/^Projects/)).toHaveTextContent("Projects 1");
    expect(chip(/^References/)).toHaveTextContent("References 1");
  });

  it("shows only a type's rows when its chip is chosen, as many as the chip says", async () => {
    await openMemory();
    fireEvent.click(chip(/^Feedback/));
    expect(screen.getAllByRole("button", { name: /in the Library$/ })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^Open Role/ })).toBeNull();
  });

  it("searches the memories", async () => {
    await openMemory();
    fireEvent.change(screen.getByRole("textbox", { name: "Search memories" }), { target: { value: "acme" } });
    expect(screen.getAllByRole("button", { name: /in the Library$/ })).toHaveLength(1);
    // The chips keep counting the whole list, not the search.
    expect(chip(/^All/)).toHaveTextContent("All 5");
  });

  it("opens the Library's Memory section from a row and from Write memory", async () => {
    const { store } = await openMemory();
    fireEvent.click(screen.getByRole("button", { name: /^Open Role/ }));
    await waitFor(() => expect(store.getState().libraryTab.s1).toBe("memory"));
    expect(store.getState().memoryLibraryFocus).toBe(`${REPO}:Role.md`);
    fireEvent.click(screen.getByRole("button", { name: "Write memory" }));
    await waitFor(() => expect(store.getState().memoryLibraryFocus).toBeNull());
    await waitFor(() => expect(store.getState().pageOverlay).toMatchObject({ kind: "library-page" }));
  });

  it("says so when the repo holds no memories", async () => {
    const api = fakeApi({ memoryFiles: [] }); const store = createAppStore(api); await store.getState().boot();
    render(<StoreContext.Provider value={store}><ProfilePage item={item("pg", "s1", { kind: "profile-page", title: "Profile", refId: PAGE_REF_IDS["profile-page"] })} visible /></StoreContext.Provider>);
    fireEvent.click(screen.getByRole("radio", { name: "Memory" }));
    expect(await screen.findByText("No memories yet")).toBeInTheDocument();
    expect(chip(/^All/)).toHaveTextContent("All 0");
  });

  it("keeps the standing notes behind their row, open at once when they hold something", async () => {
    await openMemory({ profileMemoryDocs: { p1: "profile-wide context" } });
    expect(await screen.findByRole("textbox", { name: "Work memory document" })).toHaveValue("profile-wide context");
  });
});
