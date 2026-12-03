import { useEffect, useState } from "react";
import type { StoreApi } from "zustand";
import { AGENT_META, type AgentKind } from "@realm/contracts";
import { modelLabel } from "@realm/view";
import type { AppState } from "../../../state/store";
import { rpc } from "../../../rpc/client";

export interface RunningEdit { sessionId: string; kind: AgentKind; model: string; file: string | null; elapsedMs: number }

const REFRESH_MS = 1000;

/**
 * Every design edit in flight, across sessions: the server's `browsers.designRuns`, re-read when a
 * version lands (`checkpoints.changed`), on demand after an Ask, and once a second while a run is
 * live so the seconds count up from the server's own clock.
 */
export function useDesignRuns(store: StoreApi<AppState> | null, live: boolean): { runs: RunningEdit[]; refresh(): void } {
  const [runs, setRuns] = useState<RunningEdit[]>([]);
  const [tick, setTick] = useState(0);
  const busy = runs.length > 0;

  useEffect(() => {
    if (!live) { setRuns([]); return; }
    let active = true;
    const client = rpc();
    const read = () => void client.call("browsers.designRuns", {}).then((result) => {
      if (!active) return;
      const state = store?.getState();
      setRuns(result.map((run) => {
        const kind = state?.sessions[run.sessionId]?.agentKind ?? "claude";
        const pinned = run.model ?? state?.sessions[run.sessionId]?.model ?? null;
        return {
          sessionId: run.sessionId, kind, model: modelLabel(kind, pinned, state?.agentProbe ?? []) || AGENT_META[kind].label,
          file: run.targetFile ? run.targetFile.split("/").pop() ?? null : null, elapsedMs: run.elapsedMs,
        };
      }));
    }).catch(() => {});
    const off = client.on("checkpoints.changed", read);
    const timer = busy ? setInterval(read, REFRESH_MS) : null;
    read();
    return () => { active = false; off(); if (timer) clearInterval(timer); };
  }, [store, live, tick, busy]);

  return { runs, refresh: () => setTick((n) => n + 1) };
}
