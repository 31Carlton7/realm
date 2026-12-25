import { describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_CLOUD_HOST_SPECS, PAGE_REF_IDS, type CloudStatus, type ComputerState, type MadeByRealm } from "@realm/contracts";
import { afterEach } from "vitest";
import { SettingsPage } from "./SettingsPage";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, type FakeData } from "../../state/store.test-fakes";

const pageItem = item("set-s1", "s1", { kind: "settings-page", title: "Settings", refId: PAGE_REF_IDS["settings-page"] });

async function devices(overrides: FakeData = {}) {
  const api = fakeApi(overrides);
  const store = createAppStore(api);
  await store.getState().boot();
  render(<StoreContext.Provider value={store}><SettingsPage item={pageItem} visible /></StoreContext.Provider>);
  fireEvent.click(screen.getByRole("radio", { name: "Devices" }));
  await screen.findByRole("list", { name: "Google Cloud" });
  return { api, store };
}

const gcp = () => within(screen.getByRole("list", { name: "Google Cloud" }));
const machines = () => within(screen.getByRole("list", { name: "Cloud machines" }));
const add = () => gcp().getByRole("button", { name: "Add a machine" });
const signedOut: CloudStatus = {
  gcp: { account: null, problem: "Not signed in to Google Cloud. Run gcloud auth login in Terminal.", billingAccounts: [], billingAccount: null, projects: [], project: null,
    spec: DEFAULT_CLOUD_HOST_SPECS.gcp, estimate: { runningPerHour: 0.134, pausedPerMonth: 10, source: "fake" }, realmKey: false, keyName: null },
  aws: { account: null, problem: "Not signed in to AWS. Run aws configure or aws sso login in Terminal.", spec: DEFAULT_CLOUD_HOST_SPECS.aws,
    estimate: { runningPerHour: 0.1682, pausedPerMonth: 8, source: "fake" }, realmKey: false, keyName: null },
  blaxel: { workspace: null, problem: "Not signed in to Blaxel. Run bl login in Terminal.", spec: DEFAULT_CLOUD_HOST_SPECS.blaxel,
    estimate: { runningPerHour: 0.3312, pausedPerMonth: 7.6, source: "fake" }, realmKey: false, keyName: null },
  hosts: [],
  disconnectedAccounts: [],
  accounts: [],
  defaultAccounts: { gcp: "cli", aws: "cli", blaxel: "cli" },
};
const blaxel = () => within(screen.getByRole("list", { name: "Blaxel" }));
const ec2 = () => within(screen.getByRole("list", { name: "AWS" }));
type Scope = ReturnType<typeof within>;
/** Opens the ⋯ on `name`'s row in `scope` and returns the menu it opened, once any menu before it
 *  has finished leaving: a press on ⋯ while its menu is still fading out closes it again. */
const menuOf = async (scope: Scope, name: string) => {
  await waitFor(() => expect(screen.queryByRole("menu", { hidden: true })).toBeNull());
  fireEvent.click(scope.getByRole("button", { name: `More for ${name}` }));
  return within(screen.getByRole("menu", { name: `Actions for ${name}` }));
};
/** Picks `action` from the ⋯ on `name`'s row. */
const pick = async (scope: Scope, name: string, action: string) => fireEvent.click((await menuOf(scope, name)).getByRole("menuitem", { name: action }));
/** A row's caption as it reads: its detail, then its state, with the dot between them. */
const caption = (scope: Scope, name: string) => {
  const row = scope.getByText(name, { selector: ".settings-row-name" }).closest("li")!;
  return [...row.querySelectorAll(".account-cap-detail, .account-state")].map((e) => e.textContent).join(" · ");
};

afterEach(cleanup);

describe("Settings ▸ Devices ▸ Cloud machines", () => {
  it("signed out: says how to sign in, offers no picks and no Add", async () => {
    await devices({ cloud: signedOut });
    expect(gcp().getByText(/Run gcloud auth login/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Billing account" })).toBeNull();
    expect(gcp().queryByRole("button", { name: "Add a machine" })).toBeNull();
    expect(gcp().getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  it("lists the billing accounts gcloud returned and the projects billed to the chosen one; Add waits for a project", async () => {
    const { api } = await devices();
    expect(gcp().getByText("Signed in as you@example.com in gcloud")).toBeInTheDocument();
    expect(gcp().getByRole("combobox", { name: "Billing account" })).toHaveValue("000000-AAAAAA-000000");
    expect(add()).toBeDisabled();
    fireEvent.change(gcp().getByRole("combobox", { name: "Project" }), { target: { value: "realm-hosts" } });
    await waitFor(() => expect(add()).toBeEnabled());
    expect(api.calls).toContain("cloudChooseGcp:000000-AAAAAA-000000:realm-hosts");
  });

  it("makes a machine only after its sheet names the shape, the project and the price", async () => {
    const { api, store } = await devices();
    fireEvent.change(gcp().getByRole("combobox", { name: "Project" }), { target: { value: "realm-hosts" } });
    await waitFor(() => expect(add()).toBeEnabled());
    fireEvent.click(add());
    const sheet = within(screen.getByRole("dialog", { name: "Add a Google Cloud machine?" }));
    expect(sheet.getByText("e2-standard-4, 100 GB disk, us-central1, on realm-hosts.")).toBeInTheDocument();
    expect(sheet.getByText("It bills about $0.13 an hour until you remove it. Realm sets itself up on it once it is made.")).toBeInTheDocument();
    expect(sheet.queryByText(/stops? (itself|after|when)|idle/i)).toBeNull();
    expect(api.calls.some((c) => c.startsWith("cloudAddHost"))).toBe(false);
    fireEvent.click(sheet.getByRole("button", { name: "Add machine" }));
    await machines().findByText("realm-host1");
    expect(api.calls).toContain(`cloudAddHost:${store.getState().activeSpaceId}:cli`);
    expect(caption(machines(), "realm-host1")).toBe("e2-standard-4 · us-central1 · Running");
  });

  it("marks Google Cloud and each machine with its provider's own coloured logo", async () => {
    const host = (id: string, provider: "gcp" | "aws" | "blaxel") => ({
      id, provider, spaceId: null, name: `realm-${provider}`, region: "r", spec: { ...DEFAULT_CLOUD_HOST_SPECS.gcp, provider },
      providerRef: id, endpoint: null, realmVersion: null, lastState: "running" as const, lastStateAt: 1, createdAt: 1, updatedAt: 1, account: null, accountId: null,
    });
    const base = fakeApi().data.cloud;
    await devices({ cloud: { ...base, hosts: [host("01J00000000000000000000001", "gcp"), host("01J00000000000000000000002", "aws"), host("01J00000000000000000000003", "blaxel")] } });
    const mark = (list: HTMLElement) => list.querySelector("svg[data-brand]")?.getAttribute("data-brand");
    expect(mark(screen.getByRole("list", { name: "Google Cloud" }))).toBe("googleCloud");
    const rows = machines().getAllByRole("listitem").map((li) => mark(li));
    expect(rows).toEqual(["googleCloud", "aws", "blaxel"]);
    // Coloured, not ink: Google Cloud's four colours and AWS's orange smile.
    const fills = (name: string) => [...document.querySelectorAll(`svg[data-brand="${name}"] path`)].map((p) => p.getAttribute("fill"));
    expect(fills("googleCloud").slice(0, 4)).toEqual(["#EA4335", "#4285F4", "#34A853", "#FBBC05"]);
    expect(fills("aws")).toContain("#FF9900");
  });

  it("removes a machine only once the confirm names it, and Cancel keeps it", async () => {
    const { api } = await devices();
    fireEvent.change(gcp().getByRole("combobox", { name: "Project" }), { target: { value: "realm-hosts" } });
    await waitFor(() => expect(add()).toBeEnabled());
    fireEvent.click(add());
    fireEvent.click(screen.getByRole("button", { name: "Add machine" }));
    await machines().findByText("realm-host1");

    await pick(machines(), "realm-host1", "Remove");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Remove realm-host1?" })).getByRole("button", { name: "Cancel" }));
    expect(api.calls.some((c) => c.startsWith("cloudRemoveHost"))).toBe(false);
    expect(machines().getByText("realm-host1")).toBeInTheDocument();

    await pick(machines(), "realm-host1", "Remove");
    const confirm = within(screen.getByRole("dialog", { name: "Remove realm-host1?" }));
    expect(confirm.getByText("Deletes it on Google Cloud, with its 100 GB disk.")).toBeInTheDocument();
    fireEvent.click(confirm.getByRole("button", { name: "Remove machine" }));
    await machines().findByText("No cloud machines yet.");
    expect(api.calls.filter((c) => c.startsWith("cloudRemoveHost"))).toHaveLength(1);
  });

  it("Blaxel: names the bl workspace, and says it pauses by itself", async () => {
    await devices();
    expect(blaxel().getByText("Signed in to the your-team workspace in bl. Pauses by itself when idle.")).toBeInTheDocument();
    expect(blaxel().getByRole("button", { name: "Add a sandbox" })).toBeEnabled();
    expect(screen.queryByText(/wakes on send|runs your sessions/i)).toBeNull();
  });

  it("Blaxel signed out: says how to sign in and offers no Add", async () => {
    await devices({ cloud: signedOut });
    expect(blaxel().getByText(/Run bl login/)).toBeInTheDocument();
    expect(blaxel().queryByRole("button", { name: "Add a sandbox" })).toBeNull();
  });

  it("makes a sandbox only after its sheet shows the region, memory, volume, workspace and price, the rest folded", async () => {
    const { api, store } = await devices();
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel sandbox" }));
    expect(sheet.getByRole("combobox", { name: "Region" })).toHaveValue("us-pdx-1");
    expect(sheet.getByRole("combobox", { name: "Memory" })).toHaveValue("8192");
    const sizes = sheet.getAllByRole("option").map((o) => o.textContent);
    expect(sizes).toContain("8 GB, 4 CPUs");
    expect(sizes).toContain("16 GB, 6 CPUs");
    expect(sizes).toContain("2 GB");
    expect(sizes).toContain("4 GB");
    expect(sizes).toContain("32 GB");
    expect(sheet.getByRole("spinbutton", { name: "Volume size, GB" })).toHaveValue(50);
    expect(sheet.getByText("In your-team. It stays until you remove it in Settings ▸ Devices.")).toBeInTheDocument();
    expect(sheet.getByText(/About \$0\.33 an hour while busy/)).toBeInTheDocument();
    expect(sheet.getByText(/until you remove it\. Realm can't run sessions on it yet\.$/)).toBeInTheDocument();
    expect(sheet.queryByText(/stops? (itself|after|when)/i)).toBeNull();
    expect(sheet.getByText("More options").closest("details")).not.toHaveAttribute("open");
    expect(api.calls.some((c) => c.startsWith("cloudAddHost"))).toBe(false);
    fireEvent.click(sheet.getByRole("button", { name: "Add sandbox" }));
    await machines().findByText("realm-host1");
    expect(api.calls).toContain(`cloudAddHost:blaxel:${store.getState().activeSpaceId}:cli`);
    expect(caption(machines(), "realm-host1")).toBe("8 GB · us-pdx-1 · Running");

    await pick(machines(), "realm-host1", "Remove");
    expect(within(screen.getByRole("dialog", { name: "Remove realm-host1?" })).getByText("Deletes it on Blaxel, with its 50 GB volume.")).toBeInTheDocument();
  });

  it("changes a made sandbox's memory and expiry from its Settings, offering only what Blaxel allows after create", async () => {
    const { api, store } = await devices();
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox" }));
    fireEvent.click(screen.getByRole("button", { name: "Add sandbox" }));
    await machines().findByText("realm-host1");

    await pick(machines(), "realm-host1", "Settings");
    const sheet = within(screen.getByRole("dialog", { name: "realm-host1 settings" }));
    expect(sheet.getByText(/Made with blaxel\/base-image:latest in us-pdx-1, with a 50 GB volume/)).toBeInTheDocument();
    expect(sheet.queryByRole("combobox", { name: "Region" })).toBeNull();
    expect(sheet.queryByRole("combobox", { name: "Image" })).toBeNull();
    expect(sheet.getByText("Memory · Restarts the sandbox")).toBeInTheDocument();
    fireEvent.change(sheet.getByRole("combobox", { name: "Memory" }), { target: { value: "16384" } });
    expect(sheet.getByText(/Running processes stop, a turn included/)).toBeInTheDocument();
    fireEvent.change(sheet.getByRole("combobox", { name: "Delete when idle for" }), { target: { value: "1d" } });
    expect(sheet.getByText(/Its volume stays until you remove the machine here/)).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls).toContain("cloudUpdateHost:01J00000000000000000000001"));
    expect(store.getState().cloud!.hosts[0]!.spec).toMatchObject({ size: "16384", blaxel: { idleDelete: "1d", maxAge: null } });
  });

  it("shows a sandbox Restarting after its memory changes, with no Settings until it answers", async () => {
    const { api } = await devices();
    api.cloudHostAnswers = () => new Promise(() => {});
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox" }));
    fireEvent.click(screen.getByRole("button", { name: "Add sandbox" }));
    await machines().findByText("realm-host1");
    await pick(machines(), "realm-host1", "Settings");
    fireEvent.change(screen.getByRole("combobox", { name: "Memory" }), { target: { value: "16384" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await machines().findByText("Restarting")).toBeInTheDocument();
    expect((await menuOf(machines(), "realm-host1")).queryByRole("menuitem", { name: "Settings" })).toBeNull();
  });

  it("does not restart a sandbox whose memory stayed the same", async () => {
    const { store } = await devices();
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox" }));
    fireEvent.click(screen.getByRole("button", { name: "Add sandbox" }));
    await machines().findByText("realm-host1");
    await pick(machines(), "realm-host1", "Settings");
    fireEvent.change(screen.getByRole("combobox", { name: "Delete when idle for" }), { target: { value: "1d" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(store.getState().cloud!.hosts[0]!.spec.blaxel).toMatchObject({ idleDelete: "1d" }));
    expect(store.getState().cloudRestarts).toEqual({});
    expect(machines().queryByText("Restarting")).toBeNull();
  });

  it("says a sandbox that never answered did not, and checks again on request", async () => {
    const { api, store } = await devices();
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox" }));
    fireEvent.click(screen.getByRole("button", { name: "Add sandbox" }));
    await machines().findByText("realm-host1");
    const id = store.getState().cloud!.hosts[0]!.id;
    api.cloudHostAnswers = () => new Promise(() => {});
    act(() => store.setState({ cloudRestarts: { [id]: "unreachable" } }));
    expect(machines().getByText("Didn't answer within 5 minutes of restarting.")).toBeInTheDocument();
    fireEvent.click(machines().getByRole("button", { name: "Check again" }));
    expect(await machines().findByText("Restarting")).toBeInTheDocument();
  });

  it("offers no Settings on a Google Cloud machine, which cannot change after it is made", async () => {
    await devices();
    fireEvent.change(gcp().getByRole("combobox", { name: "Project" }), { target: { value: "realm-hosts" } });
    await waitFor(() => expect(add()).toBeEnabled());
    fireEvent.click(add());
    fireEvent.click(screen.getByRole("button", { name: "Add machine" }));
    await machines().findByText("realm-host1");
    expect((await menuOf(machines(), "realm-host1")).queryByRole("menuitem", { name: "Settings" })).toBeNull();
  });

  it("leaves AWS out where the server doesn't offer it", async () => {
    await devices({ cloud: { ...signedOut, aws: null } });
    expect(screen.queryByRole("list", { name: "AWS" })).toBeNull();
  });

  it("names and marks a recorded AWS machine by the driver it carries while AWS is not offered", async () => {
    const host = (n: number) => ({
      id: `01J0000000000000000000000${n}`, provider: "aws", spaceId: null, name: `realm-aws${n}`, region: "us-east-1", spec: DEFAULT_CLOUD_HOST_SPECS.aws,
      providerRef: `i-${n}`, endpoint: null, realmVersion: null, lastState: "running" as const, lastStateAt: 1, createdAt: 1, updatedAt: 1,
      account: `00000000000${n}`, accountId: null, driver: { name: "AWS", logo: "aws" },
    });
    await devices({ cloud: { ...fakeApi().data.cloud, aws: null, hosts: [host(1), host(2)] } });
    expect(screen.queryByRole("list", { name: "AWS" })).toBeNull();
    expect(screen.getAllByText("AWS · 1 machine")).toHaveLength(2);
    const rows = machines().getAllByRole("listitem").filter((li) => !li.classList.contains("cloud-account-head"));
    expect(rows.map((li) => li.querySelector("svg[data-brand]")?.getAttribute("data-brand"))).toEqual(["aws", "aws"]);
    await pick(machines(), "realm-aws1", "Remove");
    expect(within(screen.getByRole("dialog", { name: "Remove realm-aws1?" })).getByText("Deletes it on AWS, with its 100 GB disk.")).toBeInTheDocument();
  });

  it("leaves AWS out when the status carries no AWS at all", async () => {
    const { aws: _aws, ...withoutAws } = signedOut;
    await devices({ cloud: withoutAws as unknown as CloudStatus });
    expect(screen.queryByRole("list", { name: "AWS" })).toBeNull();
  });

  it("leaves AWS out while the cloud status is still loading", async () => {
    const api = fakeApi();
    api.cloudStatus = async () => { api.calls.push("cloudStatus"); return new Promise<CloudStatus>(() => {}); };
    const store = createAppStore(api);
    await store.getState().boot();
    render(<StoreContext.Provider value={store}><SettingsPage item={pageItem} visible /></StoreContext.Provider>);
    fireEvent.click(screen.getByRole("radio", { name: "Devices" }));
    await screen.findByText("Asking gcloud…");
    expect(screen.queryByRole("list", { name: "AWS" })).toBeNull();
  });

  it("AWS signed out: says how to sign in and offers no Add", async () => {
    await devices({ cloud: signedOut });
    expect(ec2().getByText(/aws configure or aws sso login/)).toBeInTheDocument();
    expect(ec2().queryByRole("button", { name: "Add an instance" })).toBeNull();
  });

  it("makes an EC2 instance only after its sheet names the shape, the account and the price", async () => {
    const { api, store } = await devices();
    expect(ec2().getByText("Signed in to account 000000000000 in aws")).toBeInTheDocument();
    fireEvent.click(ec2().getByRole("button", { name: "Add an instance" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add an AWS instance?" }));
    expect(sheet.getByText("m7g.xlarge, 100 GB disk, us-east-1, on account 000000000000.")).toBeInTheDocument();
    expect(sheet.getByText("It bills about $0.17 an hour until you remove it. Realm can't run sessions on it yet.")).toBeInTheDocument();
    expect(sheet.queryByText(/stops? (itself|after|when)|idle/i)).toBeNull();
    expect(api.calls.some((c) => c.startsWith("cloudAddHost"))).toBe(false);
    fireEvent.click(sheet.getByRole("button", { name: "Add instance" }));
    await machines().findByText("realm-host1");
    expect(api.calls).toContain(`cloudAddHost:aws:${store.getState().activeSpaceId}:cli`);
    expect(caption(machines(), "realm-host1")).toBe("m7g.xlarge · us-east-1 · Running");

    await pick(machines(), "realm-host1", "Remove");
    expect(within(screen.getByRole("dialog", { name: "Remove realm-host1?" })).getByText("Deletes it on AWS, with its 100 GB disk.")).toBeInTheDocument();
  });

  it("lists Realm's Keychain key apart from the CLI sign-in, and Disconnect deletes it after asking", async () => {
    const base = fakeApi().data.cloud;
    // A name the renderer could not build from the provider: only the server's will do.
    const { api } = await devices({ cloud: {
      ...signedOut, gcp: { ...signedOut.gcp, realmKey: true, keyName: "realm-cloud-gcp-deadbeef" },
      aws: { ...base.aws!, realmKey: true, keyName: "realm-cloud-aws-deadbeef" }, blaxel: { ...base.blaxel, workspace: null, realmKey: false },
    } });
    expect(gcp().getByText(/Run gcloud auth login/)).toBeInTheDocument();
    expect(gcp().getByText("Usage reads Google Cloud spend with realm-cloud-gcp-deadbeef from your Keychain.")).toBeInTheDocument();
    expect(ec2().getByRole("button", { name: "More for AWS" })).toBeInTheDocument();
    expect(blaxel().queryByRole("button", { name: "More for Blaxel" })).toBeNull();

    const menu = await menuOf(gcp(), "Google Cloud");
    expect(menu.getByRole("menuitem", { name: "Disconnect" })).toHaveAccessibleDescription("Deletes Realm's key from your Keychain.");
    fireEvent.click(menu.getByRole("menuitem", { name: "Disconnect" }));
    const sheet = within(screen.getByRole("dialog", { name: "Disconnect Google Cloud?" }));
    expect(sheet.getByText("Deletes the realm-cloud-gcp-deadbeef key from your Keychain, so Usage stops reading Google Cloud spend.")).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("cloudDisconnect"))).toBe(false);
    fireEvent.click(sheet.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(gcp().queryByRole("button", { name: "More for Google Cloud" })).toBeNull());
    expect(api.calls).toContain("cloudDisconnect:gcp");
    expect(gcp().getByText(/Run gcloud auth login/)).toBeInTheDocument();
    expect(ec2().getByRole("button", { name: "More for AWS" })).toBeInTheDocument();
  });

  it("disconnects the account gcloud is signed in to, saying gcloud stays signed in, then offers Reconnect", async () => {
    const { api } = await devices();
    expect(gcp().getByText("Signed in as you@example.com in gcloud")).toBeInTheDocument();
    await pick(gcp(), "Google Cloud", "Disconnect");
    const sheet = within(screen.getByRole("dialog", { name: "Disconnect Google Cloud?" }));
    expect(sheet.getByText("Realm stops using you@example.com. Its machines are hidden, not deleted.")).toBeInTheDocument();
    expect(sheet.getByText("Your gcloud sign-in stays. Run gcloud auth revoke yourself to sign out of gcloud.")).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("cloudDisconnect"))).toBe(false);
    fireEvent.click(sheet.getByRole("button", { name: "Disconnect" }));

    await gcp().findByText("Disconnected from you@example.com. Your gcloud sign-in stays.");
    expect(api.calls).toContain("cloudDisconnect:gcp");
    expect(gcp().queryByRole("button", { name: "Add a machine" })).toBeNull();
    expect(gcp().queryByRole("button", { name: "More for Google Cloud" })).toBeNull();
    expect(gcp().queryByRole("combobox", { name: "Billing account" })).toBeNull();
    expect(machines().getByText("Machines on a disconnected account come back when you reconnect it.")).toBeInTheDocument();
    // Only that account: bl's stays connected.
    expect(blaxel().getByRole("button", { name: "Add a sandbox" })).toBeInTheDocument();

    fireEvent.click(gcp().getByRole("button", { name: "Reconnect you@example.com" }));
    await gcp().findByText("Signed in as you@example.com in gcloud");
    expect(api.calls).toContain("cloudReconnect:gcp:you@example.com");
  });

  it("names Realm's key in the same confirm when the signed-in account also has one", async () => {
    const base = fakeApi().data.cloud;
    await devices({ cloud: { ...base, blaxel: { ...base.blaxel, realmKey: true, keyName: "realm-cloud-blaxel-deadbeef" } } });
    expect((await menuOf(blaxel(), "Blaxel")).getAllByRole("menuitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("menuitem", { name: "Disconnect" }));
    const sheet = within(screen.getByRole("dialog", { name: "Disconnect Blaxel?" }));
    expect(sheet.getByText("Realm stops using your-team and deletes the realm-cloud-blaxel-deadbeef key from your Keychain.")).toBeInTheDocument();
    expect(sheet.getByText("Your bl sign-in stays. Run bl logout yourself to sign out of bl.")).toBeInTheDocument();
  });

  it("keeps a row with Reconnect for an account disconnected before the CLI signed in to another", async () => {
    const base = fakeApi().data.cloud;
    const { api } = await devices({ cloud: { ...base, disconnectedAccounts: [{ provider: "blaxel", account: "old-team", disconnectedAt: 1 }] } });
    expect(blaxel().getByText("old-team")).toBeInTheDocument();
    expect(blaxel().getByRole("button", { name: "Add a sandbox" })).toBeInTheDocument();
    fireEvent.click(blaxel().getByRole("button", { name: "Reconnect old-team" }));
    await waitFor(() => expect(blaxel().queryByText("old-team")).toBeNull());
    expect(api.calls).toContain("cloudReconnect:blaxel:old-team");
  });

  it("shows no AWS Disconnect when the server hides AWS", async () => {
    await devices({ cloud: { ...signedOut, aws: null, gcp: { ...signedOut.gcp, realmKey: true } } });
    expect(screen.queryByRole("list", { name: "AWS" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^More for / })).toHaveLength(1);
  });
});

describe("Settings ▸ Devices ▸ Cloud machines with accounts Realm stores", () => {
  const stored = (over: Partial<CloudStatus["accounts"][number]> = {}): CloudStatus["accounts"][number] => ({
    id: "acct-1", provider: "blaxel", name: "stub-workspace", method: "key", project: null, addedAt: 1, disconnected: false, ...over,
  });

  it("adds a Blaxel account with a key, apart from the bl sign-in, and offers it as the default", async () => {
    const { api } = await devices();
    fireEvent.click(blaxel().getByRole("button", { name: "Add account" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add a Blaxel account" }));
    expect(sheet.getByRole("button", { name: "Sign in in browser" })).toBeEnabled();
    fireEvent.click(sheet.getByRole("radio", { name: "API key" }));
    expect(sheet.getByRole("button", { name: "Add account" })).toBeDisabled();
    fireEvent.change(sheet.getByRole("textbox", { name: "Workspace" }), { target: { value: "stub-workspace" } });
    fireEvent.change(sheet.getByLabelText("API key", { selector: "input[type=password]" }), { target: { value: "stub-key" } });
    fireEvent.click(sheet.getByRole("button", { name: "Add account" }));
    await blaxel().findByText("stub-workspace", { selector: ".settings-row-name" });
    expect(api.calls).toContain("cloudAddAccount:blaxel:key");
    expect(blaxel().getByText("Signed in to the your-team workspace in bl. Pauses by itself when idle.")).toBeInTheDocument();
    const choice = blaxel().getByRole("combobox", { name: "Default Blaxel account" });
    expect(choice).toHaveValue("cli");
    fireEvent.change(choice, { target: { value: "acct-1" } });
    await waitFor(() => expect(api.calls).toContain("cloudSetDefaultAccount:blaxel:acct-1"));
  });

  it("offers AWS a key only", async () => {
    await devices();
    fireEvent.click(ec2().getByRole("button", { name: "Add account" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add an AWS account" }));
    expect(sheet.queryByRole("radio")).toBeNull();
    expect(sheet.getByRole("textbox", { name: "Access key ID" })).toBeInTheDocument();
  });

  it("makes a machine on the account whose row it was asked from, and lists machines under their account", async () => {
    const base = fakeApi().data.cloud;
    const { api, store } = await devices({ cloud: { ...base, accounts: [stored()] } });
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox on stub-workspace" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Add sandbox/ }));
    await waitFor(() => expect(api.calls).toContain(`cloudAddHost:blaxel:${store.getState().activeSpaceId}:acct-1`));
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Add sandbox/ }));
    await machines().findByText("realm-host2");
    expect(machines().getByRole("listitem", { name: "Machines on stub-workspace" })).toBeInTheDocument();
    expect(machines().getByRole("listitem", { name: "Machines on your-team (bl)" })).toBeInTheDocument();
  });

  it("tells a stored account's machines from the CLI sign-in's when both have the same name", async () => {
    const base = fakeApi().data.cloud;
    await devices({ cloud: { ...base, accounts: [stored({ name: "your-team" })] } });
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox on your-team" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Add sandbox/ }));
    await machines().findByText("realm-host1");
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Add sandbox/ }));
    await machines().findByText("realm-host2");
    expect(machines().getByRole("listitem", { name: "Machines on your-team" })).toBeInTheDocument();
    expect(machines().getByRole("listitem", { name: "Machines on your-team (bl)" })).toBeInTheDocument();
  });

  it("disconnects and removes a stored account through their confirms", async () => {
    const base = fakeApi().data.cloud;
    const { api } = await devices({ cloud: { ...base, accounts: [stored()] } });
    await pick(blaxel(), "stub-workspace", "Disconnect");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Disconnect stub-workspace?" })).getByRole("button", { name: "Disconnect" }));
    await blaxel().findByRole("button", { name: "Reconnect stub-workspace" });
    expect(api.calls).toContain("cloudDisconnect:blaxel:acct-1");
    await pick(blaxel(), "stub-workspace", "Remove");
    const sheet = within(screen.getByRole("dialog", { name: "Remove stub-workspace?" }));
    expect(sheet.getByText("Deletes its key from your Keychain and its folder in your Realm home.")).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Remove account" }));
    await waitFor(() => expect(blaxel().queryByText("stub-workspace")).toBeNull());
    expect(api.calls).toContain("cloudRemoveAccount:acct-1");
  });

  it("keeps Disconnect and Remove in a stored account's ⋯, told apart by colour and a line each, and each opens its own confirm", async () => {
    const base = fakeApi().data.cloud;
    const { api } = await devices({ cloud: { ...base, accounts: [stored()] } });
    const row = blaxel().getByText("stub-workspace", { selector: ".settings-row-name" }).closest("li")!;
    expect([...row.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Add a sandbox on stub-workspace", "More for stub-workspace"]);

    const menu = await menuOf(blaxel(), "stub-workspace");
    const items = menu.getAllByRole("menuitem");
    expect(items.map((i) => i.textContent?.replace(/Hides.*|Deletes.*/, ""))).toEqual(["Disconnect", "Remove"]);
    expect(items[0]).toHaveAccessibleDescription("Hides its machines until you reconnect.");
    expect(items[1]).toHaveAccessibleDescription("Deletes its key and its folder.");
    expect(items[0]).not.toHaveClass("danger");
    expect(items[1]).toHaveClass("danger");
    expect(menu.getByRole("separator")).toBeInTheDocument();

    fireEvent.click(items[0]!);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Disconnect stub-workspace?" })).getByRole("button", { name: "Cancel" }));
    await pick(blaxel(), "stub-workspace", "Remove");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Remove stub-workspace?" })).getByRole("button", { name: "Cancel" }));
    expect(api.calls.some((c) => c.startsWith("cloudDisconnect") || c.startsWith("cloudRemoveAccount"))).toBe(false);
  });

  it("gives a disconnected stored account Reconnect as its button, and leaves only Remove in its ⋯", async () => {
    const base = fakeApi().data.cloud;
    const { api } = await devices({ cloud: { ...base, accounts: [stored({ disconnected: true })] } });
    expect(caption(blaxel(), "stub-workspace")).toBe("Key in your Keychain · Disconnected");
    expect(blaxel().queryByRole("button", { name: "Add a sandbox on stub-workspace" })).toBeNull();
    expect((await menuOf(blaxel(), "stub-workspace")).getAllByRole("menuitem").map((i) => i.getAttribute("class")?.includes("danger"))).toEqual([true]);
    fireEvent.click(blaxel().getByRole("button", { name: "Reconnect stub-workspace" }));
    await waitFor(() => expect(api.calls).toContain("cloudReconnect:blaxel:stub-workspace:acct-1"));
  });

  it("opens the add sheet for the stored Google Cloud account whose row asked", async () => {
    const base = fakeApi().data.cloud;
    const { api, store } = await devices({ cloud: { ...base, accounts: [stored({ id: "acct-g", provider: "gcp", name: "ada@example.com", method: "browser", project: "research-project" })] } });
    expect(caption(gcp(), "ada@example.com")).toBe("Signed in through the browser · research-project");
    fireEvent.click(gcp().getByRole("button", { name: "Add a machine on ada@example.com" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Add a Google Cloud machine?" })).getByRole("button", { name: "Add machine" }));
    await waitFor(() => expect(api.calls).toContain(`cloudAddHost:${store.getState().activeSpaceId}:acct-g`));
  });

  it("keeps a sandbox's Settings and Remove in its ⋯, Remove apart in red", async () => {
    await devices();
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox" }));
    fireEvent.click(screen.getByRole("button", { name: "Add sandbox" }));
    await machines().findByText("realm-host1");
    const items = (await menuOf(machines(), "realm-host1")).getAllByRole("menuitem");
    expect(items.map((i) => [i.textContent, i.classList.contains("danger")])).toEqual([["Edit…", false], ["Settings", false], ["Remove", true]]);
  });

  it("opens a machine's Edit window from its ⋯", async () => {
    const { store } = await devices();
    fireEvent.click(blaxel().getByRole("button", { name: "Add a sandbox" }));
    fireEvent.click(screen.getByRole("button", { name: "Add sandbox" }));
    await machines().findByText("realm-host1");
    await pick(machines(), "realm-host1", "Edit…");
    const host = store.getState().cloud!.hosts[0]!;
    expect(store.getState().sheet).toEqual({ kind: "edit-computer", hostId: host.id });
  });

  it("starts Add account from its row", async () => {
    await devices();
    const addRow = gcp().getByRole("button", { name: "Add account" });
    expect(addRow).toHaveAttribute("title", "Sign in through the browser or add a key. Your gcloud sign-in is left alone.");
    fireEvent.click(addRow);
    expect(screen.getByRole("dialog", { name: "Add a Google Cloud account" })).toBeInTheDocument();
  });

  it("says the same when there are no machines, and when the only ones are on a disconnected account", async () => {
    await devices();
    expect(machines().getByText("No cloud machines yet.")).toBeInTheDocument();
    expect(machines().getByText("A machine stays until you remove it here, even when its space is deleted.")).toBeInTheDocument();
    cleanup();
    const base = fakeApi().data.cloud;
    await devices({ cloud: { ...base, disconnectedAccounts: [{ provider: "blaxel", account: "old-team", disconnectedAt: 1 }] } });
    expect(machines().getByText("No machines on a connected account.")).toBeInTheDocument();
    expect(machines().getByText("Machines on a disconnected account come back when you reconnect it.")).toBeInTheDocument();
  });
});

describe("Settings ▸ Devices: machines left billing", () => {
  const host = (over: Partial<CloudStatus["hosts"][number]> = {}): CloudStatus["hosts"][number] => ({
    id: "h1", provider: "gcp", spaceId: null, name: "build-box", region: "us-central1", spec: DEFAULT_CLOUD_HOST_SPECS.gcp,
    providerRef: "gcp-1", endpoint: null, realmVersion: null, lastState: "running", lastStateAt: 1, createdAt: 1, updatedAt: 1,
    account: "stub@example.invalid", accountId: null, driver: { name: "Google Cloud", logo: "googleCloud" }, ...over,
  });
  const orphan = (over: Partial<MadeByRealm> = {}): MadeByRealm => ({
    provider: "gcp", accountId: null, account: "stub@example.invalid", kind: "machine", name: "realm-left-behind", ref: "gcp-9",
    perHour: 0.13, perMonth: 10, consoleUrl: "https://console.fake.invalid/gcp/gcp-9", ...over,
  });
  const cloudWith = (hosts: CloudStatus["hosts"], accounts: CloudStatus["accounts"] = []) => ({ ...fakeApi().data.cloud, hosts, accounts });
  const vmState = (): ComputerState => ({
    id: "h1", name: "build-box", driver: fakeApi().data.computerDrivers.find((d) => d.id === "gcp")!, account: null, options: {},
    status: "running", since: 1, setup: "failed", labels: {}, price: { perHour: 0.13, perMonthStopped: 10 }, removes: [], keeps: null,
  });
  const rowOf = (name: string) => within(machines().getByText(name, { selector: ".settings-row-name" }).closest("li")!);

  it("says a Remove that stopped short may still be billing, links to the machine there, and tries again", async () => {
    const { api } = await devices({ cloud: cloudWith([host({ lastState: "destroying", removeUnfinished: { consoleUrl: "https://console.fake.invalid/gcp/gcp-1" } })]) });
    expect(caption(machines(), "build-box")).toBe("e2-standard-4 · us-central1 · Removing may not have finished");
    expect(rowOf("build-box").getByText(/build-box may still be billing\./)).toBeInTheDocument();
    expect(rowOf("build-box").getByRole("link", { name: "See it on Google Cloud" })).toHaveAttribute("href", "https://console.fake.invalid/gcp/gcp-1");
    fireEvent.click(rowOf("build-box").getByRole("button", { name: "Try Remove again" }));
    await machines().findByText("No cloud machines yet.");
    expect(api.calls).toContain("cloudRemoveHost:h1");
  });

  it("says a machine whose create made nothing was never made", async () => {
    await devices({ cloud: cloudWith([host({ providerRef: null, lastState: "failed", neverMade: true })]) });
    expect(caption(machines(), "build-box")).toBe("e2-standard-4 · us-central1 · Never made");
    expect(rowOf("build-box").queryByText(/may be billing/)).toBeNull();
  });

  it("says a failed create its provider could not be asked about may have been made, and may be billing", async () => {
    await devices({ cloud: cloudWith([host({ providerRef: null, lastState: "failed" })]) });
    expect(caption(machines(), "build-box")).toBe("e2-standard-4 · us-central1 · May have been made");
    expect(rowOf("build-box").getByText(/Creating build-box failed, and Realm couldn't check whether Google Cloud made it anyway\. Check there before you remove it, because it may be billing\./)).toBeInTheDocument();
  });

  it("puts Stop first on a running machine whose setup failed, then Try again and Remove", async () => {
    const { api, store } = await devices({ cloud: cloudWith([host({ setup: "failed" })]), computerStates: { h1: vmState() } });
    expect(caption(machines(), "build-box")).toBe("e2-standard-4 · us-central1 · Running · setup failed");
    const buttons = rowOf("build-box").getAllByRole("button").map((b) => b.textContent?.trim() || b.getAttribute("aria-label"));
    expect(buttons).toEqual(["Stop", "Try again", "Remove", "More for build-box"]);
    fireEvent.click(rowOf("build-box").getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(api.calls).toContain("computerStop:h1"));
    fireEvent.click(rowOf("build-box").getByRole("button", { name: "Try again" }));
    expect(store.getState().sheet).toEqual({ kind: "add-computer", hostId: "h1", name: "build-box" });
  });

  it("lists what Realm made and lost track of, read-only, with its price and its page on the provider", async () => {
    const { api } = await devices({ made: { made: [orphan(), orphan({ kind: "volume", name: "realm-gone-home", ref: "v-1", perHour: null, perMonth: 5, consoleUrl: null })], problems: ["Could not ask stub-team: offline"] } });
    expect(api.calls).toContain("computerMade");
    const list = within(await screen.findByRole("list", { name: "Made by Realm, not in this list" }));
    expect(list.getByText("realm-left-behind")).toBeInTheDocument();
    expect(caption(list, "realm-left-behind")).toBe("Machine · stub@example.invalid · $0.13 an hour");
    expect(caption(list, "realm-gone-home")).toBe("Volume · stub@example.invalid · $5.00 a month");
    expect(list.getByRole("link", { name: "See it on Google Cloud" })).toHaveAttribute("href", "https://console.fake.invalid/gcp/gcp-9");
    expect(list.getByText("Could not ask stub-team: offline")).toBeInTheDocument();
    // Realm offers no delete for them: no button, no ⋯, nothing that removes.
    expect(list.queryAllByRole("button")).toEqual([]);
    expect(list.queryByText(/Remove|Delete/)).toBeNull();
  });

  it("shows no such section when nothing is left behind", async () => {
    await devices();
    expect(screen.queryByRole("list", { name: "Made by Realm, not in this list" })).toBeNull();
  });

  it("lists what is still on an account in its Remove confirm, and still lets it go", async () => {
    const acct: CloudStatus["accounts"][number] = { id: "acct-1", provider: "gcp", name: "stub-project", method: "key", project: "stub-project", addedAt: 1, disconnected: false };
    const { api } = await devices({ cloud: cloudWith([], [acct]), made: { made: [orphan({ accountId: "acct-1", account: "stub-project" }), orphan({ name: "realm-elsewhere", ref: "gcp-8" })], problems: [] } });
    await pick(gcp(), "stub-project", "Remove");
    const sheet = within(screen.getByRole("dialog", { name: "Remove stub-project?" }));
    expect(sheet.getByText("Google Cloud still has this, made by Realm. Removing the account does not delete it, and Realm will no longer see it.")).toBeInTheDocument();
    const left = within(sheet.getByRole("list", { name: "Still on the account" }));
    expect(left.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["realm-left-behindMachine · stub-project · $0.13 an hourSee it on Google Cloud"]);
    fireEvent.click(sheet.getByRole("button", { name: "Remove account" }));
    await waitFor(() => expect(api.calls).toContain("cloudRemoveAccount:acct-1"));
  });
});
