import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CODEX_DOWNLOAD_ROUTE, PAGE_REF_IDS, type AgentKind, type CliStatus } from "@realm/contracts";
import { SettingsPage } from "./SettingsPage";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, type FakeData } from "../../state/store.test-fakes";
import type { AgentProbe } from "../../state/store";

const pageItem = item("set-s1", "s1", { kind: "settings-page", title: "Settings", refId: PAGE_REF_IDS["settings-page"] });

const installedCodex: AgentProbe[] = [
  { kind: "codex", available: true, version: "0.146.0", loggedIn: true, reason: null },
];

const status = (over: Partial<CliStatus> & { kind: AgentKind }): CliStatus => ({
  installed: true, version: null, binPath: null, provenance: "npm", latest: null,
  updateAvailable: false, action: "none", command: null, refusal: null, ...over,
});

/** codex, installed by npm, one release behind — the row that has something to offer. */
const behind = status({
  kind: "codex", version: "codex-cli 0.146.0", provenance: "npm", latest: "0.153.4",
  updateAvailable: true, action: "update", command: "npm install -g @openai/codex@0.153.4",
});

async function mount(overrides: FakeData = {}) {
  const api = fakeApi({ agentProbe: installedCodex, ...overrides });
  const store = createAppStore(api);
  await store.getState().boot();
  const r = render(<StoreContext.Provider value={store}><SettingsPage item={pageItem} visible /></StoreContext.Provider>);
  fireEvent.click(screen.getByRole("radio", { name: "Engines" }));
  return { store, api, ...r };
}

afterEach(cleanup);

const codexRow = () => screen.getByRole("listitem", { name: /^Codex:/ });
/** The tile opens a sheet; everything past the tile's facts lives there. */
async function openCodex() {
  fireEvent.click(within(await waitFor(() => codexRow())).getByRole("button"));
  return screen.getByRole("dialog", { name: "Codex" });
}

describe("an engine row with an update available", () => {
  it("shows the version and an update badge on the tile, and names the newer version in its sheet", async () => {
    await mount({ cliStatus: [behind] });
    await waitFor(() => expect(within(codexRow()).getByText("v0.146.0")).toBeInTheDocument());
    expect(within(codexRow()).getByText("Ready")).toBeInTheDocument();
    expect(within(codexRow()).getByText("Update")).toHaveAttribute("title", "v0.153.4 is available");
    const sheet = await openCodex();
    expect(within(sheet).getByText(/Signed in/)).toBeInTheDocument();
    expect(within(sheet).getByText("v0.153.4 is available")).toBeInTheDocument();
    // The button NAMES the version: the same button reads "Run its updater" where nothing newer is known.
    expect(within(sheet).getByRole("button", { name: "Update to v0.153.4" })).toBeInTheDocument();
  });

  it("runs that command only on the click, and streams what it says", async () => {
    const { store, api } = await mount({ cliStatus: [behind] });
    const sheet = await openCodex();
    expect(api.calls.some((c) => c.startsWith("runCli:"))).toBe(false);

    fireEvent.click(within(sheet).getByRole("button", { name: "Update to v0.153.4" }));
    await waitFor(() => expect(api.calls).toContain("runCli:codex:update"));

    const id = store.getState().cliJobs.codex!.id;
    store.getState().applyCliOutput({ id, kind: "codex", chunk: "changed 1 package\n" });
    await waitFor(() => expect(screen.getByText(/changed 1 package/)).toBeInTheDocument());
    // Nothing may be dismissed while it is still writing to the machine.
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();

    store.getState().applyCliDone({ id, kind: "codex", ok: true, code: 0, error: null });
    await waitFor(() => expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument());
  });

  it("keeps a failure's output on screen with the reason it failed", async () => {
    const { store } = await mount({ cliStatus: [behind] });
    const sheet = await openCodex();
    fireEvent.click(within(sheet).getByRole("button", { name: "Update to v0.153.4" }));
    await waitFor(() => expect(store.getState().cliJobs.codex).toBeDefined());
    const id = store.getState().cliJobs.codex!.id;
    store.getState().applyCliOutput({ id, kind: "codex", chunk: "npm error EACCES\n" });
    store.getState().applyCliDone({ id, kind: "codex", ok: false, code: 1, error: "exited with code 1" });
    await waitFor(() => expect(screen.getByText(/exited with code 1/)).toBeInTheDocument());
    expect(screen.getByText(/EACCES/)).toBeInTheDocument();
  });

  it("shows a running job on its tile with the sheet closed", async () => {
    const { store } = await mount({ cliStatus: [behind] });
    const sheet = await openCodex();
    fireEvent.click(within(sheet).getByRole("button", { name: "Update to v0.153.4" }));
    await waitFor(() => expect(store.getState().cliJobs.codex?.state).toBe("running"));
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(codexRow()).queryByText("Update")).toBeNull();
    expect(codexRow().querySelector(".spinner")).not.toBeNull();
  });
});

describe("an engine row Realm will not update", () => {
  const brewInstalled = status({
    kind: "codex", version: "codex-cli 0.146.0", provenance: "brew", latest: "0.153.4",
    binPath: "/opt/homebrew/bin/codex", updateAvailable: true, action: "none", command: null,
    refusal: "Installed with Homebrew, so Realm won’t update it with npm — that would leave a second copy on your PATH instead of upgrading this one.",
  });

  it("still says a newer version exists, and says why it offers no button", async () => {
    // The named mutant: hiding the update because it cannot be applied. Both halves are the user's.
    /* Realm will not run npm over a Homebrew install, which would leave a second copy on the PATH. The
       sheet says the version exists and why, with the copy it means, and offers nothing to press. */
    const { api } = await mount({ cliStatus: [brewInstalled] });
    const sheet = await openCodex();
    expect(within(sheet).getByText("v0.153.4 is available")).toBeInTheDocument();
    expect(within(sheet).getByText(/Homebrew.*\/opt\/homebrew\/bin\/codex/)).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: /^Update to|^Install$|^Run its updater$/ })).toBeNull();
    expect(api.calls.some((c) => c.startsWith("runCli:"))).toBe(false);
  });
});

describe("an engine row with nothing to offer", () => {
  it("shows a missing CLI's install command with a button that runs it", async () => {
    await mount({
      agentProbe: [{ kind: "codex", available: false, version: null, loggedIn: null, reason: "spawn codex ENOENT" }],
      cliStatus: [status({ kind: "codex", installed: false, action: "install", command: "npm install -g @openai/codex" })],
    });
    const sheet = await openCodex();
    expect(within(sheet).getByText("npm install -g @openai/codex")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Install" })).toBeInTheDocument();
  });

  it("says where Realm downloads Codex from, with no command to copy", async () => {
    await mount({
      agentProbe: [{ kind: "codex", available: false, version: null, loggedIn: null, reason: "spawn codex ENOENT" }],
      cliStatus: [status({ kind: "codex", installed: false, action: "install", command: CODEX_DOWNLOAD_ROUTE.display })],
    });
    const sheet = await openCodex();
    expect(within(sheet).getByText("Realm downloads it from openai.com.")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Install" })).toBeInTheDocument();
    expect(within(sheet).queryByText(CODEX_DOWNLOAD_ROUTE.display)).toBeNull();
  });

  it("offers no button for a CLI Realm has no route for, and still explains it", async () => {
    await mount({
      agentProbe: [{ kind: "codex", available: true, version: "0.146.0", loggedIn: false, reason: "not logged in — run `codex login`" }],
      cliStatus: [status({ kind: "codex", action: "none" })],
    });
    expect(within(await waitFor(() => codexRow())).getByText("Signed out")).toBeInTheDocument();
    const row = await openCodex();
    // Codex signs in under Accounts; its own login works too, so it is offered second, to copy.
    expect(within(row).getByText("Sign in under Accounts, or run this in a terminal.")).toBeInTheDocument();
    expect(within(row).getByText("codex login", { selector: ".install-cmd code" })).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Install" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "Update to v0.153.4" })).toBeNull();
  });
});

describe("a signed-out Claude's way back in", () => {
  const signedOut: AgentProbe[] = [{ kind: "claude", available: true, version: "2.1.333", loggedIn: false, reason: "not signed in" }];
  async function openClaude() {
    fireEvent.click(within(await waitFor(() => screen.getByRole("listitem", { name: /^Claude:/ }))).getByRole("button"));
    return screen.getByRole("dialog", { name: "Claude" });
  }

  /* THE mutant: `claude auth login` offered for the copy of Claude that comes with Realm, which is on
     no PATH, so the line a person copies answers "command not found". */
  it("offers no command for the Claude Realm carries: Accounts is the way in", async () => {
    await mount({ agentProbe: signedOut, cliStatus: [status({ kind: "claude", bundled: true })] });
    const sheet = await openClaude();
    expect(within(sheet).getByText("Accounts")).toBeInTheDocument();
    expect(sheet.textContent).not.toContain("claude auth login");
    expect(within(sheet).queryByText("Repair")).toBeNull();
  });

  it("keeps the command for a Claude on PATH, after Accounts", async () => {
    await mount({ agentProbe: signedOut, cliStatus: [status({ kind: "claude", binPath: "/usr/local/bin/claude" })] });
    const sheet = await openClaude();
    expect(within(sheet).getByText("Sign in under Accounts, or run this in a terminal.")).toBeInTheDocument();
    expect(within(sheet).getByText("claude auth login", { selector: ".install-cmd code" })).toBeInTheDocument();
  });
});

describe("a claude on PATH too old for the SDK", () => {
  const ready: AgentProbe[] = [{ kind: "claude", available: true, version: "2.1.340 (Claude Code)", loggedIn: true, reason: null }];
  const passedOver = (command: string | null) => status({
    kind: "claude", bundled: true, skipped: { binPath: "/Users/someone/.local/bin/claude", version: "2.1.300", command },
  });
  async function openClaude() {
    fireEvent.click(within(await waitFor(() => screen.getByRole("listitem", { name: /^Claude:/ }))).getByRole("button"));
    return screen.getByRole("dialog", { name: "Claude" });
  }

  it("says which copy runs, which was passed over and why, with the command that updates it", async () => {
    await mount({ agentProbe: ready, cliStatus: [passedOver("claude update")] });
    const sheet = await openClaude();
    expect(within(sheet).getByText("v2.1.340 (Realm's own copy) · Signed in")).toBeInTheDocument();
    expect(sheet.textContent).toContain("Update ~/.local/bin/claude from 2.1.300 to 2.1.326 or newer, then Check again.");
    expect(within(sheet).getByText("~/.local/bin/claude", { selector: "code" })).toBeInTheDocument();
    expect(within(sheet).getByText("claude update", { selector: ".install-cmd code" })).toBeInTheDocument();
    expect(within(sheet).queryByText("Repair")).toBeNull();
  });

  it("keeps the sentence and shows no command when it cannot tell how that copy was installed", async () => {
    await mount({ agentProbe: ready, cliStatus: [passedOver(null)] });
    const sheet = await openClaude();
    expect(sheet.textContent).toContain("Update ~/.local/bin/claude from 2.1.300 to 2.1.326 or newer, then Check again.");
    expect(sheet.querySelector(".install-cmd")).toBeNull();
  });

  it("says none of it when nothing was passed over", async () => {
    await mount({ agentProbe: ready, cliStatus: [status({ kind: "claude", bundled: true })] });
    const sheet = await openClaude();
    expect(within(sheet).getByText("v2.1.340 (Claude Code) · Signed in")).toBeInTheDocument();
    expect(sheet.textContent).not.toContain("Realm's own copy");
    expect(sheet.textContent).not.toContain("or newer, then Check again");
  });
});

describe("checking for new models", () => {
  const withModels = (ids: string[]): AgentProbe[] => [{
    kind: "codex", available: true, version: "0.146.0", loggedIn: true, reason: null,
    models: ids.map((id) => ({ id, label: id })),
  }];

  it("forces the live probe and the public catalog, and names what is new", async () => {
    const { api } = await mount({ agentProbe: withModels(["gpt-5.6"]) });
    await waitFor(() => expect(api.calls).toContain("probeAgents:false"));
    api.data.agentProbe = withModels(["gpt-5.6", "gpt-6-astra"]);
    fireEvent.click(screen.getByRole("button", { name: "Check for new models" }));
    await waitFor(() => expect(api.calls).toContain("probeAgents:true"));
    expect(api.calls).toContain("modelCatalog:true");
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/New models: Codex gpt-6-astra/));
  });

  it("says nothing-new as an answer rather than saying nothing", async () => {
    const { api } = await mount({ agentProbe: withModels(["gpt-5.6"]) });
    await waitFor(() => expect(api.calls).toContain("probeAgents:false"));
    fireEvent.click(screen.getByRole("button", { name: "Check for new models" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/No new models/));
  });
});

describe("the page's one primary", () => {
  const geminiBehind = status({
    kind: "acp:gemini", version: "0.20.0", provenance: "npm", latest: "0.21.0",
    updateAvailable: true, action: "update", command: "npm install -g @google/gemini-cli@0.21.0",
  });

  it("is Update all, and no card's own update wears the accent", async () => {
    /* ST-04: three cards behind were three filled accent buttons in one viewport. THE MUTANTS: a card's
       update back to primary, or the page-level button gone. */
    const { api } = await mount({ cliStatus: [behind, geminiBehind] });
    const all = await screen.findByRole("button", { name: "Update all (2)" });
    expect(document.querySelectorAll(".btn.primary")).toHaveLength(1);
    expect(all).toHaveClass("primary");
    // The engine's own update, in its sheet, stays plain.
    const sheet = await openCodex();
    expect(within(sheet).getByRole("button", { name: "Update to v0.153.4" })).not.toHaveClass("primary");
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    fireEvent.click(all);
    await waitFor(() => expect(api.calls.filter((c) => c.startsWith("runCli:"))).toEqual(["runCli:codex:update", "runCli:acp:gemini:update"]));
  });

  it("is not drawn when nothing is behind", async () => {
    await mount({ cliStatus: [status({ kind: "codex", version: "codex-cli 0.146.0" })] });
    await waitFor(() => expect(within(codexRow()).getByText("v0.146.0")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /^Update all|^Update Codex/ })).toBeNull();
    expect(document.querySelectorAll(".btn.primary")).toHaveLength(0);
  });
});
