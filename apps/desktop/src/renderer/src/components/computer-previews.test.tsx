import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CloudPreview, ComputerState, DriverMeta } from "@realm/contracts";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi } from "../state/store.test-fakes";
import { EditComputerSheet } from "./EditComputerSheet";

const caps = { stop: false, resize: "cold", growDisk: "hot", spot: false, gpu: false, idleStop: "provider", rename: false, shell: "exec", link: "preview" } as const;
const BLAXEL: DriverMeta = { id: "blaxel", kind: "machine", name: "Blaxel", logo: "blaxel", presets: [], options: [], capabilities: { ...caps, previews: true } };
const GCP: DriverMeta = {
  id: "gcp", kind: "machine", name: "Google Cloud", logo: "googleCloud", presets: [], options: [],
  capabilities: { stop: true, resize: "none", growDisk: "none", spot: true, gpu: false, idleStop: "host", rename: true, shell: "ssh", link: "tailnet" },
};

const box = (driver: DriverMeta): ComputerState => ({
  id: "h1", name: "web-sbx", driver, account: null, options: {}, status: "running", since: null, setup: "ready", labels: {}, price: null, removes: [], keeps: null,
});

const REALM: CloudPreview = { name: "realm", port: 8787, url: "https://realm.preview.example.invalid", public: false, expires: null, ttl: null, headerNames: [], realm: true };
const WEB: CloudPreview = { name: "port-3000", port: 3000, url: "https://web.preview.example.invalid", public: true, expires: null, ttl: "24h", headerNames: ["Authorization"], realm: false };

async function mount(driver: DriverMeta, tweak: (api: ReturnType<typeof fakeApi>) => void = () => {}) {
  const state = box(driver);
  const api = fakeApi({ computerStates: { [state.id]: state } });
  tweak(api);
  const store = createAppStore(api);
  await store.getState().boot();
  store.getState().openSheet({ kind: "edit-computer", hostId: state.id });
  render(<StoreContext.Provider value={store}><EditComputerSheet /></StoreContext.Provider>);
  const dialog = await screen.findByRole("dialog", { name: state.name });
  return { api, sheet: within(dialog) };
}

afterEach(cleanup);

describe("Previews in Edit", () => {
  it("lists Realm's own as Realm's with no Remove, and the person's with copy, open and remove", async () => {
    const { sheet } = await mount(BLAXEL, (api) => { api.cloudPreviews = async () => ({ previews: [REALM, WEB] }); });
    expect(await sheet.findByText(/Realm's own, private/)).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Remove the preview of port 8787" })).toBeNull();
    expect(sheet.getByText(/Port 3000 · public · for 24h · headers Authorization/)).toBeInTheDocument();
    expect(sheet.getByRole("link", { name: "Open port 3000's preview" })).toHaveAttribute("href", WEB.url);
    expect(sheet.getByRole("button", { name: "Copy the address of port 3000" })).toBeInTheDocument();
  });

  it("offers no Open on a private preview, which only a token opens", async () => {
    const { sheet } = await mount(BLAXEL, (api) => { api.cloudPreviews = async () => ({ previews: [REALM, { ...WEB, public: false }] }); });
    expect(await sheet.findByRole("button", { name: "Copy the address of port 3000" })).toBeInTheDocument();
    expect(sheet.queryByRole("link", { name: "Open port 3000's preview" })).toBeNull();
  });

  it("says when there are none of the person's own", async () => {
    const { sheet } = await mount(BLAXEL, (api) => { api.cloudPreviews = async () => ({ previews: [REALM] }); });
    expect(await sheet.findByText("No previews of your own ports yet.")).toBeInTheDocument();
  });

  it("opens Edit while the list is still being read, and says so when it cannot be read", async () => {
    let fail: (e: Error) => void = () => {};
    const { sheet } = await mount(BLAXEL, (api) => { api.cloudPreviews = () => new Promise((_, reject) => { fail = reject; }); });
    expect(sheet.getByText(/Asking Blaxel for its previews/)).toBeInTheDocument();
    expect(sheet.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
    fail(new Error("Blaxel refused GET previews: 503"));
    expect(await sheet.findByText("Realm couldn't read this sandbox's previews")).toBeInTheDocument();
    expect(sheet.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
  });

  it("adds a private preview by default, at once and outside Save", async () => {
    const { api, sheet } = await mount(BLAXEL, (api) => { api.cloudPreviews = async () => ({ previews: [REALM] }); });
    fireEvent.click(await sheet.findByRole("button", { name: "Add a preview" }));
    fireEvent.change(sheet.getByRole("spinbutton", { name: "Port" }), { target: { value: "3000" } });
    expect(sheet.getByRole("combobox", { name: "Who can open it" })).toHaveValue("private");
    fireEvent.click(sheet.getByRole("button", { name: "Add preview" }));
    await waitFor(() => expect(api.calls).toContain("cloudAddPreview:h1:3000"));
    expect(api.calls.some((c) => c.startsWith("computerEdit") || c.startsWith("cloudUpdateHost"))).toBe(false);
    expect(await sheet.findByRole("button", { name: "Add a preview" })).toBeInTheDocument();
    expect(sheet.queryByRole("group", { name: "New preview" })).toBeNull();
  });

  it("says what public means before it is made", async () => {
    const { sheet } = await mount(BLAXEL, (api) => { api.cloudPreviews = async () => ({ previews: [REALM] }); });
    fireEvent.click(await sheet.findByRole("button", { name: "Add a preview" }));
    expect(sheet.queryByText("Anyone with the address can reach this port.")).toBeNull();
    fireEvent.change(sheet.getByRole("combobox", { name: "Who can open it" }), { target: { value: "public" } });
    expect(sheet.getByText("Anyone with the address can reach this port.")).toBeInTheDocument();
  });

  it.each([["8787", /realm serve's port/], ["443", /Blaxel's own port/], ["3000", /already has a preview/]])("refuses port %s before sending it", async (port, said) => {
    const { api, sheet } = await mount(BLAXEL, (api) => { api.cloudPreviews = async () => ({ previews: [REALM, WEB] }); });
    fireEvent.click(await sheet.findByRole("button", { name: "Add a preview" }));
    fireEvent.change(sheet.getByRole("spinbutton", { name: "Port" }), { target: { value: port } });
    expect(sheet.getByRole("alert")).toHaveTextContent(said);
    expect(sheet.getByRole("button", { name: "Add preview" })).toBeDisabled();
    expect(api.calls.some((c) => c.startsWith("cloudAddPreview"))).toBe(false);
  });

  it("refuses two headers of one name, and a prefix Blaxel would not take, before sending", async () => {
    const { sheet } = await mount(BLAXEL, (api) => { api.cloudPreviews = async () => ({ previews: [REALM] }); });
    fireEvent.click(await sheet.findByRole("button", { name: "Add a preview" }));
    fireEvent.change(sheet.getByRole("spinbutton", { name: "Port" }), { target: { value: "3000" } });
    const request = within(sheet.getByRole("group", { name: "Request headers" }));
    fireEvent.click(request.getByRole("button", { name: "Add a header" }));
    fireEvent.click(request.getByRole("button", { name: "Add a header" }));
    fireEvent.change(request.getByLabelText("Request headers 1 name"), { target: { value: "X-Team" } });
    fireEvent.change(request.getByLabelText("Request headers 2 name"), { target: { value: "x-team" } });
    expect(sheet.getByRole("alert")).toHaveTextContent("Two headers have the same name.");
    expect(sheet.getByRole("button", { name: "Add preview" })).toBeDisabled();
    fireEvent.change(request.getByLabelText("Request headers 2 name"), { target: { value: "X-Other" } });
    expect(sheet.getByRole("button", { name: "Add preview" })).toBeEnabled();
    fireEvent.change(sheet.getByRole("textbox", { name: "Address prefix" }), { target: { value: "My App" } });
    expect(sheet.getByRole("alert")).toHaveTextContent(/lowercase letters/);
    expect(sheet.getByRole("button", { name: "Add preview" })).toBeDisabled();
  });

  it("shows Blaxel's refusal in words and keeps the form", async () => {
    const { sheet } = await mount(BLAXEL, (api) => {
      api.cloudPreviews = async () => ({ previews: [REALM] });
      api.cloudAddPreview = async () => { throw new Error("Blaxel refused POST /sandboxes/web-sbx/previews: 409 prefix my-app is taken"); };
    });
    fireEvent.click(await sheet.findByRole("button", { name: "Add a preview" }));
    fireEvent.change(sheet.getByRole("spinbutton", { name: "Port" }), { target: { value: "3000" } });
    fireEvent.click(sheet.getByRole("button", { name: "Add preview" }));
    expect(await sheet.findByText(/prefix my-app is taken/)).toBeInTheDocument();
    expect(sheet.getByRole("spinbutton", { name: "Port" })).toHaveValue(3000);
  });

  it("removes one only after a confirm that names its port and address", async () => {
    const { api, sheet } = await mount(BLAXEL, (api) => { api.cloudPreviews = async () => ({ previews: [REALM, WEB] }); });
    fireEvent.click(await sheet.findByRole("button", { name: "Remove the preview of port 3000" }));
    expect(sheet.getByText("Remove the preview of port 3000?")).toBeInTheDocument();
    expect(sheet.getByText(new RegExp(`${WEB.url} stops answering`))).toBeInTheDocument();
    expect(api.calls.some((c) => c.startsWith("cloudRemovePreview"))).toBe(false);
    fireEvent.click(sheet.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.calls).toContain("cloudRemovePreview:h1:port-3000"));
  });

  it("shows no previews on Google Cloud, and asks for none", async () => {
    const { api, sheet } = await mount(GCP);
    expect(sheet.queryByRole("group", { name: "Previews" })).toBeNull();
    expect(api.calls.some((c) => c.startsWith("cloudPreviews"))).toBe(false);
  });
});
