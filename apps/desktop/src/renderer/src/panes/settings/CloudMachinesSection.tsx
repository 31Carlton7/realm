import type { CloudHost, CloudHostState, CloudProviderId } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { Fragment, useCallback, useEffect, useState } from "react";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { Sheet } from "../../components/Sheet";
import { Spinner } from "../../components/Spinner";
import { CLOUD_RESTART_LIMIT_MS, useApp } from "../../state/store";
import { BlaxelSandboxSheet } from "./BlaxelSandboxSheet";
import { CloudAccountSheet } from "./CloudAccountSheet";
import { cloudAccount, cloudAddCopy, hostAccountLabel, isDisconnected, sizeWord, type CloudAddProvider, type StoredCloudAccount } from "./cloud-add";
import { DisconnectAccountSheet, DisconnectCloudSheet } from "./CloudDisconnect";

const STATE_WORD: Record<CloudHostState, string> = {
  unknown: "Not checked yet", creating: "Being made", starting: "Starting", running: "Running",
  pausing: "Stopping", paused: "Stopped", destroying: "Being removed", failed: "Couldn't be made",
};

/** Each provider's own mark, in its own colours. */
const PROVIDER_MARK: Record<CloudProviderId, string> = { gcp: "googleCloud", aws: "aws", blaxel: "blaxel", azure: "machine" };

const PROVIDER_NAME: Record<CloudProviderId, string> = { gcp: "Google Cloud", aws: "AWS", blaxel: "Blaxel", azure: "Azure" };

const CLI: Record<CloudAddProvider, string> = { gcp: "gcloud", aws: "aws", blaxel: "bl" };

/**
 * Settings ▸ Devices ▸ Cloud machines: the Google Cloud account gcloud is signed in to, which billing
 * account and project Realm's machines go on, the AWS account the aws CLI is signed in to, the Blaxel
 * workspace bl is signed in to, and the machines themselves. A machine is added here or from the
 * machine chip's Add a computer sheet, and removed only here; deleting a space leaves it running.
 * A Blaxel sandbox is made from the sheet of its options, and its Settings changes what Blaxel allows
 * changing after create.
 * Each signed-in account has a Disconnect: Realm stops using it, hides its machines and deletes
 * Realm's own Keychain key for the provider if there is one. The CLI stays signed in. A disconnected
 * account keeps its row with Reconnect, including one the CLI has since signed out of or moved off.
 * Beside each CLI sign-in, Realm can store more accounts of its own, each with its own Add a machine,
 * Disconnect and Remove, and one account per provider is the default the machine chip makes machines
 * on. The machines are listed under the account they were made on.
 */
export function CloudMachinesSection() {
  const cloud = useApp((s) => s.cloud);
  const loadCloud = useApp((s) => s.loadCloud);
  const chooseGcp = useApp((s) => s.chooseGcp);
  const addCloudHost = useApp((s) => s.addCloudHost);
  const updateCloudHost = useApp((s) => s.updateCloudHost);
  const removeCloudHost = useApp((s) => s.removeCloudHost);
  const restarts = useApp((s) => s.cloudRestarts);
  const awaitCloudRestart = useApp((s) => s.awaitCloudRestart);
  const disconnectCloud = useApp((s) => s.disconnectCloud);
  const reconnectCloud = useApp((s) => s.reconnectCloud);
  const addCloudAccount = useApp((s) => s.addCloudAccount);
  const removeCloudAccount = useApp((s) => s.removeCloudAccount);
  const setDefaultCloudAccount = useApp((s) => s.setDefaultCloudAccount);
  const run = useApp((s) => s.run);
  const [adding, setAdding] = useState<CloudAddProvider | null>(null);
  /** The stored account a machine being added goes on; null for the CLI sign-in. */
  const [addingOn, setAddingOn] = useState<StoredCloudAccount | null>(null);
  const [addingAccount, setAddingAccount] = useState<CloudAddProvider | null>(null);
  const [disconnectingStored, setDisconnectingStored] = useState<StoredCloudAccount | null>(null);
  const [removingAccount, setRemovingAccount] = useState<StoredCloudAccount | null>(null);
  const [removing, setRemoving] = useState<CloudHost | null>(null);
  const [editing, setEditing] = useState<CloudHost | null>(null);
  const [disconnecting, setDisconnecting] = useState<CloudAddProvider | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const closeAdd = useCallback(() => { setAdding(null); setAddingOn(null); }, []);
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

  const keyRow = (provider: CloudAddProvider) => (
    <li className="settings-row" data-setting={`cloud-${provider}-key`}>
      <div className="settings-row-main">
        <span className="settings-row-name">Keychain key</span>
        <span className="settings-row-desc">Usage reads {PROVIDER_NAME[provider]} spend with realm-cloud-{provider} from your Keychain.</span>
      </div>
    </li>
  );

  const disconnectButton = (provider: CloudAddProvider) => (
    <button type="button" className="btn-quiet danger" disabled={busy !== null} onClick={() => setDisconnecting(provider)}>
      {busy === `disconnect-${provider}` ? "Disconnecting…" : "Disconnect"}
    </button>
  );

  const reconnectButton = (provider: CloudAddProvider, account: string) => (
    <button type="button" className="btn" aria-label={`Reconnect ${account}`} disabled={busy !== null}
      onClick={() => act(`reconnect-${provider}`, () => reconnectCloud(provider, account))}>
      {busy === `reconnect-${provider}` ? "Reconnecting…" : "Reconnect"}
    </button>
  );

  /** What the provider's row says under its name. */
  const accountLine = (provider: CloudAddProvider, signedIn: string, problem: string | null) =>
    cloudAccount(cloud, provider) === null ? problem
      : isDisconnected(cloud, provider) ? `Disconnected from ${cloudAccount(cloud, provider)}. Your ${CLI[provider]} sign-in stays.`
      : signedIn;

  /** Accounts disconnected earlier that the CLI is no longer signed in to, each with Reconnect. */
  const earlierAccounts = (provider: CloudAddProvider) => cloud.disconnectedAccounts
    .filter((r) => r.provider === provider && r.accountId === undefined && r.account !== cloudAccount(cloud, provider))
    .map((r) => (
      <li key={r.account} className="settings-row" data-setting={`cloud-${provider}-disconnected`}>
        <div className="settings-row-main">
          <span className="settings-row-name">{r.account}</span>
          <span className="settings-row-desc">Disconnected. Its machines are hidden until you reconnect it.</span>
        </div>
        {reconnectButton(provider, r.account)}
      </li>
    ));

  const realmKey = { gcp: g.realmKey, aws: a?.realmKey ?? false, blaxel: b.realmKey };
  const disconnectingAccount = disconnecting === null ? null : cloudAccount(cloud, disconnecting);
  const keepConnected = () => setDisconnecting(null);
  const disconnect = (provider: CloudAddProvider) => { setDisconnecting(null); act(`disconnect-${provider}`, () => disconnectCloud(provider)); };

  const storedRows = (provider: CloudAddProvider) => cloud.accounts.filter((acc) => acc.provider === provider).map((acc) => (
    <li key={acc.id} className="settings-row">
      <div className="settings-row-main">
        <span className="settings-row-name">{acc.name}</span>
        <span className="settings-row-desc">{acc.disconnected ? "Disconnected. Its machines are hidden until you reconnect it."
          : `Stored by Realm, ${acc.method === "browser" ? "signed in through the browser" : "with a key in your Keychain"}${provider !== "gcp" ? "" : acc.project ? `, on ${acc.project}` : ", with no project yet"}.`}</span>
      </div>
      {!acc.disconnected && (
        <button type="button" className="btn-quiet danger" aria-label={`Disconnect ${acc.name}`} disabled={busy !== null} onClick={() => setDisconnectingStored(acc)}>
          {busy === `disconnect-${acc.id}` ? "Disconnecting…" : "Disconnect"}
        </button>
      )}
      <button type="button" className="btn-quiet danger" aria-label={`Remove ${acc.name}`} disabled={busy !== null} onClick={() => setRemovingAccount(acc)}>
        {busy === `remove-${acc.id}` ? "Removing…" : "Remove"}
      </button>
      {acc.disconnected ? (
        <button type="button" className="btn" aria-label={`Reconnect ${acc.name}`} disabled={busy !== null}
          onClick={() => act(`reconnect-${acc.id}`, () => reconnectCloud(provider, acc.name, acc.id))}>
          {busy === `reconnect-${acc.id}` ? "Reconnecting…" : "Reconnect"}
        </button>
      ) : (
        <button type="button" className="btn" aria-label={`${provider === "blaxel" ? "Add a sandbox" : "Add a machine"} on ${acc.name}`} disabled={busy !== null || (provider === "gcp" && acc.project === null)}
          title={provider === "gcp" && acc.project === null ? "Add this account again with a project." : undefined}
          onClick={() => { setAddingOn(acc); setAdding(provider); }}>
          {busy === `add-${acc.id}` && <Spinner size={12} />}
          {provider === "blaxel"
            ? busy === `add-${acc.id}` ? "Making the sandbox…" : "Add a sandbox"
            : busy === `add-${acc.id}` ? "Making the machine…" : "Add a machine"}
        </button>
      )}
    </li>
  ));

  /** Which account the machine chip's Add a computer makes machines on, once there is a choice. */
  const defaultRow = (provider: CloudAddProvider) => {
    const choices = cloud.accounts.filter((acc) => acc.provider === provider && !acc.disconnected);
    if (choices.length === 0) return null;
    const signedIn = cloudAccount(cloud, provider);
    return (
      <li className="settings-row">
        <div className="settings-row-main">
          <span className="settings-row-name">Default account</span>
          <span className="settings-row-desc">Add a computer, on the machine chip, makes machines here.</span>
        </div>
        <select aria-label={`Default ${PROVIDER_NAME[provider]} account`} value={cloud.defaultAccounts[provider]} disabled={busy !== null}
          onChange={(e) => act("default", () => setDefaultCloudAccount(provider, e.target.value))}>
          <option value="cli">{signedIn === null ? `Your ${CLI[provider]} sign-in` : `${signedIn} (${CLI[provider]})`}</option>
          {choices.map((acc) => <option key={acc.id} value={acc.id}>{acc.name}</option>)}
        </select>
      </li>
    );
  };

  // AWS is offered only behind REALM_AWS_HOSTS, so Settings search does not name its row.
  const addAccountRow = (provider: CloudAddProvider) => (
    <li className="settings-row" data-setting={provider === "aws" ? undefined : `cloud-${provider}-add-account`}>
      <div className="settings-row-main">
        <span className="settings-row-name">Another account</span>
        <span className="settings-row-desc">{provider === "aws" ? "Add one with an access key." : "Sign in through the browser or add a key."} Your {CLI[provider]} sign-in is left alone.</span>
      </div>
      <button type="button" className="btn-quiet" disabled={busy !== null} onClick={() => setAddingAccount(provider)}>
        {busy === `account-${provider}` && <Spinner size={12} />}
        {busy === `account-${provider}` ? "Waiting for the sign-in…" : "Add account"}
      </button>
    </li>
  );

  /** The machines by the account they were made on, in the order each account first appears. */
  const groups = new Map<string, { label: string; provider: CloudProviderId; hosts: CloudHost[] }>();
  for (const h of cloud.hosts) {
    const name = hostAccountLabel(cloud, h);
    // A stored account can share its name with the CLI sign-in, so the CLI's heading says whose it is.
    const label = h.accountId === null && h.provider !== "azure" ? `${name} (${CLI[h.provider]})` : name;
    const key = `${h.provider}:${h.accountId ?? `cli:${name}`}`;
    const group = groups.get(key) ?? { label, provider: h.provider, hosts: [] };
    group.hosts.push(h);
    groups.set(key, group);
  }
  // Headings only once a provider has machines on more than one account; the mark says the provider.
  const providersOf = [...groups.values()].map((g) => g.provider);
  const headed = providersOf.length !== new Set(providersOf).size;

  const gOff = isDisconnected(cloud, "gcp");
  const bOff = isDisconnected(cloud, "blaxel");
  const aOff = isDisconnected(cloud, "aws");

  return (
    <>
      <h3 className="settings-head" data-setting="cloud-machines">Cloud machines</h3>
      <ul className="settings-list" aria-label="Google Cloud">
        <li className="settings-row device-row">
          <span className="device-mark" aria-hidden="true"><Icon name={PROVIDER_MARK.gcp} size={16} colored /></span>
          <div className="settings-row-main">
            <span className="settings-row-name">Google Cloud</span>
            <span className="settings-row-desc">{accountLine("gcp", `Signed in as ${g.account} in gcloud`, g.problem)}</span>
          </div>
          {((g.account !== null && !gOff) || g.realmKey) && disconnectButton("gcp")}
          {g.account === null ? (
            <button type="button" className="btn" onClick={() => void run(() => loadCloud())}>Check again</button>
          ) : gOff ? reconnectButton("gcp", g.account) : (
            <button type="button" className="btn" disabled={g.project === null || busy !== null} onClick={() => setAdding("gcp")}
              title={g.project === null ? "Choose a billing account and project first." : undefined}>
              {busy === "add-gcp" && <Spinner size={12} />}
              {busy === "add-gcp" ? "Making the machine…" : "Add a machine"}
            </button>
          )}
        </li>
        {g.account !== null && !gOff && (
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
        {g.billingAccount !== null && !gOff && (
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
        {g.realmKey && keyRow("gcp")}
        {earlierAccounts("gcp")}
        {storedRows("gcp")}
        {defaultRow("gcp")}
        {addAccountRow("gcp")}
      </ul>

      {a != null && (
        <ul className="settings-list" aria-label="AWS">
          <li className="settings-row device-row">
            <span className="device-mark" aria-hidden="true"><Icon name={PROVIDER_MARK.aws} size={16} colored /></span>
            <div className="settings-row-main">
              <span className="settings-row-name">AWS</span>
              <span className="settings-row-desc">{accountLine("aws", `Signed in to account ${a.account} in aws`, a.problem)}</span>
            </div>
            {((a.account !== null && !aOff) || a.realmKey) && disconnectButton("aws")}
            {a.account === null ? (
              <button type="button" className="btn" onClick={() => void run(() => loadCloud())}>Check again</button>
            ) : aOff ? reconnectButton("aws", a.account) : (
              <button type="button" className="btn" disabled={busy !== null} onClick={() => setAdding("aws")}>
                {busy === "add-aws" && <Spinner size={12} />}
                {busy === "add-aws" ? "Making the instance…" : "Add an instance"}
              </button>
            )}
          </li>
          {a.realmKey && keyRow("aws")}
          {earlierAccounts("aws")}
          {storedRows("aws")}
          {defaultRow("aws")}
          {addAccountRow("aws")}
        </ul>
      )}

      <ul className="settings-list" aria-label="Blaxel">
        <li className="settings-row device-row">
          <span className="device-mark" aria-hidden="true"><Icon name={PROVIDER_MARK.blaxel} size={16} colored /></span>
          <div className="settings-row-main">
            <span className="settings-row-name">Blaxel</span>
            <span className="settings-row-desc">{accountLine("blaxel", `Signed in to the ${b.workspace} workspace in bl. Pauses by itself when idle.`, b.problem)}</span>
          </div>
          {((b.workspace !== null && !bOff) || b.realmKey) && disconnectButton("blaxel")}
          {b.workspace === null ? (
            <button type="button" className="btn" onClick={() => void run(() => loadCloud())}>Check again</button>
          ) : bOff ? reconnectButton("blaxel", b.workspace) : (
            <button type="button" className="btn" disabled={busy !== null} onClick={() => setAdding("blaxel")}>
              {busy === "add-blaxel" && <Spinner size={12} />}
              {busy === "add-blaxel" ? "Making the sandbox…" : "Add a sandbox"}
            </button>
          )}
        </li>
        {b.realmKey && keyRow("blaxel")}
        {earlierAccounts("blaxel")}
        {storedRows("blaxel")}
        {defaultRow("blaxel")}
        {addAccountRow("blaxel")}
      </ul>

      <ul className="settings-list" aria-label="Cloud machines">
        {[...groups].map(([key, group]) => (
          <Fragment key={key}>
            {headed && (
              <li className="settings-row cloud-account-head" aria-label={`Machines on ${group.label}`}>
                <div className="settings-row-main">
                  <span className="settings-row-name">{group.label}</span>
                  <span className="settings-row-desc">{PROVIDER_NAME[group.provider]} · {group.hosts.length === 1 ? "1 machine" : `${group.hosts.length} machines`}</span>
                </div>
              </li>
            )}
            {group.hosts.map((h) => (
              <li key={h.id} className="settings-row device-row">
                <span className="device-mark" aria-hidden="true"><Icon name={PROVIDER_MARK[h.provider]} size={16} colored /></span>
                <div className="settings-row-main">
                  <span className="settings-row-name">{h.name}</span>
                  {restarts[h.id] === "unreachable" ? (
                    <span className="settings-row-desc cloud-restart-problem"><Icon name="alert" size={12} />Didn't answer within {CLOUD_RESTART_LIMIT_MS / 60_000} minutes of restarting.</span>
                  ) : (
                    <span className="settings-row-desc">{sizeWord(h.spec)} · {h.region} · {restarts[h.id] === "restarting"
                      ? <span className="cloud-restarting"><Spinner size={10} />Restarting</span>
                      : h.provider === "blaxel" && h.lastState === "paused" ? "Asleep" : STATE_WORD[h.lastState]}</span>
                  )}
                </div>
                {restarts[h.id] === "unreachable" && (
                  <button type="button" className="btn-quiet" onClick={() => void awaitCloudRestart(h.id)}>Check again</button>
                )}
                {h.provider === "blaxel" && h.providerRef !== null && restarts[h.id] === undefined && (
                  <button type="button" className="btn-quiet" aria-label={`Settings for ${h.name}`} disabled={busy !== null}
                    onClick={() => setEditing(h)}>
                    {busy === `update-${h.id}` ? "Saving…" : "Settings"}
                  </button>
                )}
                <button type="button" className="btn-quiet danger" aria-label={`Remove ${h.name}`} disabled={busy !== null}
                  onClick={() => setRemoving(h)}>
                  {busy === h.id ? "Removing…" : "Remove"}
                </button>
              </li>
            ))}
          </Fragment>
        ))}
        {cloud.hosts.length === 0 && (
          <li className="settings-row device-row device-empty">
            <span className="device-mark" aria-hidden="true"><Icon name="machine" size={16} /></span>
            <div className="settings-row-main">
              {cloud.disconnectedAccounts.length > 0 ? (
                <>
                  <span className="settings-row-name">No machines on a connected account.</span>
                  <span className="settings-row-desc">Machines on a disconnected account come back when you reconnect it.</span>
                </>
              ) : (
                <>
                  <span className="settings-row-name">No cloud machines yet.</span>
                  <span className="settings-row-desc">A machine stays until you remove it here, even when its space is deleted.</span>
                </>
              )}
            </div>
          </li>
        )}
      </ul>

      {adding === "blaxel" && (addingOn ?? b.workspace) !== null && <BlaxelSandboxSheet base={b.spec} workspace={addingOn?.name ?? b.workspace!} onClose={closeAdd}
        onConfirm={(spec) => { const on = addingOn; closeAdd(); act(on ? `add-${on.id}` : "add-blaxel", () => addCloudHost("blaxel", spec, on?.id ?? "cli")); }} />}
      {adding !== null && adding !== "blaxel" && <CloudAddSheet provider={adding} stored={addingOn ?? undefined} onClose={closeAdd}
        onConfirm={() => { const p = adding; const on = addingOn; closeAdd(); act(on ? `add-${on.id}` : `add-${p}`, () => addCloudHost(p, undefined, on?.id ?? "cli")); }} />}
      {addingAccount && <CloudAccountSheet provider={addingAccount} onClose={() => setAddingAccount(null)}
        onConfirm={(input) => { setAddingAccount(null); act(`account-${input.provider}`, () => addCloudAccount(input)); }} />}
      {disconnectingStored && (
        <ConfirmSheet title={`Disconnect ${disconnectingStored.name}?`}
          line={`Realm stops using ${disconnectingStored.name}. Its machines are hidden, not deleted.`}
          body="Its sign-in stays stored, so Reconnect brings it and its machines back."
          confirmLabel="Disconnect" onCancel={() => setDisconnectingStored(null)}
          onConfirm={() => { const acc = disconnectingStored; setDisconnectingStored(null); act(`disconnect-${acc.id}`, () => disconnectCloud(acc.provider, acc.id)); }} />
      )}
      {removingAccount && (
        <ConfirmSheet title={`Remove ${removingAccount.name}?`}
          line={removingAccount.method === "key"
            ? `Deletes its key from your Keychain and its folder in your Realm home.`
            : `Deletes its sign-in and its folder in your Realm home.`}
          body={`Remove its machines first. Your ${CLI[removingAccount.provider]} sign-in is not touched.`}
          confirmLabel="Remove account" onCancel={() => setRemovingAccount(null)}
          onConfirm={() => { const acc = removingAccount; setRemovingAccount(null); act(`remove-${acc.id}`, () => removeCloudAccount(acc.id)); }} />
      )}
      {editing && (editing.accountId !== null || b.workspace !== null) && <BlaxelSandboxSheet base={editing.spec} workspace={hostAccountLabel(cloud, editing)} host={editing} onClose={() => setEditing(null)}
        onConfirm={(spec) => { const h = editing; setEditing(null); act(`update-${h.id}`, () => updateCloudHost(h.id, spec)); }} />}
      {removing && (
        <ConfirmSheet title={`Remove ${removing.name}?`}
          line={`Deletes it on ${PROVIDER_NAME[removing.provider]}, with its ${removing.spec.diskGb} GB ${removing.provider === "blaxel" ? "volume" : "disk"}.`}
          body="Anything on it that was not brought back, agent sign-ins included, goes with it."
          confirmLabel="Remove machine" onCancel={keepHost}
          onConfirm={() => { const h = removing; setRemoving(null); act(h.id, () => removeCloudHost(h.id)); }} />
      )}
      {disconnecting && (disconnectingAccount !== null && !isDisconnected(cloud, disconnecting)
        ? <DisconnectAccountSheet provider={disconnecting} account={disconnectingAccount} realmKey={realmKey[disconnecting]}
            onCancel={keepConnected} onConfirm={() => disconnect(disconnecting)} />
        : <DisconnectCloudSheet provider={disconnecting} onCancel={keepConnected} onConfirm={() => disconnect(disconnecting)} />)}
    </>
  );
}

function CloudAddSheet({ provider, stored, onClose, onConfirm }: { provider: CloudAddProvider; stored?: StoredCloudAccount; onClose: () => void; onConfirm: () => void }) {
  const cloud = useApp((s) => s.cloud);
  const copy = cloud === null ? null : cloudAddCopy(cloud, provider, stored);
  if (copy === null) return null;
  return (
    <Sheet title={copy.title} onClose={onClose} width={420} tone="confirm"
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" onClick={onConfirm}>{copy.confirm}</button>
      </>}>
      <div className="confirm-stack">
        <p className="confirm-line">{copy.line}</p>
        <p className="confirm-body">{copy.body}</p>
      </div>
    </Sheet>
  );
}
