import { describe, expect, it } from "vitest";
import { createAppStore } from "../../state/store";
import { fakeApi, space } from "../../state/store.test-fakes";

/** The sidebar's remembered choice (Plan 27's store block): the lens. */
async function booted(settings: Record<string, unknown> = {}) {
  const api = fakeApi({ settings, spaces: [space("s1", "p1", "Versed"), space("s2", "p1", "Homework")] });
  const store = createAppStore(api);
  await store.getState().boot();
  return { api, store };
}

describe("the sidebar's remembered choices", () => {

  it("reads anything else a settings file holds as the resting state", async () => {
    for (const lens of ["sideways", 7, null] as const) {
      const { store } = await booted({ "ui.sidebarLens": lens });
      await store.getState().hydrateSidebarPrefs();
      expect(store.getState().sidebarLens, `lens ${JSON.stringify(lens)}`).toBe("spaces");
    }
  });

  it("lets a choice made while the settings are read win over what they said", async () => {
    const { store } = await booted({ "ui.sidebarLens": "spaces" });
    // The read is in flight when the person picks: the pick lands before it answers.
    const reading = store.getState().hydrateSidebarPrefs();
    await store.getState().setSidebarLens("recent");
    await reading;
    expect(store.getState().sidebarLens).toBe("recent");
  });
});

describe("how the column groups its sessions", () => {
  it("reads the grouping it was left on, and anything it does not know as Project", async () => {
    // THE MUTANTS: the setting never read; a stray value taken as a grouping.
    for (const [stored, read] of [["teammate", "teammate"], ["host", "host"], ["sort", "project"], [3, "project"], [null, "project"]] as const) {
      const { store } = await booted({ "ui.sidebarGroupBy": stored });
      await store.getState().hydrateSidebarPrefs();
      expect(store.getState().sessionGrouping, `stored ${JSON.stringify(stored)}`).toBe(read);
    }
  });

  it("writes a pick down, and a pick made while the settings are read wins", async () => {
    const { api, store } = await booted({ "ui.sidebarGroupBy": "host" });
    const reading = store.getState().hydrateSidebarPrefs();
    await store.getState().setSessionGrouping("teammate");
    await reading;
    expect(store.getState().sessionGrouping).toBe("teammate");
    expect(api.data.settings["ui.sidebarGroupBy"]).toBe("teammate");
  });
});

describe("the Team list's dividers", () => {
  it("are off until chosen, read back once chosen, and a choice made while they are read wins", async () => {
    // THE MUTANTS: the setting never read; the read overwriting a pick made while it was out; the pick never written.
    const fresh = await booted();
    await fresh.store.getState().hydrateTeamGroupFolds();
    expect(fresh.store.getState().teamDividers).toBe(false);
    expect(fresh.api.data.settings["ui.sidebarTeamDividers"]).toBeUndefined();

    const { store } = await booted({ "ui.sidebarTeamDividers": true });
    await store.getState().hydrateTeamGroupFolds();
    expect(store.getState().teamDividers).toBe(true);

    const racing = await booted({ "ui.sidebarTeamDividers": true });
    const reading = racing.store.getState().hydrateTeamGroupFolds();
    await racing.store.getState().setTeamDividers(false);
    await reading;
    expect(racing.store.getState().teamDividers).toBe(false);
    expect(racing.api.data.settings["ui.sidebarTeamDividers"]).toBe(false);
  });
});

describe("the side each space's list shows", () => {
  it("reads only Scheduled picks, and writes a pick back to Sessions by leaving its space out", async () => {
    // THE MUTANTS: the setting never read; a stray value taken as a side; Sessions written as an entry.
    const { api, store } = await booted({ "ui.sidebarSides": { s1: "scheduled", s2: "sideways" } });
    await store.getState().hydrateSidebarPrefs();
    expect(store.getState().sidebarSides).toEqual({ s1: "scheduled" });
    await store.getState().setSidebarSide("s2", "scheduled");
    await store.getState().setSidebarSide("s1", "sessions");
    expect(api.data.settings["ui.sidebarSides"]).toEqual({ s2: "scheduled" });
  });

  it("lets a pick made while the settings are read win", async () => {
    const { store } = await booted({ "ui.sidebarSides": { s1: "scheduled" } });
    const reading = store.getState().hydrateSidebarPrefs();
    await store.getState().setSidebarSide("s2", "scheduled");
    await reading;
    expect(store.getState().sidebarSides).toEqual({ s2: "scheduled" });
  });
});
