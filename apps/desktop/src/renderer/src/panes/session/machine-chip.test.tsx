import { describe, expect, it } from "vitest";
import { render, fireEvent, waitFor, act, within } from "@testing-library/react";
import type { Host } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";

const here: Host = { id: "local", kind: "mac", driver: null, name: "This Mac", machine: "Studio · M4 Max", region: null, state: null, pauseKind: null, available: true };
const gpu: Host = { id: "h1", kind: "gcp", driver: { name: "Google Cloud", logo: "googleCloud" }, name: "acme-gpu-1", machine: null, region: "us-central1", state: "running", pauseKind: "stop", available: false };

/** The machine chip under the prompter, opened: every computer on two lines, this Mac checked, the
 *  cloud hosts greyed under their own head, and "Add a computer…" at the foot. */
async function mount(hosts: Host[]) {
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "idle", title: "Train the model" })],
    items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Train the model" })] },
  });
  api.listHosts = async () => hosts;
  const store = createAppStore(api);
  await store.getState().boot();
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={item("i1", "s1", { kind: "session", refId: "se1", title: "Train the model" })} visible />
    </StoreContext.Provider>,
  );
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  const chip = await waitFor(() => {
    const c = document.querySelector<HTMLButtonElement>(".strip-machine");
    expect(c).not.toBeNull();
    return c!;
  });
  return { store, chip };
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
});
