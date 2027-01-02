import { useEffect, useState, type ReactNode } from "react";
import { armBootSplashLimit, dismissBootSplash } from "./boot-splash";
import { ConfirmSheet } from "./components/ConfirmSheet";
import { EmptyState } from "./components/EmptyState";
import { useApp, useAppStore } from "./state/store";
import { unloadRefusal } from "./unload-guard";

export function WorkspaceStartup({ children }: { children: ReactNode }) {
  const store = useAppStore();
  const booted = useApp((s) => s.booted);
  const [problem, setProblem] = useState<"slow" | "failed" | null>(null);

  useEffect(() => {
    if (booted) return;
    let live = true;
    let interrupted = false;
    const limit = armBootSplashLimit(document, () => setProblem((p) => p ?? "slow"));
    const start = async () => {
      if (!live || store.getState().booted) return;
      interrupted = false;
      try {
        await store.getState().boot();
      } catch (error) {
        if (!live) return;
        // A dropped socket rejects in-flight reads before the reconnect. Refreshing the
        // space list alone cannot restore the profile or select its saved workspace.
        interrupted = store.getState().connectionState !== "connected";
        if (!interrupted) {
          console.error("Workspace startup failed", error);
          setProblem("failed");
          dismissBootSplash();
        }
      }
    };
    const off = store.subscribe((state, previous) => {
      if (interrupted && state.connectionState === "connected" && previous.connectionState !== "connected") void start();
    });
    queueMicrotask(() => void start());
    return () => { live = false; off(); limit(); };
  }, [store, booted]);

  if (booted) return children;
  return problem && <StartupRecovery slow={problem === "slow"} />;
}

function StartupRecovery({ slow }: { slow: boolean }) {
  const store = useAppStore();
  const [confirm, setConfirm] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState("");
  const retry = () => {
    const state = store.getState();
    if (state.booted) return;
    if (unloadRefusal(state, document)) {
      setError("Save your work and close open dialogs before retrying.");
      return;
    }
    // A fresh renderer retires pending reads so a late answer cannot overwrite the retry.
    window.location.reload();
  };
  const restartServer = window.realm?.restartServer;
  const restart = async () => {
    setConfirm(false);
    if (store.getState().booted || !restartServer) return;
    setRestarting(true);
    try {
      await restartServer();
      retry();
    } catch {
      setError("Realm couldn’t restart the server. Try again.");
    } finally {
      setRestarting(false);
    }
  };
  return <div className="startup-recovery">
    <EmptyState heading="h1" role="status" title={slow ? "Still opening your workspace" : "Couldn’t open your workspace"}
      actions={<>
        <button className="btn primary" disabled={restarting} onClick={retry}>Retry</button>
        {restartServer && <button data-no-agent="restart server" className="btn" disabled={restarting} onClick={() => setConfirm(true)}>
          {restarting ? "Restarting…" : "Restart Realm’s server"}
        </button>}
      </>}>
      {error || "Retry opens this window again and keeps your agents running."}
    </EmptyState>
    {confirm && <ConfirmSheet title="Restart Realm’s server?" body="This can interrupt running agents and terminals in every window."
      confirmLabel="Restart server" onCancel={() => setConfirm(false)} onConfirm={() => void restart()} />}
  </div>;
}
