import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CloudProviderReading, CloudSpendSnapshot } from "@realm/contracts";

const call = vi.fn();
vi.mock("../../../rpc/client", () => ({ rpc: () => ({ call }) }));

const { CloudSpendCard } = await import("./CloudSpendCard");

const NOW = Date.now();
const reading = (over: Partial<CloudProviderReading> & Pick<CloudProviderReading, "provider">): CloudProviderReading => ({
  status: "connected", account: null, billingAccount: null, spend: null, spendNote: null, credit: null, creditNote: null,
  setup: null, setupCommand: null, error: null, realmKey: false, keyName: null, ...over,
});

const snapshot: CloudSpendSnapshot = {
  providers: [
    reading({ provider: "gcp", account: "charm-agents", spend: { amount: 41.27, currency: "USD", periodStart: NOW - 4 * 86_400_000, asOf: NOW - 3 * 3_600_000, source: "BigQuery billing export" } }),
    reading({ provider: "aws", status: "not-connected", setup: "Add an access key", setupCommand: "security add-generic-password -s realm-cloud-aws -a ACCESS_KEY_ID -w" }),
    reading({ provider: "blaxel", account: "charm", spendNote: "Put the Blaxel account id in the Keychain item's comment (-j) to see spend." }),
  ],
  machines: [
    { provider: "gcp", kind: "vm", id: "agent-1", name: "agent-1", region: "us-central1-a", state: "up", status: "RUNNING", upSince: NOW - (2 * 60 + 5) * 60_000 },
    { provider: "gcp", kind: "vm", id: "agent-2", name: "agent-2", region: "us-central1-a", state: "down", status: "TERMINATED", upSince: null },
    { provider: "blaxel", kind: "sandbox", id: "sb", name: "sb", region: "us-pdx-1", state: "up", status: "RUNNING", upSince: null },
  ],
  machinesAsOf: NOW,
};

const row = (provider: string) => document.querySelector<HTMLElement>(`.cloud-provider[data-provider="${provider}"]`)!;

afterEach(() => { cleanup(); call.mockReset(); });

describe("CloudSpendCard", () => {
  it("shows each provider's spend with when and where it came from, its live machines, and Not set up otherwise", async () => {
    call.mockResolvedValue(snapshot);
    render(<CloudSpendCard />);
    await waitFor(() => expect(row("gcp").dataset.status).toBe("connected"));
    expect(call).toHaveBeenCalledWith("cloud.spend", { refresh: false });

    const gcp = within(row("gcp"));
    expect(gcp.getByText("Google Cloud")).toBeTruthy();
    expect(gcp.getByText("charm-agents")).toBeTruthy();
    expect(gcp.getByText("$41.27")).toBeTruthy();
    expect(gcp.getByText(/^This month, as of .+ · BigQuery billing export$/)).toBeTruthy();
    expect(gcp.getByText("up 2h 5m")).toBeTruthy();
    expect(gcp.queryByText("agent-2")).toBeNull();
    expect(gcp.getByText("1 stopped")).toBeTruthy();

    const aws = within(row("aws"));
    expect(aws.getByText("Not set up")).toBeTruthy();
    expect(aws.getByRole("button", { name: /Copy setup command/ })).toBeTruthy();
    expect(row("aws").querySelector(".cloud-vms")).toBeNull();

    const blaxel = within(row("blaxel"));
    expect(blaxel.getByText(/account id in the Keychain/)).toBeTruthy();
    // Blaxel reports no wake time, so the sandbox is "running" rather than up for a made-up span.
    expect(blaxel.getByText("running")).toBeTruthy();
    expect(row("blaxel").querySelector(".cloud-amt")).toBeNull();
  });

  it("copies the setup command", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    call.mockResolvedValue(snapshot);
    render(<CloudSpendCard />);
    const button = await within(await waitFor(() => row("aws"))).findByRole("button", { name: /Copy setup command/ });
    fireEvent.click(button);
    expect(writeText).toHaveBeenCalledWith("security add-generic-password -s realm-cloud-aws -a ACCESS_KEY_ID -w");
    await screen.findByText("Copied");
  });

  it("asks for a refresh when the page's Refresh ticks", async () => {
    call.mockResolvedValue(snapshot);
    const { rerender } = render(<CloudSpendCard refreshTick={0} />);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    rerender(<CloudSpendCard refreshTick={1} />);
    await waitFor(() => expect(call).toHaveBeenLastCalledWith("cloud.spend", { refresh: true }));
  });

  it("says a provider's error in a status row, and the whole card's when the read fails", async () => {
    call.mockResolvedValueOnce({ ...snapshot, providers: [reading({ provider: "gcp", status: "error", error: "Google refused the credential: invalid_grant" }), ...snapshot.providers.slice(1)] });
    render(<CloudSpendCard />);
    await within(await waitFor(() => row("gcp"))).findByText("Google refused the credential: invalid_grant");
    expect(row("gcp").querySelector(".cloud-vms")).toBeNull();
    cleanup();

    call.mockRejectedValueOnce(new Error("socket closed"));
    render(<CloudSpendCard />);
    await screen.findByText(/Cloud spend could not be read: socket closed/);
    call.mockResolvedValueOnce(snapshot);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(row("gcp").dataset.status).toBe("connected"));
  });

  it("says the GCP export is off and that credit is not readable, with no amount, beside the billing account", async () => {
    call.mockResolvedValue({ ...snapshot, providers: [
      reading({ provider: "gcp", account: "charm-agents", billingAccount: "Credits account",
        spendNote: "Billing export to BigQuery is off, so spend is unknown. Turn on Billing > Billing export > BigQuery export.",
        creditNote: "Google has no API that reports credit balances." }),
      ...snapshot.providers.slice(1),
    ] });
    render(<CloudSpendCard />);
    const gcp = within(await waitFor(() => row("gcp")));
    await gcp.findByText(/^Billing export to BigQuery is off, so spend is unknown/);
    expect(gcp.getByText("charm-agents · Credits account")).toBeTruthy();
    expect(gcp.getByText("Google has no API that reports credit balances.")).toBeTruthy();
    expect(row("gcp").querySelector(".cloud-amt")).toBeNull();
  });

  it("shows what is left of the AWS credit, and saves a new amount", async () => {
    const aws = reading({ provider: "aws", account: "acct", credit: { amount: 500, currency: "USD" },
      spend: { amount: 18.6, currency: "USD", periodStart: NOW, asOf: NOW, source: "AWS Cost Explorer, before credits" } });
    call.mockImplementation(async (method: string) => (method === "cloud.spend" ? { ...snapshot, providers: [snapshot.providers[0], aws, snapshot.providers[2]] } : { ok: true }));
    render(<CloudSpendCard />);
    const r = within(await waitFor(() => row("aws")));
    await r.findByText("$481.40 left");
    expect(r.getByText("AWS credit $500.00")).toBeTruthy();

    fireEvent.click(r.getByRole("button", { name: "Edit…" }));
    fireEvent.change(r.getByLabelText("AWS credit (USD)"), { target: { value: "750" } });
    fireEvent.click(r.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("cloud.setCredit", { provider: "aws", amount: 750 }));
    await waitFor(() => expect(call.mock.calls.filter(([m]) => m === "cloud.spend")).toHaveLength(2));
  });

  it("offers to add an AWS credit when none is entered, and an empty amount clears it", async () => {
    call.mockImplementation(async (method: string) => (method === "cloud.spend"
      ? { ...snapshot, providers: [snapshot.providers[0], reading({ provider: "aws", account: "acct" }), snapshot.providers[2]] }
      : { ok: true }));
    render(<CloudSpendCard />);
    const r = within(await waitFor(() => row("aws")));
    await r.findByText("AWS credit not entered");
    fireEvent.click(r.getByRole("button", { name: "Add credit…" }));
    fireEvent.keyDown(r.getByLabelText("AWS credit (USD)"), { key: "Enter" });
    await waitFor(() => expect(call).toHaveBeenCalledWith("cloud.setCredit", { provider: "aws", amount: null }));
  });

  it("offers Disconnect only on a provider read with Realm's own Keychain key, and asks before deleting it", async () => {
    const keyed: CloudSpendSnapshot = { ...snapshot, providers: [
      { ...snapshot.providers[0]!, realmKey: true, keyName: "realm-cloud-gcp-deadbeef" },
      snapshot.providers[1]!,
      { ...snapshot.providers[2]!, realmKey: false },
    ] };
    const signedOut: CloudSpendSnapshot = { ...keyed, providers: [
      reading({ provider: "gcp", status: "not-connected", setup: "Add a key", setupCommand: "security add-generic-password -s realm-cloud-gcp -a PROJECT_ID -w" }),
      ...keyed.providers.slice(1),
    ], machines: keyed.machines.filter((m) => m.provider !== "gcp") };
    let disconnected = false;
    call.mockImplementation(async (method: string) => {
      if (method === "cloud.disconnect") { disconnected = true; return { ok: true }; }
      return disconnected ? signedOut : keyed;
    });
    render(<CloudSpendCard />);
    await waitFor(() => expect(row("gcp").dataset.status).toBe("connected"));
    expect(within(row("blaxel")).queryByRole("button", { name: "Disconnect" })).toBeNull();
    expect(within(row("aws")).queryByRole("button", { name: "Disconnect" })).toBeNull();

    fireEvent.click(within(row("gcp")).getByRole("button", { name: "Disconnect" }));
    const sheet = within(screen.getByRole("dialog", { name: "Disconnect Google Cloud?" }));
    expect(sheet.getByText("Deletes the realm-cloud-gcp-deadbeef key from your Keychain, so Usage stops reading Google Cloud spend.")).toBeInTheDocument();
    expect(sheet.getByText("Your gcloud sign-in and your machines stay.")).toBeInTheDocument();
    expect(call).not.toHaveBeenCalledWith("cloud.disconnect", expect.anything());
    fireEvent.click(sheet.getByRole("button", { name: "Disconnect" }));

    await waitFor(() => expect(row("gcp").dataset.status).toBe("not-connected"));
    expect(call).toHaveBeenCalledWith("cloud.disconnect", { provider: "gcp" });
    expect(within(row("gcp")).queryByRole("button", { name: "Disconnect" })).toBeNull();
    expect(within(row("gcp")).getByRole("button", { name: /Copy setup command/ })).toBeInTheDocument();
  });

  it("keeps the row and says why when the Keychain refuses the delete", async () => {
    const keyed: CloudSpendSnapshot = { ...snapshot, providers: [{ ...snapshot.providers[0]!, realmKey: true, keyName: "realm-cloud-gcp-deadbeef" }, ...snapshot.providers.slice(1)] };
    call.mockImplementation(async (method: string) => {
      if (method === "cloud.disconnect") throw new Error("User interaction is not allowed.");
      return keyed;
    });
    render(<CloudSpendCard />);
    await waitFor(() => expect(row("gcp").dataset.status).toBe("connected"));
    fireEvent.click(within(row("gcp")).getByRole("button", { name: "Disconnect" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Disconnect" }));
    expect(await within(row("gcp")).findByText(/Could not disconnect: User interaction is not allowed/)).toBeInTheDocument();
    expect(row("gcp").dataset.status).toBe("connected");
  });
});
