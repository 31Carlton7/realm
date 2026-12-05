import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CloudProviderReading, CloudSpendSnapshot } from "@realm/contracts";

const call = vi.fn();
vi.mock("../../../rpc/client", () => ({ rpc: () => ({ call }) }));

const { CloudSpendCard } = await import("./CloudSpendCard");

const NOW = Date.now();
const reading = (over: Partial<CloudProviderReading> & Pick<CloudProviderReading, "provider">): CloudProviderReading => ({
  status: "connected", account: null, spend: null, spendNote: null, setup: null, setupCommand: null, error: null, ...over,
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
});
