import { describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_CLOUD_HOST_SPECS, PAGE_REF_IDS, type CloudStatus, type MadeByRealm } from "@realm/contracts";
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
  azure: null,
  defaultAccounts: { gcp: "cli", aws: "cli", blaxel: "cli", azure: "cli" },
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

describe("Settings ▸ Devices ▸ Cloud accounts", () => {
  it("signed out: says how to sign in, offers no picks and no Add", async () => {
    await devices({ cloud: signedOut });
    expect(gcp().getByText(/Run gcloud auth login/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Billing account" })).toBeNull();
    expect(gcp().queryByRole("button", { name: "Add a machine" })).toBeNull();
    expect(gcp().getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  it("lists the billing accounts gcloud returned and the projects billed to the chosen one", async () => {
    const { api } = await devices();
    expect(gcp().getByText("Signed in as you@example.com in gcloud")).toBeInTheDocument();
    expect(gcp().getByRole("combobox", { name: "Billing account" })).toHaveValue("000000-AAAAAA-000000");
    fireEvent.change(gcp().getByRole("combobox", { name: "Project" }), { target: { value: "realm-hosts" } });
    await waitFor(() => expect(api.calls).toContain("cloudChooseGcp:000000-AAAAAA-000000:realm-hosts"));
  });

  it("adds no machine from an account's row: that is Add a computer's, under Computers", async () => {
    await devices();
    for (const name of ["Google Cloud", "AWS", "Blaxel"]) {
      expect(within(screen.getByRole("list", { name })).queryByRole("button", { name: /^Add (a machine|an instance|a sandbox)/ })).toBeNull();
    }
    expect(screen.queryByRole("list", { name: "Cloud machines" })).toBeNull();
  });

  it("shows the accounts only of the kinds Add offers, so Blaxel's are gone while Add leaves it out", async () => {
    const drivers = fakeApi().data.computerDrivers.filter((d) => d.id !== "blaxel");
    await devices({ computerDrivers: drivers });
    expect(screen.queryByRole("list", { name: "Blaxel" })).toBeNull();
    expect(screen.getByRole("list", { name: "AWS" })).toBeInTheDocument();
  });

  it("leaves AWS out where the server doesn't offer it", async () => {
    await devices({ cloud: { ...signedOut, aws: null } });
    expect(screen.queryByRole("list", { name: "AWS" })).toBeNull();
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
    expect(gcp().queryByRole("button", { name: "More for Google Cloud" })).toBeNull();
    expect(gcp().queryByRole("combobox", { name: "Billing account" })).toBeNull();
    // Only that account: bl's stays connected.
    expect(blaxel().getByRole("button", { name: "More for Blaxel" })).toBeInTheDocument();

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

describe("Settings ▸ Devices ▸ Cloud accounts Realm stores", () => {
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
    expect([...row.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More for stub-workspace"]);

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
    expect((await menuOf(blaxel(), "stub-workspace")).getAllByRole("menuitem").map((i) => i.getAttribute("class")?.includes("danger"))).toEqual([true]);
    fireEvent.click(blaxel().getByRole("button", { name: "Reconnect stub-workspace" }));
    await waitFor(() => expect(api.calls).toContain("cloudReconnect:blaxel:stub-workspace:acct-1"));
  });

  it("starts Add account from its row", async () => {
    await devices();
    const addRow = gcp().getByRole("button", { name: "Add account" });
    expect(addRow).toHaveAttribute("title", "Sign in through the browser or add a key. Your gcloud sign-in is left alone.");
    fireEvent.click(addRow);
    expect(screen.getByRole("dialog", { name: "Add a Google Cloud account" })).toBeInTheDocument();
  });

});

describe("Settings ▸ Devices: what Realm made and lost track of", () => {
  const orphan = (over: Partial<MadeByRealm> = {}): MadeByRealm => ({
    provider: "gcp", accountId: null, account: "stub@example.invalid", kind: "machine", name: "realm-left-behind", ref: "gcp-9",
    perHour: 0.13, perMonth: 10, consoleUrl: "https://console.fake.invalid/gcp/gcp-9", ...over,
  });
  const cloudWith = (hosts: CloudStatus["hosts"], accounts: CloudStatus["accounts"] = []) => ({ ...fakeApi().data.cloud, hosts, accounts });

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
