import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_CLOUD_HOST_SPECS, PAGE_REF_IDS, type CloudStatus, type ComputerState, type Host, type HostKeyCheck } from "@realm/contracts";
import { EditComputerSheet } from "../../components/EditComputerSheet";
import { SettingsPage } from "./SettingsPage";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, type FakeData } from "../../state/store.test-fakes";

const pageItem = item("set-s1", "s1", { kind: "settings-page", title: "Settings", refId: PAGE_REF_IDS["settings-page"] });

async function devices(overrides: FakeData = {}, change?: (api: ReturnType<typeof fakeApi>) => void) {
  const api = fakeApi(overrides);
  change?.(api);
  const store = createAppStore(api);
  await store.getState().boot();
  render(<StoreContext.Provider value={store}><SettingsPage item={pageItem} visible /><EditComputerSheet /></StoreContext.Provider>);
  fireEvent.click(screen.getByRole("radio", { name: "Devices" }));
  await screen.findByRole("list", { name: "Computers" });
  return { api, store };
}

const computers = () => within(screen.getByRole("list", { name: "Computers" }));
const rowOf = (name: string) => within(computers().getByRole("listitem", { name }));
/** A row's caption as it reads: its detail, then its state. */
const caption = (name: string) => [...computers().getByRole("listitem", { name }).querySelectorAll(".account-cap-detail, .account-state")].map((e) => e.textContent).join(" · ");
const buttons = (name: string) => rowOf(name).getAllByRole("button").map((b) => b.textContent?.trim() || b.getAttribute("aria-label"));

const host = (over: Partial<Host> = {}): Host => ({
  id: "h1", kind: "existing", driver: { name: "A computer you have", logo: "linux" }, name: "lab", machine: null, region: "",
  state: "unknown", pauseKind: "standby", available: false, setup: "ready", ...over,
});
const vm = (over: Partial<Host> = {}): Host => host({ kind: "gcp", driver: { name: "Google Cloud", logo: "googleCloud" }, name: "build-box", region: "us-central1", state: "running", pauseKind: "stop", ...over });
const made = (over: Partial<CloudStatus["hosts"][number]> = {}): CloudStatus["hosts"][number] => ({
  id: "h1", provider: "gcp", spaceId: null, name: "build-box", region: "us-central1", spec: DEFAULT_CLOUD_HOST_SPECS.gcp,
  providerRef: "gcp-1", endpoint: null, realmVersion: null, lastState: "running", lastStateAt: 1, createdAt: 1, updatedAt: 1,
  account: "stub@example.invalid", accountId: null, driver: { name: "Google Cloud", logo: "googleCloud" }, ...over,
});
const cloudWith = (hosts: CloudStatus["hosts"]) => ({ ...fakeApi().data.cloud, hosts });
const stateOf = (over: Partial<ComputerState> = {}): ComputerState => ({
  id: "h1", name: "lab", driver: fakeApi().data.computerDrivers.find((d) => d.id === "existing")!, account: null, options: {},
  status: null, since: null, setup: "failed", labels: {}, price: null,
  removes: [{ what: "key", label: "Realm's key for it, in your Keychain", detail: null }], keeps: null, ...over,
});

afterEach(cleanup);

describe("Settings ▸ Devices ▸ Computers", () => {
  it("lists the computers the machine chip lists, not this Mac, each by its driver's mark and line", async () => {
    await devices({ hosts: [host({ id: "h1", name: "lab" }), vm({ id: "h2" })] });
    const rows = computers().getAllByRole("listitem").filter((li) => !li.classList.contains("cloud-add-row"));
    expect(rows.map((li) => li.getAttribute("aria-label"))).toEqual(["lab", "build-box"]);
    expect(rows.map((li) => li.querySelector("svg[data-brand]")?.getAttribute("data-brand"))).toEqual(["linux", "googleCloud"]);
    expect(caption("build-box")).toBe("Google Cloud · us-central1 · Running");
    expect(caption("lab")).toBe("A computer you have");
    expect(computers().queryByText("This Mac")).toBeNull();
  });

  it("opens the machine chip's two windows: Add a computer, and a computer's Edit", async () => {
    const { store } = await devices({ hosts: [host()] });
    fireEvent.click(rowOf("lab").getByRole("button", { name: "Edit" }));
    expect(store.getState().sheet).toEqual({ kind: "edit-computer", hostId: "h1" });
    store.getState().closeSheet();
    fireEvent.click(computers().getByRole("button", { name: "Add a computer" }));
    expect(store.getState().sheet).toEqual({ kind: "add-computer" });
  });

  it("says what a list with no computers holds", async () => {
    await devices();
    expect(computers().getByText("No computers yet.")).toBeInTheDocument();
    expect(computers().getByText("A computer stays until you remove it here, even when its space is deleted.")).toBeInTheDocument();
  });

  it("keeps a computer whose setup never finished, as not set up, with Retry setup and Remove", async () => {
    const { api, store } = await devices({ hosts: [host({ setup: "failed" })], computerStates: { h1: stateOf() } }, (a) => {
      a.computerSetupGet = async (id) => ({ hostId: id, state: "failed", steps: [
        { step: "connect", state: "failed", startedAt: 1, endedAt: 2, error: "Could not log in", fix: null },
        { step: "add-key", state: "waiting", startedAt: null, endedAt: null, error: null, fix: null },
      ] });
    });
    expect(caption("lab")).toBe("A computer you have · Not set up");
    expect(buttons("lab")).toEqual(["Retry setup", "Remove"]);

    fireEvent.click(rowOf("lab").getByRole("button", { name: "Retry setup" }));
    await waitFor(() => expect(store.getState().sheet).toEqual({ kind: "add-computer", hostId: "h1", name: "lab" }));
    expect(api.calls).toContain("computerSetup:h1:connect");
  });

  it("removes a computer whose setup never finished through Remove's confirm, which names its key", async () => {
    const { api, store } = await devices({ hosts: [host({ setup: "failed" })], computerStates: { h1: stateOf() } });
    fireEvent.click(rowOf("lab").getByRole("button", { name: "Remove" }));
    expect(store.getState().sheet).toEqual({ kind: "edit-computer", hostId: "h1", remove: true });
    const confirm = within(await screen.findByRole("dialog", { name: "Remove lab?" }));
    expect(confirm.getByText("Realm's key for it, in your Keychain")).toBeInTheDocument();
    fireEvent.click(confirm.getByRole("button", { name: "Cancel" }));
    expect(store.getState().sheet).toBeNull();
    expect(api.calls.some((c) => c.startsWith("computerRemove"))).toBe(false);

    fireEvent.click(rowOf("lab").getByRole("button", { name: "Remove" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove lab?" })).getByRole("button", { name: "Remove lab" }));
    await computers().findByText("No computers yet.");
    expect(api.calls).toContain("computerRemove:h1");
  });

  it("follows setup as it changes, without reading the list again", async () => {
    const { store } = await devices({ hosts: [host({ setup: "setting-up" })] });
    expect(caption("lab")).toBe("A computer you have · Setting up");
    expect(buttons("lab")).toEqual(["Show setup", "More for lab"]);
    store.getState().applyComputerSetup({ hostId: "h1", state: "failed", steps: [] });
    await waitFor(() => expect(caption("lab")).toBe("A computer you have · Not set up"));
  });

  it("still lists a Blaxel sandbox made before Add stopped offering Blaxel, and its Remove reaches the driver", async () => {
    const sandbox = host({ id: "h3", kind: "blaxel", driver: { name: "Blaxel", logo: "blaxel" }, name: "sandbox-7", region: "us-pdx-1", state: "paused", setup: "not-set-up" });
    const blaxel = fakeApi().data.computerDrivers.find((d) => d.id === "blaxel")!;
    const { api } = await devices({
      hosts: [sandbox], computerDrivers: fakeApi().data.computerDrivers.filter((d) => d.id !== "blaxel"),
      computerStates: { h3: stateOf({ id: "h3", name: "sandbox-7", driver: blaxel, setup: "not-set-up", removes: [{ what: "machine", label: "The machine sandbox-7", detail: "8192" }] }) },
    });
    expect(caption("sandbox-7")).toBe("Blaxel · us-pdx-1 · Asleep, wakes on send");
    fireEvent.click(within(screen.getByRole("listitem", { name: "sandbox-7" })).getByRole("button", { name: "More for sandbox-7" }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Actions for sandbox-7" })).getByRole("menuitem", { name: "Remove" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove sandbox-7?" })).getByRole("button", { name: "Remove sandbox-7" }));
    await waitFor(() => expect(api.calls).toContain("computerRemove:h3"));
  });

  it("says on its row that a sandbox is restarting after an Edit, and when it never answered", async () => {
    const sandbox = host({ id: "h3", kind: "blaxel", driver: { name: "Blaxel", logo: "blaxel" }, name: "sandbox-7", region: "us-pdx-1", state: "running" });
    const { store } = await devices({ hosts: [sandbox] });
    const state = () => computers().getByRole("listitem", { name: "sandbox-7" }).querySelector(".account-state");
    act(() => store.setState({ cloudRestarts: { h3: "restarting" } }));
    expect(state()).toHaveTextContent("Restarting");
    expect(state()).not.toHaveAttribute("data-tone");
    act(() => store.setState({ cloudRestarts: { h3: "unreachable" } }));
    expect(state()).toHaveTextContent("Didn't answer after restarting");
    expect(state()).toHaveAttribute("data-tone", "warning");
    act(() => store.setState({ cloudRestarts: {} }));
    expect(state()).toBeNull();
  });

  it("lists an AWS machine by the driver it carries while Add leaves AWS out", async () => {
    await devices({ hosts: [vm({ kind: "aws", driver: { name: "AWS", logo: "aws" }, name: "realm-aws1", region: "us-east-1" })], cloud: { ...fakeApi().data.cloud, aws: null } });
    expect(caption("realm-aws1")).toBe("AWS · us-east-1 · Running");
    expect(computers().getByRole("listitem", { name: "realm-aws1" }).querySelector("svg[data-brand]")?.getAttribute("data-brand")).toBe("aws");
  });
});

describe("Settings ▸ Devices ▸ Computers: machines left billing", () => {
  it("says a Remove that stopped short may still be billing, links to the machine there, and tries again", async () => {
    const { api } = await devices({ hosts: [vm({ state: "destroying" })], cloud: cloudWith([made({ lastState: "destroying", removeUnfinished: { consoleUrl: "https://console.fake.invalid/gcp/gcp-1" } })]) });
    expect(caption("build-box")).toBe("Google Cloud · us-central1 · Being deleted · Removing may not have finished");
    expect(rowOf("build-box").getByText(/build-box may still be billing\./)).toBeInTheDocument();
    expect(rowOf("build-box").getByRole("link", { name: "See it on Google Cloud" })).toHaveAttribute("href", "https://console.fake.invalid/gcp/gcp-1");
    fireEvent.click(rowOf("build-box").getByRole("button", { name: "Try Remove again" }));
    await waitFor(() => expect(api.calls).toContain("computerRemove:h1"));
  });

  it("says a machine whose create made nothing was never made", async () => {
    await devices({ hosts: [vm({ state: "failed" })], cloud: cloudWith([made({ providerRef: null, lastState: "failed", neverMade: true })]) });
    expect(caption("build-box")).toBe("Google Cloud · us-central1 · Failed · Never made");
    expect(rowOf("build-box").queryByText(/may be billing/)).toBeNull();
  });

  it("says a failed create its provider could not be asked about may have been made, and may be billing", async () => {
    await devices({ hosts: [vm({ state: "failed" })], cloud: cloudWith([made({ providerRef: null, lastState: "failed" })]) });
    expect(caption("build-box")).toBe("Google Cloud · us-central1 · Failed · May have been made");
    expect(rowOf("build-box").getByText(/Creating build-box failed, and Realm couldn't check whether Google Cloud made it anyway\. Check there before you remove it, because it may be billing\./)).toBeInTheDocument();
  });

  it("puts Stop first on a running machine whose setup failed, then Retry setup and Remove", async () => {
    const { api } = await devices({ hosts: [vm({ setup: "failed" })], cloud: cloudWith([made({ setup: "failed" })]) });
    expect(caption("build-box")).toBe("Google Cloud · us-central1 · Running · Not set up");
    expect(buttons("build-box")).toEqual(["Stop", "Retry setup", "Remove"]);
    fireEvent.click(rowOf("build-box").getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.calls).toContain("computerStop:h1"));
  });
});

describe("a computer whose host key changed", () => {
  const OLD_FP = "SHA256:Q2hhbmdlZEtleU9sZE9sZE9sZE9sZE9sZE9sZE9sZE9sZA";
  const NEW_FP = "SHA256:TmV3S2V5TmV3TmV3TmV3TmV3TmV3TmV3TmV3TmV3TmV3TmV";
  const NEW_LINE = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAINEW";
  const CHECK: HostKeyCheck = {
    trusted: [{ type: "ssh-ed25519", fingerprint: OLD_FP, line: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOLD" }],
    offered: [{ type: "ssh-ed25519", fingerprint: NEW_FP, line: NEW_LINE }],
    provider: null,
  };
  const changed = (check: HostKeyCheck = CHECK, over: Partial<Host> = {}) => devices({
    hosts: [host({ setup: "failed", identityChanged: true, ...over })],
    computerStates: { h1: stateOf({ identityChanged: true }) },
    hostKeyChecks: { h1: check },
  });
  const step = async () => within(await screen.findByRole("dialog", { name: "Check the new key" }));

  it("says so on its row in plain words, with Check the new key in place of Retry setup", async () => {
    await changed();
    expect(caption("lab")).toBe("A computer you have · Its host key changed");
    expect(rowOf("lab").getByText("Realm won't connect to lab until you check the key it offers now.")).toBeInTheDocument();
    expect(buttons("lab")).toContain("Check the new key");
    expect(buttons("lab")).not.toContain("Retry setup");
  });

  it("shows the key Realm trusted and the one offered now, whole, and Cancel changes nothing", async () => {
    const { api, store } = await changed();
    fireEvent.click(rowOf("lab").getByRole("button", { name: "Check the new key" }));
    expect(store.getState().sheet).toEqual({ kind: "edit-computer", hostId: "h1", hostKey: true });
    const sheet = await step();
    expect(await sheet.findByText(NEW_FP)).toBeInTheDocument();
    expect(sheet.getByText(OLD_FP)).toBeInTheDocument();
    expect(sheet.getByText(/may have been rebuilt or reinstalled, or something else may be answering at its address/)).toBeInTheDocument();

    const trust = sheet.getByRole("button", { name: "Trust this key" });
    expect(trust).toHaveAttribute("data-no-agent");
    expect(trust).not.toHaveClass("primary");
    expect(trust).not.toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Enter" });
    fireEvent.click(sheet.getByRole("button", { name: "Cancel" }));
    expect(store.getState().sheet).toBeNull();
    expect(api.calls.some((c) => c.startsWith("computerHostKeyTrust"))).toBe(false);
    expect(caption("lab")).toBe("A computer you have · Its host key changed");
  });

  it("trusts exactly the keys it showed, and the row stops saying so", async () => {
    const { api, store } = await changed();
    fireEvent.click(rowOf("lab").getByRole("button", { name: "Check the new key" }));
    const sheet = await step();
    await sheet.findByText(NEW_FP);
    fireEvent.click(sheet.getByRole("button", { name: "Trust this key" }));
    await waitFor(() => expect(store.getState().sheet).toBeNull());
    expect(api.calls).toContain(`computerHostKeyTrust:h1:${NEW_LINE}`);
    await waitFor(() => expect(caption("lab")).not.toMatch(/host key/));
  });

  it("keeps the window open with the server's refusal when the key changed again", async () => {
    const { api } = await changed();
    api.computerHostKeyTrust = async () => { throw new Error("The key changed again. Check the new key once more before you trust it."); };
    fireEvent.click(rowOf("lab").getByRole("button", { name: "Check the new key" }));
    const sheet = await step();
    await sheet.findByText(NEW_FP);
    fireEvent.click(sheet.getByRole("button", { name: "Trust this key" }));
    expect(await sheet.findByText(/^The key changed again/)).toBeInTheDocument();
  });

  it("says strongly when Google Cloud shows a different key, and plainly when it shows the same one", async () => {
    const gcp = fakeApi().data.computerDrivers.find((d) => d.id === "gcp")!;
    const onGcp = (provider: HostKeyCheck["provider"]) => devices({
      hosts: [vm({ setup: "failed", identityChanged: true })],
      computerStates: { h1: stateOf({ name: "build-box", driver: gcp, identityChanged: true }) },
      hostKeyChecks: { h1: { ...CHECK, provider } },
    });
    await onGcp("mismatch");
    fireEvent.click(rowOf("build-box").getByRole("button", { name: "Check the new key" }));
    let sheet = await step();
    expect(await sheet.findByText("Google Cloud shows a different key for this machine")).toBeInTheDocument();
    expect(sheet.getByText(/Don't trust this key/)).toBeInTheDocument();
    cleanup();

    await onGcp("match");
    fireEvent.click(rowOf("build-box").getByRole("button", { name: "Check the new key" }));
    sheet = await step();
    expect(await sheet.findByText("Google Cloud shows the same key for this machine")).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Trust this key" })).toBeEnabled();
  });

  it("says so in Edit for a computer that was working, and Cancel goes back to Edit", async () => {
    const { store } = await devices({
      hosts: [host({ setup: "ready" })], computerStates: { h1: stateOf({ setup: "ready", identityChanged: true }) }, hostKeyChecks: { h1: CHECK },
    });
    store.getState().openSheet({ kind: "edit-computer", hostId: "h1" });
    const edit = within(await screen.findByRole("dialog", { name: "lab" }));
    expect(await edit.findByText("Realm won't connect to lab: its host key changed")).toBeInTheDocument();
    fireEvent.click(edit.getByRole("button", { name: "Check the new key" }));
    fireEvent.click((await step()).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("dialog", { name: "lab" })).toBeInTheDocument();
  });
});
