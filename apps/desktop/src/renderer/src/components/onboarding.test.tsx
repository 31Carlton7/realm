import { describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { AGENT_META, SELECTABLE_AGENT_KINDS, allItems, platformCapabilities, sessionEvent, type SessionImportProgress } from "@realm/contracts";
import { AppShell, Main } from "../App";
import { DEFAULT_SPACE_COLOR, Onboarding } from "./Onboarding";
import { PageNavProvider } from "./page-nav";
import { StoreContext, SETTING_LAST_AGENT, createAppStore } from "../state/store";
import { fakeApi, item, space, type FakeData } from "../state/store.test-fakes";

const claudeReady = { kind: "claude" as const, available: true, version: "2.0.1", loggedIn: true, reason: null };
const codexMissing = { kind: "codex" as const, available: false, version: null, loggedIn: null, reason: "spawn codex ENOENT" };
const cursorSignedOut = { kind: "acp:cursor" as const, available: true, version: "1.0", loggedIn: false, reason: "not logged in" };

/** A store on an empty home: no spaces, no items — exactly what a first launch looks like. */
async function mountFresh(overrides: FakeData = {}) {
  const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady, codexMissing, cursorSignedOut], ...overrides });
  const store = createAppStore(api); await store.getState().boot();
  const r = render(<StoreContext.Provider value={store}><Onboarding /></StoreContext.Provider>);
  return { api, store, ...r };
}

const rpc = vi.hoisted(() => ({ call: vi.fn(), on: vi.fn(() => () => {}) }));
vi.mock("../rpc/client", async (original) => ({
  ...await original<typeof import("../rpc/client")>(),
  rpc: () => rpc,
}));

/* Every step, as first run always ran: the path most of these tests walk. Get started is the shorter one. */
const setUpMyself = () => fireEvent.click(screen.getByRole("button", { name: "Set up myself" }));
const getStarted = () => fireEvent.click(screen.getByRole("button", { name: "Get started" }));
const next = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));
const toSpace = () => { setUpMyself(); next(); };
const toExtras = () => { toSpace(); next(); next(); };
const finishFromSpace = () => { next(); next(); next(); };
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

describe("first-run onboarding", () => {
  const radio = (label: string) => screen.getByRole("radio", { name: new RegExp(label) });
  const card = (name: string) => screen.getByRole("radio", { name: new RegExp(`^${name}`) }).closest(".agent-card") as HTMLElement;
  const codexInstall = { kind: "codex" as const, installed: false, version: null, binPath: null, provenance: "unknown" as const,
    latest: null, updateAvailable: false, action: "install" as const, command: "npm install -g @openai/codex", refusal: null };
  const codexSignedOut = { kind: "codex" as const, available: true, version: "codex-cli 0.154.0", loggedIn: false, reason: "not logged in" };

  it("leads with Claude and Codex as cards, each saying what it needs, and folds the other agents behind one line", async () => {
    /* A first run is a decision, not an inventory. THE mutants: thirteen equal rows again, or a card
       that says a state without offering the thing that state needs. */
    await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    await waitFor(() => expect(within(card("Claude")).getByText("Signed in")).toBeInTheDocument());
    expect(within(card("Codex")).getByRole("button", { name: "Install Codex" })).toBeInTheDocument();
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
    const codex = await waitFor(() => { const c = card("Codex"); within(c).getByText("Installed, not signed in"); return c; });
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
    const codex = await waitFor(() => { const c = card("Codex"); within(c).getByText("Installed, not signed in"); return c; });
    expect(within(codex).getByText("Installed, not signed in").closest(".row-copy")).not.toBeNull();
    expect(codex.querySelector(".ob-status")).toBeNull();
    expect(within(codex).getByRole("button", { name: /sign in/i })).toHaveTextContent("Connect");
  });

  it("offers a missing agent's install without saying the command it runs", async () => {
    await mountFresh({ cliStatus: [codexInstall] });
    getStarted();
    expect(await within(card("Codex")).findByRole("button", { name: "Install Codex" })).toBeInTheDocument();
    expect(card("Codex").outerHTML).not.toContain("npm install");
  });

  it("opens on Realm's three-plane mark, decorative beside the welcome", async () => {
    const { container } = await mountFresh();
    const mark = container.querySelector(".onboarding-hero img.onboarding-mark")!;
    expect(mark.getAttribute("src")).toMatch(/realm-mark\.svg$/);
    expect(mark).toHaveAttribute("alt", "");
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
      expect(await within(card("Codex")).findByText(`Codex isn't on this ${machine} yet.`)).toBeInTheDocument();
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
    await waitFor(() => expect(within(card("Claude")).getByText("Signed in")).toBeInTheDocument());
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

  it("Sign in with ChatGPT runs Codex's own sign-in with no space, and the card follows it to Signed in", async () => {
    /* THE mutants: a sign-in that needs a space first (there is none on a first run), or a card that
       forgets the sign-in once the page is up. */
    const { api, store } = await mountFresh({ agentProbe: [claudeReady, codexSignedOut] });
    setUpMyself();
    const signIn = await within(card("Codex")).findByRole("button", { name: "Sign in with ChatGPT" });
    fireEvent.click(signIn);
    await waitFor(() => expect(api.calls).toContain("agentSignInStart:codex"));
    expect(api.calls.some((c) => c.startsWith("startSignIn:"))).toBe(false);
    // Signing in to Codex means Codex.
    expect(await screen.findByRole("heading", { name: "Connect Codex" })).toBeInTheDocument();
    expect(screen.getByText("Waiting for browser")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open the page again" })).toBeInTheDocument();
    // The CLI asks for the page's code: a field for it, and Enter sends it rather than starting.
    act(() => store.getState().applyAgentSignIn({ id: "si-codex", kind: "codex", state: "code", url: null, detail: null }));
    const code = screen.getByRole("textbox", { name: "Code from Codex's sign-in page" });
    fireEvent.change(code, { target: { value: "ABCD-1234" } });
    fireEvent.keyDown(code, { key: "Enter" });
    await waitFor(() => expect(api.calls).toContain("agentSignInCode:si-codex:9"));
    expect(api.calls.some((c) => c.startsWith("createSpace"))).toBe(false);
    // Signed in: the card says so, and Codex is probed again at once — Codex alone.
    api.data.agentProbe = [claudeReady, { ...codexSignedOut, loggedIn: true }];
    api.data.accounts = api.data.accounts.map((a) => a.kind === "codex" ? { ...a, signedIn: true, email: "sam@example.com", plan: "plus" } : a);
    const asked = api.calls.filter((c) => c === "probeAgent:codex").length;
    act(() => store.getState().applyAgentSignIn({ id: "si-codex", kind: "codex", state: "done", url: null, detail: null }));
    expect(within(card("Codex")).getByText("Signed in")).toBeInTheDocument();
    await waitFor(() => expect(store.getState().agentProbe.find((r) => r.kind === "codex")?.loggedIn).toBe(true));
    // …and its account is asked who signed in, and the card names them, the plan one fold down.
    await waitFor(() => expect(within(card("Codex")).getByText("Signed in as sam@example.com")).toBeInTheDocument());
    expect(api.calls).toContain("listAccounts:true");
    expect(api.calls.filter((c) => c === "probeAgent:codex").length).toBe(asked + 1);
  });

  it("a sign-in that did not finish says so and offers it again; Cancel stops one in flight", async () => {
    const { api, store } = await mountFresh({ agentProbe: [claudeReady, codexSignedOut] });
    setUpMyself();
    fireEvent.click(await within(card("Codex")).findByRole("button", { name: "Sign in with ChatGPT" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(api.calls).toContain("agentSignInCancel:si-codex"));
    act(() => store.getState().applyAgentSignIn({ id: "si-codex", kind: "codex", state: "failed", url: null, detail: "Error: network" }));
    expect(within(card("Codex")).getByText(/didn't finish/)).toBeInTheDocument();
    expect(within(card("Codex")).getByRole("button", { name: "Sign in with ChatGPT" })).toBeInTheDocument();
    // What the CLI said stays off the screen, tooltips included.
    expect(document.body.outerHTML).not.toContain("Error: network");
  });

  it("a sign-in or install that cannot start says the card's plain sentence, not the error in a popup", async () => {
    const { api, store } = await mountFresh({ agentProbe: [claudeReady, codexSignedOut] });
    setUpMyself();
    api.agentSignInStart = async () => { throw new Error("spawn codex ENOENT"); };
    fireEvent.click(await within(card("Codex")).findByRole("button", { name: "Sign in with ChatGPT" }));
    expect(await within(card("Codex")).findByText("The sign-in didn't finish. Try again.")).toBeInTheDocument();
    expect(store.getState().toasts).toHaveLength(0);
    expect(document.body.outerHTML).not.toContain("ENOENT");
  });

  it("an install that cannot start says so in plain words, with no popup", async () => {
    const { api, store } = await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    api.runCli = async () => { throw new Error("spawn npm ENOENT"); };
    fireEvent.click(await within(card("Codex")).findByRole("button", { name: "Install Codex" }));
    expect(await within(card("Codex")).findByText("The install didn't finish. Try again.")).toBeInTheDocument();
    expect(store.getState().toasts).toHaveLength(0);
    expect(document.body.outerHTML).not.toContain("ENOENT");
  });

  it("Install runs the install the server offers, and the card shows it running", async () => {
    const { api, store } = await mountFresh({ cliStatus: [codexInstall] });
    setUpMyself();
    fireEvent.click(await within(card("Codex")).findByRole("button", { name: "Install Codex" }));
    await waitFor(() => expect(store.getState().cliJobs.codex?.state).toBe("running"));
    expect(api.calls.some((c) => c.startsWith("runCli:codex:install") || c === "runCli:codex:install")).toBe(true);
    expect(within(card("Codex")).getByText("Installing Codex…")).toBeInTheDocument();
    expect(radio("Codex")).toBeChecked();
    // What npm prints never reaches the screen: the progress stays one quiet line.
    const id = store.getState().cliJobs.codex!.id;
    act(() => store.getState().applyCliOutput({ id, kind: "codex", chunk: "added 1 package in 3s\n" }));
    expect(card("Codex").outerHTML).not.toContain("added 1 package");
    expect(card("Codex").outerHTML).not.toContain("npm install");
    // A failed install says the plain sentence and the way to try again, and nothing npm said.
    act(() => store.getState().applyCliDone({ id, kind: "codex", ok: false, code: 1, error: "npm exited with 1" }));
    expect(within(card("Codex")).getByText("The install didn't finish. Try again.")).toBeInTheDocument();
    expect(within(card("Codex")).getByRole("button", { name: "Install Codex" })).toBeInTheDocument();
    expect(document.body.outerHTML).not.toContain("npm exited");
  });

  it("where the install cannot run here, says why — and points at what provides npm", async () => {
    // THE mutant: an Install button that can only fail with `spawn npm ENOENT`.
    await mountFresh({ cliStatus: [{ ...codexInstall, action: "none", command: null,
      refusal: "Codex installs with npm, which comes with Node.js — and Node.js isn't on this Mac yet." }] });
    setUpMyself();
    expect(await within(card("Codex")).findByText(/Node.js isn't on this Mac yet/)).toBeInTheDocument();
    expect(within(card("Codex")).queryByRole("button", { name: "Install Codex" })).toBeNull();
    expect(within(card("Codex")).getByRole("button", { name: "Get Node.js" })).toBeInTheDocument();
  });

  it("defaults to the first agent that actually works, and persists an explicit pick to ui.lastAgentKind", async () => {
    const { api, store } = await mountFresh();
    setUpMyself();
    await waitFor(() => expect(within(card("Claude")).getByText("Signed in")).toBeInTheDocument());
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

  it("fills in the setup sidebar and keeps Ready until the first prompt reaches the transcript", async () => {
    const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady] });
    const store = createAppStore(api); await store.getState().boot();
    const { container } = render(<StoreContext.Provider value={store}><AppShell /></StoreContext.Provider>);
    const art = container.querySelector(".onboarding-art img");
    expect(art).toHaveAttribute("src", expect.stringContaining("welcome"));
    const setup = within(screen.getByRole("complementary", { name: "Setup" }));
    expect(setup.queryByText("No sessions yet")).not.toBeInTheDocument();
    toSpace();
    expect(setup.getByText("Default agent")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Space name" }), { target: { value: "Northstar" } });
    next();
    expect(setup.getByText("Northstar")).toBeInTheDocument();
    expect(setup.getByText("No sessions yet")).toBeInTheDocument();
    expect(setup.getByText("Realm folder")).toBeInTheDocument();
    next();
    next();
    await waitFor(() => expect(setupStep()).toHaveTextContent("Ready"));
    // Set up myself's Ready keeps every step it walked; Get started's lists only its four (below).
    expect(within(screen.getByRole("list", { name: "Setup progress" })).getAllByRole("listitem").map((row) => row.textContent))
      .toEqual(["Welcome", "Agent", "Space", "Appearance", "Extras", "Ready"]);
    expect(container.querySelector(".onboarding-ready-art img")).toBe(art);
    expect(art).toHaveAttribute("src", expect.stringContaining("ready"));
    expect(container.querySelector(".onboarding-ready-shell .model-chip > svg.hi")).toHaveAttribute("width", "14");
    const id = store.getState().onboardingSessionId!;
    await waitFor(() => expect(store.getState().transcripts[id]).toBeDefined());
    await act(() => store.getState().sendMessage(id, "First task"));
    expect(setupStep()).toHaveTextContent("Ready");
    act(() => store.getState().applySessionEvent({
      sessionId: id, seq: 1, ephemeral: false, event: sessionEvent("user_message", { text: "First task", attachments: [] }),
    }));
    expect(screen.queryByRole("list", { name: "Setup progress" })).not.toBeInTheDocument();
  });

  it("Get started ends on Ready with three first asks that fill the prompter, and lists only the steps it walked", async () => {
    /* THE mutants: an ask that sends on the click (a first message the person never read), or Ready's
       sidebar ticking Appearance and Extras that Get started never showed. */
    const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady] });
    const store = createAppStore(api); await store.getState().boot();
    render(<StoreContext.Provider value={store}><AppShell /></StoreContext.Provider>);
    getStarted();
    next();
    next();
    const asks = await screen.findByRole("group", { name: "First asks" }, { timeout: 4000 });
    expect(within(screen.getByRole("list", { name: "Setup progress" })).getAllByRole("listitem").map((row) => row.textContent))
      .toEqual(["Welcome", "Agent", "Space", "Ready"]);
    expect(setupStep()).toHaveTextContent("Ready");
    const buttons = within(asks).getAllByRole("button");
    expect(buttons).toHaveLength(3);
    const id = store.getState().onboardingSessionId!;
    fireEvent.click(buttons[2]!);
    expect(store.getState().drafts[id]).toBe(buttons[2]!.textContent);
    expect(buttons[2]).toHaveAttribute("aria-pressed", "true");
    expect(api.calls.some((call) => call.startsWith("sendMessage:"))).toBe(false);
  });

  it("ticks only the setup steps already passed, and never Ready before it is reached", async () => {
    /* THE mutant: Ready drawn with a tick of its own, so it reads as done from the first step. */
    const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady] });
    const store = createAppStore(api); await store.getState().boot();
    render(<StoreContext.Provider value={store}><AppShell /></StoreContext.Provider>);
    getStarted();
    expect(setupStep()).toHaveTextContent("Agent");
    expect(tickedSteps()).toEqual(["Welcome"]);
    next();
    expect(setupStep()).toHaveTextContent("Space");
    expect(tickedSteps()).toEqual(["Welcome", "Agent"]);
  });

  it("Set up myself ticks only the steps already passed, Ready last", async () => {
    const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady] });
    const store = createAppStore(api); await store.getState().boot();
    render(<StoreContext.Provider value={store}><AppShell /></StoreContext.Provider>);
    setUpMyself();
    next();
    expect(tickedSteps()).toEqual(["Welcome", "Agent"]);
    next();
    expect(setupStep()).toHaveTextContent("Appearance");
    expect(tickedSteps()).toEqual(["Welcome", "Agent", "Space"]);
  });

  it("gives Settings its rail when it is opened from Ready, and Ready back when it is put away", async () => {
    const api = fakeApi({ spaces: [], items: {}, agentProbe: [claudeReady] });
    const store = createAppStore(api); await store.getState().boot();
    const { container } = render(<StoreContext.Provider value={store}><PageNavProvider><AppShell /></PageNavProvider></StoreContext.Provider>);
    toSpace();
    next(); next(); next();
    await waitFor(() => expect(setupStep()).toHaveTextContent("Ready"));
    act(() => store.getState().openSettingsPage("general"));
    // Settings is a lazy page: its first import can take longer than waitFor's default second on a cold, busy runner.
    await waitFor(() => expect(container.querySelector(".settings-rail")).toBeInTheDocument(), { timeout: 4000 });
    expect(await screen.findByRole("radio", { name: "Appearance" }, { timeout: 4000 })).toBeInTheDocument();
    act(() => store.getState().closePageOverlay());
    expect(setupStep()).toHaveTextContent("Ready");
  });

  it("focuses the name field and advances with Enter", async () => {
    const { store } = await mountFresh();
    toSpace();
    const name = screen.getByRole("textbox", { name: "Space name" });
    expect(document.activeElement).toBe(name);
    fireEvent.change(name, { target: { value: "Versed" } });
    fireEvent.submit(name.closest("form")!);
    expect(setupStep()).toHaveTextContent("Appearance");
    next();
    next();
    await waitFor(() => expect(store.getState().spaces.map((s) => s.name)).toEqual(["Versed"]));
    expect(store.getState().activeSpaceId).toBe(store.getState().spaces[0]!.id);
  });

  it("needs nothing typed: Start is live from the first frame and the space takes the default name", async () => {
    /* The old sheet disabled its button until a name was typed, so the shortest first run was
       "read twelve rows, invent a name, find the button under them". The mutant: gate Start on
       the field again, or submit an empty string, which the server refuses. */
    const { store } = await mountFresh();
    expect(screen.getByRole("button", { name: "Get started" })).toBeEnabled();
    toExtras();
    next();
    await waitFor(() => expect(store.getState().spaces.map((s) => s.name)).toEqual(["Home"]));
  });

  it("creating the first space also commits the chosen default agent", async () => {
    const { api, store } = await mountFresh();
    toSpace();
    fireEvent.change(screen.getByRole("textbox", { name: "Space name" }), { target: { value: "Versed" } });
    finishFromSpace();
    await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
    expect(api.data.settings[SETTING_LAST_AGENT]).toBe("claude");
    expect(store.getState().spaces[0]!.profileId).toBe(store.getState().profiles[0]!.id);
  });

  it("Get started walks Welcome, Agent, Space and Ready, and lands in the space", async () => {
    /* THE mutants: the short path still stopping on Appearance and Extras, or a sidebar that lists steps
       the path never visits. */
    const { store } = await mountFresh();
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Welcome", "Agent", "Space", "Ready"]);
    getStarted();
    expect(setupStep()).toHaveTextContent("Agent");
    next();
    expect(setupStep()).toHaveTextContent("Space");
    next();
    await waitFor(() => expect(store.getState().onboardingPending).toBe(false));
  });

  it("Set up myself runs Welcome, Agent, Space, Appearance, Extras and Ready without a permissions step", async () => {
    const { store } = await mountFresh();
    expect(setupStep()).toHaveTextContent("Welcome");
    setUpMyself();
    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Welcome", "Agent", "Space", "Appearance", "Extras", "Ready"]);
    for (const step of ["Agent", "Space", "Appearance", "Extras"]) {
      expect(setupStep()).toHaveTextContent(step);
      next();
    }
    await waitFor(() => expect(store.getState().onboardingPending).toBe(false));
  });

  it("shows the TestFlight invite, then scans and approves the phone in the same dialog", async () => {
    const { api, store } = await mountFresh();
    toExtras();
    fireEvent.click(screen.getByRole("button", { name: "Pair…" }));
    const install = screen.getByRole("dialog", { name: "Get Realm on your iPhone" });
    expect(within(install).getByRole("img", { name: /TestFlight invite/ })).toHaveClass("pair-code");
    expect(within(install).getByRole("link")).toHaveAttribute("href", "https://testflight.apple.com/join/YJEqF6ZM");
    expect(api.calls).not.toContain("startRemotePairing");
    fireEvent.click(within(install).getByRole("button", { name: "Realm is installed" }));
    const scan = await screen.findByRole("dialog", { name: "Scan the pairing code" });
    const code = within(scan).getByRole("img", { name: "Pairing code" });
    expect(code).toHaveClass("pair-code");
    expect(code).not.toHaveClass("pairing-code");
    expect(api.calls).toContain("startRemotePairing");

    const request = {
      requestId: "proof-phone", windowId: api.data.remote.pairing!.windowId,
      name: "My phone", model: "iPhone17,1",
    };
    api.data.remoteRequests[request.requestId] = request;
    act(() => store.getState().applyPairRequest(request));
    const approve = screen.getByRole("dialog", { name: "Pair My phone?" });
    expect(approve).toBe(scan);
    expect(within(approve).getByRole("img", { name: "Pairing code" })).toBe(code);
    expect(within(approve).getByText(/read every session/)).toBeInTheDocument();
    expect(api.calls).not.toContain("answerRemotePairing:proof-phone=true");
    fireEvent.click(within(approve).getByRole("button", { name: "Approve pairing" }));
    expect(await screen.findByRole("dialog", { name: "iPhone paired" })).toBe(scan);
    expect(api.calls).toContain("answerRemotePairing:proof-phone=true");
  });

  it("opens the session importer, shows progress and sends Cancel to the same job", async () => {
    const source = { source: "codex", available: true, total: 4, done: 1, imported: 1, unreadable: 0, skipped: 0, failed: 0 } as const;
    const progress: SessionImportProgress = { jobId: "job", phase: "importing", sources: [source], imported: 1, projectsImported: 1, error: null };
    rpc.call.mockImplementation(async (method: string) => method === "import.sessions.cancel" ? { ok: true } : progress);
    const { store } = await mountFresh();
    toExtras();
    fireEvent.click(screen.getByRole("button", { name: "Import…" }));
    expect(screen.getByRole("dialog", { name: "Finding past sessions" })).toBeInTheDocument();
    expect(await screen.findByRole("progressbar", { name: "Codex import" })).toHaveAttribute("value", "1");
    expect(rpc.call).toHaveBeenCalledWith("import.sessions.start", { profileId: "p1" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
    expect(rpc.call).toHaveBeenCalledWith("import.sessions.cancel", { jobId: "job" });
    expect(store.getState().onboardingPending).toBe(true);
  });

  it("says an import that failed in plain words, not the error it hit", async () => {
    rpc.call.mockImplementation(async () => { throw new Error("SQLITE_CANTOPEN: unable to open database file"); });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await mountFresh();
      toExtras();
      fireEvent.click(screen.getByRole("button", { name: "Import…" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Something stopped the import. Close this and try again.");
      expect(document.body.outerHTML).not.toContain("SQLITE_CANTOPEN");
    } finally { error.mockRestore(); }
  });

  it("carries the space's icon and colour, which the first screen used to decide silently", async () => {
    // `completeOnboarding` wrote a folder glyph and the first palette colour straight into
    // `createSpace`. The identity was always being chosen; it just was not being shown or asked.
    const { store } = await mountFresh();
    toSpace();
    fireEvent.click(screen.getByRole("radio", { name: "Terracotta" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Space name" }), { target: { value: "Versed" } });
    finishFromSpace();
    await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
    expect(store.getState().spaces[0]!.color).toBe("#c75f43");
  });

  it("defaults the identity rather than leaving it blank, so Start works untouched", async () => {
    const { store } = await mountFresh();
    toSpace();
    finishFromSpace();
    await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
    expect(store.getState().spaces[0]!.color).toBe(DEFAULT_SPACE_COLOR);
    expect(store.getState().spaces[0]!.icon).toBe("package");
  });

  it("Get started asks only for the folder and name, with the icon and colour one fold down", async () => {
    /* THE mutants: the pickers up front again on the short path, or a fold whose choice is lost. */
    const { store, container } = await mountFresh();
    getStarted();
    next();
    expect(setupStep()).toHaveTextContent("Space");
    expect(screen.queryByRole("group", { name: "Space color" })).toBeNull();
    expect(within(container.querySelector(".identity") as HTMLElement).queryByRole("button")).toBeNull();
    const fold = screen.getByRole("button", { name: "Icon and colour" });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(fold);
    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(within(container.querySelector(".identity") as HTMLElement).getByRole("button")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Terracotta" }));
    next();
    await waitFor(() => expect(store.getState().spaces).toHaveLength(1));
    expect(store.getState().spaces[0]).toMatchObject({ name: "Home", color: "#c75f43", icon: "package" });
  });

  it("Set up myself shows the icon and colour up front, with no fold", async () => {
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
    await waitFor(() => expect(screen.getByText("Signed in")).toBeInTheDocument());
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
      expect(screen.getByRole("textbox", { name: "Space name" })).toHaveAttribute("placeholder", "picked-repo");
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
      fireEvent.change(screen.getByRole("textbox", { name: "Space name" }), { target: { value: "Versed" } });
      expect(await screen.findByTitle("/home/work/versed")).toBeInTheDocument();
      expect(api.calls).toContain("spaceFolderFor:p1:Versed");
    });

    it("a typed name beats the folder's", async () => {
      const { store } = await mountFresh();
      toSpace();
      fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
      await waitFor(() => expect(screen.getByText("/tmp/picked-repo")).toBeInTheDocument());
      fireEvent.change(screen.getByRole("textbox", { name: "Space name" }), { target: { value: "Versed" } });
      finishFromSpace();
      await waitFor(() => expect(store.getState().spaces.map((s) => s.name)).toEqual(["Versed"]));
    });
  });

  it("with no profile at all it makes one rather than dead-ending", async () => {
    const { store } = await mountFresh({ profiles: [] });
    toSpace();
    fireEvent.change(screen.getByRole("textbox", { name: "Space name" }), { target: { value: "Versed" } });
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
    fireEvent.change(screen.getByRole("textbox", { name: "Space name" }), { target: { value: "Versed" } });
    finishFromSpace();
    expect(await screen.findByRole("heading", { name: "Your space is ready" })).toBeInTheDocument();
    expect(screen.getByText("Send the draft, pick a first ask below, or write your own.")).toBeInTheDocument();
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
