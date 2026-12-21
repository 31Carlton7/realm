import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PAGE_REF_IDS, type Account } from "@realm/contracts";
import { SettingsPage } from "./SettingsPage";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, type FakeData } from "../../state/store.test-fakes";

const pageItem = item("set-s1", "s1", { kind: "settings-page", title: "Settings", refId: PAGE_REF_IDS["settings-page"] });

const account = (id: string, label: string, over: Partial<Account> = {}): Account =>
  ({ id, kind: "claude", label, configDir: id.startsWith("default-") ? null : `/realm/accounts/claude/${id}`, signedIn: true, email: null, plan: null, createdAt: 0, ...over });

async function mount(overrides: FakeData = {}) {
  const api = fakeApi({
    agentProbe: [{ kind: "claude", available: true, version: "2.1.316", loggedIn: true, reason: null }],
    accounts: [account("default-claude", "Default", { email: "me@example.com" }), account("work", "Work", { email: "work@example.com", signedIn: false })],
    ...overrides,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  render(<StoreContext.Provider value={store}><SettingsPage item={pageItem} visible /></StoreContext.Provider>);
  fireEvent.click(screen.getByRole("radio", { name: "Engines" }));
  // Accounts live in the engine's sheet, opened from its tile.
  fireEvent.click(within(await screen.findByRole("listitem", { name: /^Claude:/ })).getByRole("button"));
  const accounts = await screen.findByRole("group", { name: "Claude accounts" });
  return { store, api, accounts };
}

afterEach(cleanup);

const rowOf = (accounts: HTMLElement, i: number) => within(accounts).getAllByRole("listitem")[i]!;
const menuOf = async (row: HTMLElement, label: string) => {
  const more = within(row).getByRole("button", { name: `More for ${label}` });
  // The last menu leaves on a fade; it is closed once its button says so.
  await waitFor(() => expect(more).toHaveAttribute("aria-expanded", "false"));
  fireEvent.click(more);
  return screen.findByRole("menu", { name: `Actions for ${label}` });
};

describe("an engine's accounts", () => {
  it("lists each login with its name over who it is and whether it is signed in, and asks the CLI as it opens", async () => {
    const { api, accounts } = await mount();
    await waitFor(() => expect(rowOf(accounts, 0)).toHaveTextContent("Defaultme@example.comSigned in"));
    expect(rowOf(accounts, 1)).toHaveTextContent("Workwork@example.comSigned outSign in");
    expect(api.calls).toContain("listAccounts:true");
  });

  it("gives a row one button, Sign in, and only when it is signed out", async () => {
    const { api, accounts } = await mount();
    const own = rowOf(accounts, 0);
    const work = rowOf(accounts, 1);
    expect(within(own).queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(within(own).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More for Default"]);
    await act(async () => { fireEvent.click(within(work).getByRole("button", { name: "Sign in" })); });
    expect(api.calls).toContain("accountSignIn:work");
  });

  it("follows a sign-in in progress under its row, with no second Sign in beside it", async () => {
    const { accounts } = await mount();
    const work = rowOf(accounts, 1);
    await act(async () => { fireEvent.click(within(work).getByRole("button", { name: "Sign in" })); });
    await waitFor(() => expect(within(work).getByText("Finish signing in to Work in your browser.")).toBeInTheDocument());
    expect(within(work).queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  it("says a failed sign-in on the row, and offers Sign in again", async () => {
    const { store, accounts } = await mount();
    act(() => { store.setState({ accountSignIns: { work: { id: "si-work", kind: "claude", accountId: "work", state: "failed", url: null, detail: "exit 1" } } }); });
    const work = rowOf(accounts, 1);
    expect(within(work).getByText("Sign-in didn't finish")).toHaveAttribute("title", "exit 1");
    expect(within(work).getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it("keeps Rename and Remove behind the row's menu, and the CLI's own account has no Remove", async () => {
    const { accounts } = await mount();
    const work = rowOf(accounts, 1);
    expect(within(work).queryByRole("button", { name: "Rename" })).toBeNull();
    expect(within(work).queryByRole("button", { name: "Remove" })).toBeNull();
    expect(within(await menuOf(work, "Work")).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Rename", "Remove…"]);
    fireEvent.click(within(work).getByRole("button", { name: "More for Work" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(within(await menuOf(rowOf(accounts, 0), "Default")).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Rename"]);
  });

  it("renames in place: Return saves, Escape keeps the old name", async () => {
    const { api, accounts } = await mount();
    const work = rowOf(accounts, 1);
    fireEvent.click(within(await menuOf(work, "Work")).getByRole("menuitem", { name: "Rename" }));
    let field = within(work).getByRole("textbox", { name: "Name for Work" });
    fireEvent.change(field, { target: { value: "Gone" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(within(work).queryByRole("textbox")).toBeNull();
    expect(api.calls.some((c) => c.startsWith("renameAccount"))).toBe(false);

    fireEvent.click(within(await menuOf(work, "Work")).getByRole("menuitem", { name: "Rename" }));
    field = within(work).getByRole("textbox", { name: "Name for Work" });
    fireEvent.change(field, { target: { value: "Client" } });
    await act(async () => { fireEvent.keyDown(field, { key: "Enter" }); });
    expect(api.calls).toContain("renameAccount:work:Client");
  });

  it("removes only after naming what goes, and Cancel keeps the account", async () => {
    const { api, accounts } = await mount();
    const work = rowOf(accounts, 1);
    fireEvent.click(within(await menuOf(work, "Work")).getByRole("menuitem", { name: "Remove…" }));
    const confirm = within(work).getByRole("group", { name: "Remove Work" });
    expect(confirm).toHaveTextContent("Realm signs it out and deletes its folder. Sessions on it move to the default account.");
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(within(work).queryByRole("group", { name: "Remove Work" })).toBeNull();
    expect(api.calls.some((c) => c.startsWith("removeAccount"))).toBe(false);

    fireEvent.click(within(await menuOf(work, "Work")).getByRole("menuitem", { name: "Remove…" }));
    await act(async () => { fireEvent.click(within(within(work).getByRole("group", { name: "Remove Work" })).getByRole("button", { name: "Remove Work" })); });
    expect(api.calls).toContain("removeAccount:work");
  });

  it("adds an account from the card's last row and follows its sign-in on the row", async () => {
    const { api, accounts } = await mount();
    await act(async () => { fireEvent.click(within(accounts).getByRole("button", { name: "Add account" })); });
    expect(api.calls).toContain("addAccount:claude");
    await waitFor(() => expect(within(accounts).getByText("Finish signing in to Account 3 in your browser.")).toBeInTheDocument());
    // Cancelled there, the account Add made was never wanted, and goes with the sign-in.
    await act(async () => { fireEvent.click(within(accounts).getByRole("button", { name: "Cancel" })); });
    await waitFor(() => expect(api.calls).toContain("removeAccount:acct-claude-3"));
  });
});
