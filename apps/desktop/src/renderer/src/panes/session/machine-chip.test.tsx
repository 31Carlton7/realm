import { describe, expect, it } from "vitest";
import { render, fireEvent, waitFor, act, within, screen } from "@testing-library/react";
import type { ComputerRealm, Host, HostProject } from "@realm/contracts";
import { StoreContext, createAppStore, useApp } from "../../state/store";
import { ComputerOlderSheet } from "../../components/AddComputerSheet";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";

const here: Host = { id: "local", kind: "mac", driver: null, name: "This Mac", machine: "Studio · M4 Max", region: null, state: null, pauseKind: null, available: true };
const gpu: Host = { id: "h1", kind: "gcp", driver: { name: "Google Cloud", logo: "googleCloud" }, name: "acme-gpu-1", machine: null, region: "us-central1", state: "running", pauseKind: "stop", available: false };

/** The app's sheet slot, for the one sheet the chip opens itself. */
function Ask() {
  const sheet = useApp((s) => s.sheet);
  return sheet?.kind === "computer-older" ? <ComputerOlderSheet sessionId={sheet.sessionId} hostId={sheet.hostId} name={sheet.name} realm={sheet.realm} /> : null;
}

/** The machine chip under the prompter, opened: every computer on two lines, this Mac checked, the
 *  cloud hosts greyed under their own head, and "Add a computer…" at the foot. */
async function mount(hosts: Host[], o: { lastEventSeq?: number; host?: string; computerRealm?: Record<string, ComputerRealm>; hostProjects?: Record<string, HostProject[]> } = {}) {
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "idle", title: "Train the model", lastEventSeq: o.lastEventSeq ?? 0, host: o.host ?? "local" })],
    items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Train the model" })] },
    computerRealm: o.computerRealm, hostProjects: o.hostProjects,
  });
  api.listHosts = async () => hosts;
  const store = createAppStore(api);
  await store.getState().boot();
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={item("i1", "s1", { kind: "session", refId: "se1", title: "Train the model" })} visible />
      <Ask />
    </StoreContext.Provider>,
  );
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  const chip = await waitFor(() => {
    const c = document.querySelector<HTMLButtonElement>(".strip-machine");
    expect(c).not.toBeNull();
    return c!;
  });
  return { store, chip, api };
}

const lab: Host = { ...gpu, id: "h4", kind: "existing", driver: { name: "A computer you have", logo: "linux" }, name: "lab", region: null, available: true };
const webApp: HostProject = { id: "p1", name: "web-app", path: "/home/realm/web-app", environmentId: null };

async function pick(chip: HTMLElement, name: string) {
  fireEvent.click(chip);
  const menu = await waitFor(() => document.querySelector<HTMLElement>(".machine-menu")!);
  fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name }));
}

describe("machine chip", () => {
  it("names the computer the session runs on and opens onto every computer it could", async () => {
    const { chip } = await mount([here, gpu]);
    expect(chip.textContent).toContain("This Mac");
    // What the Apple's lift onto the label's baseline is written against (prompter.css): a 12px mark
    // in the chip's brand slot, in the under-strip.
    const mark = chip.querySelector('.chip-brand > svg[data-brand="apple"]');
    expect(mark?.getAttribute("height")).toBe("12");
    expect(chip.closest(".composer-understrip")).not.toBeNull();
    fireEvent.click(chip);
    const menu = await waitFor(() => document.querySelector<HTMLElement>(".machine-menu")!);
    // The menu's rows keep their 20px Apple, outside the chip, so the lift never reaches them.
    const row = menu.querySelector('svg[data-brand="apple"]');
    expect(row?.getAttribute("height")).toBe("20");
    expect(row?.closest(".strip-machine")).toBeNull();
    const mac = within(menu).getByRole("menuitemcheckbox", { name: "This Mac" });
    expect(mac.getAttribute("aria-checked")).toBe("true");
    expect(mac.textContent).toContain("Studio · M4 Max");
    const cloud = within(menu).getByRole("menuitemcheckbox", { name: "acme-gpu-1" });
    expect(cloud).toHaveProperty("disabled", true);
    expect(cloud.textContent).toContain("Google Cloud · us-central1 · Running");
    expect(within(menu).getByRole("group", { name: "Cloud" })).toBeTruthy();
  });

  // A narrow pane drops this Mac's chip and keeps another computer's mark (connections.css, pinned in
  // styles.test.ts); the class is what that rule keys on, and the name rides on the chip's own name.
  it("marks a session on another computer so a narrow pane keeps its chip, and names the computer for VoiceOver", async () => {
    const { chip: mac } = await mount([here, lab]);
    expect(mac.classList.contains("strip-elsewhere")).toBe(false);
    expect(mac.getAttribute("aria-label")).toBe("Computer: This Mac");
    document.body.innerHTML = "";
    const { chip: away } = await mount([here, lab], { host: "h4", lastEventSeq: 3 });
    expect(away.classList.contains("strip-elsewhere")).toBe(true);
    expect(away.getAttribute("aria-label")).toBe("Computer: lab");
    expect(away.getAttribute("title")).toBe("Runs on lab");
    expect(away.querySelector('.chip-brand svg[data-brand="linux"]')).not.toBeNull();
  });

  it("lists this Mac alone, with no cloud head, where no cloud host is recorded", async () => {
    const { chip } = await mount([here]);
    fireEvent.click(chip);
    const menu = await waitFor(() => document.querySelector<HTMLElement>(".machine-menu")!);
    expect(within(menu).getAllByRole("menuitemcheckbox")).toHaveLength(1);
    expect(within(menu).queryByRole("group", { name: "Cloud" })).toBeNull();
  });

  it("names and marks a cloud host as its driver says, and a host whose driver is not known plainly", async () => {
    const box: Host = { ...gpu, id: "h2", kind: "aws", driver: { name: "AWS", logo: "aws" }, name: "build-box", region: "us-east-1" };
    const other: Host = { ...gpu, id: "h3", kind: "hetzner", driver: null, name: "acme-box", region: "fsn1" };
    const { chip } = await mount([here, box, other]);
    fireEvent.click(chip);
    const menu = await waitFor(() => document.querySelector<HTMLElement>(".machine-menu")!);
    const aws = within(menu).getByRole("menuitemcheckbox", { name: "build-box" });
    expect(aws.textContent).toContain("AWS · us-east-1 · Running");
    expect(aws.querySelector('svg[data-brand="aws"]')).not.toBeNull();
    const unknown = within(menu).getByRole("menuitemcheckbox", { name: "acme-box" });
    expect(unknown.textContent).toContain("fsn1 · Running");
  });

  it("opens the Add a computer sheet from the menu's foot", async () => {
    const { store, chip } = await mount([here]);
    fireEvent.click(chip);
    const menu = await waitFor(() => document.querySelector<HTMLElement>(".machine-menu")!);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Add a computer…" }));
    expect(store.getState().sheet).toEqual({ kind: "add-computer" });
  });

  it("puts an untouched session on the computer picked, then on a project there from the chip beside it", async () => {
    const { store, chip, api } = await mount([here, lab], { hostProjects: { h4: [webApp] } });
    await pick(chip, "lab");
    await waitFor(() => expect(store.getState().sessions.se1?.host).toBe("h4"));
    expect(api.calls).toContain("computerVersion:h4");
    expect(api.calls).toContain("setSessionHost:se1=h4:");
    expect(document.querySelector(".strip-machine")?.textContent).toContain("lab");
    const project = await waitFor(() => {
      const c = document.querySelector<HTMLButtonElement>(".strip-host-project");
      expect(c?.textContent).toContain("No project yet");
      expect(c?.getAttribute("title")).toBe("No project on lab yet");
      return c!;
    });
    await waitFor(() => expect(store.getState().hostProjects.h4).toEqual([webApp]));
    fireEvent.click(project);
    const menu = await waitFor(() => {
      const m = [...document.querySelectorAll<HTMLElement>(".machine-menu")].find((n) => within(n).queryByRole("group", { name: "Project on lab" }));
      expect(m).toBeDefined();
      return m!;
    });
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "web-app" }));
    await waitFor(() => expect(document.querySelector(".strip-host-project")?.textContent).toContain("web-app"));
    expect(api.calls).toContain("setSessionHost:se1=h4:p1");
    expect(document.querySelector(".strip-host-project")?.getAttribute("title")).toBe(`Project on lab: ${webApp.path}`);
  });

  it("asks before a session goes to a computer with an older Realm, and goes as it is when told to", async () => {
    const { store, chip, api } = await mount([here, lab], { computerRealm: { h4: { version: "3.1.0", protocol: 2, fit: "older" } } });
    await pick(chip, "lab");
    const ask = await waitFor(() => screen.getByRole("dialog", { name: "Update Realm on lab first?" }));
    expect(ask.textContent).toContain("lab has Realm 3.1.0, older than this Mac's.");
    expect(store.getState().sessions.se1?.host).toBe("local");
    fireEvent.click(within(ask).getByRole("button", { name: "Use it anyway" }));
    await waitFor(() => expect(store.getState().sessions.se1?.host).toBe("h4"));
    expect(api.calls).not.toContain("computerUpdate:h4:");
  });

  it("updates Realm on an older computer when asked to, and shows the update going", async () => {
    const { store, chip, api } = await mount([here, lab], { computerRealm: { h4: { version: "3.1.0", protocol: 2, fit: "older" } } });
    await pick(chip, "lab");
    const ask = await waitFor(() => screen.getByRole("dialog", { name: "Update Realm on lab first?" }));
    fireEvent.click(within(ask).getByRole("button", { name: "Update Realm on it" }));
    await waitFor(() => expect(store.getState().sheet).toEqual({ kind: "add-computer", hostId: "h4", name: "lab" }));
    expect(api.calls).toContain("computerUpdate:h4:");
    expect(store.getState().sessions.se1?.host).toBe("h4");
  });

  it("says this Mac needs the update when the computer's Realm is newer than it can talk to", async () => {
    const { store, chip } = await mount([here, lab], { computerRealm: { h4: { version: "4.0.0", protocol: 3, fit: "update-mac" } } });
    await pick(chip, "lab");
    const ask = await waitFor(() => screen.getByRole("dialog", { name: "Update this Mac first" }));
    expect(within(ask).queryByRole("button", { name: "Use it anyway" })).toBeNull();
    fireEvent.click(within(ask).getByRole("button", { name: "OK" }));
    expect(store.getState().sessions.se1?.host).toBe("local");
  });

  it("keeps a session that has run on its computer", async () => {
    const { chip, api } = await mount([here, lab], { lastEventSeq: 3 });
    fireEvent.click(chip);
    const menu = await waitFor(() => document.querySelector<HTMLElement>(".machine-menu")!);
    const row = within(menu).getByRole("menuitemcheckbox", { name: "lab" });
    expect(row).toHaveProperty("disabled", true);
    expect(row.getAttribute("title")).toBe("A session stays on the computer it started on");
    fireEvent.click(row);
    expect(api.calls.some((c) => c.startsWith("setSessionHost") || c.startsWith("computerVersion"))).toBe(false);
  });
});
