import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CloudStatus, ComputerDriver, ComputerSetup, DriverOption, ComputerState, ExistingCheck, SetupStep } from "@realm/contracts";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi, fakeDrivers, type FakeData } from "../state/store.test-fakes";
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

/** A row of the window by the name it shows, the row itself when it is the button. */
const rowEl = (name: string) => screen.getByText(name).closest<HTMLElement>(".cc-row")!;
const row = (name: string) => within(rowEl(name));
/** Waits for a machine driver's row to take a press, then presses it. */
async function pressRow(name: string) {
  await screen.findByText(name);
  await waitFor(() => expect(rowEl(name)).toBeEnabled());
  fireEvent.click(rowEl(name));
}

afterEach(cleanup);

describe("Add a computer sheet", () => {
  it("says only what a cloud machine does in this build: no session runs on it, so nothing wakes on send", async () => {
    await mount();
    await screen.findByText("A sandbox in your own workspace that pauses by itself when idle.");
    expect(screen.queryByText(/wakes on send|wake/i)).toBeNull();
  });

  it("adds a Blaxel sandbox from its row with the defaults, after its sheet shows the shape and the price", async () => {
    const { api, store } = await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    expect(sheet.getByRole("combobox", { name: "Memory" })).toHaveValue("8192");
    expect(sheet.getByText(/About \$0\.33 an hour while busy/)).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("cloudAddHost"))).toBe(false);
    fireEvent.click(sheet.getByRole("button", { name: "Add sandbox" }));
    await waitFor(() => expect(store.getState().sheet).toBeNull());
    expect(api.calls).toContain(`cloudAddHost:blaxel:${store.getState().activeSpaceId}`);
    expect(store.getState().cloud!.hosts[0]!.spec).toMatchObject({ region: "us-pdx-1", size: "8192", diskGb: 50 });
    // The machine chip reads hosts on its own, so it is asked again once the machine is made.
    expect(api.calls.slice(api.calls.indexOf(`cloudAddHost:blaxel:${store.getState().activeSpaceId}`))).toContain("listHosts");
  });

  it("makes the sandbox with the options chosen under More options, and says what is wrong before it can be added", async () => {
    const { store } = await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    fireEvent.change(sheet.getByRole("combobox", { name: "Region" }), { target: { value: "eu-lon-1" } });
    fireEvent.change(sheet.getByRole("combobox", { name: "Memory" }), { target: { value: "4096" } });
    fireEvent.change(sheet.getByRole("spinbutton", { name: "Volume size, GB" }), { target: { value: "20" } });
    fireEvent.click(sheet.getByText("More options"));
    fireEvent.change(sheet.getByRole("combobox", { name: "Image" }), { target: { value: "other" } });
    fireEvent.change(sheet.getByRole("textbox", { name: "Image name" }), { target: { value: "team/realm-image:1" } });
    fireEvent.change(sheet.getByRole("textbox", { name: "Labels" }), { target: { value: "team=web, stage=dev" } });
    fireEvent.click(sheet.getByRole("button", { name: "Add a port" }));
    fireEvent.change(sheet.getByRole("spinbutton", { name: "Port 1" }), { target: { value: "8080" } });
    expect(sheet.getByRole("alert")).toHaveTextContent("Port 8080 is taken by Blaxel or realm serve.");
    expect(sheet.getByRole("button", { name: "Add sandbox" })).toBeDisabled();
    fireEvent.change(sheet.getByRole("spinbutton", { name: "Port 1" }), { target: { value: "3000" } });
    fireEvent.change(sheet.getByRole("combobox", { name: "Port 1 protocol" }), { target: { value: "TCP" } });
    fireEvent.click(sheet.getByRole("button", { name: "Add a variable" }));
    fireEvent.change(sheet.getByRole("textbox", { name: "Variable 1 name" }), { target: { value: "API_KEY" } });
    fireEvent.change(sheet.getByLabelText("Variable 1 value"), { target: { value: "s3cret" } });
    fireEvent.click(sheet.getByRole("checkbox", { name: "Secret" }));
    expect(sheet.getByLabelText("Variable 1 value")).toHaveAttribute("type", "password");
    fireEvent.change(sheet.getByRole("combobox", { name: "Delete after" }), { target: { value: "7d" } });
    fireEvent.change(sheet.getByRole("spinbutton", { name: "Standby grace, seconds" }), { target: { value: "15" } });
    expect(sheet.queryByRole("alert")).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Add sandbox" }));
    await waitFor(() => expect(store.getState().cloud!.hosts).toHaveLength(1));
    expect(store.getState().cloud!.hosts[0]!.spec).toEqual({
      provider: "blaxel", region: "eu-lon-1", size: "4096", diskGb: 20, idleStopMinutes: null, spot: false,
      blaxel: {
        image: "team/realm-image:1", displayName: null, labels: { team: "web", stage: "dev" },
        ports: [{ target: 3000, protocol: "TCP" }], envs: [{ name: "API_KEY", value: "s3cret", secret: true }],
        maxAge: "7d", idleDelete: null, deleteAt: null, standbyGraceSeconds: 15, terminationGraceSeconds: 0,
        externalId: null, terminatedRetention: null, diskPercent: null, kernel: [], volumeTemplate: null, scratchGb: null, scratchPath: null,
        network: { vpc: null, subnet: null, egressGateway: null, egressMode: null, allowedDomains: [], forbiddenDomains: [], bypass: [], routing: [], firewall: [] },
      },
    });
  });

  it("makes the sandbox with its lifecycle, kernel and disk groups filled in, in the closest region", async () => {
    const { store } = await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    fireEvent.change(sheet.getByRole("combobox", { name: "Region" }), { target: { value: "auto" } });
    fireEvent.click(sheet.getByText("More options"));
    fireEvent.change(sheet.getByRole("textbox", { name: "External id" }), { target: { value: "run-42" } });
    const lifecycle = within(sheet.getByRole("group", { name: "Lifecycle" }));
    fireEvent.change(lifecycle.getByRole("spinbutton", { name: "Termination grace, seconds" }), { target: { value: "20" } });
    expect(lifecycle.getByRole("combobox", { name: "Keep its record after deletion" })).toHaveDisplayValue("5 minutes");
    fireEvent.change(lifecycle.getByRole("combobox", { name: "Keep its record after deletion" }), { target: { value: "7d" } });
    const kernel = within(sheet.getByRole("group", { name: "Kernel" }));
    expect(kernel.getByText("NFS · Mark 3.0 only")).toBeInTheDocument();
    expect(kernel.getByText("TUN · Carbon only")).toBeInTheDocument();
    fireEvent.click(kernel.getByRole("checkbox", { name: "iptables" }));
    fireEvent.click(kernel.getByRole("checkbox", { name: /^TUN/ }));
    const disk = within(sheet.getByRole("group", { name: "Disk" }));
    expect(disk.getByRole("spinbutton", { name: "Memory for files, %" })).toHaveValue(80);
    fireEvent.change(disk.getByRole("spinbutton", { name: "Memory for files, %" }), { target: { value: "60" } });
    fireEvent.change(disk.getByRole("textbox", { name: "Volume template" }), { target: { value: "tools:3" } });
    expect(disk.queryByRole("textbox", { name: "Scratch disk path" })).toBeNull();
    fireEvent.change(disk.getByRole("spinbutton", { name: "Scratch disk, GB" }), { target: { value: "20" } });
    expect(disk.getByRole("textbox", { name: "Scratch disk path" })).toHaveValue("/scratch");
    expect(sheet.queryByRole("alert")).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Add sandbox" }));
    await waitFor(() => expect(store.getState().cloud!.hosts).toHaveLength(1));
    expect(store.getState().cloud!.hosts[0]!.spec).toMatchObject({
      region: "auto",
      blaxel: { externalId: "run-42", terminationGraceSeconds: 20, terminatedRetention: "7d", kernel: ["iptables", "tun"], diskPercent: 60,
        volumeTemplate: "tools:3", scratchGb: 20, scratchPath: "/scratch" },
    });
  });

  it("sends none of the new options when they are left as the sheet shows them", async () => {
    const { store } = await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    fireEvent.click(sheet.getByText("More options"));
    fireEvent.click(sheet.getByRole("button", { name: "Add sandbox" }));
    await waitFor(() => expect(store.getState().cloud!.hosts).toHaveLength(1));
    expect(store.getState().cloud!.hosts[0]!.spec.blaxel).toMatchObject({
      externalId: null, terminatedRetention: null, diskPercent: null, kernel: [], volumeTemplate: null, scratchGb: null, scratchPath: null,
    });
  });

  it("refuses a kernel choice Blaxel refuses, naming both under Kernel, before the sandbox can be added", async () => {
    await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    fireEvent.click(sheet.getByText("More options"));
    const group = sheet.getByRole("group", { name: "Kernel" });
    fireEvent.click(within(group).getByRole("checkbox", { name: /^Android/ }));
    fireEvent.click(within(group).getByRole("checkbox", { name: /^NFS/ }));
    const alerts = sheet.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent("Android cannot be used with NFS.");
    expect(group).toContainElement(alerts[0]!);
    expect(within(group).getByRole("checkbox", { name: /^NFS/ })).toHaveAttribute("aria-invalid", "true");
    expect(sheet.getByRole("button", { name: "Add sandbox" })).toBeDisabled();
    fireEvent.click(within(group).getByRole("checkbox", { name: /^NFS/ }));
    expect(sheet.queryByRole("alert")).toBeNull();
    expect(sheet.getByRole("button", { name: "Add sandbox" })).toBeEnabled();
  });

  it("makes the sandbox with its network filled in, a proxy secret's value sent once", async () => {
    const { store } = await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    fireEvent.click(sheet.getByText("More options"));
    const network = within(sheet.getByRole("group", { name: "Network" }));
    fireEvent.change(network.getByRole("textbox", { name: "VPC" }), { target: { value: "vpc-a" } });
    fireEvent.change(network.getByRole("textbox", { name: "Subnet" }), { target: { value: "sub-a" } });
    fireEvent.change(network.getByRole("textbox", { name: "Egress gateway" }), { target: { value: "gw-a" } });
    fireEvent.change(network.getByRole("combobox", { name: "Egress mode" }), { target: { value: "dedicated" } });
    fireEvent.change(network.getByRole("textbox", { name: "Forbidden domains" }), { target: { value: "bad.example.org" } });
    fireEvent.change(network.getByRole("textbox", { name: "Skip the proxy for" }), { target: { value: "*.s3.example.com, files.example.com" } });
    fireEvent.click(network.getByRole("button", { name: "Add a proxy rule" }));
    fireEvent.change(network.getByRole("textbox", { name: "Proxy rule 1 domains" }), { target: { value: "api.example.com" } });
    fireEvent.change(network.getByRole("textbox", { name: "Proxy rule 1 header" }), { target: { value: "Authorization: Bearer {{SECRET:key-one}}" } });
    expect(network.getByText(/keeps a rule's domains and header as typed/)).toBeInTheDocument();
    fireEvent.change(network.getByLabelText("Proxy rule 1 secret value"), { target: { value: "pr0xy-v4lue" } });
    expect(sheet.getByRole("alert")).toHaveTextContent("Network: up to 64 letters, digits, dashes and underscores.");
    expect(sheet.getByRole("button", { name: "Add sandbox" })).toBeDisabled();
    fireEvent.change(network.getByRole("textbox", { name: "Proxy rule 1 secret name" }), { target: { value: "key-one" } });
    expect(network.getByText(/Realm keeps only the names/)).toBeInTheDocument();
    fireEvent.click(network.getByRole("checkbox", { name: /only through the proxy/ }));
    expect(sheet.queryByRole("alert")).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Add sandbox" }));
    await waitFor(() => expect(store.getState().cloud!.hosts).toHaveLength(1));
    expect(store.getState().cloud!.hosts[0]!.spec.blaxel!.network).toEqual({
      vpc: "vpc-a", subnet: "sub-a", egressGateway: "gw-a", egressMode: "dedicated", allowedDomains: [], forbiddenDomains: ["bad.example.org"],
      bypass: ["*.s3.example.com", "files.example.com"],
      routing: [{ destinations: ["api.example.com"], headers: { Authorization: "Bearer {{SECRET:key-one}}" }, body: {}, secrets: [{ name: "key-one", value: "pr0xy-v4lue" }] }],
      firewall: ["proxy"],
    });
  });

  it("warns, and still lets the sandbox be added, when the allowed domains leave out hosts Realm needs", async () => {
    await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    fireEvent.click(sheet.getByText("More options"));
    const group = sheet.getByRole("group", { name: "Network" });
    expect(within(group).queryByRole("status")).toBeNull();
    fireEvent.change(within(group).getByRole("textbox", { name: "Allowed domains" }), { target: { value: "api.example.com, *.githubusercontent.com, github.com" } });
    expect(within(group).getByRole("status")).toHaveTextContent("The allowed domains leave out registry.npmjs.org, api.anthropic.com, which Realm and its agents use");
    expect(sheet.getByRole("button", { name: "Add sandbox" })).toBeEnabled();
    fireEvent.change(within(group).getByRole("textbox", { name: "Allowed domains" }), { target: { value: "*" } });
    expect(within(group).queryByRole("status")).toBeNull();
  });

  it("refuses a firewall with a Carbon-only kernel, naming both under Network", async () => {
    await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    fireEvent.click(sheet.getByText("More options"));
    fireEvent.click(within(sheet.getByRole("group", { name: "Kernel" })).getByRole("checkbox", { name: /^Landlock/ }));
    const group = sheet.getByRole("group", { name: "Network" });
    fireEvent.click(within(group).getByRole("checkbox", { name: /only through the proxy/ }));
    const alerts = sheet.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent("A firewall runs only on Mark 3.0, and Landlock needs Carbon.");
    expect(group).toContainElement(alerts[0]!);
    expect(sheet.getByRole("button", { name: "Add sandbox" })).toBeDisabled();
  });

  it("says a scratch disk cannot go over Realm's own volume", async () => {
    await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    fireEvent.click(sheet.getByText("More options"));
    fireEvent.change(sheet.getByRole("spinbutton", { name: "Scratch disk, GB" }), { target: { value: "20" } });
    fireEvent.change(sheet.getByRole("textbox", { name: "Scratch disk path" }), { target: { value: "/home/realm/tmp" } });
    expect(sheet.getByRole("alert")).toHaveTextContent("The scratch disk cannot go at /home/realm/tmp: Realm's volume is mounted at /home/realm.");
    expect(sheet.getByRole("button", { name: "Add sandbox" })).toBeDisabled();
  });

  it("says Realm keeps Blaxel's process logging off when a person adds that variable, in any case", async () => {
    await mount();
    await pressRow("Blaxel");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    fireEvent.click(sheet.getByText("More options"));
    expect(sheet.queryByText(/SANDBOX_DISABLE_PROCESS_LOGGING/)).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Add a variable" }));
    fireEvent.change(sheet.getByRole("textbox", { name: "Variable 1 name" }), { target: { value: "sandbox_disable_process_logging" } });
    fireEvent.change(sheet.getByLabelText("Variable 1 value"), { target: { value: "false" } });
    expect(sheet.getByRole("alert")).toHaveTextContent("Realm sets SANDBOX_DISABLE_PROCESS_LOGGING itself, so Blaxel keeps no log of what runs there.");
    expect(sheet.getByRole("button", { name: "Add sandbox" })).toBeDisabled();
  });

  it("leaves a sheet opened while the machine was being made", async () => {
    const { api, store } = await mount();
    let made = () => {};
    const addHost = api.cloudAddHost;
    api.cloudAddHost = async (...args) => { await new Promise<void>((r) => { made = r; }); return addHost(...args); };
    await pressRow("Blaxel");
    fireEvent.click(screen.getByRole("button", { name: "Add sandbox" }));
    store.getState().openSheet({ kind: "new-space" });
    made();
    await waitFor(() => expect(store.getState().cloud!.hosts).toHaveLength(1));
    expect(store.getState().sheet).toEqual({ kind: "new-space" });
  });

  it("Back from the confirm makes nothing and returns to the list", async () => {
    const { api } = await mount();
    await pressRow("AWS");
    const sheet = within(screen.getByRole("dialog", { name: "Add an AWS instance?" }));
    expect(sheet.getByText(/until you remove it\. Realm can't run sessions on it yet\.$/)).toBeInTheDocument();
    expect(sheet.queryByText(/stops? (itself|after|when)|idle/i)).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("dialog", { name: "Add a computer" })).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("cloudAddHost"))).toBe(false);
  });

  describe("when the computer stops itself", () => {
    const option: DriverOption = {
      key: "idleStopMinutes", label: "Stop when idle", type: "duration", default: 30, group: "advanced", mutable: "live",
      choices: [{ value: "15", label: "15 minutes" }, { value: "30", label: "30 minutes" }, { value: "60", label: "1 hour" }],
    };
    const drivers = (idleStop: "host" | "none"): ComputerDriver[] => fakeDrivers(true).map((d) =>
      (d.id === "aws" ? { ...d, options: [option], capabilities: { ...d.capabilities, idleStop } } : d));
    const confirm = async (idleStop: "host" | "none" = "host") => {
      const { api, store } = await mount({ computerDrivers: drivers(idleStop) });
      await pressRow("AWS");
      return { api, store, sheet: within(screen.getByRole("dialog", { name: "Add an AWS instance?" })) };
    };
    const made = async (store: Awaited<ReturnType<typeof mount>>["store"]) => {
      await waitFor(() => expect(store.getState().cloud!.hosts).toHaveLength(1));
      return store.getState().cloud!.hosts[0]!.spec;
    };

    it("makes it with the default when the row is left alone", async () => {
      const { api, store, sheet } = await confirm();
      expect(sheet.getByRole("combobox", { name: "Stop when idle after" })).toHaveValue("30");
      expect(sheet.getByRole("switch", { name: "Stop when idle" })).toBeChecked();
      fireEvent.click(sheet.getByRole("button", { name: "Add instance" }));
      expect((await made(store)).idleStopMinutes).toBe(30);
      expect(api.calls).toContain(`cloudAddHost:aws:${store.getState().activeSpaceId}`);
    });

    it("makes it with the minutes chosen", async () => {
      const { store, sheet } = await confirm();
      fireEvent.change(sheet.getByRole("combobox", { name: "Stop when idle after" }), { target: { value: "60" } });
      fireEvent.click(sheet.getByRole("button", { name: "Add instance" }));
      expect(await made(store)).toMatchObject({ provider: "aws", region: "us-east-1", idleStopMinutes: 60 });
    });

    it("makes one that never stops itself once the switch is off", async () => {
      const { store, sheet } = await confirm();
      fireEvent.click(sheet.getByRole("switch", { name: "Stop when idle" }));
      expect(sheet.queryByRole("combobox", { name: "Stop when idle after" })).toBeNull();
      fireEvent.click(sheet.getByRole("button", { name: "Add instance" }));
      expect((await made(store)).idleStopMinutes).toBeNull();
    });

    it("shows no row for a driver whose computers do not stop themselves", async () => {
      const { sheet } = await confirm("none");
      expect(sheet.queryByRole("switch", { name: "Stop when idle" })).toBeNull();
    });
  });

  it("goes on to a Google Cloud machine's setup in the same window once it is made", async () => {
    const base = fakeApi().data.cloud;
    const { api } = await mount({ cloud: { ...base, gcp: { ...base.gcp, project: "realm-hosts" } } }, (api) => {
      const add = api.cloudAddHost;
      api.cloudAddHost = async (...args) => {
        const status = await add(...args);
        return { ...status, hosts: status.hosts.map((h) => ({ ...h, setup: "setting-up" as const })) };
      };
    });
    await pressRow("Google Cloud");
    const sheet = within(screen.getByRole("dialog", { name: "Add a Google Cloud machine?" }));
    expect(sheet.getByText(/until you remove it\. Realm sets itself up on it once it is made\.$/)).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Add machine" }));
    expect(await screen.findByRole("dialog", { name: "Setting up realm-host1" })).toBeInTheDocument();
    expect(api.calls.filter((c) => c.startsWith("cloudAddHost"))).toHaveLength(1);
  });

  it("sends Google Cloud to Settings ▸ Devices until a project is chosen", async () => {
    const { store } = await mount();
    await screen.findByText("Google Cloud");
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
    await screen.findByText(/Run bl login/);
    expect(rowEl("Blaxel").tagName).toBe("DIV");
    fireEvent.click(row("Blaxel").getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(api.calls.filter((c) => c === "cloudStatus")).toHaveLength(2));
  });

  // The line is cut to one line on every other row (computers.css, pinned in styles.test.ts); a row
  // that cannot add wraps its own, so the command to run shows whole.
  it("signed out of Google Cloud: lets the line with the command wrap, and leaves the other rows on one line", async () => {
    const base = fakeApi().data.cloud;
    const cloud: CloudStatus = { ...base, gcp: { ...base.gcp, account: null, problem: "Not signed in to Google Cloud. Run gcloud auth login." } };
    await mount({ cloud });
    await screen.findByText("Not signed in to Google Cloud. Run gcloud auth login.");
    expect(rowEl("Google Cloud").classList.contains("cc-blocked")).toBe(true);
    await waitFor(() => expect(rowEl("Blaxel")).toBeEnabled());
    expect(rowEl("Blaxel").classList.contains("cc-blocked")).toBe(false);
    expect(rowEl("From your SSH config").classList.contains("cc-blocked")).toBe(false);
  });

  it("offers no Add on a disconnected account, only the way to reconnect it", async () => {
    const base = fakeApi().data.cloud;
    const { store } = await mount({ cloud: { ...base, disconnectedAccounts: [{ provider: "blaxel", account: "your-team", disconnectedAt: 1 }] } });
    await screen.findByText("Disconnected from your-team. Reconnect it in Settings.");
    expect(rowEl("Blaxel").tagName).toBe("DIV");
    fireEvent.click(row("Blaxel").getByRole("button", { name: "Open Settings" }));
    expect(store.getState().settingsPageTab).toBe("devices");
  });

  it("leaves AWS out where the server doesn't offer it", async () => {
    const base = fakeApi().data.cloud;
    await mount({ cloud: { ...base, aws: null } });
    await waitFor(() => expect(rowEl("Blaxel")).toBeEnabled());
    expect(screen.queryByText("AWS")).toBeNull();
  });

  it("lists the drivers the server offers while the cloud status is still loading", async () => {
    await mount({}, (api) => { api.cloudStatus = async () => { api.calls.push("cloudStatus"); return new Promise<CloudStatus>(() => {}); }; });
    expect(await screen.findAllByText("Checking your sign-in…")).toHaveLength(3);
    expect(screen.getByText("AWS")).toBeInTheDocument();
  });

  it("draws its rows from computers.drivers: AWS stays out when REALM_AWS_HOSTS leaves it off the list", async () => {
    const { api } = await mount({ computerDrivers: fakeDrivers(false) });
    await waitFor(() => expect(rowEl("Blaxel")).toBeEnabled());
    expect(api.calls).toContain("computerDrivers");
    expect(screen.queryByText("AWS")).toBeNull();
  });

  it("names each row and draws its mark as its driver says", async () => {
    const drivers = fakeDrivers(true).map((d) => (d.id === "gcp" ? { ...d, name: "Compute Engine", logo: "aws" } : d));
    await mount({ computerDrivers: drivers });
    await screen.findByText("Compute Engine");
    expect(await row("Compute Engine").findByRole("button", { name: "Open Settings" })).toBeInTheDocument();
    expect(rowEl("Compute Engine").querySelector('svg[data-brand="aws"]')).not.toBeNull();
    expect(screen.queryByText("Google Cloud")).toBeNull();
  });

  it("lists AWS once the server offers it", async () => {
    await mount();
    await screen.findByText("AWS");
    await waitFor(() => expect(rowEl("AWS")).toBeEnabled());
  });

  it("makes the machine on the default account Settings picked, and names it in the row and the sheet", async () => {
    const base = fakeApi().data.cloud;
    const stored = { id: "acct-1", provider: "blaxel" as const, name: "stub-workspace", method: "key" as const, project: null, addedAt: 1, disconnected: false };
    const { api, store } = await mount({ cloud: { ...base, accounts: [stored], defaultAccounts: { ...base.defaultAccounts, blaxel: "acct-1" } } });
    await screen.findByText("On stub-workspace, your default account.");
    fireEvent.click(rowEl("Blaxel"));
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    expect(sheet.getByText(/stub-workspace/)).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Add sandbox" }));
    // No account named: the server makes it on the default.
    await waitFor(() => expect(api.calls).toContain(`cloudAddHost:blaxel:${store.getState().activeSpaceId}`));
  });
});

const HOSTS = {
  hosts: [
    { alias: "homelab", host: "10.0.4.12", user: "dev", port: 22, jump: null, problem: null },
    { alias: "gpu-rig", host: "gpu-rig.tail-example.ts.net", user: "ml", port: 2201, jump: null, problem: null },
    { alias: "piped", host: "", user: "", port: 22, jump: null, problem: "piped reaches its computer through a ProxyCommand, which Realm does not run" },
  ],
  remotes: [{ name: "rack", host: "rack-02.example.net" }],
};
const SCANNED: ExistingCheck = { answered: false, hostKeys: ["ssh-ed25519 AAAAnew"], fingerprints: ["SHA256:n3wK3yF1ngerpr1nt"], keySource: "scanned", system: null, problem: null };

/** A computer's setup with each step in the state named, the rest waiting. */
function setupOf(hostId: string, states: Partial<Record<SetupStep["step"], Partial<SetupStep>>>, state: ComputerSetup["state"] = "setting-up"): ComputerSetup {
  const steps = (["connect", "add-key", "install", "claude", "packages", "start", "token", "check"] as const).map((step): SetupStep =>
    ({ step, state: "waiting", startedAt: null, endedAt: null, error: null, fix: null, ...states[step] }));
  return { hostId, state, steps };
}

describe("Add a computer: one you already have", () => {
  it("lists the computers you have first, from your SSH config, before the providers", async () => {
    await mount({ sshHosts: HOSTS });
    expect(await screen.findByText("homelab, gpu-rig and 1 more in ~/.ssh/config")).toBeInTheDocument();
    const names = [...document.querySelectorAll(".cc-row .cc-nm")].map((n) => n.textContent);
    expect(names.slice(0, 2)).toEqual(["From your SSH config", "Type an address"]);
    expect(names.indexOf("From your SSH config")).toBeLessThan(names.indexOf("Google Cloud"));
  });

  it("checks the host you pick with your key, then sets it up under the name you give it", async () => {
    const { api, store } = await mount({ sshHosts: HOSTS });
    fireEvent.click(await screen.findByText("From your SSH config"));
    const dialog = within(screen.getByRole("dialog", { name: "From your SSH config" }));
    expect(dialog.getByText("2 of 4")).toBeInTheDocument();
    expect(dialog.getByRole("radio", { name: /piped/ })).toBeDisabled();
    expect(dialog.getByRole("button", { name: /^Set up/ })).toBeDisabled();
    fireEvent.click(dialog.getByRole("radio", { name: /homelab/ }));
    expect(await dialog.findByText("homelab answered with your key")).toBeInTheDocument();
    expect(api.calls).toContain("computerCheck:homelab");
    expect(dialog.getByText("Linux x86_64")).toBeInTheDocument();
    fireEvent.change(dialog.getByRole("textbox", { name: "Name in Realm" }), { target: { value: "lab" } });
    fireEvent.click(dialog.getByRole("button", { name: "Set up lab" }));
    const setup = within(await screen.findByRole("dialog", { name: "Setting up lab" }));
    expect(api.calls).toContain(`computerAdd:lab:${store.getState().activeSpaceId}:ssh-ed25519 AAAAC3Nza`);
    expect(setup.getByText("3 of 4")).toBeInTheDocument();
    expect(setup.getByText("Logs in with your key and reads what it runs")).toBeInTheDocument();
    expect(setup.getByText("You can close this. Setup carries on.")).toBeInTheDocument();
  });

  it("says the server's reason when it refuses a computer already in Realm, and stays on the step", async () => {
    const refused = "This computer is already in Realm as lab, and is still being set up.";
    const { store } = await mount({ sshHosts: HOSTS }, (api) => { api.computerAdd = async () => { throw new Error(refused); }; });
    fireEvent.click(await screen.findByText("From your SSH config"));
    fireEvent.click(screen.getByRole("radio", { name: /homelab/ }));
    await screen.findByText("homelab answered with your key");
    fireEvent.click(screen.getByRole("button", { name: "Set up homelab" }));
    await waitFor(() => expect(store.getState().toasts).toMatchObject([{ tone: "error", text: refused }]));
    expect(screen.queryByRole("dialog", { name: /^Setting up/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Set up homelab" })).toBeEnabled();
  });

  it("never logs in to a computer it has not seen before until you trust its host key", async () => {
    const trusted: ExistingCheck = { ...SCANNED, answered: true, keySource: "trusted", system: "Linux aarch64" };
    const { api } = await mount({ sshHosts: HOSTS, computerCheck: (_ssh, hostKeys) => (hostKeys ? trusted : SCANNED) });
    fireEvent.click(await screen.findByText("From your SSH config"));
    fireEvent.click(screen.getByRole("radio", { name: /gpu-rig/ }));
    expect(await screen.findByText("First time Realm sees gpu-rig")).toBeInTheDocument();
    expect(screen.getByText(/SHA256:n3wK3yF1ngerpr1nt/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set up gpu-rig" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Trust" }));
    expect(await screen.findByText("gpu-rig answered with your key")).toBeInTheDocument();
    expect(api.calls).toContain("computerCheck:gpu-rig:trusted");
    fireEvent.click(screen.getByRole("button", { name: "Set up gpu-rig" }));
    await waitFor(() => expect(api.calls).toContain(`computerAdd:gpu-rig:${api.data.spaces[0]!.id}:ssh-ed25519 AAAAnew`));
  });

  it("says what is wrong when none of your keys opens it, and sets nothing up", async () => {
    const { api } = await mount({ sshHosts: HOSTS, computerCheck: () => ({ ...SCANNED, keySource: "known_hosts", problem: "None of your SSH keys worked on homelab." }) });
    fireEvent.click(await screen.findByText("From your SSH config"));
    fireEvent.click(screen.getByRole("radio", { name: /homelab/ }));
    expect(await screen.findByText("None of your SSH keys worked on homelab.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set up homelab" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(api.calls.filter((c) => c === "computerCheck:homelab")).toHaveLength(2));
    expect(api.calls.some((c) => c.startsWith("computerAdd"))).toBe(false);
  });

  it("checks a typed address once typing stops, asks for the user, and offers saved remotes", async () => {
    const { api } = await mount({ sshHosts: HOSTS });
    fireEvent.click(await screen.findByText("Type an address"));
    const dialog = within(screen.getByRole("dialog", { name: "Type an address" }));
    expect(dialog.getByText("rack-02.example.net")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Set up" })).toBeDisabled();
    fireEvent.click(dialog.getByText("rack"));
    expect(dialog.getByRole("textbox", { name: "Address" })).toHaveValue("@rack-02.example.net");
    expect(await dialog.findByText("Add the user to log in as: user@host.", {}, { timeout: 2000 })).toBeInTheDocument();
    fireEvent.change(dialog.getByRole("textbox", { name: "Address" }), { target: { value: "dev@192.0.2.44" } });
    fireEvent.change(dialog.getByRole("textbox", { name: "Port" }), { target: { value: "2222" } });
    expect(await dialog.findByText("192.0.2.44 answered with your key", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(api.calls.filter((c) => c.startsWith("computerCheck"))).toEqual(["computerCheck:dev@192.0.2.44:2222"]);
    expect(dialog.getByRole("button", { name: "Set up rack" })).toBeEnabled();
    fireEvent.change(dialog.getByRole("textbox", { name: "Name in Realm" }), { target: { value: "" } });
    expect(dialog.getByRole("button", { name: "Set up 192.0.2.44" })).toBeEnabled();
  });

  it("shows a failed step's fix, tries again from that step, and links to the computer's log", async () => {
    const { api, store } = await mount();
    store.getState().applyComputerSetup(setupOf("h1", {
      connect: { state: "done", startedAt: 0, endedAt: 3000 },
      "add-key": { state: "done", startedAt: 3000, endedAt: 4000 },
      install: { state: "done", startedAt: 4000, endedAt: 62_000 },
      claude: { state: "done", startedAt: 4000, endedAt: 40_000 },
      packages: { state: "done", startedAt: 62_000, endedAt: 63_000 },
      start: { state: "failed", startedAt: 63_000, endedAt: 67_000, error: "Linger is off, so Realm would stop when you log out there", fix: 'Run `sudo loginctl enable-linger "$USER"` there, then Try again.' },
    }, "failed"));
    cleanup();
    store.getState().openSheet({ kind: "add-computer", hostId: "h1", name: "homelab" });
    render(<StoreContext.Provider value={store}><AddComputerSheet /></StoreContext.Provider>);
    const dialog = within(screen.getByRole("dialog", { name: "Setting up homelab" }));
    expect(dialog.getByText("Linger is off, so Realm would stop when you log out there")).toBeInTheDocument();
    expect(dialog.getByText('sudo loginctl enable-linger "$USER"')).toBeInTheDocument();
    expect(dialog.getByText("0:58")).toBeInTheDocument();
    expect(dialog.getByText("Nothing is removed. Steps that worked are kept.")).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Try again from Start" }));
    await waitFor(() => expect(api.calls).toContain("computerSetup:h1:start"));
    fireEvent.click(dialog.getByRole("button", { name: "Show the log" }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("openDocumentPath:") && c.endsWith("/logs/computers/h1.log"))).toBe(true));
    expect(store.getState().sheet).toBeNull();
  });

  it("puts Stop first when setup fails on a machine that is running, saying what it costs an hour", async () => {
    const vm: ComputerState = {
      id: "m1", name: "build-box", driver: fakeDrivers(true).find((d) => d.id === "gcp")!, account: null, options: {},
      status: "running", since: 1, setup: "failed", labels: {}, price: { perHour: 0.13, perMonthStopped: 10 },
      removes: [{ what: "machine", label: "The machine build-box", detail: "e2-standard-4" }], keeps: null,
    };
    const { api, store } = await mount({ computerStates: { m1: vm } });
    store.getState().applyComputerSetup({ hostId: "m1", state: "failed", steps: [
      { step: "create", state: "done", startedAt: 0, endedAt: 1000, error: null, fix: null },
      { step: "wait", state: "done", startedAt: 1000, endedAt: 2000, error: null, fix: null },
      { step: "connect", state: "failed", startedAt: 2000, endedAt: 3000, error: "The computer refused Realm's login", fix: null },
    ] });
    cleanup();
    store.getState().openSheet({ kind: "add-computer", hostId: "m1", name: "build-box" });
    render(<StoreContext.Provider value={store}><AddComputerSheet /></StoreContext.Provider>);
    const dialog = within(screen.getByRole("dialog", { name: "Setting up build-box" }));
    const status = within(await dialog.findByRole("status"));
    expect(status.getByText("Running, $0.13 an hour")).toBeInTheDocument();
    expect(status.getAllByRole("button").map((b) => b.textContent)).toEqual(["Stop", "Try again from Connect", "Remove…"]);
    // Try again is offered once, after Stop.
    expect(dialog.getAllByRole("button", { name: "Try again from Connect" })).toHaveLength(1);
    fireEvent.click(status.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.calls).toContain("computerStop:m1"));
    await waitFor(() => expect(dialog.queryByText("Running, $0.13 an hour")).toBeNull());
    expect(dialog.getByRole("button", { name: "Try again from Connect" })).toHaveClass("primary");
  });

  it("offers Remove from the same place, naming what it deletes", async () => {
    const vm: ComputerState = {
      id: "m1", name: "build-box", driver: fakeDrivers(true).find((d) => d.id === "gcp")!, account: null, options: {},
      status: "running", since: 1, setup: "failed", labels: {}, price: { perHour: 0.13, perMonthStopped: 10 },
      removes: [{ what: "machine", label: "The machine build-box", detail: "e2-standard-4" }], keeps: null,
    };
    const { api, store } = await mount({ computerStates: { m1: vm } });
    store.getState().applyComputerSetup({ hostId: "m1", state: "failed", steps: [{ step: "connect", state: "failed", startedAt: 0, endedAt: 1, error: "refused", fix: null }] });
    cleanup();
    store.getState().openSheet({ kind: "add-computer", hostId: "m1", name: "build-box" });
    render(<StoreContext.Provider value={store}><AddComputerSheet /></StoreContext.Provider>);
    fireEvent.click(await screen.findByRole("button", { name: "Remove…" }));
    const confirm = within(screen.getByRole("dialog", { name: "Remove build-box?" }));
    expect(confirm.getByText("The machine build-box")).toBeInTheDocument();
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    await waitFor(() => expect(api.calls).toContain("computerRemove:m1"));
  });

  it("follows the setup as the server reports it, and says it is ready at step 4", async () => {
    const { store } = await mount();
    store.getState().applyComputerSetup(setupOf("h2", { connect: { state: "running", startedAt: Date.now() } }));
    cleanup();
    store.getState().openSheet({ kind: "add-computer", hostId: "h2", name: "homelab" });
    render(<StoreContext.Provider value={store}><AddComputerSheet /></StoreContext.Provider>);
    expect(screen.getByRole("dialog", { name: "Setting up homelab" })).toBeInTheDocument();
    const done = { state: "done" as const, startedAt: 0, endedAt: 1000 };
    act(() => store.getState().applyComputerSetup(setupOf("h2", { connect: done, "add-key": done, install: done, claude: done, packages: done, start: done, token: done, check: done }, "ready")));
    const ready = within(await screen.findByRole("dialog", { name: "homelab is ready" }));
    expect(ready.getByText("4 of 4")).toBeInTheDocument();
    expect(ready.getByText(/Nothing on this Mac\./)).toBeInTheDocument();
    fireEvent.click(ready.getByRole("button", { name: "Done" }));
    expect(store.getState().sheet).toBeNull();
  });
});

