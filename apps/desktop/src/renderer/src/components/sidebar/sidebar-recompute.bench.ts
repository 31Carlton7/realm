/**
 * What one agent event costs the sidebar, in a window that knows many sessions (perf review, renderer
 * finding 2: about 4 ms per 1,000 sessions per event, five times over).
 *
 *   pnpm exec vitest bench --run --project desktop apps/desktop/src/renderer/src/components/sidebar/sidebar-recompute.bench.ts
 *
 * Each iteration applies one persisted event to a working session through the store, then runs what the
 * sidebar's readers run on that write: the sidebar's listed rows, and Needs you for Needs you, the rail,
 * the space's sections and the approval stack.
 *
 *   before  the rows rewritten with the event's seq, as `logGrew` did, and each reader deriving its own
 *           copy from a state object of its own, as five `useSidebarState` memos did
 *   after   the store as it is: the rows untouched unless the row would read differently, and one
 *           shared state whose derivations are worked out once
 */
import { bench, describe } from "vitest";
import { sessionEvent } from "@realm/contracts";
import { createAppStore } from "../../state/store";
import { fakeApi, item, session, space } from "../../state/store.test-fakes";
import { listedSessions, needsYou, type SidebarState } from "./model";
import { listedSessionsOf, needsYouOf, selectSidebarState } from "./use-sidebar-model";

const SPACES = 10;

async function windowOf(n: number) {
  const spaces = Array.from({ length: SPACES }, (_, i) => space(`s${i}`, "p1", `Space ${i}`));
  const ids = Array.from({ length: n }, (_, i) => `se${i}`);
  const api = fakeApi({
    spaces,
    items: Object.fromEntries(spaces.map((sp, k) => [sp.id, ids.filter((_, i) => i % SPACES === k).map((id) => item(`i-${id}`, sp.id, { kind: "session", refId: id, title: id }))])),
    // Read to the end, so a new event makes the working one unread once and then reads the same.
    sessions: ids.map((id, i) => session(id, `s${i % SPACES}`, { lastEventSeq: 10, seenSeq: 10, status: i % 7 === 0 ? "waiting_permission" : "idle" })),
  });
  const store = createAppStore(api);
  await store.getState().boot();
  return store;
}

for (const n of [1000, 3000]) {
  const store = await windowOf(n);
  let seq = 10;
  const event = () => store.getState().applySessionEvent({ seq: ++seq, sessionId: "se1", ephemeral: false, event: sessionEvent("tool_call", { toolUseId: `t${seq}`, name: "Read", input: {}, parentToolUseId: null }, seq) });
  const readersBefore = () => {
    for (let r = 0; r < 5; r++) {
      const st = { ...selectSidebarState(store.getState()) } as SidebarState;
      if (r === 0) listedSessions(st); else needsYou(st, { foldAgents: r !== 4 });
    }
  };
  const readersAfter = () => {
    for (let r = 0; r < 5; r++) {
      const st = selectSidebarState(store.getState());
      if (r === 0) listedSessionsOf(st); else needsYouOf(st, { foldAgents: r !== 4 });
    }
  };
  describe(`one event, ${n} sessions`, () => {
    bench("before: rows rewritten, five readers each deriving", () => {
      event();
      const s = store.getState();
      store.setState({
        ...(s.sessions.se1 ? { sessions: { ...s.sessions, se1: { ...s.sessions.se1, lastEventSeq: seq } } } : {}),
        allSessions: { ...s.allSessions, se1: { ...s.allSessions.se1!, lastEventSeq: seq } },
      });
      readersBefore();
    }, { time: 1500 });
    bench("after: rows untouched, one shared derivation", () => {
      event();
      readersAfter();
    }, { time: 1500 });
  });
}
