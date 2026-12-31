import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { AGENT_META, CODEX_DOWNLOAD_ROUTE, SELECTABLE_AGENT_KINDS, allItems, platformCapabilities, sessionEvent, type ImportScan, type ImportSource, type SessionImportProgress } from "@realm/contracts";
import { AppShell, Main } from "../App";
import { DEFAULT_SPACE_COLOR, Onboarding, OnboardingSidebar } from "./Onboarding";
import { IMPORT_FAILED } from "./OnboardingImport";
import { PLAIN_ASKS, READ_PROJECT } from "./first-asks";
import { PageNavProvider } from "./page-nav";
import { StoreContext, SETTING_LAST_AGENT, createAppStore } from "../state/store";
import { fakeApi, item, space, type FakeData } from "../state/store.test-fakes";

const claudeReady = { kind: "claude" as const, available: true, version: "2.0.1", loggedIn: true, reason: null };
const codexMissing = { kind: "codex" as const, available: false, version: null, loggedIn: null, reason: "spawn codex ENOENT" };
const cursorSignedOut = { kind: "acp:cursor" as const, available: true, version: "1.0", loggedIn: false, reason: "not logged in" };

/** Lets the look for past sessions, which setup starts on Welcome, answer: until it does, Bring your
 *  work with you is on the path. */
const scanned = () => act(() => new Promise((r) => setTimeout(r, 0)));

/** A store on an empty home: no spaces, no items — exactly what a first launch looks like. */
async function mountFresh(overrides: FakeData = {}) {
  const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady, codexMissing, cursorSignedOut], ...overrides });
  const store = createAppStore(api); await store.getState().boot();
  const r = render(<StoreContext.Provider value={store}><Onboarding /></StoreContext.Provider>);
  await scanned();
  return { api, store, ...r };
}

/** Setup in the whole window, so First session gets its shell and its sidebar. */
async function mountShell(overrides: FakeData = {}) {
  const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady], ...overrides });
  const store = createAppStore(api); await store.getState().boot();
  const r = render(<StoreContext.Provider value={store}><AppShell /></StoreContext.Provider>);
  await scanned();
  return { api, store, ...r };
}

/** A Mac with Claude Code's past sessions on it, and no Codex or Cursor. */
const claudeHistory: ImportScan = { sessions: [], memories: [], skills: [], sources: [
  { source: "claude", root: "/home/.claude", available: true, sessions: 3, pending: 3, unreadable: 0, note: null },
  { source: "codex", root: "/home/.codex", available: false, sessions: 0, pending: 0, unreadable: 0, note: null },
] };

/** Claude Code, Codex and Cursor all found: many, one, and a few. */
const threeSources: ImportScan = { sessions: [], memories: [], skills: [], sources: [
  { source: "claude", root: "/home/.claude", available: true, sessions: 2300, pending: 2140, unreadable: 4, note: null },
  { source: "codex", root: "/home/.codex", available: true, sessions: 1, pending: 1, unreadable: 0, note: null },
  { source: "cursor", root: "/home/.cursor", available: true, sessions: 12, pending: 12, unreadable: 0, note: null },
] };

const rpc = vi.hoisted(() => ({ call: vi.fn(async (_method: string, _params?: unknown): Promise<unknown> => null), on: vi.fn((_event: string, _fn: (payload: never) => void) => () => {}) }));

/** The daemon's import job as its broadcasts carry it: per source, what it brings and has done. */
function importJob(phase: SessionImportProgress["phase"], counts: Partial<Record<ImportSource, { total: number; done?: number; failed?: number }>> = {}): SessionImportProgress {
  const sources = (["claude", "codex", "cursor"] as const).map((source) => {
    const c = counts[source] ?? { total: 0 };
    const done = c.done ?? (phase === "completed" ? c.total : 0);
    return { source, available: true, total: c.total, done, imported: done - (c.failed ?? 0), unreadable: 0, skipped: 0, failed: c.failed ?? 0 };
  });
  return { jobId: "job-1", phase, sources, imported: sources.reduce((n, s) => n + s.imported, 0), projectsImported: 1, error: null };
}

/** A daemon with `status` as its import's last state. Returns what was started and a way to broadcast. */
function daemon(status: SessionImportProgress | null = null) {
  const started: unknown[] = [];
  let listener: ((p: SessionImportProgress) => void) | undefined;
  rpc.call.mockReset().mockImplementation(async (method: string, params: unknown) => {
    if (method === "import.sessions.status") return status;
    if (method === "import.sessions.start") { started.push(params); return importJob("scanning"); }
    return undefined;
  });
  rpc.on.mockReset().mockImplementation((event: string, fn: (payload: never) => void) => {
    if (event === "import.sessions.progress") listener = fn as (p: SessionImportProgress) => void;
    return () => {};
  });
  return {
    started,
    emit: async (p: SessionImportProgress) => {
      // The daemon broadcasts only once it has answered the start.
      await waitFor(() => expect(started.length + (status ? 1 : 0)).toBeGreaterThan(0));
      await scanned();
      act(() => { listener?.(p); });
    },
    reboot: (next: SessionImportProgress | null) => { status = next; },
  };
}
vi.mock("../rpc/client", async (original) => ({
  ...await original<typeof import("../rpc/client")>(),
  rpc: () => rpc,
}));

/* Choose each step walks every step, the path most of these tests take; Continue on Welcome is the
   shorter one. With nothing found, Bring your work with you says so and Continue passes it. */
const chooseEachStep = () => fireEvent.click(screen.getByRole("button", { name: "Choose each step" }));
const next = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));
const getStarted = next;
const setUpMyself = () => { chooseEachStep(); next(); };
const toSpace = () => { setUpMyself(); next(); };
const finishFromSpace = () => { next(); next(); };
const spaceName = () => screen.getByRole("textbox", { name: "Name" });
const listed = () => within(screen.getByRole("list", { name: "Setup progress" })).getAllByRole("listitem").map((row) => row.textContent);
/* The steps the sidebar draws a tick for: any row whose glyph is the tick Welcome shows once passed.
   Call it from Agent on, when Welcome has been passed. */
const tickedSteps = () => {
  const rows = within(screen.getByRole("list", { name: "Setup progress" })).getAllByRole("listitem");
  const glyph = (row: HTMLElement) => row.querySelector("svg")?.innerHTML;
  const tick = glyph(rows[0]!);
  return rows.filter((row) => glyph(row) === tick).map((row) => row.textContent);
};
const setupStep = () => within(screen.getByRole("list", { name: "Setup progress" }))
  .getAllByRole("listitem").find((row) => row.getAttribute("aria-current") === "step");

const found = () => screen.getByRole("group", { name: "Past sessions to bring" });
const box = (name: string) => within(found()).getByRole("checkbox", { name: new RegExp(`^${name}`) });
/* Each found card as its name, its line and whether it is ticked. */
const cards = () => within(found()).getAllByRole("checkbox").map((input) => {
  const label = input.closest("label")!;
  return [label.querySelector("strong")!.textContent, label.querySelector("small")!.textContent, (input as HTMLInputElement).checked];
});
/* The sidebar's row for Bring your work with you: the second step on every path that has it. */
const importRow = () => within(screen.getByRole("list", { name: "Setup progress" })).getAllByRole("listitem")[1]!;

describe("first-run onboarding", () => {
  const radio = (label: string) => screen.getByRole("radio", { name: new RegExp(label) });
  const primary = () => document.querySelector<HTMLButtonElement>(".ob-controls button[type=submit]")!;
  const setUpCodex = async () => {
    fireEvent.click(await screen.findByRole("radio", { name: /^Codex/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Set up Codex/ }));
  };
  const raised = (api: ReturnType<typeof fakeApi>) => api.calls.filter((c) => c === "raiseAfterSignIn").length;
  const onSpaceStep = () => screen.queryByRole("textbox", { name: "Name" }) !== null;
  const card = (name: string) => screen.getByRole("radio", { name: new RegExp(`^${name}`) }).closest(".agent-card") as HTMLElement;
  const codexInstall = { kind: "codex" as const, installed: false, version: null, binPath: null, provenance: "unknown" as const,
    latest: null, updateAvailable: false, action: "install" as const, command: "npm install -g @openai/codex", refusal: null };
  const codexSignedOut = { kind: "codex" as const, available: true, version: "codex-cli 0.154.0", loggedIn: false, reason: "not logged in" };

  it("leads with Claude and Codex as cards, each saying what it needs, and folds the other agents behind one line", async () => {
    /* A first run is a decision, not an inventory. THE mutants: thirteen equal rows again, or a card
       that says a state without Continue offering the thing that state needs. */
    await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    await waitFor(() => expect(within(card("Claude")).getByText("Ready")).toBeInTheDocument());
    expect(within(card("Codex")).getByText("Realm will add it for you")).toBeInTheDocument();
    fireEvent.click(radio("Codex"));
    expect(primary()).toHaveTextContent("Set up Codex");
    fireEvent.click(radio("Claude"));
    expect(primary()).toHaveTextContent("Continue");
    // The rest are one line until asked for — and every one is there when they are.
    expect(screen.queryByText(AGENT_META["acp:cursor"].label)).toBeNull();
    const more = screen.getByRole("button", { name: /More agents/i });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    for (const k of SELECTABLE_AGENT_KINDS) expect(screen.getAllByText(new RegExp(`^${k === "claude" ? "Claude Code" : k === "codex" ? "Codex" : AGENT_META[k].label}$`)).length).toBeGreaterThan(0);
    expect(within(radio("Cursor").closest("label") as HTMLElement).getByText("Signed out")).toBeInTheDocument();
  });

  it("says each card's state in words, with no command, path or version anywhere on it", async () => {
    /* The owner, on the 4.0 setup screens: no terminal output. THE mutants: the fold of version, place and
       login command back on the card, or any of them left in a tooltip. */
    const codexFound = { ...codexInstall, installed: true, version: "codex-cli 0.154.0", binPath: "/opt/homebrew/bin/codex", action: "none" as const, command: null };
    await mountFresh({ agentProbe: [claudeReady, codexSignedOut], cliStatus: [codexFound] });
    getStarted();
    const codex = await waitFor(() => { const c = card("Codex"); within(c).getByText("On this Mac, sign in to use it"); return c; });
    expect(within(codex).queryByRole("button", { name: "Codex details" })).toBeNull();
    expect(codex.querySelector("dl, pre")).toBeNull();
    for (const said of ["codex-cli 0.154.0", "/opt/homebrew/bin/codex", "codex login"]) expect(codex.outerHTML).not.toContain(said);
  });

  it("says a signed-out agent's state under its name, so the name keeps the head's width", async () => {
    /* On the 520px sheet a pill beside Connect left "Claude Code" about 60px and drew it "Claude ...".
       THE mutant: the words back in a pill on the head row, beside the button. */
    const codexFound = { ...codexInstall, installed: true, version: "codex-cli 0.154.0", binPath: "/opt/homebrew/bin/codex", action: "none" as const, command: null };
    await mountFresh({ agentProbe: [claudeReady, codexSignedOut], cliStatus: [codexFound] });
    getStarted();
    const codex = await waitFor(() => { const c = card("Codex"); within(c).getByText("On this Mac, sign in to use it"); return c; });
    expect(within(codex).getByText("On this Mac, sign in to use it").closest(".row-copy")).not.toBeNull();
    expect(codex.querySelector(".ob-status")).toBeNull();
    // Picking is the card's only job: what the state needs is Continue's.
    expect(within(codex).queryByRole("button")).toBeNull();
  });

  it("offers a missing agent's install without saying the command it runs", async () => {
    await mountFresh({ cliStatus: [codexInstall] });
    getStarted();
    expect(await within(card("Codex")).findByText("Realm will add it for you")).toBeInTheDocument();
    expect(within(card("Codex")).queryByRole("button")).toBeNull();
    expect(card("Codex").outerHTML).not.toContain("npm install");
  });

  it("opens on Realm's three-plane mark, drawn plane by plane and decorative beside the welcome", async () => {
    const { container } = await mountFresh();
    const mark = container.querySelector(".onboarding-hero svg.ob-mark")!;
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect([...mark.querySelectorAll(".ob-plane")].map((p) => p.getAttribute("fill"))).toEqual(["#9cc1ff", "#4f8cf5", "#2457c4"]);
    // Each plane its own delay: THE mutant is the three drawn as one.
    expect([...mark.querySelectorAll<SVGElement>(".ob-plane")].map((p) => p.style.getPropertyValue("--i"))).toEqual(["0", "1", "2"]);
  });

  it("keeps chapter art in the stage that blurs it", async () => {
    const { container } = await mountFresh();
    expect(container.querySelector(".ob-stage > .onboarding-art > img")).toBeInTheDocument();
    expect(container.querySelector(".ob-stage > .onboarding")).toBeInTheDocument();
  });

  it.each([["darwin", "Mac"], ["linux", "computer"], ["win32", "computer"]])("on %s, describes an absent agent on your %s", async (platform, machine) => {
    // The first screen of the Linux AppImage said "on your Mac" (an ubuntu-latest run's screenshot).
    (window as { realm?: unknown }).realm = { platform, capabilities: platformCapabilities(platform) };
    try {
      await mountFresh();
      setUpMyself();
      expect(await within(card("Codex")).findByText(`Realm can’t add Codex on this ${machine} yet.`)).toBeInTheDocument();
    } finally { delete (window as { realm?: unknown }).realm; }
  });

  it("says each card is checking until the probe lands, with the app's spinner on it", async () => {
    const api = fakeApi({ spaces: [], items: {} });
    api.delays["probeAgents"] = 50;
    api.delays["probeAgent"] = 50;
    const store = createAppStore(api); await store.getState().boot();
    const { container } = render(<StoreContext.Provider value={store}><Onboarding /></StoreContext.Provider>);
    setUpMyself();
    expect(within(card("Claude")).getByText("Checking…")).toBeInTheDocument();
    expect(within(card("Codex")).getByText("Checking…")).toBeInTheDocument();
    const step = () => container.querySelector("fieldset.onboarding-step");
    expect(step()).toHaveAttribute("aria-busy", "true");
    // THE mutant: a spinner that outlives the answer, so the page claims to be working forever.
    await waitFor(() => expect(screen.queryAllByText("Checking…")).toHaveLength(0));
    expect(step()).not.toHaveAttribute("aria-busy");
  });

  it("answers the two cards from their own probes, while the whole probe is still out", async () => {
    /* `agents.probe` answers when every adapter has, and an ACP agent's model listing can take half a
       minute. THE mutants: cards that wait for it, or a fold that reads every agent the lead probes
       did not mention as "Not installed" before anyone has asked about them. */
    const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady, codexMissing, cursorSignedOut] });
    api.delays["probeAgents"] = 1500; // longer than waitFor's own second, so only the lead probes can answer in it
    const store = createAppStore(api); await store.getState().boot();
    const { container } = render(<StoreContext.Provider value={store}><Onboarding /></StoreContext.Provider>);
    setUpMyself();
    await waitFor(() => expect(within(card("Claude")).getByText("Ready")).toBeInTheDocument());
    expect(api.calls).toEqual(expect.arrayContaining(["probeAgent:claude", "probeAgent:codex"]));
    expect(store.getState().agentsProbed).toBe(false);
    expect(container.querySelector("fieldset.onboarding-step")).not.toHaveAttribute("aria-busy");
    fireEvent.click(screen.getByRole("button", { name: /More agents/i }));
    const cursor = () => radio("Cursor").closest("label") as HTMLElement;
    expect(within(cursor()).queryByText("Not installed")).toBeNull();
    expect(within(cursor()).queryByText("Signed out")).toBeNull();
    // …and the fold fills in when the whole probe lands.
    await waitFor(() => expect(within(cursor()).getByText("Signed out")).toBeInTheDocument(), { timeout: 4000 });
  });

  it("Continue on a signed-out Codex signs in with no space, and goes on by itself once the browser is done", async () => {
    /* THE mutants: a sign-in that needs a space first (there is none on a first run), a card that forgets
       the sign-in once the page is up, or a done sign-in that leaves the person to press again. */
    const { api, store } = await mountFresh({ agentProbe: [claudeReady, codexSignedOut] });
    setUpMyself();
    await setUpCodex();
    await waitFor(() => expect(api.calls).toContain("agentSignInStart:codex"));
    expect(api.calls.some((c) => c.startsWith("startSignIn:") || c.startsWith("runCli:"))).toBe(false);
    expect(await screen.findByRole("heading", { name: "Connect Codex" })).toBeInTheDocument();
    expect(screen.getByText("Waiting for browser")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open the page again" })).toBeInTheDocument();
    // The field for a code shows only once the page gives one, and Enter sends it rather than going on.
    expect(screen.queryByRole("textbox", { name: "Code from Codex's sign-in page" })).toBeNull();
    act(() => store.getState().applyAgentSignIn({ id: "si-codex", kind: "codex", state: "code", url: null, detail: null }));
    const code = screen.getByRole("textbox", { name: "Code from Codex's sign-in page" });
    fireEvent.change(code, { target: { value: "ABCD-1234" } });
    fireEvent.keyDown(code, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("agentSignInCode:si-codex:9"));
    expect(api.calls.some((c) => c.startsWith("createSpace"))).toBe(false);
    expect(raised(api)).toBe(0);
    // Signed in: setup goes on to the next step by itself, and Realm is asked to come forward once.
    api.data.agentProbe = [claudeReady, { ...codexSignedOut, loggedIn: true }];
    act(() => store.getState().applyAgentSignIn({ id: "si-codex", kind: "codex", state: "done", url: null, detail: null }));
    await waitFor(() => expect(onSpaceStep()).toBe(true));
    expect(raised(api)).toBe(1);
    expect(store.getState().lastAgentKind).toBe("codex");
  });

  it("one press adds Codex, then signs it in, then goes on, showing only the percent the install reports", async () => {
    const { api, store } = await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    await setUpCodex();
    await waitFor(() => expect(store.getState().cliJobs.codex?.state).toBe("running"));
    expect(within(card("Codex")).getByText("Adding Codex…")).toBeInTheDocument();
    expect(radio("Codex")).toBeChecked();
    const id = store.getState().cliJobs.codex!.id;
    act(() => store.getState().applyCliOutput({ id, kind: "codex", chunk: "Downloading Codex, 10%\nDownloading Codex, 40%\n" }));
    expect(within(card("Codex")).getByText("Adding Codex… 40%")).toBeInTheDocument();
    // Never a time it cannot keep, and nothing the install printed beyond its percent.
    expect(card("Codex").textContent).not.toMatch(/minute|Downloading|npm/);
    // A second press while it works does nothing: no second install, no sign-in yet.
    expect(primary()).toBeDisabled();
    fireEvent.keyDown(document.body, { key: "Enter" });
    fireEvent.submit(primary().closest("form")!);
    expect(api.calls.filter((c) => c === "runCli:codex:install")).toHaveLength(1);
    expect(api.calls).not.toContain("agentSignInStart:codex");
    // Added: the sign-in starts on its own, and once it is done setup moves on.
    api.data.agentProbe = [claudeReady, codexSignedOut];
    act(() => store.getState().applyCliDone({ id, kind: "codex", ok: true, code: 0, error: null }));
    await waitFor(() => expect(api.calls).toContain("agentSignInStart:codex"));
    expect(await screen.findByRole("heading", { name: "Connect Codex" })).toBeInTheDocument();
    api.data.agentProbe = [claudeReady, { ...codexSignedOut, loggedIn: true }];
    act(() => store.getState().applyAgentSignIn({ id: "si-codex", kind: "codex", state: "done", url: null, detail: null }));
    await waitFor(() => expect(onSpaceStep()).toBe(true));
    expect(raised(api)).toBe(1);
  });

  it("an install that ends signed in goes on with no browser, and brings nothing forward", async () => {
    const { api, store } = await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    await setUpCodex();
    await waitFor(() => expect(store.getState().cliJobs.codex?.state).toBe("running"));
    api.data.agentProbe = [claudeReady, { ...codexSignedOut, loggedIn: true }];
    act(() => store.getState().applyCliDone({ id: store.getState().cliJobs.codex!.id, kind: "codex", ok: true, code: 0, error: null }));
    await waitFor(() => expect(onSpaceStep()).toBe(true));
    expect(api.calls).not.toContain("agentSignInStart:codex");
    expect(raised(api)).toBe(0);
  });

  it("a failed install says the plain sentence, starts no sign-in, and the next press tries the install again", async () => {
    const { api, store } = await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    await setUpCodex();
    await waitFor(() => expect(store.getState().cliJobs.codex?.state).toBe("running"));
    act(() => store.getState().applyCliDone({ id: store.getState().cliJobs.codex!.id, kind: "codex", ok: false, code: 1, error: "npm exited with 1" }));
    expect(await within(card("Codex")).findByText("Codex could not be added. Check the internet connection and try again.")).toBeInTheDocument();
    expect(document.body.outerHTML).not.toContain("npm exited");
    expect(api.calls).not.toContain("agentSignInStart:codex");
    expect(radio("Codex")).toBeChecked();
    expect(primary()).toBeEnabled();
    expect(onSpaceStep()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Set up Codex/ }));
    await waitFor(() => expect(api.calls.filter((c) => c === "runCli:codex:install")).toHaveLength(2));
  });

  it("a download that fails says Realm's own sentence for why, where a package manager's never shows", async () => {
    const { store } = await mountFresh({ cliStatus: [{ ...codexInstall, command: "Download Codex from openai.com" }] });
    setUpMyself();
    await setUpCodex();
    await waitFor(() => expect(store.getState().cliJobs.codex?.state).toBe("running"));
    act(() => store.getState().applyCliDone({ id: store.getState().cliJobs.codex!.id, kind: "codex", ok: false, code: null,
      error: "There isn't enough free space for Codex. It needs about 0.8 GB. It needs about 0.7 GB." }));
    expect(await within(card("Codex")).findByText("There isn't enough free space for Codex. It needs about 0.8 GB. It needs about 0.7 GB.")).toBeInTheDocument();
  });

  it("a sign-in that fails keeps the card picked, and the next press signs in again without adding Codex twice", async () => {
    const { api, store } = await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    await setUpCodex();
    await waitFor(() => expect(store.getState().cliJobs.codex?.state).toBe("running"));
    api.data.agentProbe = [claudeReady, codexSignedOut];
    act(() => store.getState().applyCliDone({ id: store.getState().cliJobs.codex!.id, kind: "codex", ok: true, code: 0, error: null }));
    await waitFor(() => expect(api.calls).toContain("agentSignInStart:codex"));
    act(() => store.getState().applyAgentSignIn({ id: "si-codex", kind: "codex", state: "failed", url: null, detail: "Error: network" }));
    expect(await within(card("Codex")).findByText("The sign-in didn’t finish. Try again.")).toBeInTheDocument();
    expect(radio("Codex")).toBeChecked();
    expect(document.body.outerHTML).not.toContain("Error: network");
    expect(raised(api)).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /Set up Codex/ }));
    await waitFor(() => expect(api.calls.filter((c) => c === "agentSignInStart:codex")).toHaveLength(2));
    expect(api.calls.filter((c) => c === "runCli:codex:install")).toHaveLength(1);
  });

  it("Cancel stops the wait: a sign-in that finishes after it neither moves setup on nor brings Realm forward", async () => {
    const { api, store } = await mountFresh({ agentProbe: [claudeReady, codexSignedOut] });
    setUpMyself();
    await setUpCodex();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(api.calls).toContain("agentSignInCancel:si-codex"));
    act(() => store.getState().applyAgentSignIn({ id: "si-codex", kind: "codex", state: "done", url: null, detail: null }));
    await scanned();
    expect(screen.getByRole("heading", { name: "Pick your agent" })).toBeInTheDocument();
    expect(onSpaceStep()).toBe(false);
    expect(raised(api)).toBe(0);
  });

  it("Back during an install leaves it running, and the card finds it done on return without signing in", async () => {
    const { api, store } = await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    await setUpCodex();
    await waitFor(() => expect(store.getState().cliJobs.codex?.state).toBe("running"));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("heading", { name: "Pick your agent" })).toBeNull();
    expect(store.getState().cliJobs.codex?.state).toBe("running");
    api.data.agentProbe = [claudeReady, codexSignedOut];
    act(() => store.getState().applyCliDone({ id: store.getState().cliJobs.codex!.id, kind: "codex", ok: true, code: 0, error: null }));
    await act(() => store.getState().probeAgent("codex"));
    next();
    expect(await within(card("Codex")).findByText("On this Mac, sign in to use it")).toBeInTheDocument();
    expect(api.calls).not.toContain("agentSignInStart:codex");
    expect(api.calls.filter((c) => c === "runCli:codex:install")).toHaveLength(1);
  });

  it("a sign-in or install that cannot start says the card's plain sentence, not the error in a popup", async () => {
    const { api, store } = await mountFresh({ agentProbe: [claudeReady, codexSignedOut] });
    setUpMyself();
    api.agentSignInStart = async () => { throw new Error("spawn codex ENOENT"); };
    await setUpCodex();
    expect(await within(card("Codex")).findByText("The sign-in didn’t finish. Try again.")).toBeInTheDocument();
    expect(store.getState().toasts).toHaveLength(0);
    expect(document.body.outerHTML).not.toContain("ENOENT");
  });

  it("a failed download says Realm's own sentence, in ink beside a warning mark", async () => {
    const { store } = await mountFresh({ cliStatus: [{ ...codexInstall, command: CODEX_DOWNLOAD_ROUTE.display }] });
    setUpMyself();
    expect(card("Codex").querySelector(".agent-card-end .failed")).toBeNull();
    await setUpCodex();
    await waitFor(() => expect(store.getState().cliJobs.codex?.state).toBe("running"));
    act(() => store.getState().applyCliDone({ id: store.getState().cliJobs.codex!.id, kind: "codex", ok: false, code: 1, error: "There isn't enough free space for Codex. It needs about 0.8 GB." }));
    expect(await within(card("Codex")).findByText("There isn't enough free space for Codex. It needs about 0.8 GB.")).toBeInTheDocument();
    expect(card("Codex").querySelector(".agent-card-end .failed")).not.toBeNull();
  });

  it("an install that cannot start says so in plain words, with no popup", async () => {
    const { api, store } = await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    api.runCli = async () => { throw new Error("spawn npm ENOENT"); };
    await setUpCodex();
    expect(await within(card("Codex")).findByText("Codex could not be added. Check the internet connection and try again.")).toBeInTheDocument();
    expect(store.getState().toasts).toHaveLength(0);
    expect(document.body.outerHTML).not.toContain("ENOENT");
  });

  it("where the install cannot run here, says why — and points at what provides npm", async () => {
    // THE mutant: an Install button that can only fail with `spawn npm ENOENT`.
    await mountFresh({ cliStatus: [{ ...codexInstall, action: "none", command: null,
      refusal: "Codex installs with npm, which comes with Node.js — and Node.js isn't on this Mac yet." }] });
    setUpMyself();
    expect(await within(card("Codex")).findByText("Realm can’t add Codex on this Mac yet.")).toBeInTheDocument();
    // The server's sentence names npm; the card says only what Realm can and cannot do.
    expect(card("Codex").textContent).not.toMatch(/npm/);
    expect(within(card("Codex")).queryByRole("button", { name: "Install Codex" })).toBeNull();
    expect(within(card("Codex")).getByRole("button", { name: "Get Node.js" })).toBeInTheDocument();
  });

  it("defaults to the first agent that actually works, and persists an explicit pick to ui.lastAgentKind", async () => {
    const { api, store } = await mountFresh();
    setUpMyself();
    await waitFor(() => expect(within(card("Claude")).getByText("Ready")).toBeInTheDocument());
    expect(radio("Claude")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: /More agents/i }));
    fireEvent.click(radio("Cursor"));
    await waitFor(() => expect(store.getState().lastAgentKind).toBe("acp:cursor"));
    expect(api.data.settings[SETTING_LAST_AGENT]).toBe("acp:cursor");
  });

  it("honours a remembered agent from the fold — and opens the fold, so the pick is never hidden", async () => {
    const { store } = await mountFresh({ settings: { [SETTING_LAST_AGENT]: "acp:cursor" } });
    setUpMyself();
    await waitFor(() => expect(store.getState().lastAgentKind).toBe("acp:cursor"));
    expect(radio("Cursor")).toBeChecked();
    expect(screen.getByRole("button", { name: /Fewer agents/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("shows setup progress in place of workspace navigation", async () => {
    const api = fakeApi({ spaces: [], items: {} });
    const store = createAppStore(api); await store.getState().boot();
    const { container } = render(<StoreContext.Provider value={store}><AppShell /></StoreContext.Provider>);
    expect(container.querySelector(".app")).toHaveAttribute("data-first-run");
    expect(screen.getByText("Welcome to Realm")).toBeInTheDocument();
  });

  it("fills in the setup sidebar and keeps First session until the first prompt reaches the transcript", async () => {
    const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady] });
    const store = createAppStore(api); await store.getState().boot();
    const { container } = render(<StoreContext.Provider value={store}><AppShell /></StoreContext.Provider>);
    await scanned();
    expect(container.querySelector(".onboarding-art img")).toHaveAttribute("src", expect.stringContaining("welcome"));
    const setup = within(screen.getByRole("complementary", { name: "Setup" }));
    expect(setup.queryByText("No sessions yet")).not.toBeInTheDocument();
    toSpace();
    expect(setup.getByText("Default agent")).toBeInTheDocument();
    fireEvent.change(spaceName(), { target: { value: "Northstar" } });
    next();
    expect(setup.getByText("Northstar")).toBeInTheDocument();
    expect(setup.getByText("No sessions yet")).toBeInTheDocument();
    expect(setup.getByText("Realm folder")).toBeInTheDocument();
    next();
    await waitFor(() => expect(setupStep()).toHaveTextContent("First session"));
    // Choose each step keeps every step it walked; Continue's path lists only its own (below).
    expect(listed()).toEqual(["Welcome", "Your work", "Agent", "Space", "Make it yours", "First session"]);
    // The ready card and its picture are gone: the first session opens on the look just chosen.
    expect(screen.queryByRole("heading", { name: "Your space is ready" })).toBeNull();
    expect(container.querySelector('img[src*="ready"]')).toBeNull();
    expect(container.querySelector(".onboarding-ready-shell .model-chip > svg.hi")).toHaveAttribute("width", "14");
    const id = store.getState().onboardingSessionId!;
    await waitFor(() => expect(store.getState().transcripts[id]).toBeDefined());
    await act(() => store.getState().sendMessage(id, "First task"));
    expect(setupStep()).toHaveTextContent("First session");
    act(() => store.getState().applySessionEvent({
      sessionId: id, seq: 1, ephemeral: false, event: sessionEvent("user_message", { text: "First task", attachments: [] }),
    }));
    expect(screen.queryByRole("list", { name: "Setup progress" })).not.toBeInTheDocument();
  });

  it("Continue ends on First session with three first asks that fill the prompter, and lists only the steps it walked", async () => {
    /* THE mutants: an ask that sends on the click (a first message the person never read), or the
       sidebar ticking Your work and iPhone that Continue's path never showed. */
    const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady] });
    const store = createAppStore(api); await store.getState().boot();
    render(<StoreContext.Provider value={store}><AppShell /></StoreContext.Provider>);
    await scanned();
    getStarted();
    next();
    next();
    next();
    const asks = await screen.findByRole("group", { name: "First asks" }, { timeout: 4000 });
    expect(listed()).toEqual(["Welcome", "Agent", "Space", "Make it yours", "First session"]);
    expect(setupStep()).toHaveTextContent("First session");
    const buttons = within(asks).getAllByRole("button");
    expect(buttons).toHaveLength(3);
    const id = store.getState().onboardingSessionId!;
    buttons[2]!.focus();
    fireEvent.click(buttons[2]!);
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus();
    expect(store.getState().drafts[id]).toBe(buttons[2]!.textContent);
    expect(buttons[2]).toHaveAttribute("aria-pressed", "true");
    expect(api.calls.some((call) => call.startsWith("sendMessage:"))).toBe(false);
  });

  it("ticks only the setup steps already passed, and never First session before it is reached", async () => {
    /* THE mutant: First session drawn with a tick of its own, so it reads as done from the first step. */
    await mountFresh({ agentProbe: [claudeReady] });
    getStarted();
    expect(setupStep()).toHaveTextContent("Agent");
    expect(tickedSteps()).toEqual(["Welcome"]);
    next();
    expect(setupStep()).toHaveTextContent("Space");
    expect(tickedSteps()).toEqual(["Welcome", "Agent"]);
  });

  it("Choose each step ticks only the steps already passed", async () => {
    await mountFresh({ agentProbe: [claudeReady] });
    setUpMyself();
    next();
    expect(tickedSteps()).toEqual(["Welcome", "Your work", "Agent"]);
    next();
    expect(setupStep()).toHaveTextContent("Make it yours");
    expect(tickedSteps()).toEqual(["Welcome", "Your work", "Agent", "Space"]);
  });

  it("folds the setup sidebar into the space's own for good once Settings opens from First session, keeping the draft", async () => {
    /* THE mutants: First session's sidebar coming back when the page is put away, or the draft lost. */
    const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady] });
    const store = createAppStore(api); await store.getState().boot();
    const { container } = render(<StoreContext.Provider value={store}><PageNavProvider><AppShell /></PageNavProvider></StoreContext.Provider>);
    await scanned();
    toSpace();
    finishFromSpace();
    await waitFor(() => expect(setupStep()).toHaveTextContent("First session"));
    const id = store.getState().onboardingSessionId!;
    act(() => store.getState().setDraft(id, "half a thought"));
    act(() => store.getState().openSettingsPage("general"));
    // Settings is a lazy page: its first import can take longer than waitFor's default second on a cold, busy runner.
    await waitFor(() => expect(container.querySelector(".settings-rail")).toBeInTheDocument(), { timeout: 4000 });
    act(() => store.getState().closePageOverlay());
    expect(screen.queryByRole("list", { name: "Setup progress" })).not.toBeInTheDocument();
    expect(container.querySelector("#app-sidebar")).toBeInTheDocument();
    expect(container.querySelector(".onboarding-ready-shell")).toBeNull();
    expect(store.getState().drafts[id]).toBe("half a thought");
  });

  describe("the setup sidebar's leaving", () => {
    const motion = (reduce: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({
      matches: reduce && query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    }));
    const firstSend = async (store: ReturnType<typeof createAppStore>) => {
      await waitFor(() => expect(setupStep()).toHaveTextContent("First session"));
      const id = store.getState().onboardingSessionId!;
      act(() => store.getState().applySessionEvent({ sessionId: id, seq: 1, ephemeral: false, event: sessionEvent("user_message", { text: "go", attachments: [] }) }));
    };
    it("leaves over the space's sidebar, which is already in place, then goes", async () => {
      motion(false);
      const { store, container } = await mountShell();
      toSpace(); finishFromSpace();
      await firstSend(store);
      const leaving = container.querySelector(".ob-fold");
      expect(leaving).toBeInTheDocument();
      expect(leaving).toHaveAttribute("aria-hidden", "true");
      expect(container.querySelector("#app-sidebar")).toBeInTheDocument();
      fireEvent.animationEnd(leaving!);
      expect(container.querySelector(".ob-fold")).toBeNull();
      vi.unstubAllGlobals();
    });
    it("is a plain swap under Reduce motion", async () => {
      motion(true);
      const { store, container } = await mountShell();
      toSpace(); finishFromSpace();
      await firstSend(store);
      expect(container.querySelector(".ob-fold")).toBeNull();
      expect(container.querySelector("#app-sidebar")).toBeInTheDocument();
      vi.unstubAllGlobals();
    });
  });

  describe("the first asks fit the person", () => {
    const asks = () => within(screen.getByRole("group", { name: "First asks" })).getAllByRole("button");
    it("are the plain ones for a folder Realm made", async () => {
      await mountShell();
      toSpace(); finishFromSpace();
      await screen.findByRole("group", { name: "First asks" }, { timeout: 4000 });
      expect(asks().map((b) => b.textContent)).toEqual(PLAIN_ASKS);
    });
    it("read the project first when a folder was chosen", async () => {
      await mountShell();
      toSpace();
      fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
      await waitFor(() => expect(screen.getByText("/tmp/picked-repo")).toBeInTheDocument());
      finishFromSpace();
      await screen.findByRole("group", { name: "First asks" }, { timeout: 4000 });
      expect(asks().map((b) => b.textContent)).toEqual([READ_PROJECT, PLAIN_ASKS[0], PLAIN_ASKS[1]]);
    });
    it("offers to pick up the newest session brought over, joining late without taking the keyboard", async () => {
      /* THE mutants: the ask taking focus as it lands, or a fourth ask pushing the prompter up. */
      const { store } = await mountShell();
      toSpace(); finishFromSpace();
      await screen.findByRole("group", { name: "First asks" }, { timeout: 4000 });
      const id = store.getState().onboardingSessionId!;
      const focused = document.activeElement;
      act(() => store.getState().applyImportProgress({ jobId: "j", phase: "importing", sources: [], imported: 1, projectsImported: 1, error: null,
        latest: { sessionId: "01JOLD", spaceId: "s-old", title: "Fix the login redirect\n\nand the tests", at: 5 } }));
      const row = asks();
      expect(row).toHaveLength(3);
      expect(row[0]).toHaveTextContent("Pick up where I left off");
      expect(row[0]).toHaveTextContent("Fix the login redirect");
      expect(row[0]!.textContent).not.toContain("and the tests");
      expect(document.activeElement).toBe(focused);
      fireEvent.click(row[0]!);
      expect(store.getState().drafts[id]).toContain("session 01JOLD");
      expect(row[0]).toHaveAttribute("aria-pressed", "true");
    });
  });

  it("focuses the name field and advances with Enter", async () => {
    const { store } = await mountFresh();
    toSpace();
    const name = spaceName();
    expect(document.activeElement).toBe(name);
    fireEvent.change(name, { target: { value: "Versed" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(setupStep()).toHaveTextContent("Make it yours");
    next();
    await waitFor(() => expect(store.getState().spaces.map((s) => s.name)).toEqual(["Versed"]));
    expect(store.getState().activeSpaceId).toBe(store.getState().spaces[0]!.id);
  });

  describe("Enter", () => {
    /* THE mutants: Enter heard only in the name field, or Enter on a button pressing it AND continuing. */
    it("continues from the heading, from a radio and from the page itself", async () => {
      await mountFresh();
      fireEvent.keyDown(screen.getByRole("heading", { name: "Welcome to Realm" }), { key: "Enter" });
      expect(setupStep()).toHaveTextContent("Agent");
      fireEvent.keyDown(await screen.findByRole("radio", { name: /Claude/ }), { key: "Enter" });
      expect(setupStep()).toHaveTextContent("Space");
      (document.activeElement as HTMLElement).blur();
      fireEvent.keyDown(document.body, { key: "Enter" });
      expect(setupStep()).toHaveTextContent("Make it yours");
    });

    it("on a button presses only that button", async () => {
      await mountFresh();
      toSpace();
      fireEvent.keyDown(screen.getByRole("button", { name: "Choose…" }), { key: "Enter" });
      expect(setupStep()).toHaveTextContent("Space");
    });

    it("waits while a word is still being composed", async () => {
      await mountFresh();
      toSpace();
      fireEvent.keyDown(spaceName(), { key: "Enter", isComposing: true });
      expect(setupStep()).toHaveTextContent("Space");
    });

    it("is shown on the button it presses", async () => {
      await mountFresh();
      const primary = screen.getByRole("button", { name: "Continue" });
      expect(primary).toHaveAttribute("type", "submit");
      expect(primary.querySelector("kbd")).toHaveTextContent("↵");
    });
  });

  it("Back walks the path the way it came, and Welcome has none", async () => {
    await mountFresh();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    getStarted();
    next();
    expect(setupStep()).toHaveTextContent("Space");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(setupStep()).toHaveTextContent("Agent");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(setupStep()).toHaveTextContent("Welcome");
    expect(screen.getByRole("form", { name: "Welcome to Realm" })).toHaveAttribute("data-step", "welcome");
  });

  it("draws a dot for each step it will show, quiet to a screen reader", async () => {
    const { container } = await mountFresh();
    const dots = container.querySelector(".ob-dots")!;
    expect(dots).toHaveAttribute("aria-hidden", "true");
    expect(dots.querySelectorAll("i")).toHaveLength(4);
    expect(dots.querySelectorAll("i[data-at]")).toHaveLength(1);
    getStarted();
    expect([...container.querySelectorAll(".ob-dots i")].map((d) => d.hasAttribute("data-done"))).toEqual([true, false, false, false]);
  });

  it("needs nothing typed: Continue is live from the first frame and the space takes the default name", async () => {
    /* The old sheet disabled its button until a name was typed. The mutant: gate Continue on the
       field again, or submit an empty string, which the server refuses. */
    const { store } = await mountFresh();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    toSpace();
    finishFromSpace();
    await waitFor(() => expect(store.getState().spaces.map((s) => s.name)).toEqual(["Home"]));
  });

  it("creating the first space also commits the chosen default agent", async () => {
    const { api, store } = await mountFresh();
    toSpace();
    fireEvent.change(spaceName(), { target: { value: "Versed" } });
    finishFromSpace();
    await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
    expect(api.data.settings[SETTING_LAST_AGENT]).toBe("claude");
    expect(store.getState().spaces[0]!.profileId).toBe(store.getState().profiles[0]!.id);
  });

  it("Continue walks Welcome, Agent, Space and Make it yours, and lands in the space", async () => {
    /* THE mutants: the short path still stopping on Your work with nothing found, or on iPhone. */
    const { store } = await mountFresh();
    expect(listed()).toEqual(["Welcome", "Agent", "Space", "Make it yours", "First session"]);
    getStarted();
    expect(setupStep()).toHaveTextContent("Agent");
    next();
    expect(setupStep()).toHaveTextContent("Space");
    next();
    expect(setupStep()).toHaveTextContent("Make it yours");
    next();
    await waitFor(() => expect(store.getState().onboardingPending).toBe(false));
  });

  it("Choose each step walks every step, Your work included, and leaves the iPhone to Home's card", async () => {
    const { store } = await mountFresh();
    expect(setupStep()).toHaveTextContent("Welcome");
    chooseEachStep();
    expect(listed()).toEqual(["Welcome", "Your work", "Agent", "Space", "Make it yours", "First session"]);
    for (const step of ["Your work", "Agent", "Space", "Make it yours"]) {
      expect(setupStep()).toHaveTextContent(step);
      next();
    }
    await waitFor(() => expect(store.getState().onboardingPending).toBe(false));
  });

  describe("Bring your work with you", () => {
    /* A test that ends with the import still under way must not hand it to the next. */
    afterEach(() => { daemon(); });
    it("is on the way when past sessions are found, and Continue brings them over in the background", async () => {
      const d = daemon();
      const { store } = await mountFresh({ importScan: claudeHistory });
      expect(listed()).toEqual(["Welcome", "Your work", "Agent", "Space", "Make it yours", "First session"]);
      getStarted();
      expect(setupStep()).toHaveTextContent("Your work");
      expect(screen.getByText("Realm found past sessions on this Mac. Bring them over, or start fresh.")).toBeInTheDocument();
      // Only a source with sessions in it is listed: Codex is not on this Mac.
      expect(within(found()).getAllByRole("checkbox").map((r) => r.closest("label")!.textContent))
        .toEqual([expect.stringContaining("Claude Code")]);
      next();
      expect(setupStep()).toHaveTextContent("Agent");
      await waitFor(() => expect(d.started).toEqual([{ profileId: "p1", sources: ["claude"] }]));
      // Setup goes on while the sessions come over; finishing is still setup's own to do.
      expect(store.getState().onboardingPending).toBe(true);
    });

    it("Start fresh passes it and brings nothing", async () => {
      daemon();
      await mountFresh({ importScan: claudeHistory });
      getStarted();
      fireEvent.click(screen.getByRole("button", { name: "Start fresh" }));
      expect(setupStep()).toHaveTextContent("Agent");
      // An import would start a few turns after the press, once the setting it writes first is saved.
      await act(() => new Promise((r) => setTimeout(r, 20)));
      expect(rpc.call).not.toHaveBeenCalledWith("import.sessions.start", expect.anything());
    });

    it("an import that fails says nothing technical and setup goes on", async () => {
      rpc.call.mockReset().mockRejectedValue(new Error("SQLITE_CANTOPEN: unable to open database file"));
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await mountFresh({ importScan: claudeHistory });
        getStarted();
        next();
        await scanned();
        expect(setupStep()).toHaveTextContent("Agent");
        expect(document.body.outerHTML).not.toContain("SQLITE_CANTOPEN");
        expect(importRow()).toHaveTextContent(IMPORT_FAILED);
      } finally { error.mockRestore(); daemon(); }
    });

    it("is skipped on Continue's path when nothing is found, and says so plainly on Choose each step's", async () => {
      await mountFresh();
      chooseEachStep();
      expect(setupStep()).toHaveTextContent("Your work");
      expect(screen.getByText("Realm found no past sessions from Claude Code, Codex or Cursor on this Mac.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Start fresh" })).toBeNull();
    });

    it("says it is still looking when Continue beats the look", async () => {
      const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady], importScan: claudeHistory });
      api.delays["importScan"] = 60;
      const store = createAppStore(api); await store.getState().boot();
      render(<StoreContext.Provider value={store}><Onboarding /></StoreContext.Provider>);
      getStarted();
      expect(setupStep()).toHaveTextContent("Your work");
      expect(screen.getByText("Looking for past sessions")).toBeInTheDocument();
      expect(await screen.findByRole("group", { name: "Past sessions to bring" })).toBeInTheDocument();
    });

    it("says what each source holds in plain words, every one ticked", async () => {
      daemon();
      await mountFresh({ importScan: threeSources });
      getStarted();
      expect(cards()).toEqual([
        ["Claude Code", "2,140 past sessions", true], ["Codex", "1 past session", true], ["Cursor", "12 past sessions", true],
      ]);
      // Nothing of the other apps' own data is shown: no titles, no paths.
      expect(found().textContent).not.toContain("/home/");
    });

    it("a click on a card unticks it, and Continue brings only the ticked sources", async () => {
      /* THE mutants: the ticks ignored (every source sent), or the list left out (all of them). */
      const d = daemon();
      await mountFresh({ importScan: threeSources });
      getStarted();
      fireEvent.click(screen.getByText("Codex").closest("label")!);
      expect(box("Codex")).not.toBeChecked();
      next();
      await waitFor(() => expect(d.started).toEqual([{ profileId: "p1", sources: ["claude", "cursor"] }]));
    });

    it("with none ticked, Continue is Start fresh", async () => {
      const d = daemon();
      await mountFresh({ importScan: claudeHistory });
      getStarted();
      fireEvent.click(box("Claude Code"));
      next();
      expect(setupStep()).toHaveTextContent("Agent");
      await scanned();
      expect(d.started).toEqual([]);
      expect(importRow()).toHaveTextContent("Your work");
    });

    it("keeps the ticks going back and forth", async () => {
      daemon();
      await mountFresh({ importScan: threeSources });
      getStarted();
      fireEvent.click(box("Cursor"));
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(setupStep()).toHaveTextContent("Welcome");
      next();
      expect(cards().map(([name, , ticked]) => [name, ticked])).toEqual([["Claude Code", true], ["Codex", true], ["Cursor", false]]);
    });

    it("the sidebar row counts what comes over, ticks when it is done, and the cards hold still", async () => {
      const d = daemon();
      await mountFresh({ importScan: threeSources });
      getStarted();
      fireEvent.click(box("Codex"));
      next();
      expect(setupStep()).toHaveTextContent("Agent");
      await waitFor(() => expect(importRow()).toHaveTextContent("Bringing over past sessions"));
      await d.emit(importJob("importing", { claude: { total: 214, done: 20 }, cursor: { total: 12 } }));
      expect(importRow()).toHaveTextContent("Bringing over 226 sessions");
      // It never takes the keyboard or the step.
      expect(setupStep()).toHaveTextContent("Agent");
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(cards()).toEqual([
        ["Claude Code", "Coming over in the background", true],
        ["Codex", "Left here. Settings ▸ Import can bring them later.", false],
        ["Cursor", "Coming over in the background", true],
      ]);
      expect(found()).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Start fresh" })).toBeNull();
      await d.emit(importJob("completed", { claude: { total: 214 }, cursor: { total: 12 } }));
      expect(importRow()).toHaveTextContent("226 sessions brought over");
    });

    it("says one session as one", async () => {
      const d = daemon();
      await mountFresh({ importScan: claudeHistory });
      getStarted();
      next();
      await d.emit(importJob("importing", { claude: { total: 1 } }));
      expect(importRow()).toHaveTextContent("Bringing over 1 session");
      await d.emit(importJob("completed", { claude: { total: 1 } }));
      expect(importRow()).toHaveTextContent("1 session brought over");
    });

    it("says plainly when some sessions did not come over, whether the job failed or finished with failures", async () => {
      const d = daemon();
      await mountFresh({ importScan: threeSources });
      getStarted();
      next();
      await d.emit(importJob("completed", { claude: { total: 214, failed: 3 } }));
      expect(importRow()).toHaveTextContent(IMPORT_FAILED);
      await d.emit({ ...importJob("failed", { claude: { total: 214, done: 9 } }), error: "Could not finish importing sessions" });
      expect(importRow()).toHaveTextContent(IMPORT_FAILED);
      expect(document.body.textContent).not.toContain("Could not finish importing sessions");
    });

    it("answered with the job it already knew, counts that one instead of waiting for another", async () => {
      const d = daemon({ ...importJob("failed", { claude: { total: 214, done: 9 } }), error: null });
      await mountFresh({ importScan: threeSources });
      await waitFor(() => expect(importRow()).toHaveTextContent(IMPORT_FAILED));
      getStarted();
      next();
      await waitFor(() => expect(d.started).toHaveLength(1));
      await d.emit(importJob("importing", { claude: { total: 214, done: 20 } }));
      expect(importRow()).toHaveTextContent("Bringing over 214 sessions");
    });

    it("keeps the row of a failed import when the look after it finds nothing left", async () => {
      const d = daemon();
      const { api } = await mountFresh({ importScan: claudeHistory });
      getStarted();
      next();
      await waitFor(() => expect(d.started).toHaveLength(1));
      vi.spyOn(api, "importScan").mockResolvedValue({ sessions: [], memories: [], skills: [], sources: [] });
      await d.emit(importJob("completed", { claude: { total: 214, failed: 3 } }));
      await scanned();
      expect(importRow()).toHaveTextContent(IMPORT_FAILED);
    });

    it("after a reload shows the import where the daemon has it", async () => {
      daemon(importJob("importing", { claude: { total: 214, done: 100 } }));
      await mountFresh({ importScan: threeSources });
      await waitFor(() => expect(importRow()).toHaveTextContent("Bringing over 214 sessions"));
      getStarted();
      expect(found()).toBeDisabled();
    });

    it("when the daemon went away mid-import, says so and lets Continue start again", async () => {
      const d = daemon(importJob("importing", { claude: { total: 214, done: 100 } }));
      const { store } = await mountFresh({ importScan: threeSources });
      await waitFor(() => expect(importRow()).toHaveTextContent("Bringing over 214 sessions"));
      d.reboot(null);
      act(() => store.getState().applyConnectionState("reconnecting"));
      act(() => store.getState().applyConnectionState("connected"));
      await waitFor(() => expect(importRow()).toHaveTextContent(IMPORT_FAILED));
      getStarted();
      expect(found()).not.toBeDisabled();
      next();
      await waitFor(() => expect(d.started).toHaveLength(1));
    });

    it("follows the import beside the first session while the steps' sidebar is up", async () => {
      daemon(importJob("importing", { claude: { total: 214, done: 3 } }));
      const store = createAppStore(fakeApi({ spaces: [], items: {} })); await store.getState().boot();
      store.setState({ onboardingSteps: ["welcome", "import", "agent", "space", "appearance", "ready"] });
      render(<StoreContext.Provider value={store}><OnboardingSidebar space={{ name: "Home", icon: "package", color: DEFAULT_SPACE_COLOR }} guided /></StoreContext.Provider>);
      await waitFor(() => expect(importRow()).toHaveTextContent("Bringing over 214 sessions"));
    });

    it("stays on screen when the look ends with nothing found", async () => {
      const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady] });
      api.delays["importScan"] = 60;
      const store = createAppStore(api); await store.getState().boot();
      render(<StoreContext.Provider value={store}><Onboarding /></StoreContext.Provider>);
      getStarted();
      expect(await screen.findByText("Realm found no past sessions from Claude Code, Codex or Cursor on this Mac.")).toBeInTheDocument();
      expect(setupStep()).toHaveTextContent("Your work");
      next();
      expect(setupStep()).toHaveTextContent("Agent");
    });
  });

  describe("Make it yours", () => {
    const toLooks = async (data: FakeData = {}) => {
      const r = await mountFresh(data);
      getStarted(); next(); next();
      expect(setupStep()).toHaveTextContent("Make it yours");
      return r;
    };

    it("starts on Match the Mac and the background already chosen", async () => {
      const { store } = await toLooks();
      expect(screen.getByRole("radio", { name: "Match the Mac" })).toBeChecked();
      expect(store.getState().background).toBe("wave");
      expect(screen.getByRole("radio", { name: "Wave" })).toBeChecked();
    });

    it("writes the theme and the background the moment they are picked, so the window repaints behind the panel", async () => {
      /* THE mutants: the pick held until Continue (no live repaint), or written to the wrong setting. */
      const { api, store } = await toLooks();
      fireEvent.click(screen.getByRole("radio", { name: "Light" }));
      await waitFor(() => expect(store.getState().themePref).toBe("light"));
      expect(api.calls).toContain("setSetting:ui.theme=light");
      fireEvent.click(screen.getByRole("radio", { name: "Aurora" }));
      await waitFor(() => expect(store.getState().background).toBe("aurora"));
      expect(api.calls).toContain("setSetting:ui.background=aurora");
      expect(setupStep()).toHaveTextContent("Make it yours");
    });

    it("keeps a saved background in its row even when it is not one of the five", async () => {
      await toLooks({ settings: { "ui.background": "van-gogh" } });
      const row = within(screen.getByRole("group", { name: "Background" })).getAllByRole("radio");
      expect(row.map((r) => r.getAttribute("aria-label"))).toEqual(["Wave", "Sky and Cliffs", "Cypresses", "Stacks of Wheat", "Aurora", "Synth Coast"]);
      expect(screen.getByRole("radio", { name: "Cypresses" })).toBeChecked();
      fireEvent.click(screen.getByRole("radio", { name: "Aurora" }));
      await waitFor(() => expect(screen.getByRole("radio", { name: "Aurora" })).toBeChecked());
      expect(screen.getByRole("radio", { name: "Cypresses" })).toBeInTheDocument();
    });

    it("says when a pick could not be saved, washed or not", async () => {
      const { api, store } = await toLooks();
      api.setSetting = async () => { throw new Error("disk full"); };
      Object.assign(document, { startViewTransition: (update: () => Promise<void>) => ({ ready: new Promise(() => {}), finished: update() }) });
      try {
        fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
        await waitFor(() => expect(store.getState().toasts.map((t) => t.text)).toContain("disk full"));
      } finally { Reflect.deleteProperty(document, "startViewTransition"); }
    });
  });

  describe("where a first run left off", () => {
    it("is saved as it goes and cleared when setup finishes", async () => {
      const { api, store } = await mountFresh();
      getStarted();
      expect(api.calls).toContain(`setSetting:ui.onboardingStep=${String({ step: "agent", every: false })}`);
      expect(store.getState().onboardingStep).toEqual({ step: "agent", every: false });
      next(); next(); next();
      await waitFor(() => expect(store.getState().onboardingPending).toBe(false));
      expect(store.getState().onboardingStep).toBeNull();
      expect(api.data.settings["ui.onboardingStep"] ?? null).toBeNull();
    });

    it("opens again on the step it was left at, on the same path", async () => {
      await mountFresh({ settings: { "ui.onboardingStep": { step: "space", every: true }, "ui.onboardingPending": true } });
      expect(setupStep()).toHaveTextContent("Space");
      expect(listed()).toContain("Your work");
      expect(listed()).not.toContain("iPhone");
    });

    it("never opens on a step that is not there", async () => {
      await mountFresh({ settings: { "ui.onboardingStep": { step: "permissions", every: false }, "ui.onboardingPending": true } });
      expect(setupStep()).toHaveTextContent("Welcome");
    });
  });

  it("says where each agent stands in plain words, never the error, path or command behind it", async () => {
    /* THE mutant: a probe's reason ("spawn codex ENOENT", "not logged in") printed on a card. */
    await mountFresh();
    getStarted();
    const fieldset = await screen.findByRole("group", { name: "Default agent" });
    await waitFor(() => expect(within(card("Claude")).getByText("Ready")).toBeInTheDocument());
    expect(within(card("Codex")).getByText(/^(Realm will add it for you|Realm can’t add Codex on this \w+ yet\.)$/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /More agents/ }));
    expect(fieldset.textContent).not.toMatch(/ENOENT|spawn|npm|logged in|Error|\/|\bcodex\b/);
  });

  it("carries the space's icon and colour, which the first screen used to decide silently", async () => {
    // `completeOnboarding` wrote a folder glyph and the first palette colour straight into
    // `createSpace`. The identity was always being chosen; it just was not being shown or asked.
    const { store } = await mountFresh();
    toSpace();
    fireEvent.click(screen.getByRole("radio", { name: "Terracotta" }));
    fireEvent.change(spaceName(), { target: { value: "Versed" } });
    finishFromSpace();
    await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
    expect(store.getState().spaces[0]!.color).toBe("#c75f43");
  });

  it("defaults the identity rather than leaving it blank, so Continue works untouched", async () => {
    const { store } = await mountFresh();
    toSpace();
    finishFromSpace();
    await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
    expect(store.getState().spaces[0]!.color).toBe(DEFAULT_SPACE_COLOR);
    expect(store.getState().spaces[0]!.icon).toBe("package");
  });

  it("Continue's path asks for the name first, then the folder, with the icon and colour one fold down", async () => {
    /* THE mutants: the pickers up front again on the short path, or a fold whose choice is lost. */
    const { store, container } = await mountFresh();
    getStarted();
    next();
    expect(setupStep()).toHaveTextContent("Space");
    const labels = [...container.querySelectorAll(".space-fields .field-label")].map((l) => l.textContent);
    expect(labels).toEqual(["Name", "Project folder, if you have one"]);
    expect(screen.queryByRole("group", { name: "Space color" })).toBeNull();
    expect(within(container.querySelector(".identity") as HTMLElement).queryByRole("button")).toBeNull();
    const fold = screen.getByRole("button", { name: "Icon and colour" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(within(container.querySelector(".identity") as HTMLElement).getByRole("button")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Terracotta" }));
    next();
    next();
    await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
    expect(store.getState().spaces[0]).toMatchObject({ name: "Home", color: "#c75f43", icon: "package" });
  });

  it("Choose each step shows the icon and colour up front, with no fold", async () => {
    await mountFresh();
    toSpace();
    expect(screen.getByRole("group", { name: "Space color" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Icon and colour" })).toBeNull();
  });

  it("marks exactly one colour as chosen", async () => {
    // A radiogroup where nothing is checked, or two things are, is a control that cannot say what it
    // will do — and this one has a default, so "nothing checked" would be a lie about the outcome.
    await mountFresh();
    toSpace();
    const checked = within(screen.getByRole("group", { name: "Space color" })).getAllByRole("radio", { checked: true });
    expect(checked).toHaveLength(1);
    expect(checked[0]).toHaveAccessibleName("Blue");
  });

  it("finishing onboarding lands in a session, not the empty-state placeholder", async () => {
    const { api, store } = await mountFresh();
    toSpace();
    finishFromSpace();
    await waitFor(() => expect(api.calls.filter((c) => c.startsWith("createSession"))).toHaveLength(1));
    // ...and it is open, so the first thing after onboarding is a prompter.
    await waitFor(() => expect(store.getState().onboardingPending).toBe(false));
    expect(allItems(store.getState().layout!)).toHaveLength(1);
    const id = store.getState().onboardingSessionId!;
    expect(store.getState().sessions[id]?.permissionMode).toBe("default");
    expect(store.getState().drafts[id]).toBe("Help me plan the first task for this project.");
    expect(api.calls.some((call) => call.startsWith("sendMessage:"))).toBe(false);
  });

  it("leaves a new home on the wave, writing no background, and keeps a saved one as it was", async () => {
    // THE MUTANT: setup writing Off (or any look) for whoever never chose.
    const fresh = await mountFresh();
    toSpace();
    finishFromSpace();
    await waitFor(() => expect(fresh.store.getState().onboardingPending).toBe(false));
    expect(fresh.store.getState().background).toBe("wave");
    expect(fresh.api.calls.filter((c) => c.startsWith("setSetting:ui.background="))).toEqual([]);
    cleanup();
    // An Off already saved cannot be told from the one older setups wrote, so it stays Off.
    const off = await mountFresh({ settings: { "ui.background": "off" } });
    toSpace();
    finishFromSpace();
    await waitFor(() => expect(off.store.getState().onboardingPending).toBe(false));
    expect(off.store.getState().background).toBe("off");
    expect(off.api.calls.filter((c) => c.startsWith("setSetting:ui.background="))).toEqual([]);
  });

  it("the session onboarding opens uses the agent just chosen", async () => {
    const { api } = await mountFresh();
    setUpMyself();
    await waitFor(() => expect(within(card("Claude")).getByText("Ready")).toBeInTheDocument());
    fireEvent.click(radio("Codex"));
    next();
    finishFromSpace();
    await waitFor(() => expect(api.calls).toContain("createSession:codex"));
  });

  describe("the folder", () => {
    it("chosen through the dialog becomes the space's first project, names the space, and the session opens in it", async () => {
      /* The step the old sheet never had: a session used to open in the empty folder Realm
         allocates, and the first act of every first run was hunting for "+ Add folder". */
      const { api, store } = await mountFresh();
      toSpace();
      fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
      await waitFor(() => expect(screen.getByText("/tmp/picked-repo")).toBeInTheDocument());
      expect(spaceName()).toHaveAttribute("placeholder", "picked-repo");
      finishFromSpace();
      await waitFor(() => expect(store.getState().spaces.map((s) => s.name)).toEqual(["picked-repo"]));
      const sid = store.getState().spaces[0]!.id;
      expect(api.data.projects[sid]?.map((p) => p.rootPath)).toEqual(["/tmp/picked-repo"]);
      const created = api.calls.find((c) => c.startsWith("createSession"));
      expect(created).toBeDefined();
      expect(store.getState().sessions[Object.keys(store.getState().sessions)[0]!]?.projectId).toBe(api.data.projects[sid]![0]!.id);
    });

    it("dropped from the Finder is taken as the folder, and can be removed again", async () => {
      const { api, store } = await mountFresh();
      toSpace();
      const zone = screen.getByRole("button", { name: "Choose…" }).parentElement!;
      const dir = Object.assign(new File([], "realm", { type: "" }), { path: "/Users/me/code/realm" });
      fireEvent.drop(zone, { dataTransfer: { types: ["Files"], files: [dir], dropEffect: "none" } });
      expect(screen.getByText("~/code/realm")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Remove folder" }));
      expect(screen.queryByText("~/code/realm")).toBeNull();
      finishFromSpace();
      await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
      expect(api.data.projects[store.getState().spaces[0]!.id] ?? []).toEqual([]);
    });

    it("without one, says where the first space will work — under the name it will have, in the profile it goes into", async () => {
      /* The same field the New space sheet uses, fed first run's own answers. THE mutants: the typed
         name instead of the name the space will actually get (blank means "Home"), or a profile other
         than the one `completeOnboarding` makes it in. */
      const { api } = await mountFresh();
      toSpace();
      expect(await screen.findByTitle("/home/work/home")).toBeInTheDocument();
      fireEvent.change(spaceName(), { target: { value: "Versed" } });
      expect(await screen.findByTitle("/home/work/versed")).toBeInTheDocument();
      expect(api.calls).toContain("spaceFolderFor:p1:Versed");
    });

    it("a typed name beats the folder's", async () => {
      const { store } = await mountFresh();
      toSpace();
      fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
      await waitFor(() => expect(screen.getByText("/tmp/picked-repo")).toBeInTheDocument());
      fireEvent.change(spaceName(), { target: { value: "Versed" } });
      finishFromSpace();
      await waitFor(() => expect(store.getState().spaces.map((s) => s.name)).toEqual(["Versed"]));
    });
  });

  it("with no profile at all it makes one rather than dead-ending", async () => {
    const { store } = await mountFresh({ profiles: [] });
    toSpace();
    fireEvent.change(spaceName(), { target: { value: "Versed" } });
    finishFromSpace();
    await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
    expect(store.getState().profiles.map((p) => p.name)).toEqual(["Personal"]);
  });
});

describe("when Main shows onboarding", () => {
  const mountMain = async (data: FakeData) => {
    const api = fakeApi(data);
    const store = createAppStore(api); await store.getState().boot();
    render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
    return store;
  };

  it("replaces the bare 'Create a space' placeholder on an empty home", async () => {
    await mountMain({ spaces: [], items: {} });
    expect(screen.getByText("Welcome to Realm")).toBeInTheDocument();
    expect(screen.queryByText(/Create a space with the \+/)).toBeNull();
  });

  it("never appears once a space exists", async () => {
    await mountMain({ items: { s1: [item("i1", "s1", { title: "Terminal" })] } });
    expect(screen.queryByText("Welcome to Realm")).toBeNull();
  });

  it("does not come back after the first space is created", async () => {
    const store = await mountMain({ spaces: [], items: {}, agentProbe: [claudeReady] });
    toSpace();
    fireEvent.change(spaceName(), { target: { value: "Versed" } });
    finishFromSpace();
    expect(await screen.findByRole("group", { name: "First asks" }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Your space is ready" })).toBeNull();
    expect(store.getState().spaces).toHaveLength(1);
  });

  it("resumes setup even when a previous import already created a space", async () => {
    const store = await mountMain({
      spaces: [space("s1", "p1", "Imported project")],
      settings: { "ui.onboardingPending": true },
    });
    expect(screen.getByRole("heading", { name: "Welcome to Realm" })).toBeInTheDocument();
    expect(store.getState().spaces).toHaveLength(1);
  });

  it("holds off until boot finishes, so a populated home never flashes it", async () => {
    const api = fakeApi({ spaces: [space("s1", "p1", "Versed")], items: {} });
    api.delays["listSpaces"] = 20;
    const store = createAppStore(api);
    const booting = store.getState().boot();
    render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
    // Mid-boot the store legitimately has zero spaces; `booted` is what keeps the sheet away.
    expect(screen.queryByText("Welcome to Realm")).toBeNull();
    await booting;
    await waitFor(() => expect(screen.queryByText("Welcome to Realm")).toBeNull());
  });
});
