import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FILES_OPEN_IN_KEY, LINKS_OPEN_IN_KEY, MEETING_AUTO_START_KEY, MEETINGS_OPEN_KEY, PAGE_REF_IDS, POWER_PREVENT_SLEEP_KEY, TERMINALS_DOCK_KEY, UPDATES_AUTO_INSTALL_KEY, platformCapabilities } from "@realm/contracts";
import { SettingsPage } from "./SettingsPage";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, type FakeData } from "../../state/store.test-fakes";

const pageItem = item("set-s1", "s1", { kind: "settings-page", title: "Settings", refId: PAGE_REF_IDS["settings-page"] });

async function general(overrides: FakeData = {}, failRead?: string) {
  const api = fakeApi(overrides);
  if (failRead) {
    const getSetting = api.getSetting;
    api.getSetting = async (key) => { if (key === failRead) throw new Error("socket closed"); return getSetting(key); };
  }
  const store = createAppStore(api);
  await store.getState().boot();
  render(<StoreContext.Provider value={store}><SettingsPage item={pageItem} visible /></StoreContext.Provider>);
  return { api, store };
}

const AWAKE = "Keep the Mac awake while agents work";

describe("Keep the Mac awake while agents work", () => {
  it("is off until asked for, and turning it on reaches main at once as well as the stored row", async () => {
    // A laptop that will not sleep spends a battery nobody agreed to spend. THE default-on mutant.
    const { api, store } = await general();
    expect(screen.getByRole("switch", { name: AWAKE })).not.toBeChecked();
    fireEvent.click(screen.getByRole("switch", { name: AWAKE }));
    await waitFor(() => expect(store.getState().preventSleep).toBe(true));
    expect(api.calls).toContain(`setSetting:${POWER_PREVENT_SLEEP_KEY}=true`);
    // THE stored-only mutant: main hears about it at the next connect, a turn already running stays
    // free to be slept through.
    expect(api.calls).toContain("setPreventSleep:true");
  });

  it("tells main what was saved when the window boots", async () => {
    const { api } = await general({ settings: { [POWER_PREVENT_SLEEP_KEY]: true } });
    expect(screen.getByRole("switch", { name: AWAKE })).toBeChecked();
    expect(api.calls).toContain("setPreventSleep:true");
  });
});

const AUTO_INSTALL = "Install updates automatically";

describe("Install updates automatically", () => {
  it("is on for a home that never chose, and main hears so when the window boots", async () => {
    const { api } = await general();
    expect(screen.getByRole("switch", { name: AUTO_INSTALL })).toBeChecked();
    expect(api.calls).toContain("setAutoInstallUpdates:true");
  });

  it("turning it off is stored and reaches main at once", async () => {
    const { api, store } = await general();
    fireEvent.click(screen.getByRole("switch", { name: AUTO_INSTALL }));
    await waitFor(() => expect(store.getState().autoInstallUpdates).toBe(false));
    expect(api.calls).toContain(`setSetting:${UPDATES_AUTO_INSTALL_KEY}=false`);
    expect(api.calls).toContain("setAutoInstallUpdates:false");
  });

  it("stays off when it was saved off", async () => {
    const { api } = await general({ settings: { [UPDATES_AUTO_INSTALL_KEY]: false } });
    expect(screen.getByRole("switch", { name: AUTO_INSTALL })).not.toBeChecked();
    expect(api.calls).toContain("setAutoInstallUpdates:false");
    expect(api.calls).not.toContain("setAutoInstallUpdates:true");
  });

  it("tells main nothing when the stored value could not be read", async () => {
    // MUTANT: read a failure as an unset key, and a stored "off" reaches main as on.
    const { api } = await general({ settings: { [UPDATES_AUTO_INSTALL_KEY]: false } }, UPDATES_AUTO_INSTALL_KEY);
    expect(api.calls.filter((c) => c.startsWith("setAutoInstallUpdates"))).toEqual([]);
  });
});

const MEETINGS = "Open the meeting when it starts";

describe("Open the meeting when it starts", () => {
  const row = () => within(screen.getByRole("switch", { name: MEETINGS }).closest("li")!);

  it("is on until turned off, and turning it off reaches main at once as well as the stored row", async () => {
    const { api, store } = await general();
    expect(screen.getByRole("switch", { name: MEETINGS })).toBeChecked();
    // THE boot mutant: main reads the stored value only when it connects.
    expect(api.calls).toContain("setOpensMeetings:true");
    fireEvent.click(screen.getByRole("switch", { name: MEETINGS }));
    await waitFor(() => expect(store.getState().opensMeetings).toBe(false));
    expect(api.calls).toContain(`setSetting:${MEETINGS_OPEN_KEY}=false`);
    expect(api.calls).toContain("setOpensMeetings:false");
  });

  it("stays off when it was saved off", async () => {
    const { api } = await general({ settings: { [MEETINGS_OPEN_KEY]: false } });
    expect(screen.getByRole("switch", { name: MEETINGS })).not.toBeChecked();
    expect(api.calls).toContain("setOpensMeetings:false");
  });

  it("with calendar access, says what else it does and offers nothing to press", async () => {
    await general();
    await waitFor(() => expect(row().getByText("With a notification two minutes before")).toBeInTheDocument());
    expect(row().queryByRole("button")).toBeNull();
  });

  it("before macOS has been asked, says so, and asks only when the button is pressed", async () => {
    const { api } = await general({ calendarAccess: "notDetermined" });
    await waitFor(() => expect(row().getByText(/has not asked macOS for your calendar yet/)).toBeInTheDocument());
    // THE ask-on-open mutant: the page opening must never be what raises the prompt.
    expect(api.calls).not.toContain("askForCalendar");
    fireEvent.click(row().getByRole("button", { name: "Ask macOS" }));
    await waitFor(() => expect(api.calls).toContain("askForCalendar"));
    expect(row().queryByRole("button", { name: "Open System Settings" })).toBeNull();
  });

  it("shows the answer when macOS gives it", async () => {
    const { api } = await general({ calendarAccess: "notDetermined" });
    await waitFor(() => expect(row().getByRole("button", { name: "Ask macOS" })).toBeInTheDocument());
    act(() => api.emitCalendarAccess("full"));
    await waitFor(() => expect(row().queryByRole("button")).toBeNull());
    expect(row().getByText("With a notification two minutes before")).toBeInTheDocument();
  });

  it.each([
    ["denied", /not letting Realm read your calendar/],
    ["writeOnly", /add events but not read them/],
  ] as const)("after macOS said %s, points at System Settings and never asks again", async (access, says) => {
    const { api } = await general({ calendarAccess: access });
    await waitFor(() => expect(row().getByText(says)).toBeInTheDocument());
    expect(row().queryByRole("button", { name: "Ask macOS" })).toBeNull();
    fireEvent.click(row().getByRole("button", { name: "Open System Settings" }));
    await waitFor(() => expect(api.calls).toContain("openCalendarSettings"));
    expect(api.calls).not.toContain("askForCalendar");
  });

  it("on a Mac that restricts the calendar, says so and offers nothing that cannot work", async () => {
    await general({ calendarAccess: "restricted" });
    await waitFor(() => expect(row().getByText(/does not let apps read the calendar/)).toBeInTheDocument());
    expect(row().queryByRole("button")).toBeNull();
  });

  it("says nothing about access while it is off: nothing is reading the calendar", async () => {
    const { api, store } = await general({ settings: { [MEETINGS_OPEN_KEY]: false }, calendarAccess: "denied" });
    await waitFor(() => expect(row().getByText("With a notification two minutes before")).toBeInTheDocument());
    expect(row().queryByRole("button")).toBeNull();
    // The access the store last heard is not shown either: the switch going off does not wait for main.
    act(() => api.emitCalendarAccess("denied"));
    expect(store.getState().calendarAccess).toBe("denied");
    expect(row().queryByRole("button")).toBeNull();
  });

  it("reads the access again when the window comes back to the front", async () => {
    const { api } = await general({ calendarAccess: "denied" });
    await waitFor(() => expect(row().getByRole("button", { name: "Open System Settings" })).toBeInTheDocument());
    api.data.calendarAccess = "full";
    fireEvent.focus(window);
    await waitFor(() => expect(row().queryByRole("button")).toBeNull());
  });

  it("is not drawn where there is no calendar to read", async () => {
    (window as { realm?: unknown }).realm = { capabilities: platformCapabilities("linux") };
    try {
      await general();
      expect(screen.queryByRole("switch", { name: MEETINGS })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Meetings" })).toBeNull();
    } finally {
      delete (window as { realm?: unknown }).realm;
    }
  });
});

describe("Session terminal", () => {
  const edges = () => within(screen.getByRole("group", { name: "Session terminal" }));

  it("opens on the right until someone moves it, and the choice is written", async () => {
    const { api, store } = await general();
    expect(edges().getByRole("radio", { name: "Right" })).toBeChecked();
    fireEvent.click(edges().getByRole("radio", { name: "Bottom" }));
    await waitFor(() => expect(store.getState().terminalDock).toBe("bottom"));
    expect(api.calls).toContain(`setSetting:${TERMINALS_DOCK_KEY}=bottom`);
  });

  it("renders a saved Bottom, and reads a value it does not know as Right", async () => {
    await general({ settings: { [TERMINALS_DOCK_KEY]: "bottom" } });
    expect(edges().getByRole("radio", { name: "Bottom" })).toBeChecked();
    const api = fakeApi({ settings: { [TERMINALS_DOCK_KEY]: "left" } });
    const store = createAppStore(api);
    await store.getState().boot();
    expect(store.getState().terminalDock).toBe("right");
  });
});

describe("Open files in", () => {
  const select = () => screen.getByRole("combobox", { name: "Open files in" }) as HTMLSelectElement;

  it("lists only the editors this Mac has, the first chosen until someone picks, and Realm for none", async () => {
    const { api, store } = await general({ editors: [{ id: "cursor", name: "Cursor" }, { id: "zed", name: "Zed" }] });
    expect([...select().options].map((o) => o.textContent)).toEqual(["Cursor", "Zed", "Realm"]);
    expect(select().value).toBe("cursor");
    fireEvent.change(select(), { target: { value: "zed" } });
    await waitFor(() => expect(store.getState().openFilesIn).toBe("zed"));
    expect(api.calls).toContain(`setSetting:${FILES_OPEN_IN_KEY}=zed`);
  });

  it("keeps a choice whose editor has gone, and says so, rather than showing another", async () => {
    await general({ editors: [{ id: "cursor", name: "Cursor" }], settings: { [FILES_OPEN_IN_KEY]: "xcode" } });
    expect(select().value).toBe("xcode");
    expect(select().selectedOptions[0]!.textContent).toBe("Xcode — not installed");
  });

  it("on a Mac with none of them, offers no control and says why", async () => {
    // THE disabled-control mutant: draw an empty select, which invites someone to work out how to
    // fill it. Where the owner has said nothing, show nothing — and here, one sentence.
    await general({ editors: [] });
    expect(screen.queryByRole("combobox", { name: "Open files in" })).toBeNull();
    expect(screen.getByText(/none of Cursor, VS Code, Zed or Xcode/)).toBeInTheDocument();
  });
});

describe("Open links in", () => {
  const choices = () => within(screen.getByRole("group", { name: "Open links in" }));

  it("is the default browser until someone picks, and a pick is written and told to main", async () => {
    const { api, store } = await general();
    expect(choices().getByRole("radio", { name: "Default browser" })).toBeChecked();
    expect(api.calls).toContain("setLinksOpenIn:default");
    fireEvent.click(choices().getByRole("radio", { name: "Realm Browser" }));
    await waitFor(() => expect(store.getState().linksOpenIn).toBe("realm"));
    expect(api.calls).toContain(`setSetting:${LINKS_OPEN_IN_KEY}=realm`);
    // THE stored-only mutant: main routes the clicks, so main has to hear it now, not at a restart.
    expect(api.calls).toContain("setLinksOpenIn:realm");
  });

  it("tells main what was saved when the window boots, and reads a value it does not know as the default", async () => {
    const { api } = await general({ settings: { [LINKS_OPEN_IN_KEY]: "realm" } });
    expect(choices().getByRole("radio", { name: "Realm Browser" })).toBeChecked();
    expect(api.calls).toContain("setLinksOpenIn:realm");
    const store = createAppStore(fakeApi({ settings: { [LINKS_OPEN_IN_KEY]: "firefox" } }));
    await store.getState().boot();
    expect(store.getState().linksOpenIn).toBe("default");
  });
});

describe("About", () => {
  it("opens Realm's repository: a bug report with the running version filled in, an idea, and the page itself", async () => {
    await general({ updateStatus: { version: "2.7.0", state: { kind: "up-to-date" } } });
    // THE mutant: a report that leaves the version for the person to look up. Filled in once the
    // updater has said which version this is.
    await waitFor(() => expect(screen.getByRole("link", { name: "Report a bug" }))
      .toHaveAttribute("href", "https://github.com/31Carlton7/realm/issues/new?template=bug.yml&version=2.7.0"));
    expect(screen.getByRole("link", { name: "Request a feature" })).toHaveAttribute("href", "https://github.com/31Carlton7/realm/issues/new?template=feature.yml");
    for (const name of ["Star Realm on GitHub", "Realm on GitHub"]) {
      const link = screen.getByRole("link", { name });
      expect(link).toHaveAttribute("href", "https://github.com/31Carlton7/realm");
      // A link leaves through main's window-open handler, which takes it to the browser Links names.
      expect(link).toHaveAttribute("target", "_blank");
    }
  });
});

const STARTS_ASSISTANT = "Start the assistant when a call starts";

describe("Start the assistant when a call starts", () => {
  it("is off until turned on, and turning it on reaches main at once as well as the stored row", async () => {
    const { api, store } = await general();
    expect(screen.getByRole("switch", { name: STARTS_ASSISTANT })).not.toBeChecked();
    fireEvent.click(screen.getByRole("switch", { name: STARTS_ASSISTANT }));
    await waitFor(() => expect(store.getState().startsAssistant).toBe(true));
    expect(api.calls).toContain(`setSetting:${MEETING_AUTO_START_KEY}=true`);
    expect(api.calls).toContain("setStartsAssistant:true");
  });

  it("stays on when it was saved on", async () => {
    await general({ settings: { [MEETING_AUTO_START_KEY]: true } });
    expect(screen.getByRole("switch", { name: STARTS_ASSISTANT })).toBeChecked();
  });

  it("says a calendar meeting starts it only while Open the meeting when it starts is on", async () => {
    await general();
    const row = screen.getByRole("switch", { name: STARTS_ASSISTANT }).closest("li")!;
    expect(row.title).toContain("or a calendar meeting starts while Open the meeting when it starts is on,");
    expect(row.title).not.toMatch(/^When a calendar meeting starts/);
  });

  it("says it waits for the first-run sheet", async () => {
    await general();
    const row = screen.getByRole("switch", { name: STARTS_ASSISTANT }).closest("li")!;
    expect(row.textContent).toContain("Only after you have accepted the assistant's first-run sheet");
  });
});

describe("Sub-agents", () => {
  it("is one section holding both rows, the nesting row first", async () => {
    await general();
    expect(screen.getAllByRole("heading", { name: "Sub-agents" })).toHaveLength(1);
    const nest = screen.getByRole("switch", { name: "Sub-agents can start their own" });
    const answer = screen.getByRole("switch", { name: "Let leads answer their sub-agents" });
    expect(nest.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // #1603's row stays off until chosen.
    expect(answer).not.toBeChecked();
  });
});
