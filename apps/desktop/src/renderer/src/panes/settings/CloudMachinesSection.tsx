import type { CloudHost, CloudHostSpec, CloudHostState, CloudProviderId } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useCallback, useEffect, useState } from "react";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { Sheet } from "../../components/Sheet";
import { Spinner } from "../../components/Spinner";
import { useApp } from "../../state/store";

const STATE_WORD: Record<CloudHostState, string> = {
  unknown: "Not checked yet", creating: "Being made", starting: "Starting", running: "Running",
  pausing: "Stopping", paused: "Stopped", destroying: "Being removed", failed: "Couldn't be made",
};

/** Each provider's own mark, in its own colours. */
const PROVIDER_MARK: Record<CloudProviderId, string> = { gcp: "googleCloud", aws: "aws", blaxel: "blaxel", azure: "machine" };

const PROVIDER_NAME: Record<CloudProviderId, string> = { gcp: "Google Cloud", aws: "AWS", blaxel: "Blaxel", azure: "Azure" };

const usd = (n: number) => `$${n.toFixed(2)}`;

/** A Blaxel size is memory in MB; a VM's is the provider's own shape name. */
const sizeWord = (spec: CloudHostSpec) => (spec.provider === "blaxel" ? `${Number(spec.size) / 1024} GB` : spec.size);

/**
 * Settings ▸ Devices ▸ Cloud machines: the Google Cloud account gcloud is signed in to, which billing
 * account and project Realm's machines go on, the AWS account the aws CLI is signed in to, the Blaxel
 * workspace bl is signed in to, and the machines themselves. A machine is added and removed here and
 * nowhere else; deleting a space leaves its machines running.
 */
export function CloudMachinesSection() {
  const cloud = useApp((s) => s.cloud);
  const loadCloud = useApp((s) => s.loadCloud);
  const chooseGcp = useApp((s) => s.chooseGcp);
  const addCloudHost = useApp((s) => s.addCloudHost);
  const removeCloudHost = useApp((s) => s.removeCloudHost);
  const run = useApp((s) => s.run);
  const [adding, setAdding] = useState<"gcp" | "aws" | "blaxel" | null>(null);
  const [removing, setRemoving] = useState<CloudHost | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const closeAdd = useCallback(() => setAdding(null), []);
  const keepHost = useCallback(() => setRemoving(null), []);

  useEffect(() => { void run(() => loadCloud()); }, [run, loadCloud]);

  const act = (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    run(() => fn().finally(() => setBusy(null)));
  };

  if (cloud === null) {
    return (
      <>
        <h3 className="settings-head" data-setting="cloud-machines">Cloud machines</h3>
        <p className="env-empty">Asking gcloud…</p>
      </>
    );
  }

  const g = cloud.gcp;
  const a = cloud.aws;
  const b = cloud.blaxel;

  return (
    <>
      <h3 className="settings-head" data-setting="cloud-machines">Cloud machines</h3>
      <ul className="settings-list" aria-label="Google Cloud">
        <li className="settings-row device-row">
          <span className="device-mark" aria-hidden="true"><Icon name={PROVIDER_MARK.gcp} size={16} colored /></span>
          <div className="settings-row-main">
            <span className="settings-row-name">Google Cloud</span>
            <span className="settings-row-desc">{g.account !== null ? `Signed in as ${g.account} in gcloud` : g.problem}</span>
          </div>
          {g.account === null && (
            <button type="button" className="btn" onClick={() => void run(() => loadCloud())}>Check again</button>
          )}
        </li>
        {g.account !== null && (
          <li className="settings-row" data-setting="cloud-gcp-billing">
            <div className="settings-row-main"><span className="settings-row-name">Billing account</span></div>
            <select aria-label="Billing account" value={g.billingAccount ?? ""} disabled={busy !== null}
              onChange={(e) => act("choose", () => chooseGcp(e.target.value, null))}>
              {g.billingAccount === null && <option value="" disabled>Choose…</option>}
              {g.billingAccounts.map((b) => (
                <option key={b.id} value={b.id} disabled={!b.open}>{b.open ? b.name : `${b.name} (closed)`}</option>
              ))}
            </select>
          </li>
        )}
        {g.billingAccount !== null && (
          <li className="settings-row" data-setting="cloud-gcp-project">
            <div className="settings-row-main">
              <span className="settings-row-name">Project</span>
              {g.projects.length === 0 && <span className="settings-row-desc">No project bills to this account yet.</span>}
            </div>
            {g.projects.length > 0 && (
              <select aria-label="Project" value={g.project ?? ""} disabled={busy !== null}
                onChange={(e) => act("choose", () => chooseGcp(g.billingAccount!, e.target.value))}>
                {g.project === null && <option value="" disabled>Choose…</option>}
                {g.projects.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            )}
          </li>
        )}
      </ul>

      {a !== null && (
        <ul className="settings-list" aria-label="AWS">
          <li className="settings-row device-row">
            <span className="device-mark" aria-hidden="true"><Icon name={PROVIDER_MARK.aws} size={16} colored /></span>
            <div className="settings-row-main">
              <span className="settings-row-name">AWS</span>
              <span className="settings-row-desc">{a.account !== null ? `Signed in to account ${a.account} in aws` : a.problem}</span>
            </div>
            {a.account === null ? (
              <button type="button" className="btn" onClick={() => void run(() => loadCloud())}>Check again</button>
            ) : (
              <button type="button" className="btn" disabled={busy !== null} onClick={() => setAdding("aws")}>
                {busy === "add-aws" && <Spinner size={12} />}
                {busy === "add-aws" ? "Making the instance…" : "Add an instance"}
              </button>
            )}
          </li>
        </ul>
      )}

      <ul className="settings-list" aria-label="Blaxel">
        <li className="settings-row device-row">
          <span className="device-mark" aria-hidden="true"><Icon name={PROVIDER_MARK.blaxel} size={16} colored /></span>
          <div className="settings-row-main">
            <span className="settings-row-name">Blaxel</span>
            <span className="settings-row-desc">{b.workspace !== null ? `Signed in to the ${b.workspace} workspace in bl. Pauses by itself when idle.` : b.problem}</span>
          </div>
          {b.workspace === null ? (
            <button type="button" className="btn" onClick={() => void run(() => loadCloud())}>Check again</button>
          ) : (
            <button type="button" className="btn" disabled={busy !== null} onClick={() => setAdding("blaxel")}>
              {busy === "add-blaxel" && <Spinner size={12} />}
              {busy === "add-blaxel" ? "Making the sandbox…" : "Add a sandbox"}
            </button>
          )}
        </li>
      </ul>

      <div className="devices-head">
        <button type="button" className="btn primary" disabled={g.project === null || busy !== null} onClick={() => setAdding("gcp")}
          title={g.project === null ? "Choose a billing account and project first." : undefined}>
          {busy === "add" && <Spinner size={12} />}
          {busy === "add" ? "Making the machine…" : "Add a machine"}
        </button>
      </div>
      <ul className="settings-list" aria-label="Cloud machines">
        {cloud.hosts.map((h) => (
          <li key={h.id} className="settings-row device-row">
            <span className="device-mark" aria-hidden="true"><Icon name={PROVIDER_MARK[h.provider]} size={16} colored /></span>
            <div className="settings-row-main">
              <span className="settings-row-name">{h.name}</span>
              <span className="settings-row-desc">{sizeWord(h.spec)} · {h.region} · {h.provider === "blaxel" && h.lastState === "paused" ? "Asleep" : STATE_WORD[h.lastState]}</span>
            </div>
            <button type="button" className="btn-quiet danger" aria-label={`Remove ${h.name}`} disabled={busy !== null}
              onClick={() => setRemoving(h)}>
              {busy === h.id ? "Removing…" : "Remove"}
            </button>
          </li>
        ))}
        {cloud.hosts.length === 0 && (
          <li className="settings-row device-row device-empty">
            <span className="device-mark" aria-hidden="true"><Icon name="machine" size={16} /></span>
            <div className="settings-row-main">
              <span className="settings-row-name">No cloud machines yet.</span>
              <span className="settings-row-desc">A machine stays until you remove it here, even when its space is deleted.</span>
            </div>
          </li>
        )}
      </ul>

      {adding === "gcp" && g.project !== null && (
        <Sheet title="Add a Google Cloud machine?" onClose={closeAdd} width={420} tone="confirm"
          footer={<>
            <button type="button" className="btn ghost" onClick={closeAdd}>Cancel</button>
            <button type="button" className="btn primary" onClick={() => { closeAdd(); act("add", () => addCloudHost("gcp")); }}>Add machine</button>
          </>}>
          <div className="confirm-stack">
            <p className="confirm-line">{g.spec.size}, {g.spec.diskGb} GB disk, {g.spec.region}, on {g.project}.</p>
            <p className="confirm-body">It bills about {usd(g.estimate.runningPerHour)} an hour until you remove it.</p>
          </div>
        </Sheet>
      )}
      {adding === "aws" && a !== null && a.account !== null && (
        <Sheet title="Add an AWS instance?" onClose={closeAdd} width={420} tone="confirm"
          footer={<>
            <button type="button" className="btn ghost" onClick={closeAdd}>Cancel</button>
            <button type="button" className="btn primary" onClick={() => { closeAdd(); act("add-aws", () => addCloudHost("aws")); }}>Add instance</button>
          </>}>
          <div className="confirm-stack">
            <p className="confirm-line">{a.spec.size}, {a.spec.diskGb} GB disk, {a.spec.region}, on account {a.account}.</p>
            <p className="confirm-body">It bills about {usd(a.estimate.runningPerHour)} an hour until you remove it.</p>
          </div>
        </Sheet>
      )}
      {adding === "blaxel" && b.workspace !== null && (
        <Sheet title="Add a Blaxel sandbox?" onClose={closeAdd} width={420} tone="confirm"
          footer={<>
            <button type="button" className="btn ghost" onClick={closeAdd}>Cancel</button>
            <button type="button" className="btn primary" onClick={() => { closeAdd(); act("add-blaxel", () => addCloudHost("blaxel")); }}>Add sandbox</button>
          </>}>
          <div className="confirm-stack">
            <p className="confirm-line">{sizeWord(b.spec)} memory, {b.spec.diskGb} GB volume, {b.spec.region}, in {b.workspace}.</p>
            <p className="confirm-body">It bills about {usd(b.estimate.runningPerHour)} an hour while busy and pauses by itself when idle. Paused, it costs about {usd(b.estimate.pausedPerMonth)} a month until you remove it.</p>
          </div>
        </Sheet>
      )}
      {removing && (
        <ConfirmSheet title={`Remove ${removing.name}?`}
          line={`Deletes it on ${PROVIDER_NAME[removing.provider]}, with its ${removing.spec.diskGb} GB ${removing.provider === "blaxel" ? "volume" : "disk"}.`}
          body="Anything on it that was not brought back, agent sign-ins included, goes with it."
          confirmLabel="Remove machine" onCancel={keepHost}
          onConfirm={() => { const h = removing; setRemoving(null); act(h.id, () => removeCloudHost(h.id)); }} />
      )}
    </>
  );
}
