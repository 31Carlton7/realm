import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createAppStore, StoreContext } from "../../state/store";
import { fakeApi, item } from "../../state/store.test-fakes";
import { reduceAll } from "./transcript-model";
import { sessionEvent, type GitInfo } from "@realm/contracts";
import { contextRows, planBodyBelowTitle, planRows, planTitle } from "./SessionSummary";
import { SessionPanelActions } from "./SessionPane";
import { DOCK_PIN_MIN_PANE } from "./pane-dock";
import { session as fakeSession } from "../../state/store.test-fakes";

afterEach(() => cleanup());

/** `sessionEvent` already stamps a `ts`; the reducer reads nothing else off the envelope, so the
 *  events go in exactly as the adapters emit them. */
type Event = ReturnType<typeof sessionEvent>;

async function mount(events: Event[]) {
  const api = fakeApi();
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll(events) } } });
  const view = render(
    <StoreContext.Provider value={store}>
      <SessionPanelActions item={item("i9", "s1", { kind: "session", refId: "se1", title: "A session" })} keep={Number.POSITIVE_INFINITY} />
    </StoreContext.Provider>,
  );
  return { api, store, ...view };
}

const openPanel = () => fireEvent.click(screen.getByRole("button", { name: "Summary and files for A session" }));
const sectionNames = () => [...document.querySelectorAll(".summary-head")].map((h) => h.firstElementChild?.nextElementSibling?.textContent);
const rowNames = () => [...document.querySelectorAll(".summary-row-name")].map((n) => n.textContent);

describe("the session summary button", () => {
  it("opens on the files while the session has produced, received and proposed nothing — never an empty summary", async () => {
    // A permanently-empty panel behind a permanent button is the dead chrome the pane bar bans. The
    // files are always something, so the one button stays, and the summary waits until it has a row.
    // THE MUTANT: open on the summary regardless — a panel of empty headings.
    await mount([(sessionEvent("user_message", { text: "hello", attachments: [] }))]);
    openPanel();
    expect(await screen.findByRole("dialog", { name: "Files for A session" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Session summary" })).toBeNull();
    // …and the head is the files' name, not a switch with one way to go.
    expect(document.querySelector(".dock-views")).toBeNull();
    expect(screen.getByRole("heading", { name: "Files" })).toBeInTheDocument();
  });

  it("switches between the summary and the files from either head, in the one dock", async () => {
    // THE MUTANT: a head that only names its panel. With one button in the bar for both, the files
    // would be out of reach whenever a summary exists.
    const { store } = await mount([
      (sessionEvent("tool_call", { toolUseId: "t1", name: "Write", input: { file_path: "/a/made.ts" }, parentToolUseId: null })),
      (sessionEvent("tool_result", { toolUseId: "t1", content: "ok", isError: false })),
    ]);
    openPanel();
    const summary = await screen.findByRole("dialog", { name: "Session summary" });
    expect(within(summary).getByRole("radio", { name: "Summary" })).toBeChecked();
    fireEvent.click(within(summary).getByRole("radio", { name: "Files" }));
    const files = await screen.findByRole("dialog", { name: "Files for A session" });
    expect(store.getState().sessionDock.se1).toEqual({ kind: "files" });
    expect(within(files).getByRole("radio", { name: "Files" })).toBeChecked();
    fireEvent.click(within(files).getByRole("radio", { name: "Summary" }));
    expect(await screen.findByRole("dialog", { name: "Session summary" })).toBeInTheDocument();
    // The bar's one button stays lit across the switch, and puts either away.
    const button = screen.getByRole("button", { name: "Summary and files for A session" });
    expect(button).toHaveAttribute("data-on");
    fireEvent.click(button);
    await waitFor(() => expect(store.getState().sessionDock.se1).toBeUndefined());
  });

  it("lists outputs, uploads and plans under their own headings, and omits a section with nothing in it", async () => {
    await mount([
      (sessionEvent("user_message", { text: "look", attachments: [{ path: "/u/spec.pdf", mime: "application/pdf" }] })),
      (sessionEvent("tool_call", { toolUseId: "t1", name: "Write", input: { file_path: "/a/made.ts" }, parentToolUseId: null })),
      (sessionEvent("tool_result", { toolUseId: "t1", content: "ok", isError: false })),
    ]);
    openPanel();
    // No plan was proposed, so there is no Plans heading — not a "Plans 0".
    expect(sectionNames()).toEqual(["Outputs", "Sources"]);
    expect(rowNames()).toEqual(["made.ts", "spec.pdf"]);
  });

  it("a link the agent offered leaves for the OS browser rather than opening a viewer", async () => {
    await mount([(sessionEvent("assistant_text", { messageId: "m1", text: "Deployed to https://app.test/live" }))]);
    openPanel();
    const link = screen.getByRole("link", { name: /app.test/ });
    expect(link).toHaveAttribute("href", "https://app.test/live");
    // Without target=_blank the click would navigate the renderer itself out of the app.
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("a plan row opens the plan sheet, named by session and plan id rather than by a copy of the plan", async () => {
    // A copy in the sheet slot could go stale against the transcript it came from; the sheet re-reads.
    const { store } = await mount([
      (sessionEvent("plan", { planId: "p1", text: "# Rewrite the parser", steps: [{ text: "one", status: "pending" }] })),
    ]);
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: /Rewrite the parser/ }));
    expect(store.getState().sheet).toEqual({ kind: "session-plan", sessionId: "se1", planId: "p1" });
  });

  it("a file the documents pane can show opens THERE, not in a modal about the Finder", async () => {
    /* The gap this closes: an agent writes six files, the summary lists them, and every one opened a
       sheet whose only real action was "leave for the Finder" — so the artifacts a session produced
       were the one thing you could not look at inside Realm. */
    const { api, store } = await mount([
      (sessionEvent("tool_call", { toolUseId: "t1", name: "Write", input: { file_path: "/a/report.md" }, parentToolUseId: null })),
      (sessionEvent("tool_result", { toolUseId: "t1", content: "ok", isError: false })),
    ]);
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: /report.md/ }));
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("openDocumentPath:"))).toBe(true));
    expect(store.getState().sheet).toBeNull();
  });

  it("lists the first five outputs, then See all with the whole count, which opens the session's Library tab", async () => {
    // Ask 10: 632 outputs drew 632 rows. THE MUTANTS: no cut, a count of the rows shown rather than of
    // all of them, or a See all that opens nothing.
    const writes = Array.from({ length: 7 }, (_, i) => [
      sessionEvent("tool_call", { toolUseId: `t${i}`, name: "Write", input: { file_path: `/a/out-${i}.md` }, parentToolUseId: null }),
      sessionEvent("tool_result", { toolUseId: `t${i}`, content: "ok", isError: false }),
    ]).flat();
    const { api, store } = await mount(writes);
    store.setState({ sessions: { se1: fakeSession("se1", "s1") } });
    openPanel();
    const outputs = (await screen.findByRole("dialog", { name: "Session summary" })).querySelectorAll(".summary-section")[1]!;
    expect([...outputs.querySelectorAll(".summary-row:not(.summary-more) .summary-row-name")]).toHaveLength(5);
    fireEvent.click(within(outputs as HTMLElement).getByRole("button", { name: "See all (7)" }));
    await waitFor(() => expect(api.calls).toContain("createItem:s1|outputs|se1"));
    await waitFor(() => expect(store.getState().items.some((i) => i.kind === "outputs" && i.refId === "se1")).toBe(true));
  });

  it("draws no See all while every output fits in the five", async () => {
    const writes = Array.from({ length: 5 }, (_, i) => [
      sessionEvent("tool_call", { toolUseId: `t${i}`, name: "Write", input: { file_path: `/a/out-${i}.md` }, parentToolUseId: null }),
      sessionEvent("tool_result", { toolUseId: `t${i}`, content: "ok", isError: false }),
    ]).flat();
    await mount(writes);
    openPanel();
    await screen.findByRole("dialog", { name: "Session summary" });
    expect(screen.queryByRole("button", { name: /^See all/ })).toBeNull();
  });

  it("…and one it has no view for opens in the media viewer, the one place a file is looked at", async () => {
    // A `.zip`, a binary. The viewer is the honest answer there: naming the file and offering the OS.
    const { store } = await mount([
      (sessionEvent("tool_call", { toolUseId: "t1", name: "Write", input: { file_path: "/a/bundle.zip" }, parentToolUseId: null })),
      (sessionEvent("tool_result", { toolUseId: "t1", content: "ok", isError: false })),
    ]);
    openPanel();
    fireEvent.click(screen.getByRole("button", { name: /bundle.zip/ }));
    expect(store.getState().viewer?.files).toEqual([{ path: "/a/bundle.zip" }]);
    expect(store.getState().sheet).toBeNull();
  });
});

describe("the summary as a side panel", () => {
  it("stays open across clicks elsewhere — that is the whole reason it is not a popover", async () => {
    /* The thing people do with this list is read it WHILE scrolling the transcript for the message
       that produced a file. A dismiss-on-any-click popover cannot survive that, which is what made
       the old shape useless for its own purpose. */
    await mount([
      (sessionEvent("tool_call", { toolUseId: "t1", name: "Write", input: { file_path: "/a/report.md" }, parentToolUseId: null })),
      (sessionEvent("tool_result", { toolUseId: "t1", content: "ok", isError: false })),
    ]);
    openPanel();
    expect(screen.getByRole("dialog", { name: "Session summary" })).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    fireEvent.click(document.body);
    expect(screen.getByRole("dialog", { name: "Session summary" })).toBeInTheDocument();
    // …and closes on the button that opened it.
    openPanel();
    expect(screen.queryByRole("dialog", { name: "Session summary" })).toBeNull();
  });

  it("shows the session's spend, so the panel is never open onto nothing", async () => {
    // The cost moved off the pane bar and onto this control. Gating the button on the three lists
    // alone hid it — with the cost — for a session that had run a turn and written nothing, which is
    // exactly when "what is this costing me" is the live question.
    await mount([sessionEvent("usage", { costUsd: 0.42, inputTokens: 10, outputTokens: 10, numTurns: 2 })]);
    // Not ON the button — that is a glyph in a four-button strip. Inside the panel, where a number
    // has room to be labelled.
    expect(document.querySelector(".summary-btn-cost")).toBeNull();
    openPanel();
    const panel = screen.getByRole("dialog", { name: "Session summary" });
    expect(within(panel).getByText("$0.42")).toBeInTheDocument();
    expect(within(panel).getByText("2 turns")).toBeInTheDocument();
  });

});

describe("pinned beside the transcript, or floating over it", () => {
  const WROTE = [
    sessionEvent("tool_call", { toolUseId: "t1", name: "Write", input: { file_path: "/a/made.ts" }, parentToolUseId: null }),
    sessionEvent("tool_result", { toolUseId: "t1", content: "ok", isError: false }),
  ];

  /** jsdom lays nothing out, so every rect is zero and the panel would always read as "too narrow".
   *  The pane's width is the ONE measurement this behaviour turns on, so it is the one stubbed. */
  function withPaneWidth(width: number) {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      const r = original.call(this);
      if ((this as HTMLElement).classList?.contains("session-pane")) {
        return { ...r, width, right: width, left: 0, top: 0, height: 800, bottom: 800, x: 0, y: 0, toJSON: r.toJSON } as DOMRect;
      }
      return r;
    };
    return () => { Element.prototype.getBoundingClientRect = original; };
  }

  /** The button lives in the pane bar, and the panel walks up to `.panel` and back down to
   *  `.session-pane` — so the test has to provide that shape or the measurement finds nothing. */
  async function mountInPane(width: number) {
    const restore = withPaneWidth(width);
    const api = fakeApi();
    const store = createAppStore(api);
    await store.getState().boot();
    store.setState({ transcripts: { se1: { lastSeq: 0, t: reduceAll(WROTE) } } });
    const view = render(
      <StoreContext.Provider value={store}>
        <div className="panel">
          <div className="panel-bar">
            <SessionPanelActions item={item("i9", "s1", { kind: "session", refId: "se1", title: "A session" })} keep={Number.POSITIVE_INFINITY} />
          </div>
          <div className="session-pane" />
        </div>
      </StoreContext.Provider>,
    );
    return { restore, ...view };
  }

  it("pins in a wide pane: the pane makes room, and a click outside does NOT close it", async () => {
    const { restore } = await mountInPane(DOCK_PIN_MIN_PANE + 50);
    openPanel();
    const panel = await screen.findByRole("dialog", { name: "Session summary" });
    expect(panel).toHaveAttribute("data-pinned");
    // The transcript gets out of the way rather than being covered — the whole point of pinning.
    expect(document.querySelector(".session-pane")).toHaveAttribute("data-dock-pinned");
    fireEvent.mouseDown(document.body);
    expect(screen.getByRole("dialog", { name: "Session summary" })).toBeInTheDocument();
    restore();
  });

  it("floats in a narrow pane, and a click outside dismisses it", async () => {
    /* Pinning at any width means a pane split three ways shows a summary and a sliver. Below the
       threshold the panel is an overlay you did not make room for, and those close on an outside
       click like any other. */
    const { restore } = await mountInPane(DOCK_PIN_MIN_PANE - 50);
    openPanel();
    const panel = await screen.findByRole("dialog", { name: "Session summary" });
    expect(panel).not.toHaveAttribute("data-pinned");
    expect(document.querySelector(".session-pane")).not.toHaveAttribute("data-dock-pinned");
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Session summary" })).toBeNull());
    restore();
  });

  /* Height follows CONTENT, capped at the pane — a summary of three rows used to draw a column of
     empty surface the height of the window. jsdom lays nothing out, so what is checkable here is the
     handoff: the pane's height arrives as a cap for the stylesheet to clamp with, and the panel
     states no height of its own. The clamp itself is pinned in styles.test.ts, and the rendered
     result in failover-live.mjs, because only a real window has boxes.
     THE mutant: put `height: rect.height` back on the style object. */
  it("hands the pane's height over as a CAP and states no height of its own", async () => {
    const { restore } = await mountInPane(DOCK_PIN_MIN_PANE + 50);
    openPanel();
    const panel = await screen.findByRole("dialog", { name: "Session summary" });
    expect(panel.style.height).toBe("");
    expect(panel.style.maxHeight).toBe("");
    // 800 is the stubbed pane height. The stylesheet subtracts the panel's own inset from it.
    // `--dock-pane-h`, not `--summary-pane-h`: the strip is shared with the sub-agent panel now,
    // and a property named for one of its two occupants would be a lie on the other.
    expect(panel.style.getPropertyValue("--dock-pane-h")).toBe("800px");
    // Still docked to the pane's top edge: shorter than the pane means top-aligned, not floated free.
    expect(panel.style.top).toBe("0px");
    restore();
  });

  it("its scroller carries the shared dissolve, and neither end is live over content that fits", async () => {
    /* The shared primitive rather than a band of its own: it only dissolves an end the scroller has
       something past, which is what keeps a panel whose rows fit from wearing a smear along the
       bottom of a list that ends there. THE mutant: an always-on `.summary-fade` div. */
    const { restore } = await mountInPane(DOCK_PIN_MIN_PANE + 50);
    openPanel();
    const panel = await screen.findByRole("dialog", { name: "Session summary" });
    const wrap = panel.querySelector(".summary-scroll-wrap")!;
    const scroller = wrap.querySelector(".summary-scroll")!;
    expect(scroller).toHaveAttribute("data-dissolve");
    // Nothing scrolls in jsdom, so nothing is past either end, so neither is named.
    expect(scroller.getAttribute("data-dissolve")).toBe("");
    expect(wrap.querySelector(".edge-fade")).toBeNull();
    restore();
  });

  it("a click INSIDE the floating panel, or on its own button, is not an outside click", async () => {
    const { restore } = await mountInPane(DOCK_PIN_MIN_PANE - 50);
    openPanel();
    const panel = await screen.findByRole("dialog", { name: "Session summary" });
    fireEvent.mouseDown(panel);
    expect(screen.getByRole("dialog", { name: "Session summary" })).toBeInTheDocument();
    // THE mutant: close on any mousedown. The toggle would then close and reopen on one click, or
    // close before its own onClick ran — a button that cannot turn the thing it opened back off.
    fireEvent.mouseDown(screen.getByRole("button", { name: "Summary and files for A session" }));
    expect(screen.getByRole("dialog", { name: "Session summary" })).toBeInTheDocument();
    restore();
  });
});

describe("the session's context", () => {
  const base = () => fakeSession("se1", "s1", { cwd: "/Users/me/code/realm", model: "claude-opus-5", effort: "high", permissionMode: "acceptEdits", agentKind: "claude" });
  const memory = { agent: "claude" as const, channel: "systemPrompt" as const, basis: "modeled" as const, note: "n", realmMemoryInjected: true, repoIndexInjected: false,
    sources: [
      { path: "/Users/me/code/realm/CLAUDE.md", origin: "project" as const, exists: true, via: "cli" as const },
      { path: "/Users/me/.claude/CLAUDE.md", origin: "user" as const, exists: false, via: "cli" as const },
      { path: "/Users/me/code/realm/AGENTS.md", origin: "project" as const, exists: true, via: "none" as const },
    ] };

  it("states where the agent runs, what it runs as, what memory reaches it and what it can call", () => {
    /* Every row is a fact the store already holds for another surface; the mutant is inventing
       one — a "Branch —" for a folder nobody asked git about, a memory file that does not exist. */
    const rows = contextRows({
      session: base(),
      env: { id: "e1", spaceId: "s1", path: "/Users/me/code/realm", branch: null, kind: "worktree", portBlockStart: null } as never,
      git: { branch: "feat/context", additions: 1, deletions: 0, dirty: 2, ahead: 0, behind: 0 },
      memory,
      servers: [{ name: "linear", status: "connected", tools: [{ name: "a" }, { name: "b" }] } as never, { name: "slack", status: "error", tools: [] } as never],
    });
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ["worktree", "realm"],
      ["branch", "feat/context"],
      ["2 files", "+1 −0"],
      ["Claude", "claude-opus-5 · high"],
      ["permission", "Accept edits"],
      ["memory", "Realm memory, CLAUDE.md"],
      ["connection", "linear"],
    ]);
    // Mono is for identifiers: the folder, the branch and the model. "Accept edits" is a mode, and a
    // list of memory files and connections reads as words.
    expect(rows.filter((r) => r.code).map((r) => r.label)).toEqual(["worktree", "branch", "Claude"]);
  });

  /* The two halves of the changes row, which are not the same number: `dirty` counts porcelain
     entries and the signs count lines. A tree whose only change is an untracked file has a dirty
     count and no lines, and "+0 −0" there would read as a session that touched nothing. */
  it("states the working tree in lines where git counted them, and in files where it could not", () => {
    const changes = (git: Partial<GitInfo>) => contextRows({
      session: base(), env: null, memory: null, servers: [],
      git: { branch: "main", additions: 0, deletions: 0, dirty: 0, ahead: 0, behind: 0, ...git },
    }).find((r) => r.action === "diff");
    expect(changes({ dirty: 3, additions: 40, deletions: 12 })).toMatchObject({ label: "3 files", value: "+40 −12", diff: { additions: 40, deletions: 12 } });
    expect(changes({ dirty: 1, additions: 0, deletions: 0 })).toMatchObject({ label: "1 file", value: "changed" });
    expect(changes({ dirty: 1 })?.diff).toBeUndefined();
    // A clean tree has no row at all, rather than a row reading zero.
    expect(changes({ dirty: 0, additions: 0, deletions: 0 })).toBeUndefined();
  });

  it("draws no branch and no connections when nothing has said there are any", () => {
    const rows = contextRows({ session: base(), env: null, git: null, memory: null, servers: [] });
    expect(rows.map((r) => r.label)).toEqual(["folder", "Claude", "permission"]);
  });

  it("names an unpinned model as the CLI's own default, not Realm's guess at it", () => {
    const probe = [{ kind: "claude" as const, models: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5", isDefault: true }] }];
    const rows = contextRows({ session: { ...base(), model: null, effort: null }, env: null, git: null, memory: null, servers: [], probe });
    expect(rows.find((r) => r.label === "Claude")?.value).toBe("Opus 5.5");
  });

  it("names Plan and Ask as the mode rather than the parked permission behind them", () => {
    const rows = contextRows({ session: fakeSession("se1", "s1", { permissionMode: "plan" }), env: null, git: null, memory: null, servers: [] });
    expect(rows.find((r) => r.label === "permission")?.value).toBe("Plan");
  });

  it("appears in the panel, and asks for the session's memory sources once it is open", async () => {
    const { api, store } = await mount([
      (sessionEvent("tool_call", { toolUseId: "t1", name: "Write", input: { file_path: "/a/made.ts" }, parentToolUseId: null })),
      (sessionEvent("tool_result", { toolUseId: "t1", content: "ok", isError: false })),
    ]);
    store.setState({ sessions: { ...store.getState().sessions, se1: base() }, gitInfo: { "/Users/me/code/realm": { branch: "main", additions: 0, deletions: 0, dirty: 0, ahead: 0, behind: 0 } } });
    openPanel();
    expect(sectionNames()).toContain("Context");
    expect(within(document.querySelector(".summary-fact")!.parentElement!).getByText("main")).toBeInTheDocument();
    await waitFor(() => expect(api.calls.some((c) => c.startsWith("memorySources:se1"))).toBe(true));
  });
});

/**
 * The plan rows under the spend figure. Every assertion here is about NOT drawing something: a panel
 * that reported 0% of a limit nobody has stated would be the most expensive thing it could say, and
 * the silence has four separate causes that all have to end the same way.
 */
describe("the account the session spends from", () => {
  const limits = (patch: Record<string, unknown> = {}) => ({
    agentKind: "claude", subscriptionType: "max", organization: null, unavailable: null,
    alert: "none", alertWindow: null, detail: null, updatedAt: 1,
    windows: [{ id: "five_hour", label: "5-hour", utilization: 20, resetsAt: null },
              { id: "weekly", label: "Weekly", utilization: 85, resetsAt: null }],
    ...patch,
  } as never);

  it("names the plan and the window that runs out first", () => {
    expect(planRows(limits(), "claude").map((r) => [r.label, r.value]))
      .toEqual([["plan", "Claude Max"], ["Weekly", "85%"]]);
  });

  it("carries the provider's alert on the window's value, and nothing of its own", () => {
    expect(planRows(limits(), "claude")[1]?.tone).toBeUndefined();
    expect(planRows(limits({ alert: "approaching" }), "claude")[1]?.tone).toBe("warning");
    expect(planRows(limits({ alert: "exceeded" }), "claude")[1]?.tone).toBe("danger");
  });

  it("draws nothing at all where the provider has not answered", () => {
    expect(planRows(null, "claude")).toEqual([]);
    expect(planRows(limits(), null)).toEqual([]);
    expect(planRows(limits({ unavailable: "unsupported" }), "claude")).toEqual([]);
    // A plan with no tier is a row that cannot be named; a window with no utilization is not a 0%.
    expect(planRows(limits({ subscriptionType: null }), "claude").map((r) => r.label)).toEqual(["Weekly"]);
    expect(planRows(limits({ windows: [{ id: "weekly", label: "Weekly", utilization: null, resetsAt: null }] }), "claude").map((r) => r.label)).toEqual(["plan"]);
  });
});

describe("a plan opened as a sheet", () => {
  const plan = (text: string) => ({ planId: "p1", text, steps: [], ts: 0 });

  it("drops the heading the sheet's own title is lifted from, so the plan is titled once", () => {
    /* The sheet chrome prints `planTitle`, and `planTitle` IS the plan's first heading — leaving it
       in the body draws the same sentence twice, once as chrome and once as an <h1>. The mutant is
       returning `p.text` unchanged, which is exactly the bug this fixes. */
    const p = plan("# Watchable machines\n\n## Context\n\nRealm drives things.");
    expect(planTitle(p)).toBe("Watchable machines");
    expect(planBodyBelowTitle(p)).toBe("## Context\n\nRealm drives things.");
  });

  it("keeps prose that merely opens without a heading, and later repeats of the title", () => {
    const bare = plan("Watchable machines: a visible cursor.\n\nMore prose.");
    expect(planBodyBelowTitle(bare)).toBe(bare.text);
    const echoed = plan("# Watchable machines\n\n# Watchable machines\n\nBody.");
    expect(planBodyBelowTitle(echoed)).toBe("# Watchable machines\n\nBody.");
  });
});
