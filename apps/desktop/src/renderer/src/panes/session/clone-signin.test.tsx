import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type CloneSource, type ComputerAgent, type ComputerSetup, type Host } from "@realm/contracts";
import { StoreContext, createAppStore, useApp } from "../../state/store";
import { AddComputerSheet, CloneRepoSheet } from "../../components/AddComputerSheet";
import { fakeApi, item, session, type FakeData } from "../../state/store.test-fakes";
import { RpcError } from "../../rpc/client";
import { SessionPane } from "./SessionPane";

const here: Host = { id: "local", kind: "mac", driver: null, name: "This Mac", machine: "Studio · M4 Max", region: null, state: null, pauseKind: null, available: true };
const lab: Host = { id: "h4", kind: "existing", driver: { name: "A computer you have", logo: "server" }, name: "lab", machine: null, region: null, state: "running", pauseKind: null, available: true };
const source: CloneSource = { url: "https://github.com/acme/web-app.git", repo: "acme/web-app", branch: "feature", ahead: 0 };

afterEach(cleanup);

/** The app's sheet slot, for the window the project chip opens. */
function Slot() {
  const sheet = useApp((s) => s.sheet);
  return sheet?.kind === "clone-repo" ? <CloneRepoSheet sessionId={sheet.sessionId} hostId={sheet.hostId} name={sheet.name} source={sheet.source} /> : null;
}

/** An untouched session already on lab, its project chip open. */
async function openProjectChip(o: Pick<FakeData, "cloneSource" | "computerClone"> = {}) {
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "idle", title: "Train the model", host: "h4" })],
    items: { s1: [item("i1", "s1", { kind: "session", refId: "se1", title: "Train the model" })] },
    ...o,
  });
  api.listHosts = async () => [here, lab];
  const store = createAppStore(api);
  await store.getState().boot();
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={item("i1", "s1", { kind: "session", refId: "se1", title: "Train the model" })} visible />
      <Slot />
    </StoreContext.Provider>,
  );
  const chip = await waitFor(() => {
    const c = document.querySelector<HTMLButtonElement>(".strip-host-project");
    expect(c).not.toBeNull();
    return c!;
  });
  await waitFor(() => expect(api.calls).toContain("computerCloneSource:se1"));
  fireEvent.click(chip);
  const menu = await waitFor(() => {
    const m = [...document.querySelectorAll<HTMLElement>(".machine-menu")].find((n) => within(n).queryByRole("group", { name: /Project on lab/ }));
    expect(m).toBeDefined();
    return m!;
  });
  return { api, store, menu: within(menu) };
}

describe("cloning a repo on another computer", () => {
  it("clones this space's repo at its branch, and puts the session on it", async () => {
    const { api, store, menu } = await openProjectChip({ cloneSource: source });
    const row = menu.getByRole("menuitem", { name: /Clone this space's repo/ });
    expect(row.textContent).toContain("acme/web-app, into ~/realm/web-app");
    expect(row.getAttribute("title")).toBe("acme/web-app at feature, into ~/realm/web-app");
    fireEvent.click(row);
    await waitFor(() => expect(store.getState().sessions.se1?.hostProject?.name).toBe("web-app"));
    expect(api.calls).toContain("computerClone:h4:s1:https://github.com/acme/web-app.git:feature");
    expect(api.calls).toContain("setSessionHost:se1=h4:cloned-web-app");
    await waitFor(() => expect(store.getState().sheet).toBeNull());
    await waitFor(() => expect(document.querySelector(".strip-host-project")?.textContent).toContain("web-app"));
  });

  it("says to push first when the branch has commits only this Mac has", async () => {
    const { api, menu } = await openProjectChip({ cloneSource: { ...source, ahead: 2 } });
    const row = menu.getByRole("menuitem", { name: /Clone this space's repo/ });
    expect(row).toHaveProperty("disabled", true);
    expect(row.textContent).toContain("Push your branch first: 2 commits are only on this Mac");
    fireEvent.click(row);
    expect(api.calls.some((c) => c.startsWith("computerClone:"))).toBe(false);
  });

  it("offers no clone of this space's repo where its checkout has no origin", async () => {
    const { menu } = await openProjectChip();
    expect(menu.queryByRole("menuitem", { name: /Clone this space's repo/ })).toBeNull();
    expect(menu.getByRole("menuitem", { name: /Clone another repo…/ }).textContent).toContain("Any git address lab can reach");
  });

  it("offers GitHub's sign-in on the computer when a private repo is refused, then clones it on Try again", async () => {
    let signedIn = false;
    const { api, store, menu } = await openProjectChip({
      computerClone: () => {
        if (!signedIn) throw new RpcError("GIT_AUTH", "acme/private-app needs a sign-in to clone: it is private, or not there");
        return { id: "p9", name: "private-app", path: "/home/realm/realm/private-app", environmentId: null };
      },
    });
    fireEvent.click(menu.getByRole("menuitem", { name: /Clone another repo…/ }));
    const sheet = within(await screen.findByRole("dialog", { name: "Clone a repo on lab" }));
    fireEvent.change(sheet.getByLabelText("Address"), { target: { value: "git@github.com:acme/private-app.git" } });
    fireEvent.click(sheet.getByRole("button", { name: "Clone" }));
    expect(await sheet.findByText("lab needs to sign in to GitHub")).toBeInTheDocument();
    expect(sheet.getByText(/acme\/private-app is private, or not there/)).toBeInTheDocument();
    signedIn = true;
    fireEvent.click(sheet.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(store.getState().sessions.se1?.hostProject?.id).toBe("p9"));
    expect(api.calls.filter((c) => c.startsWith("computerClone:h4:s1:git@github.com:acme/private-app.git"))).toHaveLength(2);
  });

  it("opens the terminal that signs lab in to GitHub, and closes the window for it", async () => {
    const { api, store, menu } = await openProjectChip({ computerClone: () => { throw new RpcError("GIT_AUTH", "needs a sign-in"); } });
    fireEvent.click(menu.getByRole("menuitem", { name: /Clone another repo…/ }));
    const sheet = within(await screen.findByRole("dialog", { name: "Clone a repo on lab" }));
    fireEvent.change(sheet.getByLabelText("Address"), { target: { value: "https://github.com/acme/private-app" } });
    fireEvent.click(sheet.getByRole("button", { name: "Clone" }));
    fireEvent.click(await sheet.findByRole("button", { name: "Sign in to GitHub on lab" }));
    await waitFor(() => expect(api.calls).toContain("computerSignIn:h4:s1:github"));
    await waitFor(() => expect(store.getState().sheet).toBeNull());
  });

  it("says what went wrong, with no GitHub sign-in, when the clone fails another way", async () => {
    const { api, menu } = await openProjectChip({ computerClone: () => { throw new RpcError("PATH_TAKEN", "/home/realm/realm/web-app is already there, and is not a clone of it"); } });
    fireEvent.click(menu.getByRole("menuitem", { name: /Clone another repo…/ }));
    const sheet = within(await screen.findByRole("dialog", { name: "Clone a repo on lab" }));
    fireEvent.change(sheet.getByLabelText("Address"), { target: { value: "https://github.com/acme/web-app" } });
    fireEvent.click(sheet.getByRole("button", { name: "Clone" }));
    expect(await sheet.findByText(/is already there, and is not a clone of it/)).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: /Sign in to GitHub/ })).toBeNull();
    expect(api.calls.some((c) => c.startsWith("computerSignIn"))).toBe(false);
  });
});

describe("step 4: the agents on the computer", () => {
  const ready = (hostId: string): ComputerSetup => ({ hostId, state: "ready", steps: [{ step: "check", state: "done", startedAt: 0, endedAt: 1000, error: null, fix: null }] });

  async function mountReady(agents: ComputerAgent[]) {
    const api = fakeApi({ computerAgents: { h4: agents } });
    const store = createAppStore(api);
    await store.getState().boot();
    act(() => store.getState().applyComputerSetup(ready("h4")));
    store.getState().openSheet({ kind: "add-computer", hostId: "h4", name: "lab" });
    render(<StoreContext.Provider value={store}><AddComputerSheet /></StoreContext.Provider>);
    const dialog = within(await screen.findByRole("dialog", { name: "lab is ready" }));
    const group = within(await dialog.findByRole("group", { name: "Agents on lab" }));
    await waitFor(() => expect(group.getByText("Claude Code")).toBeInTheDocument());
    return { api, store, dialog, group };
  }
  const agentRow = (kind: string) => within(document.querySelector<HTMLElement>(`[data-agent="${kind}"]`)!);

  it("lists Claude and Codex as lab's Realm says, and offers Sign in only where it is needed", async () => {
    const { dialog } = await mountReady([{ kind: "claude", available: true, loggedIn: true }, { kind: "codex", available: true, loggedIn: false }]);
    expect(agentRow("claude").getByText("Signed in")).toBeInTheDocument();
    expect(agentRow("claude").queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(agentRow("codex").getByText("Not signed in")).toBeInTheDocument();
    expect(agentRow("codex").getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(dialog.getByText("Sign in opens a terminal on lab. Realm never copies a sign-in off this Mac.")).toBeInTheDocument();
  });

  it("says an agent that is not on the computer is not there, with nothing to press", async () => {
    await mountReady([{ kind: "claude", available: true, loggedIn: null }, { kind: "codex", available: false, loggedIn: null }]);
    expect(agentRow("codex").getByText("Not on lab yet")).toBeInTheDocument();
    expect(agentRow("codex").queryByRole("button")).toBeNull();
    expect(agentRow("claude").getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("opens a terminal signing in to that agent on lab, in the space, and closes the window", async () => {
    const { api, store } = await mountReady([{ kind: "claude", available: true, loggedIn: false }, { kind: "codex", available: true, loggedIn: false }]);
    fireEvent.click(agentRow("codex").getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(api.calls).toContain(`computerSignIn:h4:${store.getState().activeSpaceId}:codex`));
    await waitFor(() => expect(store.getState().sheet).toBeNull());
  });
});

