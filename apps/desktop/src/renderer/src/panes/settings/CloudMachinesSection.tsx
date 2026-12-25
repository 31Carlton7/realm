import type { CloudHost, CloudHostState, MadeByRealm } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { Menu, type MenuItem } from "../../components/Menu";
import { Sheet } from "../../components/Sheet";
import { Spinner } from "../../components/Spinner";
import { CLOUD_RESTART_LIMIT_MS, useApp } from "../../state/store";
import { BlaxelSandboxSheet } from "./BlaxelSandboxSheet";
import { CloudAccountSheet } from "./CloudAccountSheet";
import { cloudAccount, cloudAddCopy, hostAccountLabel, isCloudAddProvider, isDisconnected, sizeWord, type CloudAddProvider, type StoredCloudAccount } from "./cloud-add";
import { DisconnectAccountSheet, DisconnectCloudSheet } from "./CloudDisconnect";

const STATE_WORD: Record<CloudHostState, string> = {
  unknown: "Not checked yet", creating: "Being made", starting: "Starting", running: "Running",
  pausing: "Stopping", paused: "Stopped", destroying: "Being removed", failed: "Couldn't be made",
};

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
 * Every row is drawn as the engine Accounts card draws one: a tile, the name over a caption, the one
 * button the row needs right now, and the occasional actions behind ⋯. An account's ⋯ says under each
 * action what it does, since Disconnect (hide, and Reconnect brings back) and Remove (delete) differ.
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
  const made = useApp((s) => s.cloudMade);
  const loadCloudMade = useApp((s) => s.loadCloudMade);
  const powerComputer = useApp((s) => s.powerComputer);
  const setDefaultCloudAccount = useApp((s) => s.setDefaultCloudAccount);
  const drivers = useApp((s) => s.computerDrivers);
  const loadComputerDrivers = useApp((s) => s.loadComputerDrivers);
  const run = useApp((s) => s.run);
  const openSheet = useApp((s) => s.openSheet);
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
  useEffect(() => { void run(() => loadComputerDrivers()); }, [run, loadComputerDrivers]);
  useEffect(() => { void run(() => loadCloudMade()); }, [run, loadCloudMade]);

  const act = (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    run(() => fn().finally(() => setBusy(null)));
  };

  if (cloud === null || drivers === null) {
    return (
      <>
        <h3 className="settings-head" data-setting="cloud-machines">Cloud machines</h3>
        <p className="env-empty">Asking gcloud…</p>
      </>
    );
  }

  /** Each driver's name and its own mark, in its own colours, from `computers.drivers`. */
  const driverName = (id: string) => drivers.find((d) => d.id === id)?.name ?? id;
  const driverMark = (id: string) => drivers.find((d) => d.id === id)?.logo ?? "machine";
  // A host names its own driver, which `computers.drivers` may leave out (AWS, while it is gated off).
  const hostDriverName = (h: CloudHost) => h.driver?.name ?? driverName(h.provider);
  const hostDriverMark = (h: CloudHost) => h.driver?.logo ?? driverMark(h.provider);

  const g = cloud.gcp;
  const a = cloud.aws;
  const b = cloud.blaxel;

  const keyRow = (provider: CloudAddProvider, keyName: string) => (
    <li className="settings-row cloud-row cloud-sub-row" data-setting={`cloud-${provider}-key`}>
      <div className="settings-row-main">
        <span className="settings-row-name">Keychain key</span>
        <span className="settings-row-desc">Usage reads {driverName(provider)} spend with {keyName} from your Keychain.</span>
      </div>
    </li>
  );

  /** The CLI sign-in's ⋯: Disconnect, saying what it keeps. */
  const disconnectMenu = (provider: CloudAddProvider, name: string, signedIn: boolean) => (
    <MoreMenu name={name} inApp items={[{
      label: "Disconnect", icon: <Icon name="unlink" size={14} />, disabled: busy !== null, onSelect: () => setDisconnecting(provider),
      detail: signedIn ? "Hides its machines until you reconnect." : "Deletes Realm's key from your Keychain.",
    }]} />
  );

  const reconnectButton = (provider: CloudAddProvider, account: string) => (
    <button type="button" className="sf-btn secondary sm" aria-label={`Reconnect ${account}`} disabled={busy !== null}
      onClick={() => act(`reconnect-${provider}`, () => reconnectCloud(provider, account))}>
      {busy === `reconnect-${provider}` ? "Reconnecting…" : "Reconnect"}
    </button>
  );

  /** The provider's line under its name, with Disconnecting… once its Disconnect is under way. */
  const providerLine = (provider: CloudAddProvider, line: string | null) => busy === `disconnect-${provider}`
    ? <AccountCap detail={line ?? undefined} state="Disconnecting…" busy />
    : line && <span className="settings-row-desc">{line}</span>;

  /** What the provider's row says under its name. */
  const accountLine = (provider: CloudAddProvider, signedIn: string, problem: string | null) =>
    cloudAccount(cloud, provider) === null ? problem
      : isDisconnected(cloud, provider) ? `Disconnected from ${cloudAccount(cloud, provider)}. Your ${CLI[provider]} sign-in stays.`
      : signedIn;

  /** Accounts disconnected earlier that the CLI is no longer signed in to, each with Reconnect. */
  const earlierAccounts = (provider: CloudAddProvider) => cloud.disconnectedAccounts
    .filter((r) => r.provider === provider && r.accountId === undefined && r.account !== cloudAccount(cloud, provider))
    .map((r) => (
      <li key={r.account} className="settings-row cloud-row" data-setting={`cloud-${provider}-disconnected`}>
        <span className="sp-tile32" aria-hidden="true"><Icon name="user" size={16} /></span>
        <div className="settings-row-main">
          <span className="settings-row-name" title={r.account}>{r.account}</span>
          <AccountCap state="Disconnected" title={HIDDEN} />
        </div>
        {reconnectButton(provider, r.account)}
      </li>
    ));

  const keyName = { gcp: g.keyName, aws: a?.keyName ?? null, blaxel: b.keyName };
  const disconnectingKey = disconnecting === null ? null : keyName[disconnecting];
  const disconnectingAccount = disconnecting === null ? null : cloudAccount(cloud, disconnecting);
  const keepConnected = () => setDisconnecting(null);
  const disconnect = (provider: CloudAddProvider) => { setDisconnecting(null); act(`disconnect-${provider}`, () => disconnectCloud(provider)); };

  const storedRows = (provider: CloudAddProvider) => cloud.accounts.filter((acc) => acc.provider === provider).map((acc) => {
    const making = busy === `add-${acc.id}`;
    const noProject = provider === "gcp" && acc.project === null;
    const state = busy === `disconnect-${acc.id}` ? "Disconnecting…" : busy === `remove-${acc.id}` ? "Removing…" : acc.disconnected ? "Disconnected" : null;
    return (
      <li key={acc.id} className="settings-row cloud-row">
        <span className="sp-tile32" aria-hidden="true"><Icon name="user" size={16} /></span>
        <div className="settings-row-main">
          <span className="settings-row-name" title={acc.name}>{acc.name}</span>
          <AccountCap detail={`${acc.method === "browser" ? "Signed in through the browser" : "Key in your Keychain"}${provider !== "gcp" ? "" : acc.project ? ` · ${acc.project}` : " · No project yet"}`}
            state={state} busy={state !== null && state !== "Disconnected"} title={acc.disconnected ? HIDDEN : "Stored by Realm."} />
        </div>
        {acc.disconnected ? (
          <button type="button" className="sf-btn secondary sm" aria-label={`Reconnect ${acc.name}`} disabled={busy !== null}
            onClick={() => act(`reconnect-${acc.id}`, () => reconnectCloud(provider, acc.name, acc.id))}>
            {busy === `reconnect-${acc.id}` ? "Reconnecting…" : "Reconnect"}
          </button>
        ) : (
          <button type="button" className="sf-btn secondary sm" aria-label={`${provider === "blaxel" ? "Add a sandbox" : "Add a machine"} on ${acc.name}`} disabled={busy !== null || noProject}
            title={noProject ? "Add this account again with a project." : undefined}
            onClick={() => { setAddingOn(acc); setAdding(provider); }}>
            {making && <Spinner size={12} />}
            {provider === "blaxel"
              ? making ? "Making the sandbox…" : "Add a sandbox"
              : making ? "Making the machine…" : "Add a machine"}
          </button>
        )}
        <MoreMenu name={acc.name} inApp items={[
          ...(acc.disconnected ? [] : [{
            label: "Disconnect", icon: <Icon name="unlink" size={14} />, disabled: busy !== null, onSelect: () => setDisconnectingStored(acc),
            detail: "Hides its machines until you reconnect.",
          }, { kind: "separator" } as const]),
          {
            label: "Remove", icon: <Icon name="trash" size={14} />, danger: true, disabled: busy !== null, onSelect: () => setRemovingAccount(acc),
            detail: acc.method === "key" ? "Deletes its key and its folder." : "Deletes its sign-in and its folder.",
          },
        ]} />
      </li>
    );
  });

  /** Which account the machine chip's Add a computer makes machines on, once there is a choice. */
  const defaultRow = (provider: CloudAddProvider) => {
    const choices = cloud.accounts.filter((acc) => acc.provider === provider && !acc.disconnected);
    if (choices.length === 0) return null;
    const signedIn = cloudAccount(cloud, provider);
    return (
      <li className="settings-row cloud-row cloud-select-row">
        <span className="sp-tile32" aria-hidden="true"><Icon name="star" size={16} /></span>
        <div className="settings-row-main">
          <span className="settings-row-name">Default account</span>
          <span className="settings-row-desc">Add a computer, on the machine chip, makes machines here.</span>
        </div>
        <select aria-label={`Default ${driverName(provider)} account`} value={cloud.defaultAccounts[provider]} disabled={busy !== null}
          onChange={(e) => act("default", () => setDefaultCloudAccount(provider, e.target.value))}>
          <option value="cli">{signedIn === null ? `Your ${CLI[provider]} sign-in` : `${signedIn} (${CLI[provider]})`}</option>
          {choices.map((acc) => <option key={acc.id} value={acc.id}>{acc.name}</option>)}
        </select>
      </li>
    );
  };

  // AWS is offered only behind REALM_AWS_HOSTS, so Settings search does not name its row.
  const addAccountRow = (provider: CloudAddProvider) => (
    <li className="settings-row cloud-add-row" data-setting={provider === "aws" ? undefined : `cloud-${provider}-add-account`}>
      <button type="button" className="sp-set account-add" disabled={busy !== null} onClick={() => setAddingAccount(provider)}
        title={`${provider === "aws" ? "Add one with an access key." : "Sign in through the browser or add a key."} Your ${CLI[provider]} sign-in is left alone.`}>
        <span className="sp-tile32">{busy === `account-${provider}` ? <Spinner size={12} /> : <Icon name="add" size={16} />}</span>
        <span className="txt"><span className="lbl">{busy === `account-${provider}` ? "Waiting for the sign-in…" : "Add account"}</span></span>
      </button>
    </li>
  );

  /** The machines by the account they were made on, in the order each account first appears. */
  const groups = new Map<string, { label: string; provider: string; hosts: CloudHost[] }>();
  for (const h of cloud.hosts) {
    const name = hostAccountLabel(cloud, h);
    // A stored account can share its name with the CLI sign-in, so the CLI's heading says whose it is.
    const label = h.accountId === null && isCloudAddProvider(h.provider) ? `${name} (${CLI[h.provider]})` : name;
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
        <li className="settings-row cloud-row">
          <span className="sp-tile32" aria-hidden="true"><Icon name={driverMark("gcp")} size={16} colored /></span>
          <div className="settings-row-main">
            <span className="settings-row-name">Google Cloud</span>
            {providerLine("gcp", accountLine("gcp", `Signed in as ${g.account} in gcloud`, g.problem))}
          </div>
          {g.account === null ? (
            <button type="button" className="sf-btn secondary sm" onClick={() => void run(() => loadCloud())}>Check again</button>
          ) : gOff ? reconnectButton("gcp", g.account) : (
            <button type="button" className="sf-btn secondary sm" disabled={g.project === null || busy !== null} onClick={() => setAdding("gcp")}
              title={g.project === null ? "Choose a billing account and project first." : undefined}>
              {busy === "add-gcp" && <Spinner size={12} />}
              {busy === "add-gcp" ? "Making the machine…" : "Add a machine"}
            </button>
          )}
          {((g.account !== null && !gOff) || g.realmKey) && disconnectMenu("gcp", "Google Cloud", g.account !== null && !gOff)}
        </li>
        {g.account !== null && !gOff && (
          <li className="settings-row cloud-row cloud-sub-row cloud-select-row" data-setting="cloud-gcp-billing">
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
          <li className="settings-row cloud-row cloud-sub-row cloud-select-row" data-setting="cloud-gcp-project">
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
        {g.keyName && keyRow("gcp", g.keyName)}
        {earlierAccounts("gcp")}
        {storedRows("gcp")}
        {defaultRow("gcp")}
        {addAccountRow("gcp")}
      </ul>

      {a != null && (
        <ul className="settings-list" aria-label="AWS">
          <li className="settings-row cloud-row">
            <span className="sp-tile32" aria-hidden="true"><Icon name={driverMark("aws")} size={16} colored /></span>
            <div className="settings-row-main">
              <span className="settings-row-name">AWS</span>
              {providerLine("aws", accountLine("aws", `Signed in to account ${a.account} in aws`, a.problem))}
            </div>
            {a.account === null ? (
              <button type="button" className="sf-btn secondary sm" onClick={() => void run(() => loadCloud())}>Check again</button>
            ) : aOff ? reconnectButton("aws", a.account) : (
              <button type="button" className="sf-btn secondary sm" disabled={busy !== null} onClick={() => setAdding("aws")}>
                {busy === "add-aws" && <Spinner size={12} />}
                {busy === "add-aws" ? "Making the instance…" : "Add an instance"}
              </button>
            )}
            {((a.account !== null && !aOff) || a.realmKey) && disconnectMenu("aws", "AWS", a.account !== null && !aOff)}
          </li>
          {a.keyName && keyRow("aws", a.keyName)}
          {earlierAccounts("aws")}
          {storedRows("aws")}
          {defaultRow("aws")}
          {addAccountRow("aws")}
        </ul>
      )}

      <ul className="settings-list" aria-label="Blaxel">
        <li className="settings-row cloud-row">
          <span className="sp-tile32" aria-hidden="true"><Icon name={driverMark("blaxel")} size={16} colored /></span>
          <div className="settings-row-main">
            <span className="settings-row-name">Blaxel</span>
            {providerLine("blaxel", accountLine("blaxel", `Signed in to the ${b.workspace} workspace in bl. Pauses by itself when idle.`, b.problem))}
          </div>
          {b.workspace === null ? (
            <button type="button" className="sf-btn secondary sm" onClick={() => void run(() => loadCloud())}>Check again</button>
          ) : bOff ? reconnectButton("blaxel", b.workspace) : (
            <button type="button" className="sf-btn secondary sm" disabled={busy !== null} onClick={() => setAdding("blaxel")}>
              {busy === "add-blaxel" && <Spinner size={12} />}
              {busy === "add-blaxel" ? "Making the sandbox…" : "Add a sandbox"}
            </button>
          )}
          {((b.workspace !== null && !bOff) || b.realmKey) && disconnectMenu("blaxel", "Blaxel", b.workspace !== null && !bOff)}
        </li>
        {b.keyName && keyRow("blaxel", b.keyName)}
        {earlierAccounts("blaxel")}
        {storedRows("blaxel")}
        {defaultRow("blaxel")}
        {addAccountRow("blaxel")}
      </ul>

      <ul className="settings-list" aria-label="Cloud machines">
        {[...groups].map(([key, group]) => (
          <Fragment key={key}>
            {headed && (
              <li className="settings-row cloud-row cloud-account-head" aria-label={`Machines on ${group.label}`}>
                <span className="sp-tile32" aria-hidden="true"><Icon name="user" size={16} /></span>
                <div className="settings-row-main">
                  <span className="settings-row-name" title={group.label}>{group.label}</span>
                  <AccountCap detail={`${hostDriverName(group.hosts[0]!)} · ${group.hosts.length === 1 ? "1 machine" : `${group.hosts.length} machines`}`} />
                </div>
              </li>
            )}
            {group.hosts.map((h) => {
              const restart = restarts[h.id];
              const unfinished = busy === h.id ? null : h.removeUnfinished ?? null;
              // Setup failed on a machine that is running: it bills while nothing uses it, so Stop comes first.
              const stranded = h.setup === "failed" && h.lastState === "running" && busy !== h.id && (drivers.find((d) => d.id === h.provider)?.capabilities.stop ?? false);
              const state = restart === "unreachable" ? `Didn't answer within ${CLOUD_RESTART_LIMIT_MS / 60_000} minutes of restarting.`
                : busy === h.id ? "Removing…" : busy === `stop-${h.id}` ? "Stopping…" : busy === `update-${h.id}` ? "Saving…" : restart === "restarting" ? "Restarting"
                : unfinished ? "Removing may not have finished"
                : h.lastState === "failed" && h.providerRef === null ? (h.neverMade ? "Never made" : "May have been made")
                : stranded ? "Running · setup failed"
                : h.provider === "blaxel" && h.lastState === "paused" ? "Asleep" : STATE_WORD[h.lastState];
              const settings = h.provider === "blaxel" && h.providerRef !== null && restart === undefined;
              return (
                <li key={h.id} className="settings-row cloud-row">
                  <span className="sp-tile32" aria-hidden="true"><Icon name={hostDriverMark(h)} size={16} colored /></span>
                  <div className="settings-row-main">
                    <span className="settings-row-name" title={h.name}>{h.name}</span>
                    <AccountCap detail={restart === "unreachable" ? undefined : `${sizeWord(h.spec)} · ${h.region}`} state={state}
                      warn={restart === "unreachable" || h.lastState === "failed" || unfinished !== null || stranded}
                      busy={restart === "restarting" || busy === h.id || busy === `stop-${h.id}` || busy === `update-${h.id}`} />
                    {h.lastState === "failed" && h.providerRef === null && !h.neverMade && busy !== h.id && (
                      <span className="settings-row-desc">
                        Creating {h.name} failed, and Realm couldn't check whether {hostDriverName(h)} made it anyway. Check there before you remove it, because it may be billing.
                      </span>
                    )}
                    {unfinished && (
                      <span className="settings-row-desc">
                        {h.name} may still be billing.{unfinished.consoleUrl && <> <a href={unfinished.consoleUrl} target="_blank" rel="noreferrer">See it on {hostDriverName(h)}</a></>}
                      </span>
                    )}
                  </div>
                  {restart === "unreachable" && (
                    <button type="button" className="sf-btn secondary sm" onClick={() => void awaitCloudRestart(h.id)}>Check again</button>
                  )}
                  {unfinished && (
                    <button type="button" className="sf-btn secondary sm" disabled={busy !== null} onClick={() => act(h.id, () => removeCloudHost(h.id))}>Try Remove again</button>
                  )}
                  {stranded && (
                    <>
                      <button type="button" className="sf-btn secondary sm" disabled={busy !== null}
                        onClick={() => act(`stop-${h.id}`, () => powerComputer(h.id, "stop").then(() => {}))}>
                        <Icon name="stop" size={14} className="cc-filled" />Stop
                      </button>
                      <button type="button" className="sf-btn secondary sm" disabled={busy !== null}
                        onClick={() => openSheet({ kind: "add-computer", hostId: h.id, name: h.name })}>Try again</button>
                      <button type="button" className="sf-btn secondary sm" disabled={busy !== null} onClick={() => setRemoving(h)}>Remove</button>
                    </>
                  )}
                  <MoreMenu name={h.name} items={[
                    { label: "Edit…", icon: <Icon name="edit" size={14} />, disabled: busy !== null, onSelect: () => openSheet({ kind: "edit-computer", hostId: h.id }) },
                    ...(settings ? [{ label: "Settings", icon: <Icon name="settings" size={14} />, disabled: busy !== null, onSelect: () => setEditing(h) }] : []),
                    { kind: "separator" } as const,
                    { label: "Remove", icon: <Icon name="trash" size={14} />, danger: true, disabled: busy !== null, onSelect: () => setRemoving(h) },
                  ]} />
                </li>
              );
            })}
          </Fragment>
        ))}
        {cloud.hosts.length === 0 && (
          <li className="settings-row cloud-row device-empty">
            <span className="sp-tile32" aria-hidden="true"><Icon name="machine" size={16} /></span>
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

      {made && (made.made.length > 0 || made.problems.length > 0) && <MadeByRealmList made={made.made} problems={made.problems} driverName={driverName} driverMark={driverMark} />}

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
      {removingAccount && (() => {
        const left = made?.made.filter((m) => m.accountId === removingAccount.id) ?? [];
        return (
          <ConfirmSheet title={`Remove ${removingAccount.name}?`}
            line={removingAccount.method === "key"
              ? `Deletes its key from your Keychain and its folder in your Realm home.`
              : `Deletes its sign-in and its folder in your Realm home.`}
            body={left.length > 0
              ? `${driverName(removingAccount.provider)} still has ${left.length === 1 ? "this" : "these"}, made by Realm. Removing the account does not delete ${left.length === 1 ? "it" : "them"}, and Realm will no longer see ${left.length === 1 ? "it" : "them"}.`
              : `Remove its machines first. Your ${CLI[removingAccount.provider]} sign-in is not touched.`}
            confirmLabel="Remove account" onCancel={() => setRemovingAccount(null)}
            onConfirm={() => { const acc = removingAccount; setRemovingAccount(null); act(`remove-${acc.id}`, () => removeCloudAccount(acc.id)); }}>
            {left.length > 0 && <ul className="made-list" aria-label="Still on the account">{left.map((m) => <MadeLine key={`${m.provider}:${m.ref}`} thing={m} provider={driverName(m.provider)} />)}</ul>}
          </ConfirmSheet>
        );
      })()}
      {editing && (editing.accountId !== null || b.workspace !== null) && <BlaxelSandboxSheet base={editing.spec} workspace={hostAccountLabel(cloud, editing)} host={editing} onClose={() => setEditing(null)}
        onConfirm={(spec) => { const h = editing; setEditing(null); act(`update-${h.id}`, () => updateCloudHost(h.id, spec)); }} />}
      {removing && (
        <ConfirmSheet title={`Remove ${removing.name}?`}
          line={`Deletes it on ${hostDriverName(removing)}, with its ${removing.spec.diskGb} GB ${removing.provider === "blaxel" ? "volume" : "disk"}.`}
          body="Anything on it that was not brought back, agent sign-ins included, goes with it."
          confirmLabel="Remove machine" onCancel={keepHost}
          onConfirm={() => { const h = removing; setRemoving(null); act(h.id, () => removeCloudHost(h.id)); }} />
      )}
      {disconnecting && (disconnectingAccount !== null && !isDisconnected(cloud, disconnecting)
        ? <DisconnectAccountSheet provider={disconnecting} account={disconnectingAccount} keyName={disconnectingKey}
            onCancel={keepConnected} onConfirm={() => disconnect(disconnecting)} />
        : disconnectingKey !== null && <DisconnectCloudSheet provider={disconnecting} keyName={disconnectingKey} onCancel={keepConnected} onConfirm={() => disconnect(disconnecting)} />)}
    </>
  );
}

const HIDDEN = "Its machines are hidden until you reconnect it.";

const KIND_WORD: Record<MadeByRealm["kind"], string> = { machine: "Machine", disk: "Disk", volume: "Volume", "spot-request": "Spot request" };

/** What it is, whose, and what it bills: by the hour while it runs, else by the month. */
function madeDetail(m: MadeByRealm): string {
  const price = m.perHour !== null && m.perHour > 0 ? `$${m.perHour.toFixed(2)} an hour` : m.perMonth !== null ? `$${m.perMonth.toFixed(2)} a month` : null;
  return [KIND_WORD[m.kind], m.account, price].filter(Boolean).join(" · ");
}

/** One thing a provider holds with Realm's label: what and where it is, its price, and its page there. */
function MadeLine({ thing, provider }: { thing: MadeByRealm; provider: string }) {
  return (
    <li className="made-line">
      <span className="made-name" title={thing.name}>{thing.name}</span>
      <span className="made-detail">{madeDetail(thing)}</span>
      {thing.consoleUrl && <a className="made-link" href={thing.consoleUrl} target="_blank" rel="noreferrer">See it on {provider}</a>}
    </li>
  );
}

/**
 * Settings ▸ Devices ▸ Made by Realm, not in this list: what each connected account holds with Realm's
 * `made-by=realm` label that no row above holds, each with its price and a link to it on the provider.
 * Read-only on purpose: Realm never deletes a machine by itself, and offers no delete here either.
 */
function MadeByRealmList({ made, problems, driverName, driverMark }: {
  made: MadeByRealm[]; problems: string[]; driverName: (id: string) => string; driverMark: (id: string) => string;
}) {
  return (
    <>
      <h3 className="settings-head" data-setting="cloud-made-by-realm">Made by Realm, not in this list</h3>
      <p className="settings-hint">Realm made these and lost track of them, or they outlived their machine. They may still bill. Remove them on the provider's own page.</p>
      <ul className="settings-list" aria-label="Made by Realm, not in this list">
        {made.map((m) => (
          <li key={`${m.provider}:${m.accountId ?? ""}:${m.ref}`} className="settings-row cloud-row">
            <span className="sp-tile32" aria-hidden="true"><Icon name={driverMark(m.provider)} size={16} colored /></span>
            <div className="settings-row-main">
              <span className="settings-row-name" title={m.name}>{m.name}</span>
              <AccountCap detail={madeDetail(m)} />
            </div>
            {m.consoleUrl && <a className="sf-btn secondary sm" href={m.consoleUrl} target="_blank" rel="noreferrer">See it on {driverName(m.provider)}</a>}
          </li>
        ))}
        {problems.map((p) => (
          <li key={p} className="settings-row cloud-row">
            <span className="sp-tile32" aria-hidden="true"><Icon name="alert" size={16} /></span>
            <div className="settings-row-main"><span className="settings-row-desc">{p}</span></div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A row's caption: what it is, then its state, as the engine Accounts card writes one. */
function AccountCap({ detail, state, warn, busy, title }: { detail?: string; state?: string | null; warn?: boolean; busy?: boolean; title?: string }) {
  return (
    <span className="account-cap" title={title}>
      {detail && <span className="account-cap-detail">{detail}</span>}
      {state && (
        <span className="account-state" data-tone={warn ? "warning" : undefined}>
          {warn && <Icon name="alert" size={12} />}{busy && <Spinner size={10} />}<span>{state}</span>
        </span>
      )}
    </span>
  );
}

/** A row's ⋯ and the menu it opens. `inApp` draws the rows' lines under their names. */
function MoreMenu({ name, items, inApp }: { name: string; items: MenuItem[]; inApp?: boolean }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" className="icon-btn account-more" aria-haspopup="menu" aria-expanded={open}
        aria-label={`More for ${name}`} onClick={() => setOpen((v) => !v)}>
        <Icon name="more" size={14} />
      </button>
      {open && <Menu anchorRef={button} align="right" label={`Actions for ${name}`} inApp={inApp} className={inApp ? "machine-menu" : undefined}
        onClose={() => setOpen(false)} items={items} />}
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
        <p className="confirm-body">{copy.body} Realm can't run sessions on it yet.</p>
      </div>
    </Sheet>
  );
}
