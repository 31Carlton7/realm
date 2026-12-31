import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_CLOUD_HOST_SPECS, type ComputerState, type DriverMeta } from "@realm/contracts";
import { StoreContext, createAppStore } from "../state/store";
import { FAKE_EXISTING_DRIVER, fakeApi } from "../state/store.test-fakes";
import { EDIT_POLL_MS, EditComputerSheet, lasted, parseLabels } from "./EditComputerSheet";

const VM: DriverMeta = {
  id: "gcp", kind: "machine", name: "Google Cloud", logo: "googleCloud", presets: [],
  options: [
    { key: "region", label: "Region", type: "string", group: "basic", mutable: "no" },
    { key: "size", label: "Machine type", type: "string", group: "advanced", mutable: "no" },
    { key: "diskGb", label: "Disk", type: "size", group: "advanced", mutable: "no" },
    { key: "idleStopMinutes", label: "Stop when idle", type: "duration", group: "advanced", mutable: "live", default: 30,
      choices: [{ value: "15", label: "15 minutes" }, { value: "30", label: "30 minutes" }, { value: "60", label: "1 hour" }] },
    { key: "labels", label: "Labels", type: "labels", group: "advanced", mutable: "live" },
  ],
  capabilities: { stop: true, resize: "none", growDisk: "none", spot: true, gpu: false, idleStop: "host", rename: true, shell: "ssh", link: "tailnet" },
};

const SANDBOX: DriverMeta = {
  id: "blaxel", kind: "machine", name: "Blaxel", logo: "blaxel", presets: [],
  options: [
    { key: "region", label: "Region", type: "choice", choices: [{ value: "us-pdx-1", label: "us-pdx-1" }], group: "basic", mutable: "no" },
    { key: "size", label: "Memory", type: "choice", choices: ["4096", "8192", "16384"].map((v) => ({ value: v, label: v })), group: "basic", mutable: "restart" },
    { key: "labels", label: "Labels", type: "labels", group: "advanced", mutable: "live" },
  ],
  capabilities: { stop: false, resize: "cold", growDisk: "none", spot: false, gpu: false, idleStop: "provider", rename: false, shell: "exec", link: "preview" },
};

/** Blaxel as the server lists it once a sandbox's own options can change. */
const BLAXEL: DriverMeta = {
  ...SANDBOX,
  options: [
    ...SANDBOX.options.filter((o) => o.key !== "labels"),
    { key: "diskGb", label: "Volume", type: "size", group: "advanced", mutable: "live", min: 1 },
    { key: "image", label: "Image", type: "string", choices: [{ value: "blaxel/base-image:latest", label: "blaxel/base-image:latest" }], group: "advanced", mutable: "restart" },
    { key: "displayName", label: "Name in Blaxel", type: "string", group: "advanced", mutable: "live" },
    { key: "ports", label: "Ports", type: "string", group: "advanced", mutable: "no" },
    { key: "envs", label: "Variables", type: "secret", group: "advanced", mutable: "restart" },
    { key: "maxAge", label: "Delete after", type: "duration", choices: [{ value: "", label: "Never" }, { value: "1d", label: "1 day" }, { value: "7d", label: "7 days" }], group: "advanced", mutable: "live" },
    { key: "deleteAt", label: "Delete on", type: "date", group: "advanced", mutable: "live" },
    { key: "standbyGraceSeconds", label: "Standby grace, seconds", type: "number", group: "advanced", mutable: "no" },
    { key: "labels", label: "Labels", type: "labels", group: "advanced", mutable: "live" },
  ],
  capabilities: { ...SANDBOX.capabilities, growDisk: "hot" },
};
const sandbox = (over: Partial<ComputerState> = {}) => computer({
  name: "web-sbx", driver: BLAXEL, removes: [],
  options: { region: "us-pdx-1", size: "8192", diskGb: 50, image: "blaxel/base-image:latest", displayName: null, ports: [{ target: 3000, protocol: "HTTP" }],
    envs: [{ name: "TOKEN", secret: true }, { name: "MODE", secret: false }], maxAge: null, deleteAt: null, standbyGraceSeconds: 0 },
  ...over,
});

/** Google Cloud as the server lists it: its machine type changes with a stop and start. */
const GCP: DriverMeta = {
  ...VM,
  options: VM.options.map((o) => (o.key === "size" ? { ...o, type: "choice" as const, mutable: "restart" as const,
    choices: ["e2-micro", "e2-small", "e2-standard-4"].map((v) => ({ value: v, label: v })) } : o)),
  capabilities: { ...VM.capabilities, resize: "cold" },
};
const GCP_PRICE = { perHour: 0.13, perMonthStopped: 10, perHourBySize: { "e2-micro": 0.0084, "e2-small": 0.0168, "e2-standard-4": 0.134 } };

function computer(over: Partial<ComputerState> = {}): ComputerState {
  return {
    id: "h1", name: "build-box", driver: VM, account: null,
    options: { region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false },
    status: "running", since: Date.now() - (3 * 60 + 12) * 60_000, setup: "ready", labels: {},
    price: { perHour: 0.13, perMonthStopped: 10 },
    removes: [
      { what: "machine", label: "The machine build-box", detail: "e2-standard-4" },
      { what: "disk", label: "Its disk, and every file on it", detail: "100 GB" },
      { what: "key", label: "Realm's key for it, in your Keychain", detail: null },
    ],
    keeps: null,
    ...over,
  };
}

async function mount(state: ComputerState, tweak: (api: ReturnType<typeof fakeApi>) => void = () => {}) {
  const api = fakeApi({ computerStates: { [state.id]: state } });
  tweak(api);
  const store = createAppStore(api);
  await store.getState().boot();
  store.getState().openSheet({ kind: "edit-computer", hostId: state.id });
  render(<StoreContext.Provider value={store}><EditComputerSheet /></StoreContext.Provider>);
  const dialog = await screen.findByRole("dialog", { name: state.name });
  return { api, store, sheet: within(dialog) };
}

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Edit computer sheet", () => {
  it("says what is true now: how long it has run, its price an hour with Usage, and Realm on it", async () => {
    const { sheet } = await mount(computer());
    expect(sheet.getByText("Up for")).toBeInTheDocument();
    expect(sheet.getByText("3 h 12 m")).toBeInTheDocument();
    expect(sheet.getByText("$0.13")).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Usage" })).toBeInTheDocument();
    expect(sheet.getByText("Ready")).toBeInTheDocument();
    expect(sheet.getByText(/while on/)).toHaveTextContent("About $0.13 an hour while on.");
  });

  it("asks for its state again while it is open, and stops when it closes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { api, store } = await mount(computer());
    const asked = () => api.calls.filter((c) => c === "computerState:h1").length;
    const before = asked();
    await act(async () => { await vi.advanceTimersByTimeAsync(EDIT_POLL_MS); });
    expect(asked()).toBe(before + 1);
    act(() => store.getState().closeSheet());
    await act(async () => { await vi.advanceTimersByTimeAsync(EDIT_POLL_MS * 2); });
    expect(asked()).toBe(before + 1);
  });

  it("draws the fields from the driver: what can change is a field, what cannot is the read-only line", async () => {
    const { sheet } = await mount(computer());
    expect(sheet.getByRole("textbox", { name: "Name" })).not.toHaveAttribute("readonly");
    expect(sheet.getByRole("textbox", { name: "Labels" })).toBeInTheDocument();
    const fixed = sheet.getByText("Set when it was made").parentElement!;
    expect(fixed).toHaveTextContent("Region us-central1");
    expect(fixed).toHaveTextContent("Machine type e2-standard-4");
    expect(fixed).toHaveTextContent("Disk 100 GB");
    expect(fixed).not.toHaveTextContent(/idle/i);
  });

  it("changes when a computer with Realm on it stops itself, and saves it as minutes", async () => {
    const { api, sheet } = await mount(computer());
    expect(sheet.getByRole("switch", { name: "Stop when idle" })).toBeChecked();
    expect(sheet.getByText("No turn running or waiting on you, and no terminal busy. A session left open does not count.")).toBeInTheDocument();
    const after = sheet.getByRole("combobox", { name: "Stop when idle after" });
    expect(after).toHaveValue("30");
    expect(within(after).getByRole("option", { name: "After 1 hour" })).toBeInTheDocument();
    expect(sheet.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(after, { target: { value: "60" } });
    expect(sheet.getByText("· changed")).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls).toContain(`computerEdit:h1:${JSON.stringify({ options: { idleStopMinutes: 60 } })}`));
  });

  it("turns idle stop off with its switch, and back on at the driver's default", async () => {
    const { api, sheet } = await mount(computer({ options: { region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 15, spot: false } }));
    const toggle = sheet.getByRole("switch", { name: "Stop when idle" });
    fireEvent.click(toggle);
    expect(sheet.queryByRole("combobox", { name: "Stop when idle after" })).toBeNull();
    fireEvent.click(toggle);
    expect(sheet.getByRole("combobox", { name: "Stop when idle after" })).toHaveValue("30");
    fireEvent.click(toggle);
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls).toContain(`computerEdit:h1:${JSON.stringify({ options: { idleStopMinutes: null } })}`));
  });

  it("asks for the computer to be on before its idle stop can change", async () => {
    const { sheet } = await mount(computer({ status: "stopped", since: Date.now() - 60_000 }));
    expect(sheet.getByRole("switch", { name: "Stop when idle" })).toBeDisabled();
    expect(sheet.getByText("Start build-box to change when it stops itself.")).toBeInTheDocument();
  });

  it.each(["needs-update", "rolled-back"] as const)("shows idle stop but asks for Realm to be updated first when it is %s", async (setup) => {
    const { sheet } = await mount(computer({ setup }));
    expect(sheet.getByRole("switch", { name: "Stop when idle" })).toBeDisabled();
    expect(sheet.getByText("Update Realm on build-box first to change when it stops itself.")).toBeInTheDocument();
  });

  it.each([
    ["Realm is not set up on it", { setup: "not-set-up" as const }],
    ["its setup failed", { setup: "failed" as const }],
    ["it sleeps by itself", { driver: SANDBOX, options: { region: "us-pdx-1", size: "8192", diskGb: 50 } }],
    ["its driver does not stop it from inside", { driver: { ...VM, capabilities: { ...VM.capabilities, idleStop: "none" as const } } }],
  ])("has no idle stop field when %s", async (_why, over) => {
    const { sheet } = await mount(computer(over));
    expect(sheet.queryByText(/Stop when idle/)).toBeNull();
  });

  it("renames it and saves its labels, and Save waits for a change", async () => {
    const { api, sheet } = await mount(computer());
    const save = sheet.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    fireEvent.change(sheet.getByRole("textbox", { name: "Name" }), { target: { value: "web-box" } });
    fireEvent.change(sheet.getByRole("textbox", { name: "Labels" }), { target: { value: "team=web, tier=dev" } });
    fireEvent.click(save);
    await waitFor(() => expect(api.calls).toContain(`computerEdit:h1:${JSON.stringify({ name: "web-box", labels: { team: "web", tier: "dev" } })}`));
  });

  it("refuses labels that are not key=value before Save", async () => {
    const { sheet } = await mount(computer());
    fireEvent.change(sheet.getByRole("textbox", { name: "Labels" }), { target: { value: "Team Web" } });
    expect(sheet.getByRole("alert")).toHaveTextContent(/"Team" is not key=value/);
    expect(sheet.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("says a change needs a restart before Save, and Save says it too", async () => {
    const { api, sheet } = await mount(computer({ driver: SANDBOX, options: { region: "us-pdx-1", size: "8192", diskGb: 50 }, status: "running" }));
    expect(sheet.getByRole("textbox", { name: "Name" })).toHaveAttribute("readonly");
    expect(sheet.queryByText(/Saving restarts/)).toBeNull();
    fireEvent.change(sheet.getByRole("combobox", { name: "Memory" }), { target: { value: "16384" } });
    expect(sheet.getByText("Saving restarts build-box")).toBeInTheDocument();
    expect(sheet.getByText("· changed")).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Save and restart" }));
    await waitFor(() => expect(api.calls).toContain(`computerEdit:h1:${JSON.stringify({ options: { size: "16384" } })}`));
  });

  it("shows a sandbox's fixed options on the read-only line, and the rest as fields", async () => {
    const { sheet } = await mount(sandbox());
    const fixed = sheet.getByText("Set when it was made").parentElement!;
    expect(fixed).toHaveTextContent("Ports 3000 HTTP");
    expect(fixed).toHaveTextContent("Standby grace, seconds 0");
    expect(fixed).not.toHaveTextContent(/Volume|Variables|Image/);
    expect(sheet.getByRole("spinbutton", { name: /Volume, GB/ })).toHaveValue(50);
    expect(sheet.getByRole("combobox", { name: /Delete after/ })).toHaveValue("");
    expect(within(sheet.getByRole("combobox", { name: /Delete after/ })).getByRole("option", { name: "Never" })).toBeInTheDocument();
    expect(sheet.getByLabelText(/Delete on/)).toHaveAttribute("type", "date");
    expect(sheet.getByRole("group", { name: "Variables" })).toBeInTheDocument();
    expect(sheet.getByRole("textbox", { name: "Variable 1 name" })).toHaveValue("TOKEN");
    expect(sheet.getByLabelText("Variable 1 value")).toHaveValue("");
    expect(sheet.getByLabelText("Variable 1 value")).toHaveAttribute("placeholder", "Unchanged");
  });

  it("shows a sandbox's kernel, disk and scratch disk on the read-only line, and edits its external id and record retention", async () => {
    const driver: DriverMeta = { ...BLAXEL, options: [...BLAXEL.options,
      { key: "externalId", label: "External id", type: "string", group: "advanced", mutable: "live" },
      { key: "terminatedRetention", label: "Keep its record after deletion", type: "duration", choices: [{ value: "", label: "5 minutes" }, { value: "1d", label: "1 day" }], group: "advanced", mutable: "live" },
      { key: "diskPercent", label: "Memory for files, %", type: "number", group: "advanced", mutable: "no" },
      { key: "kernel", label: "Kernel", type: "string", choices: [{ value: "iptables", label: "iptables" }, { value: "tun", label: "TUN" }], group: "advanced", mutable: "no" },
      { key: "volumeTemplate", label: "Volume template", type: "string", group: "advanced", mutable: "no" },
      { key: "scratchGb", label: "Scratch disk", type: "size", group: "advanced", mutable: "no" },
      { key: "scratchPath", label: "Scratch disk at", type: "string", group: "advanced", mutable: "no" },
    ] };
    const made = { externalId: "run-1", terminatedRetention: null, diskPercent: 50, kernel: ["iptables", "tun"], volumeTemplate: "tools:3", scratchGb: 20, scratchPath: "/scratch" };
    const { api, sheet } = await mount(sandbox({ driver, options: { ...sandbox().options, ...made } }));
    const fixed = sheet.getByText("Set when it was made").parentElement!;
    for (const said of ["Memory for files, % 50", "Kernel iptables, TUN", "Volume template tools:3", "Scratch disk 20 GB", "Scratch disk at /scratch"]) expect(fixed).toHaveTextContent(said);
    expect(sheet.getByRole("combobox", { name: /Keep its record after deletion/ })).toHaveDisplayValue("5 minutes");
    fireEvent.change(sheet.getByRole("textbox", { name: /External id/ }), { target: { value: "run-2" } });
    fireEvent.change(sheet.getByRole("combobox", { name: /Keep its record after deletion/ }), { target: { value: "1d" } });
    expect(sheet.queryByText(/Saving restarts/)).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls).toContain(`computerEdit:h1:${JSON.stringify({ options: { externalId: "run-2", terminatedRetention: "1d" } })}`));
  });

  it("shows a sandbox made before those options exactly as before", async () => {
    const { sheet } = await mount(sandbox());
    const fixed = sheet.getByText("Set when it was made").parentElement!;
    expect(fixed.textContent).toBe("Region us-pdx-1Ports 3000 HTTPStandby grace, seconds 0Set when it was made");
  });

  it("refuses a smaller volume before Save, and grows it with no restart", async () => {
    const { api, sheet } = await mount(sandbox());
    const volume = sheet.getByRole("spinbutton", { name: /Volume, GB/ });
    fireEvent.change(volume, { target: { value: "40" } });
    const problem = sheet.getByRole("alert");
    expect(problem).toHaveTextContent("Volume only grows: 50 GB or more.");
    // Said right under the volume, and read out with it.
    expect(volume.closest("label")!.nextElementSibling).toBe(problem);
    expect(volume).toHaveAttribute("aria-invalid", "true");
    expect(volume).toHaveAttribute("aria-describedby", problem.id);
    expect(sheet.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(volume, { target: { value: "80" } });
    expect(sheet.queryByText(/Saving restarts/)).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.calls).toContain(`computerEdit:h1:${JSON.stringify({ options: { diskGb: 80 } })}`));
  });

  it("sends kept variables without a value, a typed one with its value, and leaves a removed one out", async () => {
    const { api, sheet } = await mount(sandbox());
    fireEvent.click(sheet.getByRole("button", { name: "Remove variable 2" }));
    fireEvent.click(sheet.getByRole("button", { name: "Add a variable" }));
    fireEvent.change(sheet.getByRole("textbox", { name: "Variable 2 name" }), { target: { value: "NEW" } });
    const problem = sheet.getByRole("alert");
    expect(problem).toHaveTextContent("A new variable needs a name and a value.");
    expect(problem.parentElement).toBe(sheet.getByRole("group", { name: "Variables" }));
    expect(sheet.getByRole("group", { name: "Variables" })).toHaveAttribute("aria-describedby", problem.id);
    expect(sheet.getByLabelText("Variable 2 value")).toHaveAttribute("aria-describedby", problem.id);
    expect(sheet.getByRole("textbox", { name: "Variable 2 name" })).not.toHaveAttribute("aria-invalid");
    fireEvent.change(sheet.getByLabelText("Variable 2 value"), { target: { value: "n3w" } });
    expect(sheet.queryByRole("alert")).toBeNull();
    expect(sheet.getByText(/Changing its variables restarts it/)).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Save and restart" }));
    await waitFor(() => expect(api.calls).toContain(`computerEdit:h1:${JSON.stringify({ options: { envs: [{ name: "TOKEN", secret: true }, { name: "NEW", value: "n3w", secret: false }] } })}`));
  });

  it("lets a kept variable turn secret only with a new value", async () => {
    const { sheet } = await mount(sandbox());
    const secret = within(sheet.getAllByText("Secret")[1]!.closest("label")!).getByRole("checkbox");
    expect(secret).toBeDisabled();
    fireEvent.change(sheet.getByLabelText("Variable 2 value"), { target: { value: "prod" } });
    expect(secret).toBeEnabled();
  });

  it("refuses Realm's own logging variable, in any case, before Save", async () => {
    const { sheet } = await mount(sandbox());
    fireEvent.click(sheet.getByRole("button", { name: "Add a variable" }));
    fireEvent.change(sheet.getByRole("textbox", { name: "Variable 3 name" }), { target: { value: "sandbox_disable_process_logging" } });
    fireEvent.change(sheet.getByLabelText("Variable 3 value"), { target: { value: "false" } });
    const problem = sheet.getByRole("alert");
    expect(problem).toHaveTextContent("Realm sets SANDBOX_DISABLE_PROCESS_LOGGING itself, so Blaxel keeps no log of what runs there.");
    expect(problem.parentElement).toBe(sheet.getByRole("group", { name: "Variables" }));
    expect(sheet.getByRole("textbox", { name: "Variable 3 name" })).toHaveAttribute("aria-invalid", "true");
    expect(sheet.getByRole("button", { name: "Save and restart" })).toBeDisabled();
  });

  it("names each change that restarts a sandbox before Save", async () => {
    const { sheet } = await mount(sandbox());
    fireEvent.change(sheet.getByRole("combobox", { name: /Memory/ }), { target: { value: "16384" } });
    fireEvent.change(sheet.getByLabelText("Variable 1 value"), { target: { value: "t0ken" } });
    expect(sheet.getByText("Changing its memory and variables restarts it. Save is refused while a turn is running there. Files on its volume stay. Anything installed outside its volume is lost.")).toBeInTheDocument();
  });

  it("says what a restart loses outside the volume as far as Blaxel's docs say it", async () => {
    const { sheet } = await mount(sandbox());
    fireEvent.change(sheet.getByRole("combobox", { name: /Image/ }), { target: { value: "blaxel/node:latest" } });
    expect(sheet.getByText(/Changing its image restarts it/)).toHaveTextContent(/Files on its volume stay\. Anything installed outside its volume is lost\.$/);
    fireEvent.change(sheet.getByRole("combobox", { name: /Image/ }), { target: { value: "blaxel/base-image:latest" } });
    fireEvent.change(sheet.getByLabelText("Variable 1 value"), { target: { value: "t0ken" } });
    expect(sheet.getByText(/Changing its variables restarts it/)).toHaveTextContent(/Files on its volume stay\. On some sandboxes, anything installed outside its volume is lost too\.$/);
  });

  it("sends a day to delete on as that day's local midnight, and Never as none", async () => {
    const { api, sheet } = await mount(sandbox({ options: { ...sandbox().options, maxAge: "1d" } }));
    fireEvent.change(sheet.getByLabelText(/Delete on/), { target: { value: "2027-02-01" } });
    fireEvent.change(sheet.getByRole("combobox", { name: /Delete after/ }), { target: { value: "" } });
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    const deleteAt = new Date("2027-02-01T00:00").toISOString();
    await waitFor(() => expect(api.calls).toContain(`computerEdit:h1:${JSON.stringify({ options: { maxAge: null, deleteAt } })}`));
  });

  it("waits for a restarted sandbox after Save, and says so while it restarts and when it never answers", async () => {
    const { store, sheet } = await mount(sandbox());
    const awaited: string[] = [];
    act(() => store.setState({ awaitCloudRestart: async (id: string) => { awaited.push(id); } }));
    fireEvent.change(sheet.getByRole("combobox", { name: /Memory/ }), { target: { value: "16384" } });
    fireEvent.click(sheet.getByRole("button", { name: "Save and restart" }));
    await waitFor(() => expect(awaited).toEqual(["h1"]));
    act(() => store.setState({ cloudRestarts: { h1: "restarting" } }));
    expect(sheet.getByText("Restarting web-sbx")).toBeInTheDocument();
    expect(sheet.getByText("Waiting for Realm on it to answer.")).toBeInTheDocument();
    act(() => store.setState({ cloudRestarts: { h1: "unreachable" } }));
    expect(sheet.queryByText("Restarting web-sbx")).toBeNull();
    expect(sheet.getByText("web-sbx didn't answer after restarting")).toBeInTheDocument();
    expect(sheet.getByText("Realm on it did not answer within 5 minutes.")).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Check again" }));
    expect(awaited).toEqual(["h1", "h1"]);
    act(() => store.setState({ cloudRestarts: {} }));
    expect(sheet.queryByText(/didn't answer after restarting/)).toBeNull();
  });

  it("does not wait for a restart after a change that does not restart it", async () => {
    const { store, sheet } = await mount(sandbox());
    const awaited: string[] = [];
    act(() => store.setState({ awaitCloudRestart: async (id: string) => { awaited.push(id); } }));
    fireEvent.change(sheet.getByRole("textbox", { name: /Name in Blaxel/ }), { target: { value: "Web" } });
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sheet.getByRole("button", { name: "Save" })).toBeDisabled());
    expect(awaited).toEqual([]);
  });

  it("says what a Save that did not finish changed, and shows what the sandbox has now", async () => {
    const { api, sheet } = await mount(sandbox(), (a) => {
      a.computerEdit = async (id) => {
        a.calls.push(`computerEdit:${id}`);
        throw new Error("Its volume grew to 80 GB. Its memory did not change. Blaxel refused PUT /sandboxes/realm-h1: 500");
      };
      const read = a.computerState;
      a.computerState = async (id) => ({ ...await read(id), options: { ...sandbox().options, diskGb: 80 } });
    });
    fireEvent.change(sheet.getByRole("spinbutton", { name: /Volume, GB/ }), { target: { value: "80" } });
    fireEvent.change(sheet.getByRole("combobox", { name: /Memory/ }), { target: { value: "16384" } });
    fireEvent.click(sheet.getByRole("button", { name: "Save and restart" }));
    expect(await sheet.findByText("Save didn't finish")).toBeInTheDocument();
    expect(sheet.getByText(/Its volume grew to 80 GB. Its memory did not change./)).toBeInTheDocument();
    await waitFor(() => expect(sheet.getByRole("spinbutton", { name: /Volume, GB/ })).toHaveValue(80));
    expect(api.calls).toContain("computerEdit:h1");
  });

  it("says a VM's refused Save in a notice, as before, and keeps its choice", async () => {
    const { store, sheet } = await mount(computer({ driver: GCP, price: GCP_PRICE, status: "stopped" }), (a) => {
      a.computerEdit = async () => { throw new Error("Google Cloud offers e2-micro as its machine type, not e2-small"); };
    });
    fireEvent.change(sheet.getByRole("combobox", { name: "Machine type" }), { target: { value: "e2-small" } });
    fireEvent.click(sheet.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(store.getState().toasts).toMatchObject([{ tone: "error", text: "Google Cloud offers e2-micro as its machine type, not e2-small" }]));
    expect(sheet.queryByText("Save didn't finish")).toBeNull();
    expect(sheet.getByRole("combobox", { name: /Machine type/ })).toHaveValue("e2-small");
  });

  it("changes a running VM's machine type with the new price, said to restart it and not mid-turn", async () => {
    const { api, sheet } = await mount(computer({ driver: GCP, price: GCP_PRICE }));
    expect(sheet.getByText("Set when it was made").parentElement).not.toHaveTextContent("Machine type");
    fireEvent.change(sheet.getByRole("combobox", { name: "Machine type" }), { target: { value: "e2-small" } });
    expect(sheet.getByText("Saving restarts build-box")).toBeInTheDocument();
    expect(sheet.getByText(/not while a turn runs there/)).toBeInTheDocument();
    expect(sheet.getByText(/an hour/, { selector: "b" }).parentElement).toHaveTextContent("About $0.02 an hour while on.");
    fireEvent.click(sheet.getByRole("button", { name: "Save and restart" }));
    await waitFor(() => expect(api.calls).toContain(`computerEdit:h1:${JSON.stringify({ options: { size: "e2-small" } })}`));
  });

  it("changes a stopped VM's machine type with a plain Save, as it stays stopped", async () => {
    const { sheet } = await mount(computer({ driver: GCP, price: GCP_PRICE, status: "stopped" }));
    fireEvent.change(sheet.getByRole("combobox", { name: "Machine type" }), { target: { value: "e2-micro" } });
    expect(sheet.queryByText(/Saving restarts/)).toBeNull();
    expect(sheet.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(sheet.getByText(/an hour/, { selector: "b" }).parentElement).toHaveTextContent("About $0.01 an hour while on.");
  });

  it("stops a running machine with a filled Stop, and offers Start once it has stopped", async () => {
    const { api, sheet } = await mount(computer());
    const stop = sheet.getByRole("button", { name: "Stop" });
    expect(stop.querySelector("svg")).toHaveClass("cc-filled");
    fireEvent.click(stop);
    await waitFor(() => expect(sheet.getByRole("button", { name: "Start" })).toBeInTheDocument());
    expect(api.calls).toContain("computerStop:h1");
    expect(sheet.getByText("Stopped for")).toBeInTheDocument();
    expect(sheet.getByText(/only its disk bills/)).toHaveTextContent("Stopped, only its disk bills: about $10.00 a month.");
    fireEvent.click(sheet.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(api.calls).toContain("computerStart:h1"));
  });

  it("has no Start or Stop where the driver cannot stop its computers", async () => {
    const { sheet } = await mount(computer({ driver: SANDBOX, options: { region: "us-pdx-1", size: "8192", diskGb: 50 } }));
    expect(sheet.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(sheet.queryByRole("button", { name: "Start" })).toBeNull();
  });

  it("offers Update Realm on it when Realm there is out of date", async () => {
    const { api, sheet } = await mount(computer({ setup: "needs-update" }));
    expect(sheet.getByText("Out of date")).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Update Realm on it" }));
    await waitFor(() => expect(api.calls).toContain("computerUpdate:h1:"));
  });

  it("says an update rolled back and why, and tries the whole update again", async () => {
    const { api, sheet } = await mount(computer({ setup: "rolled-back" }), (a) => {
      a.computerSetupGet = async (id) => ({ hostId: id, state: "rolled-back", steps: [
        { step: "install", state: "done", startedAt: 1, endedAt: 2, error: null, fix: null },
        { step: "check", state: "failed", startedAt: 2, endedAt: 3, error: "Realm there did not answer its check.", fix: null },
        { step: "rollback", state: "done", startedAt: 3, endedAt: 4, error: null, fix: null },
      ] });
    });
    expect(await sheet.findByText("Realm there did not answer its check. build-box is back on the version it had.")).toBeInTheDocument();
    fireEvent.click(sheet.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.calls).toContain("computerUpdate:h1:"));
  });

  it("names exactly what Remove deletes before it does, and closes once it is gone", async () => {
    const { api, store, sheet } = await mount(computer());
    fireEvent.click(sheet.getByRole("button", { name: "Remove…" }));
    const confirm = within(screen.getByRole("dialog", { name: "Remove build-box?" }));
    const gone = confirm.getByText("This deletes:").nextElementSibling!;
    expect([...gone.children].map((c) => c.textContent)).toEqual([
      "The machine build-boxe2-standard-4", "Its disk, and every file on it100 GB", "Realm's key for it, in your Keychain",
    ]);
    expect(api.calls.some((c) => c.startsWith("computerRemove"))).toBe(false);
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    await waitFor(() => expect(store.getState().sheet).toBeNull());
    expect(api.calls).toContain("computerRemove:h1");
  });

  it("opens Remove from the row without asking the provider, and says what to run when it cannot delete the machine", async () => {
    const signedOut = "Realm could not delete build-box, so it stays here and may still be billing. Not signed in to Google Cloud. Run gcloud auth login. Then remove it again.";
    const api = fakeApi({ computerStates: { h1: computer({ status: null, setup: "failed" }) } });
    const stored = api.computerState;
    api.computerState = async (id, ask) => {
      if (ask !== false) { api.calls.push(`computerState:${id}`); throw new Error("Not signed in to Google Cloud. Run gcloud auth login."); }
      return stored(id, ask);
    };
    api.computerRemove = async (id) => { api.calls.push(`computerRemove:${id}`); throw new Error(signedOut); };
    const store = createAppStore(api);
    await store.getState().boot();
    store.getState().openSheet({ kind: "edit-computer", hostId: "h1", remove: true });
    render(<StoreContext.Provider value={store}><EditComputerSheet /></StoreContext.Provider>);
    const confirm = within(await screen.findByRole("dialog", { name: "Remove build-box?" }));
    expect(api.calls.filter((c) => c.startsWith("computerState"))).toEqual(["computerState:h1:stored"]);
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Remove build-box?" })).toHaveTextContent(signedOut));
    expect(store.getState().toasts).toEqual([]);
  });

  it("goes back to Edit from Remove's Cancel, removing nothing", async () => {
    const { api, sheet } = await mount(computer());
    fireEvent.click(sheet.getByRole("button", { name: "Remove…" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Remove build-box?" })).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("dialog", { name: "build-box" })).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("computerRemove"))).toBe(false);
  });

  it("says a computer the person has costs nothing from Realm, and what Remove leaves there", async () => {
    const { sheet } = await mount(computer({
      driver: FAKE_EXISTING_DRIVER, name: "homelab", options: {}, status: null, since: null, price: null,
      removes: [{ what: "key", label: "Realm's key for it, in your Keychain", detail: null }],
      keeps: "homelab and its files stay.",
    }));
    expect(sheet.getByText("Yours, so Realm adds no cost.")).toBeInTheDocument();
    expect(sheet.getByText("Nothing extra")).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Stop" })).toBeNull();
    fireEvent.click(sheet.getByRole("button", { name: "Remove…" }));
    expect(screen.getByText(/homelab and its files stay\. Sessions that ran there stay in Realm to read\./)).toBeInTheDocument();
  });
});

/** Remove with the provider refusing it: the cloud list then says the machine may still bill, as the server does. */
async function refused(state: ComputerState, why = "Google Cloud refused it.") {
  const api = fakeApi({ computerStates: { [state.id]: state } });
  api.computerRemove = async (id) => {
    api.calls.push(`computerRemove:${id}`);
    api.data.cloud = { ...api.data.cloud, hosts: [{ ...api.data.cloud.hosts[0]!, id, removeUnfinished: { consoleUrl: "https://console.fake.invalid/gcp/gcp-1" } }] };
    throw new Error(why);
  };
  api.data.cloud = { ...api.data.cloud, hosts: [{
    id: state.id, provider: "gcp", spaceId: null, name: state.name, region: "us-central1", spec: DEFAULT_CLOUD_HOST_SPECS.gcp,
    providerRef: "gcp-1", endpoint: null, realmVersion: null, lastState: "running", lastStateAt: 1, createdAt: 1, updatedAt: 1,
    account: null, accountId: null, driver: { name: "Google Cloud", logo: "googleCloud" },
  }] };
  const store = createAppStore(api);
  await store.getState().boot();
  store.getState().openSheet({ kind: "edit-computer", hostId: state.id, remove: true });
  // StrictMode, as the app mounts it: its rehearsed unmount must not read as the window closing.
  render(<StrictMode><StoreContext.Provider value={store}><EditComputerSheet /></StoreContext.Provider></StrictMode>);
  const confirm = within(await screen.findByRole("dialog", { name: `Remove ${state.name}?` }));
  return { api, store, confirm };
}

describe("Remove, when the provider refuses it", () => {
  it("says so in its own window, that the machine may still bill, and where to look", async () => {
    const { confirm, store } = await refused(computer());
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    const status = await confirm.findByRole("status");
    expect(status).toHaveTextContent("Remove didn't finish");
    expect(status).toHaveTextContent("Google Cloud refused it.");
    expect(status).toHaveTextContent("build-box may still be billing.");
    expect(status.textContent!.match(/may still be billing/g)).toHaveLength(1);
    expect(within(status).getByRole("link", { name: "See it on Google Cloud" })).toHaveAttribute("href", "https://console.fake.invalid/gcp/gcp-1");
    expect(confirm.getByRole("button", { name: "Remove build-box" })).toBeEnabled();
    expect(store.getState().toasts).toEqual([]);
  });

  it("says it once when the provider's own message already does, and still links", async () => {
    const { confirm } = await refused(computer(), "Removing may not have finished. build-box may still be billing.");
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    const status = await confirm.findByRole("status");
    expect(status.textContent!.match(/may still be billing/g)).toHaveLength(1);
    expect(within(status).getByRole("link", { name: "See it on Google Cloud" })).toBeInTheDocument();
  });

  it("does not mention billing for a computer the person owns", async () => {
    const { confirm } = await refused(computer({ driver: FAKE_EXISTING_DRIVER, price: null, options: {}, status: null, since: null }));
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    const status = await confirm.findByRole("status");
    expect(status).toHaveTextContent("Remove didn't finish");
    expect(status).not.toHaveTextContent(/billing/);
  });

  it("clears the failure when Remove is tried again, and closes once it works", async () => {
    const { api, store, confirm } = await refused(computer());
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    await confirm.findByRole("status");
    let release = () => {};
    api.computerRemove = () => new Promise<never>((_, no) => { release = () => no(new Error("again")); });
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    expect(confirm.queryByRole("status")).toBeNull();
    api.computerRemove = async () => {};
    release();
    await confirm.findByRole("status");
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    await waitFor(() => expect(store.getState().sheet).toBeNull());
  });

  it("still shows the failure, as a toast, when the window was closed while Remove ran", async () => {
    const { api, store, confirm } = await refused(computer());
    let release = () => {};
    api.computerRemove = () => new Promise<never>((_, no) => { release = () => no(new Error("Google Cloud refused it.")); });
    fireEvent.click(confirm.getByRole("button", { name: "Remove build-box" }));
    fireEvent.click(confirm.getByRole("button", { name: "Cancel" }));
    release();
    await waitFor(() => expect(store.getState().toasts).toMatchObject([{ tone: "error", text: "Remove didn't finish: Google Cloud refused it." }]));
  });
});

describe("lasted", () => {
  it("says the coarsest unit that says it", () => {
    expect(lasted(30_000)).toBe("under a minute");
    expect(lasted(5 * 60_000)).toBe("5 m");
    expect(lasted((3 * 60 + 12) * 60_000)).toBe("3 h 12 m");
    expect(lasted(26 * 3_600_000)).toBe("1 day");
    expect(lasted(50 * 3_600_000)).toBe("2 days");
  });
});

describe("parseLabels", () => {
  it("reads key=value pairs split by commas or spaces", () => {
    expect(parseLabels("team=web, tier=dev")).toEqual({ team: "web", tier: "dev" });
    expect(parseLabels("")).toEqual({});
    expect(parseLabels("team")).toMatch(/not key=value/);
  });
});
