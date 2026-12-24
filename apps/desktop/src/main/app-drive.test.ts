import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_DRIVE_GLOBAL, type BrowserAction } from "@realm/contracts";
import { AppDriveHost, PICKING_REFUSAL, UNMARKED_REFUSAL } from "./app-drive";
import { cursorColour } from "./agent-cursor";

const CLICK: BrowserAction = { kind: "click", ref: 4, button: "left", clickCount: 1, modifiers: [] };
const SCROLL: BrowserAction = { kind: "scroll", deltaX: 0, deltaY: 40 };

type Send = (method: string, params?: Record<string, unknown>) => Promise<unknown>;
const isMark = (method: string, params?: Record<string, unknown>) => method === "Runtime.evaluate" && String(params?.expression ?? "").includes(APP_DRIVE_GLOBAL);
/** Realm's renderer taking main's drive marks (`APP_DRIVE_GLOBAL`), with every other command passed to
 *  `send`. The marks are not passed on, so each suite below sees only the act it is about. */
const renderer = (send: Send): Send => async (method, params) => (isMark(method, params) ? { result: { value: true } } : send(method, params));

/**
 * The app drive standing down while the person picks a part of the window (app-pick.ts). Everything
 * else about the drive is `buildSnapshot` / `performAct`, whose own suites hold them; this is the one
 * rule that is the host's.
 */
describe("AppDriveHost while the person is picking", () => {
  const host = (picking: boolean) => {
    const sent: string[] = [];
    const drive = new AppDriveHost({
      picking: () => picking,
      attach: () => ({ send: renderer(async (method: string) => { sent.push(method); return {}; }) }),
    });
    return { drive, sent };
  };

  it("refuses every act, before it reaches the window, so an agent's click can never land as the pick", async () => {
    // THE MUTANT: drop the check. The picker takes the next click in the window as the person's, and
    // an agent's `app_act` click is a click in the window.
    const { drive, sent } = host(true);
    for (const action of [CLICK, { kind: "key", key: "Enter" } as BrowserAction, SCROLL]) {
      expect(await drive.act(action)).toEqual({ ok: false, error: PICKING_REFUSAL });
    }
    expect(sent).toEqual([]);
  });

  it("says it is a moment's wait rather than a protected surface, so the agent tries again after", async () => {
    const { drive } = host(true);
    const r = await drive.act(CLICK);
    expect(r.ok === false && r.refused).toBeUndefined();
    expect(PICKING_REFUSAL).toContain("try again in a moment");
  });

  it("acts as ever when nobody is picking", async () => {
    const { drive, sent } = host(false);
    await drive.act(SCROLL);
    expect(sent.length).toBeGreaterThan(0);
  });
});

describe("AppDriveHost and a key with no ref", () => {
  const host = (focusedIn: string | null) => {
    const sent: string[] = [];
    const drive = new AppDriveHost({
      attach: () => ({ send: renderer(async (method: string) => {
        sent.push(method);
        return method === "Runtime.evaluate" ? { result: { value: focusedIn } } : {};
      }) }),
    });
    return { drive, sent };
  };

  it("refuses Return while focus is inside a protected surface — Tab, Tab, Return cannot press a post sheet's button", async () => {
    // THE MUTANT: check only refs. A ref-less key lands on the focused element, so an agent tabs onto
    // "Post at 4:10 PM" and presses Return without ever naming the button.
    const { drive, sent } = host("post sheet");
    const r = await drive.act({ kind: "key", key: "Enter" } as BrowserAction);
    expect(r).toMatchObject({ ok: false, refused: "realm_protected" });
    expect(r.ok === false && r.error).toContain("post sheet");
    expect(sent).toEqual(["Runtime.evaluate"]);
  });

  it("presses the key when focus is anywhere else", async () => {
    const { drive, sent } = host(null);
    await drive.act({ kind: "key", key: "Enter" } as BrowserAction);
    expect(sent.length).toBeGreaterThan(1);
  });
});

/** Realm's own window, driven by two sessions: each act is drawn as its session's own cursor. */
describe("AppDriveHost draws each session's own cursor", () => {
  const host = () => {
    const scripts: string[] = [];
    const drive = new AppDriveHost({
      attach: () => ({ send: renderer(async (method: string, params?: Record<string, unknown>) => {
        if (method === "Runtime.evaluate" && typeof params?.expression === "string" && params.expression.includes("__realmAgents")) scripts.push(params.expression);
        return method === "Page.getLayoutMetrics" ? { cssVisualViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 } } : {};
      }) }),
    });
    return { drive, scripts };
  };
  const claude = { sessionId: "s-claude", agentKind: "claude" };
  const claude2 = { sessionId: "s-claude-2", agentKind: "claude" };
  const codex = { sessionId: "s-codex", agentKind: "codex" };

  it("names the session's cursor and pill, and gives a second session a palette colour", async () => {
    // THE MUTANT: drop the actor on the way to `markAct`. Every app_act is then one unnamed cursor in
    // the accent, and two sessions in the window share a pointer that jumps between them.
    const { drive, scripts } = host();
    drive.setAccent("rgb(1, 2, 3)");
    await drive.act(SCROLL, claude);
    await drive.act(SCROLL, codex);
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toContain('var KEY = "c0";');
    expect(scripts[0]).toContain('"Claude"');
    expect(scripts[0]).toContain('stroke", "rgb(1, 2, 3)"');
    expect(scripts[1]).toContain('var KEY = "c1";');
    expect(scripts[1]).toContain('"Codex"');
    expect(scripts[1]).toContain(`stroke", "${cursorColour(1, "rgb(1, 2, 3)")}"`);
  });

  it("writes no session id or title into the window, and numbers each agent's sessions on their own", async () => {
    // THE MUTANT: take the seat with no agent. Every session then counts against one tally, and the
    // first Codex after a Claude reads "Codex 2".
    const { drive, scripts } = host();
    await drive.act(SCROLL, { ...claude, label: "Claude · secret plans" });
    await drive.act(SCROLL, codex);
    await drive.act(SCROLL, claude2);
    for (const script of scripts) expect(script).not.toMatch(/s-claude|s-codex|secret plans/);
    expect(scripts[1]).toMatch(/"Codex"/);
    expect(scripts[1]).not.toContain('"Codex 2"');
    expect(scripts[2]).toContain('"Claude 2"');
  });

  it("keeps a session's colour across its acts", async () => {
    const { drive, scripts } = host();
    drive.setAccent("rgb(1, 2, 3)");
    await drive.act(SCROLL, claude);
    await drive.act(SCROLL, codex);
    await drive.act(SCROLL, claude);
    expect(scripts[2]).toContain('stroke", "rgb(1, 2, 3)"');
  });

  it("draws an actor it cannot read as one unnamed cursor", async () => {
    const { drive, scripts } = host();
    await drive.act(SCROLL, { sessionId: 4 });
    expect(scripts[0]).toContain('var KEY = "";');
    expect(scripts[0]).toContain("var LABEL = null");
  });
});

/** Acts on the window take turns as acts on a page do, each bounded by the op's deadline. */
describe("AppDriveHost turns", () => {
  afterEach(() => { vi.useRealTimers(); });
  /** A window whose first `Input.dispatch*` (the act itself) waits for the test to let it go. */
  const host = () => {
    const sent: { method: string; at: number }[] = [];
    let release: (() => void) | null = null;
    let held = false;
    const drive = new AppDriveHost({
      attach: () => ({ send: renderer(async (method: string) => {
        sent.push({ method, at: Date.now() });
        if (method.startsWith("Input.") && !held) { held = true; await new Promise<void>((r) => { release = r; }); }
        return method === "Page.getLayoutMetrics" ? { cssVisualViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 } } : {};
      }) }),
    });
    return { drive, sent, release: () => release?.() };
  };
  const inputs = (sent: { method: string }[]) => sent.filter((s) => s.method.startsWith("Input.")).length;

  it("starts a second session's act only once the first has finished", async () => {
    // THE MUTANT: no turn. The second session's scroll lands between the first's geometry read and
    // its click, and the click goes somewhere else.
    vi.useFakeTimers();
    const { drive, sent, release } = host();
    const first = drive.act(SCROLL, undefined, Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(0);
    const before = sent.length;
    const second = drive.act(SCROLL, undefined, Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.length).toBe(before);
    release();
    await first;
    await second;
    expect(inputs(sent)).toBe(2);
  });

  it("refuses an act still queued at its own deadline, and it never reaches the window", async () => {
    // THE MUTANT: wait for the turn with no bound. A click that opens a modal in the window holds the
    // next act until the server has already told its agent it failed, and then it fires anyway.
    vi.useFakeTimers();
    const { drive, sent } = host();
    void drive.act(SCROLL, undefined, Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(0);
    const before = sent.length;
    const late = drive.act(SCROLL, undefined, Date.now() + 1000);
    const settled = expect(late).rejects.toThrow("time ran out while it waited its turn");
    await vi.advanceTimersByTimeAsync(1001);
    await settled;
    expect(sent.length).toBe(before);
  });

  it("hands the window on at the holder's deadline", async () => {
    // THE MUTANT: hand the turn on only when the act settles. An act that never settles then holds
    // the window for good.
    vi.useFakeTimers();
    const { drive, sent } = host();
    void drive.act(SCROLL, undefined, Date.now() + 1000);
    await vi.advanceTimersByTimeAsync(0);
    const next = drive.act(SCROLL, undefined, Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(1001);
    expect((await next).ok).toBe(true);
    expect(inputs(sent)).toBe(2);
  });

  it("sends nothing more once an act's time has run out part-way", async () => {
    // THE MUTANT: hand `markAct` and `performAct` the raw send. An act stalled past its deadline then
    // carries on into the window after its agent was told it failed.
    vi.useFakeTimers();
    let stall: (() => void) | null = null;
    const sent: string[] = [];
    const drive = new AppDriveHost({
      attach: () => ({ send: renderer(async (method: string) => {
        sent.push(method);
        if (sent.length === 1) await new Promise<void>((r) => { stall = r; });
        return method === "Page.getLayoutMetrics" ? { cssVisualViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 } } : {};
      }) }),
    });
    const act = drive.act(SCROLL, undefined, Date.now() + 1000);
    await vi.advanceTimersByTimeAsync(1001);
    stall!();
    await act.catch(() => {});
    expect(sent).toHaveLength(1);
  });
});

describe("the deadline main hands an app act", () => {
  it("is the op's own, so the window's turns are bounded by when the server stops waiting", () => {
    // THE MUTANT: route `appAct` without its deadline. Every turn on the window is then unbounded, and
    // an act behind one that opened a modal waits for good. Read as text: importing main starts Electron.
    const main = readFileSync(join(__dirname, "index.ts"), "utf8");
    const route = main.split("\n").find((line) => line.includes('op === "appAct"'))!;
    expect(route).toMatch(/appDriveHost\.act\(.*, deadline, .*\.driver\);$/);
  });
});

/**
 * The window is told which session is driving it around every act, so a message it sends because of
 * that act is the agent's and not the person's (`APP_DRIVE_GLOBAL`). Input over CDP is `isTrusted`
 * in the page, so this mark is the only thing that tells the two apart.
 */
describe("AppDriveHost marks the window as driven", () => {
  const host = (acknowledges: boolean) => {
    const log: string[] = [];
    const tokens: string[] = [];
    const drive = new AppDriveHost({
      attach: () => ({ send: async (method: string, params?: Record<string, unknown>) => {
        if (isMark(method, params)) {
          const expr = String(params!.expression);
          const begun = /begin\(("[^"]*"), ("[^"]*")\)/.exec(expr);
          const ended = /end\(("[^"]*")\)/.exec(expr);
          log.push(begun ? `begin ${begun[1]}` : "end");
          tokens.push((begun?.[2] ?? ended?.[1])!);
          return { result: { value: acknowledges } };
        }
        log.push(method);
        return method === "Page.getLayoutMetrics" ? { cssVisualViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 } } : {};
      } }),
    });
    return { drive, log, tokens };
  };

  it("ends only its own mark: the end names the token the begin did, and every act has its own", async () => {
    // THE MUTANT: an end that clears whatever is marked. An act whose deadline handed the window on
    // ends late and unmarks the next act, whose Enter is then the person's.
    const { drive, tokens } = host(true);
    await drive.act(SCROLL, undefined, undefined, "s-a");
    await drive.act(SCROLL, undefined, undefined, "s-b");
    expect(tokens).toHaveLength(4);
    expect(tokens[0]).toBe(tokens[1]);
    expect(tokens[2]).toBe(tokens[3]);
    expect(tokens[0]).not.toBe(tokens[2]);
  });

  it("names the driving session before any input and ends the mark after the act", async () => {
    // THE MUTANT: mark after `performAct`, or not at all. The Enter the act dispatched has then already
    // reached the prompter, and the window sent it as the person's.
    const { drive, log } = host(true);
    expect((await drive.act({ kind: "key", key: "Enter" } as BrowserAction, { sessionId: "s-actor" }, undefined, "s-driver")).ok).toBe(true);
    expect(log[0]).toBe('begin "s-driver"');
    expect(log.at(-1)).toBe("end");
    const firstInput = log.findIndex((l) => l.startsWith("Input."));
    expect(firstInput).toBeGreaterThan(0);
  });

  it("refuses to act on a window that did not take the mark, and sends it no input", async () => {
    // THE MUTANT: act anyway. A window still loading has no lease, so the act's Enter is the person's.
    const { drive, log } = host(false);
    expect(await drive.act({ kind: "key", key: "Enter" } as BrowserAction, undefined, undefined, "s-driver")).toEqual({ ok: false, error: UNMARKED_REFUSAL });
    expect(log.filter((l) => l.startsWith("Input."))).toEqual([]);
  });

  it("ends the mark even when the act fails part-way", async () => {
    // THE MUTANT: end only on success. The renderer then takes the person's own keys for the agent's.
    const log: string[] = [];
    const drive = new AppDriveHost({
      attach: () => ({ send: async (method: string, params?: Record<string, unknown>) => {
        if (isMark(method, params)) { log.push(String(params!.expression).includes(".end(") ? "end" : "begin"); return { result: { value: true } }; }
        if (method.startsWith("Input.")) throw new Error("renderer gone");
        return method === "Page.getLayoutMetrics" ? { cssVisualViewport: { clientWidth: 800, clientHeight: 600, pageX: 0, pageY: 0 } } : {};
      } }),
    });
    await drive.act(SCROLL, undefined, undefined, "s-driver").catch(() => {});
    expect(log).toEqual(["begin", "end"]);
  });
});
