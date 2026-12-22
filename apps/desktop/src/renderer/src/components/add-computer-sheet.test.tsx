import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CloudStatus } from "@realm/contracts";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, type FakeData } from "../state/store.test-fakes";
import { AddComputerSheet } from "./AddComputerSheet";

async function mount(overrides: FakeData = {}, tweak: (api: ReturnType<typeof fakeApi>) => void = () => {}) {
  const api = fakeApi(overrides);
  tweak(api);
  const listHosts = api.listHosts;
  api.listHosts = async () => { api.calls.push("listHosts"); return listHosts(); };
  const store = createAppStore(api);
  await store.getState().boot();
  store.getState().openSheet({ kind: "add-computer" });
  render(<StoreContext.Provider value={store}><AddComputerSheet /></StoreContext.Provider>);
  await waitFor(() => expect(api.calls).toContain("cloudStatus"));
  return { api, store };
}

const row = (name: string) => within(screen.getByText(name).closest("li")!);

afterEach(cleanup);

describe("Add a computer sheet", () => {
  it("says only what a cloud machine does in this build: no session runs on it, so nothing wakes on send", async () => {
    await mount();
    await row("Blaxel").findByText("A sandbox in your own workspace that pauses by itself when idle.");
    expect(screen.queryByText(/wakes on send|wake/i)).toBeNull();
  });

  it("adds a Blaxel sandbox from its row, after the confirm names the shape and the price", async () => {
    const { api, store } = await mount();
    const add = await row("Blaxel").findByRole("button", { name: "Add" });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox?" }));
    expect(sheet.getByText("8 GB memory, 50 GB volume, us-pdx-1, in your-team.")).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("cloudAddHost"))).toBe(false);
    fireEvent.click(sheet.getByRole("button", { name: "Add sandbox" }));
    await waitFor(() => expect(store.getState().sheet).toBeNull());
    expect(api.calls).toContain(`cloudAddHost:blaxel:${store.getState().activeSpaceId}`);
    // The machine chip reads hosts on its own, so it is asked again once the machine is made.
    expect(api.calls.slice(api.calls.indexOf(`cloudAddHost:blaxel:${store.getState().activeSpaceId}`))).toContain("listHosts");
  });

  it("leaves a sheet opened while the machine was being made", async () => {
    const { api, store } = await mount();
    let made = () => {};
    const addHost = api.cloudAddHost;
    api.cloudAddHost = async (...args) => { await new Promise<void>((r) => { made = r; }); return addHost(...args); };
    const add = await row("Blaxel").findByRole("button", { name: "Add" });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    fireEvent.click(screen.getByRole("button", { name: "Add sandbox" }));
    store.getState().openSheet({ kind: "new-space" });
    made();
    await waitFor(() => expect(row("Blaxel").getByRole("button", { name: "Add" })).toBeEnabled());
    expect(store.getState().sheet).toEqual({ kind: "new-space" });
  });

  it("Back from the confirm makes nothing and returns to the list", async () => {
    const { api } = await mount();
    const add = await row("AWS").findByRole("button", { name: "Add" });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    const sheet = within(screen.getByRole("dialog", { name: "Add an AWS instance?" }));
    expect(sheet.getByText(/until you remove it\. Realm can't run sessions on it yet\.$/)).toBeInTheDocument();
    expect(sheet.queryByText(/stops? (itself|after|when)|idle/i)).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog", { name: "Add a computer" })).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("cloudAddHost"))).toBe(false);
  });

  it("sends Google Cloud to Settings ▸ Devices until a project is chosen", async () => {
    const { store } = await mount();
    const open = await row("Google Cloud").findByRole("button", { name: "Open Settings" });
    expect(row("Google Cloud").getByText("Choose its billing account and project in Settings first.")).toBeInTheDocument();
    fireEvent.click(open);
    expect(store.getState().sheet).toBeNull();
    expect(store.getState().settingsPageTab).toBe("devices");
  });

  it("signed out: says how to sign in and offers Check again, not Add", async () => {
    const base = fakeApi().data.cloud;
    const cloud: CloudStatus = { ...base, blaxel: { ...base.blaxel, workspace: null, problem: "Not signed in to Blaxel. Run bl login in Terminal." } };
    const { api } = await mount({ cloud });
    await row("Blaxel").findByText(/Run bl login/);
    expect(row("Blaxel").queryByRole("button", { name: "Add" })).toBeNull();
    fireEvent.click(row("Blaxel").getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(api.calls.filter((c) => c === "cloudStatus")).toHaveLength(2));
  });

  it("offers no Add on a disconnected account, only the way to reconnect it", async () => {
    const base = fakeApi().data.cloud;
    const { store } = await mount({ cloud: { ...base, disconnectedAccounts: [{ provider: "blaxel", account: "your-team", disconnectedAt: 1 }] } });
    await row("Blaxel").findByText("Disconnected from your-team. Reconnect it in Settings.");
    expect(row("Blaxel").queryByRole("button", { name: "Add" })).toBeNull();
    fireEvent.click(row("Blaxel").getByRole("button", { name: "Open Settings" }));
    expect(store.getState().settingsPageTab).toBe("devices");
  });

  it("leaves AWS out where the server doesn't offer it", async () => {
    const base = fakeApi().data.cloud;
    await mount({ cloud: { ...base, aws: null } });
    await row("Blaxel").findByRole("button", { name: "Add" });
    expect(screen.queryByText("AWS")).toBeNull();
  });

  it("leaves AWS out while the cloud status is still loading", async () => {
    await mount({}, (api) => { api.cloudStatus = async () => { api.calls.push("cloudStatus"); return new Promise<CloudStatus>(() => {}); }; });
    expect(await screen.findAllByText("Checking your sign-in…")).toHaveLength(2);
    expect(screen.queryByText("AWS")).toBeNull();
  });

  it("lists AWS once the server offers it", async () => {
    await mount();
    expect(await row("AWS").findByRole("button", { name: "Add" })).toBeInTheDocument();
  });
});
