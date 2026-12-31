import { describe, expect, it } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import type { GitInfo } from "@realm/contracts";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { SessionPane } from "./SessionPane";
import { reduceAll } from "./transcript-model";
import { BOXES, box, boxValue, placeholder, selection, typeAt } from "./prompter-box.test-helpers";

/**
 * The suggested prompt, wired up. `prompt-hint.test.ts` proves WHICH sentence a session gets; this
 * proves it reaches the screen in the box's own place, that ⇥ types it, and — the thing a new key
 * binding breaks first — that ⇥ still means what it always did everywhere else in the textarea.
 */
const git = (extra: Partial<GitInfo> = {}): GitInfo =>
  ({ branch: "main", additions: 0, deletions: 0, dirty: 0, ahead: 0, behind: 0, ...extra });

/** The session's cwd from `store.test-fakes`; `gitInfo` is keyed by it. */
const CWD = "/tmp";
/** What a fresh session in a dirty checkout is offered (`prompt-hint.ts`, first rung). */
const HINT = "Review my changes.";

async function mount(gitInfo: GitInfo | null = git({ dirty: 3 }), rich = false) {
  const it0 = item("i9", "s1", { kind: "session", refId: "se1", title: "s" });
  const api = fakeApi({
    sessions: [session("se1", "s1", { status: "idle", agentKind: "fake" })],
    items: { s1: [it0] },
    gitInfo: { [CWD]: gitInfo },
  });
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({ sessionStatus: { se1: "idle" }, transcripts: { se1: { lastSeq: 0, t: reduceAll([]) } }, formatAsYouType: rich });
  render(
    <StoreContext.Provider value={store}>
      <SessionPane item={it0} visible />
    </StoreContext.Provider>,
  );
  await waitFor(() => expect(store.getState().gitInfo[CWD]).toEqual(gitInfo));
  await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
  return { api, store };
}

const hint = () => document.querySelector(".composer-hint");
const tab = (extra: Record<string, unknown> = {}) => fireEvent.keyDown(box(), { key: "Tab", ...extra });

describe.each(BOXES)("the prompter's suggested prompt, in $name", ({ rich }) => {
  it("shows the session's own suggestion where the placeholder would be, with its ⇥ cap", async () => {
    await mount(undefined, rich);
    expect(hint()?.textContent).toContain(HINT);
    expect(hint()?.querySelector("kbd")?.textContent).toBe("Tab");
    // The native placeholder steps aside — the two must never stack in the same box.
    expect(placeholder()).toBe("");
    // …and the textarea points at it, so the offer is not a sighted-only affordance.
    expect(box().getAttribute("aria-describedby")).toBe(hint()!.id);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("fills the draft on ⇥, with the caret at the end and nothing sent", async () => {
    const { api, store } = await mount(undefined, rich);
    tab();
    await waitFor(() => expect(store.getState().drafts.se1).toBe(HINT));
    expect(boxValue()).toBe(HINT);
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    // Ready to keep typing, not parked at 0 — the prompt is a starting point, not a finished message.
    expect(selection()[0]).toBe(HINT.length);
    // ⇥ fills; Enter sends. Accepting a suggestion must never be the thing that talks to the agent.
    expect(api.sent).toHaveLength(0);
  });

  it("retires the hint the moment there is a draft, and gives ⇥ back", async () => {
    await mount(undefined, rich);
    typeAt("my own question");
    expect(hint()).toBeNull();
    expect(placeholder()).toMatch(/^Ask /);
    expect(box().getAttribute("aria-describedby")).toBeNull();
    // ⇥ on real text must not be hijacked into overwriting it.
    tab();
    expect(boxValue()).toBe("my own question");
  });

  it("leaves ⇧⇥ alone, so focus can still walk backwards out of the box", async () => {
    const { store } = await mount(undefined, rich);
    tab({ shiftKey: true });
    await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
    expect(store.getState().drafts.se1 ?? "").toBe("");
  });

  it("says nothing mid-turn, and comes back when the turn settles", async () => {
    const { store } = await mount(undefined, rich);
    act(() => { store.setState({ sessionStatus: { se1: "running" } }); });
    expect(hint()).toBeNull();
    act(() => { store.setState({ sessionStatus: { se1: "idle" } }); });
    expect(hint()?.textContent).toContain(HINT);
  });

  describe("with nothing session-specific to say", () => {
    it("keeps the plain placeholder, and ⇥ promises nothing", async () => {
      await mount(null, rich); // not a git checkout
      expect(hint()).toBeNull();
      expect(placeholder()).toBe("Ask anything, @ for files, / for skills");
      tab();
      await act(async () => { await new Promise((res) => setTimeout(res, 1)); });
      expect(boxValue()).toBe("");
    });

  });
});
