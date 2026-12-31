import { hostLine, type Host } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useState } from "react";
import { StillBilling } from "../../components/EditComputerSheet";
import { Spinner } from "../../components/Spinner";
import { useApp, useAppStore } from "../../state/store";
import { AccountCap, MoreMenu } from "./CloudAccountsSection";

/**
 * Settings ▸ Devices ▸ Computers: the computers a session can run on, read from the list the machine
 * chip reads (`hosts.list`), and the two windows the chip opens, Add a computer and Edit computer. A
 * computer whose setup never finished keeps its row, with Retry setup and Remove, so it is never left
 * where nothing reaches it. What its provider says of a made machine that may still bill (a Remove that
 * stopped short, a create that failed) comes from the cloud status, by id.
 */
export function ComputersSection() {
  const hosts = useApp((s) => s.hosts);
  const cloud = useApp((s) => s.cloud);
  const setups = useApp((s) => s.computerSetups);
  const restarts = useApp((s) => s.cloudRestarts);
  const loadHosts = useApp((s) => s.loadHosts);
  const loadComputerSetup = useApp((s) => s.loadComputerSetup);
  const retryComputerSetup = useApp((s) => s.retryComputerSetup);
  const updateComputer = useApp((s) => s.updateComputer);
  const powerComputer = useApp((s) => s.powerComputer);
  const removeComputer = useApp((s) => s.removeComputer);
  const openSheet = useApp((s) => s.openSheet);
  const run = useApp((s) => s.run);
  const store = useAppStore();
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => { void run(() => loadHosts()); }, [run, loadHosts]);

  const act = (what: string, fn: () => Promise<unknown>) => {
    setBusy(what);
    run(() => fn().finally(() => setBusy(null)));
  };

  /** Setup again from the step that failed, as the run on record was: an update is tried as one. */
  const retry = (h: Host) => act(`retry-${h.id}`, async () => {
    await loadComputerSetup(h.id);
    const steps = store.getState().computerSetups[h.id]?.steps ?? [];
    const from = steps.find((s) => s.state === "failed")?.step ?? steps[0]?.step;
    if (from) await (steps.some((s) => s.step === "idle") ? updateComputer : retryComputerSetup)(h.id, from);
    openSheet({ kind: "add-computer", hostId: h.id, name: h.name });
  });

  const computers = hosts.filter((h) => h.kind !== "mac");

  return (
    <>
      <h3 className="settings-head" data-setting="computers">Computers</h3>
      <ul className="settings-list" aria-label="Computers">
        {computers.map((h) => {
          const made = cloud?.hosts.find((c) => c.id === h.id);
          const setup = setups[h.id]?.state ?? h.setup ?? null;
          const unfinished = busy === h.id ? null : made?.removeUnfinished ?? null;
          const neverMade = made !== undefined && made.lastState === "failed" && made.providerRef === null;
          const keyChanged = h.identityChanged === true && busy !== h.id;
          const notSetUp = setup === "failed" && !neverMade && !keyChanged;
          // It bills while it runs and nothing uses it, so Stop comes first.
          const billing = notSetUp && h.state === "running" && h.pauseKind === "stop";
          const restart = restarts[h.id];
          const state = busy === h.id ? "Removing…" : busy === `stop-${h.id}` ? "Stopping…"
            : unfinished ? "Removing may not have finished"
            : restart === "restarting" ? "Restarting"
            : restart === "unreachable" ? "Didn't answer after restarting"
            : neverMade ? (made.neverMade ? "Never made" : "May have been made")
            : keyChanged ? "Its host key changed"
            : notSetUp ? "Not set up"
            : setup === "setting-up" ? "Setting up"
            : null;
          const warn = unfinished !== null || neverMade || notSetUp || keyChanged || restart === "unreachable";
          return (
            <li key={h.id} className="settings-row cloud-row" aria-label={h.name}>
              <span className="sp-tile32" aria-hidden="true"><Icon name={h.driver?.logo ?? "machine"} size={16} colored /></span>
              <div className="settings-row-main">
                <span className="settings-row-name" title={h.name}>{h.name}</span>
                <AccountCap detail={hostLine(h)} state={state} warn={warn}
                  busy={busy === h.id || busy === `stop-${h.id}` || busy === `retry-${h.id}` || restart === "restarting" || (setup === "setting-up" && !warn)} />
                {neverMade && !made.neverMade && busy !== h.id && (
                  <span className="settings-row-desc">
                    Creating {h.name} failed, and Realm couldn't check whether {h.driver?.name ?? "its provider"} made it anyway. Check there before you remove it, because it may be billing.
                  </span>
                )}
                {keyChanged && !unfinished && !neverMade && (
                  <span className="settings-row-desc">Realm won't connect to {h.name} until you check the key it offers now.</span>
                )}
                {unfinished && (
                  <span className="settings-row-desc">
                    <StillBilling name={h.name} provider={h.driver?.name ?? "its provider"} consoleUrl={unfinished.consoleUrl} />
                  </span>
                )}
              </div>
              {unfinished ? (
                <button type="button" className="sf-btn secondary sm" disabled={busy !== null} onClick={() => act(h.id, () => removeComputer(h.id))}>Try Remove again</button>
              ) : keyChanged && !neverMade ? (
                <button type="button" className="sf-btn secondary sm" disabled={busy !== null}
                  onClick={() => openSheet({ kind: "edit-computer", hostId: h.id, hostKey: true })}>Check the new key</button>
              ) : notSetUp ? (
                <>
                  {billing && (
                    <button type="button" className="sf-btn secondary sm" disabled={busy !== null}
                      onClick={() => act(`stop-${h.id}`, () => powerComputer(h.id, "stop").then(() => loadHosts()))}>
                      <Icon name="stop" size={14} className="cc-filled" />Stop
                    </button>
                  )}
                  <button type="button" className="sf-btn secondary sm" disabled={busy !== null} onClick={() => retry(h)}>
                    {busy === `retry-${h.id}` && <Spinner size={12} />}Retry setup
                  </button>
                  <button type="button" className="sf-btn secondary sm" disabled={busy !== null}
                    onClick={() => openSheet({ kind: "edit-computer", hostId: h.id, remove: true })}>Remove</button>
                </>
              ) : setup === "setting-up" ? (
                <button type="button" className="sf-btn secondary sm" onClick={() => openSheet({ kind: "add-computer", hostId: h.id, name: h.name })}>Show setup</button>
              ) : neverMade ? (
                <button type="button" className="sf-btn secondary sm" disabled={busy !== null}
                  onClick={() => openSheet({ kind: "edit-computer", hostId: h.id, remove: true })}>Remove</button>
              ) : (
                <button type="button" className="sf-btn secondary sm" disabled={busy !== null}
                  onClick={() => openSheet({ kind: "edit-computer", hostId: h.id })}>Edit</button>
              )}
              {!unfinished && !notSetUp && !neverMade && (
                <MoreMenu name={h.name} items={[
                  { label: "Remove", icon: <Icon name="trash" size={14} />, danger: true, disabled: busy !== null, onSelect: () => openSheet({ kind: "edit-computer", hostId: h.id, remove: true }) },
                ]} />
              )}
            </li>
          );
        })}
        {computers.length === 0 && (
          <li className="settings-row cloud-row device-empty">
            <span className="sp-tile32" aria-hidden="true"><Icon name="machine" size={16} /></span>
            <div className="settings-row-main">
              <span className="settings-row-name">No computers yet.</span>
              <span className="settings-row-desc">A computer stays until you remove it here, even when its space is deleted.</span>
            </div>
          </li>
        )}
        <li className="settings-row cloud-add-row" data-setting="add-computer">
          <button type="button" className="sp-set account-add" onClick={() => openSheet({ kind: "add-computer" })}>
            <span className="sp-tile32"><Icon name="add" size={16} /></span>
            <span className="txt"><span className="lbl">Add a computer</span></span>
          </button>
        </li>
      </ul>
    </>
  );
}
