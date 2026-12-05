import { describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_CLOUD_HOST_SPECS, PAGE_REF_IDS, type CloudStatus } from "@realm/contracts";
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
const add = () => screen.getByRole("button", { name: "Add a machine" });
const signedOut: CloudStatus = {
  gcp: { account: null, problem: "Not signed in to Google Cloud. Run gcloud auth login in Terminal.", billingAccounts: [], billingAccount: null, projects: [], project: null,
    spec: DEFAULT_CLOUD_HOST_SPECS.gcp, estimate: { runningPerHour: 0.134, pausedPerMonth: 10, source: "fake" } },
  hosts: [],
};

afterEach(cleanup);

describe("Settings ▸ Devices ▸ Cloud machines", () => {
  it("signed out: says how to sign in, offers no picks, and Add stays off", async () => {
    await devices({ cloud: signedOut });
    expect(gcp().getByText(/Run gcloud auth login/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Billing account" })).toBeNull();
    expect(add()).toBeDisabled();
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
    expect(sheet.getByText("It bills about $0.13 an hour until you remove it.")).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("cloudAddHost"))).toBe(false);
    fireEvent.click(sheet.getByRole("button", { name: "Add machine" }));
    await machines().findByText("realm-host1");
    expect(api.calls).toContain(`cloudAddHost:${store.getState().activeSpaceId}`);
    expect(machines().getByText("e2-standard-4 · us-central1 · Running")).toBeInTheDocument();
  });

  it("removes a machine only once the confirm names it, and Cancel keeps it", async () => {
    const { api } = await devices();
    fireEvent.change(gcp().getByRole("combobox", { name: "Project" }), { target: { value: "realm-hosts" } });
    await waitFor(() => expect(add()).toBeEnabled());
    fireEvent.click(add());
    fireEvent.click(screen.getByRole("button", { name: "Add machine" }));
    await machines().findByText("realm-host1");

    fireEvent.click(machines().getByRole("button", { name: "Remove realm-host1" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Remove realm-host1?" })).getByRole("button", { name: "Cancel" }));
    expect(api.calls.some((c) => c.startsWith("cloudRemoveHost"))).toBe(false);

    fireEvent.click(machines().getByRole("button", { name: "Remove realm-host1" }));
    const confirm = within(screen.getByRole("dialog", { name: "Remove realm-host1?" }));
    expect(confirm.getByText("Deletes the machine on Google Cloud and its 100 GB disk.")).toBeInTheDocument();
    fireEvent.click(confirm.getByRole("button", { name: "Remove machine" }));
    await machines().findByText("No cloud machines yet.");
    expect(api.calls.filter((c) => c.startsWith("cloudRemoveHost"))).toHaveLength(1);
  });
});
