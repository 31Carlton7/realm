import { useEffect, useState } from "react";
import type { CloudHostSpec, CloudStatus } from "@realm/contracts";
import { useApp, useAppStore } from "../state/store";
import { HostMark } from "../panes/session/MachineChip";
import { BlaxelSandboxSheet } from "../panes/settings/BlaxelSandboxSheet";
import { cloudAccount, cloudAddCopy, defaultStoredAccount, isCloudAddProvider, isDisconnected, type CloudAddProvider } from "../panes/settings/cloud-add";
import { Sheet } from "./Sheet";
import { Spinner } from "./Spinner";

const LINE: Record<CloudAddProvider, string> = {
  gcp: "A VM in your own project, from your gcloud sign-in.",
  aws: "An EC2 instance, from your aws sign-in.",
  blaxel: "A sandbox in your own workspace that pauses by itself when idle.",
};

/** What a provider's row says and offers: Add once its sign-in is good, or the step that comes first. */
type RowAction = { line: string; action: "add" | "check" | "settings" };

function rowAction(cloud: CloudStatus, provider: CloudAddProvider): RowAction {
  const stored = defaultStoredAccount(cloud, provider);
  if (stored) {
    if (stored.disconnected) return { line: `Disconnected from ${stored.name}. Reconnect it in Settings.`, action: "settings" };
    if (cloudAddCopy(cloud, provider, stored) !== null) return { line: `On ${stored.name}, your default account.`, action: "add" };
    return { line: "Give its default account a project in Settings first.", action: "settings" };
  }
  if (isDisconnected(cloud, provider)) return { line: `Disconnected from ${cloudAccount(cloud, provider)}. Reconnect it in Settings.`, action: "settings" };
  if (cloudAddCopy(cloud, provider) !== null) return { line: LINE[provider], action: "add" };
  if (provider === "gcp" && cloud.gcp.account !== null) return { line: "Choose its billing account and project in Settings first.", action: "settings" };
  const problem = provider === "gcp" ? cloud.gcp.problem : provider === "aws" ? cloud.aws?.problem : cloud.blaxel.problem;
  return { line: problem ?? LINE[provider], action: "check" };
}

/**
 * "Add a computer…" from the machine chip. Each cloud row adds a machine on the provider's default
 * account, the user's own sign-in unless Settings ▸ Devices picked an account Realm stores,
 * after a confirm that names its shape and what it bills, the same confirm Settings ▸ Devices shows.
 * Blaxel's confirm is the sheet of its options, the defaults chosen.
 * A row whose sign-in isn't ready, or was disconnected from Realm, says what to do instead. The rows are
 * the machine drivers `computers.drivers` lists, so AWS shows only where the server offers it.
 */
export function AddComputerSheet() {
  const store = useAppStore();
  const closeSheet = useApp((s) => s.closeSheet);
  const cloud = useApp((s) => s.cloud);
  const loadCloud = useApp((s) => s.loadCloud);
  const drivers = useApp((s) => s.computerDrivers);
  const loadComputerDrivers = useApp((s) => s.loadComputerDrivers);
  const addCloudHost = useApp((s) => s.addCloudHost);
  const openSettingsPage = useApp((s) => s.openSettingsPage);
  const run = useApp((s) => s.run);
  const [confirming, setConfirming] = useState<CloudAddProvider | null>(null);
  const [making, setMaking] = useState<CloudAddProvider | null>(null);

  useEffect(() => { void run(() => loadCloud()); }, [run, loadCloud]);
  useEffect(() => { void run(() => loadComputerDrivers()); }, [run, loadComputerDrivers]);

  const copy = confirming !== null && cloud !== null ? cloudAddCopy(cloud, confirming, defaultStoredAccount(cloud, confirming)) : null;
  if (copy !== null && confirming !== null) {
    const add = (spec?: CloudHostSpec) => {
      const p = confirming;
      setConfirming(null);
      setMaking(p);
      // A machine takes a while to make, and by then another sheet may be up in this one's place.
      const closeOwn = () => { if (store.getState().sheet?.kind === "add-computer") closeSheet(); };
      run(() => addCloudHost(p, spec).then(closeOwn).finally(() => setMaking(null)));
    };
    const workspace = cloud && (defaultStoredAccount(cloud, "blaxel")?.name ?? cloud.blaxel.workspace);
    if (confirming === "blaxel" && cloud && workspace) {
      return <BlaxelSandboxSheet base={cloud.blaxel.spec} workspace={workspace} cancelLabel="Back"
        onClose={() => setConfirming(null)} onConfirm={add} />;
    }
    return (
      <Sheet title={copy.title} onClose={() => setConfirming(null)} width={420} tone="confirm"
        footer={<>
          <button type="button" className="btn ghost" onClick={() => setConfirming(null)}>Back</button>
          <button type="button" className="btn primary" onClick={() => add()}>{copy.confirm}</button>
        </>}>
        <div className="confirm-stack">
          <p className="confirm-line">{copy.line}</p>
          <p className="confirm-body">{copy.body} Realm can't run sessions on it yet.</p>
        </div>
      </Sheet>
    );
  }

  // Only the drivers whose sign-in this sheet knows how to read, until Add is drawn from the driver alone.
  const machines = (drivers ?? []).flatMap((d) => (d.kind === "machine" && isCloudAddProvider(d.id) ? [{ id: d.id, name: d.name, logo: d.logo }] : []));
  return (
    <Sheet title="Add a computer" onClose={closeSheet} width={480}>
      <div className="form">
        <p className="sheet-lede">Each machine is made on your own account and stays until you remove it in Settings ▸ Devices.</p>
        <ul className="add-computer-kinds">
          {machines.map(({ id: p, name, logo }) => {
            const row = cloud === null ? null : rowAction(cloud, p);
            return (
              <li key={p}>
                <HostMark logo={logo} size={20} />
                <span><b>{name}</b><span>{row === null ? "Checking your sign-in…" : row.line}</span></span>
                {row === null || row.action === "add" ? (
                  <button type="button" className="btn" disabled={row === null || making !== null}
                    onClick={() => setConfirming(p)}>
                    {making === p && <Spinner size={12} />}
                    {making === p ? "Adding…" : "Add"}
                  </button>
                ) : row.action === "settings" ? (
                  <button type="button" className="btn" onClick={() => { closeSheet(); openSettingsPage("devices"); }}>Open Settings</button>
                ) : (
                  <button type="button" className="btn" onClick={() => void run(() => loadCloud())}>Check again</button>
                )}
              </li>
            );
          })}
          <li>
            <HostMark logo="apple" size={20} />
            <span><b>A Mac on this network</b><span>Paired with a code Realm shows on it. Coming later.</span></span>
          </li>
        </ul>
        <div className="sheet-actions">
          <button type="button" className="btn primary" onClick={closeSheet}>Done</button>
        </div>
      </div>
    </Sheet>
  );
}
