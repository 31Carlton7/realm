import type { MadeByRealm } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useRef, useState } from "react";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { Menu, type MenuItem } from "../../components/Menu";
import { Spinner } from "../../components/Spinner";
import { useApp } from "../../state/store";
import { CloudAccountSheet } from "./CloudAccountSheet";
import { cloudAccount, isDisconnected, type CloudAddProvider, type StoredCloudAccount } from "./cloud-add";
import { DisconnectAccountSheet, DisconnectCloudSheet } from "./CloudDisconnect";

const CLI: Record<CloudAddProvider, string> = { gcp: "gcloud", aws: "aws", blaxel: "bl", azure: "az" };

/**
 * Settings ▸ Devices ▸ Cloud accounts: the accounts each kind of computer Add offers makes machines on.
 * For Google Cloud, the account gcloud is signed in to and which billing account and project Realm's
 * machines go on; for AWS, while it is offered, the account the aws CLI is signed in to. The machines
 * themselves are under Computers, added and edited through the same windows as the machine chip's.
 * Each signed-in account has a Disconnect: Realm stops using it, hides its machines and deletes
 * Realm's own Keychain key for the provider if there is one. The CLI stays signed in. A disconnected
 * account keeps its row with Reconnect, including one the CLI has since signed out of or moved off.
 * Beside each CLI sign-in, Realm can store more accounts of its own, each with Disconnect and Remove,
 * and one account per provider is the default Add a computer makes machines on.
 * Every row is drawn as the engine Accounts card draws one: a tile, the name over a caption, the one
 * button the row needs right now, and the occasional actions behind ⋯. An account's ⋯ says under each
 * action what it does, since Disconnect (hide, and Reconnect brings back) and Remove (delete) differ.
 * A kind Add does not offer has no account block here; Usage still reads its spend.
 */
export function CloudAccountsSection() {
  const cloud = useApp((s) => s.cloud);
  const loadCloud = useApp((s) => s.loadCloud);
  const chooseGcp = useApp((s) => s.chooseGcp);
  const disconnectCloud = useApp((s) => s.disconnectCloud);
  const reconnectCloud = useApp((s) => s.reconnectCloud);
  const addCloudAccount = useApp((s) => s.addCloudAccount);
  const removeCloudAccount = useApp((s) => s.removeCloudAccount);
  const made = useApp((s) => s.cloudMade);
  const loadCloudMade = useApp((s) => s.loadCloudMade);
  const setDefaultCloudAccount = useApp((s) => s.setDefaultCloudAccount);
  const drivers = useApp((s) => s.computerDrivers);
  const loadComputerDrivers = useApp((s) => s.loadComputerDrivers);
  const run = useApp((s) => s.run);
  const [addingAccount, setAddingAccount] = useState<CloudAddProvider | null>(null);
  const [disconnectingStored, setDisconnectingStored] = useState<StoredCloudAccount | null>(null);
  const [removingAccount, setRemovingAccount] = useState<StoredCloudAccount | null>(null);
  const [disconnecting, setDisconnecting] = useState<CloudAddProvider | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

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
        <h3 className="settings-head" data-setting="cloud-accounts">Cloud accounts</h3>
        <p className="env-empty">Asking gcloud…</p>
      </>
    );
  }

  /** Each driver's name and its own mark, in its own colours, from `computers.drivers`. */
  const driverName = (id: string) => drivers.find((d) => d.id === id)?.name ?? id;
  const driverMark = (id: string) => drivers.find((d) => d.id === id)?.logo ?? "machine";
  /** Whether Add offers the kind, which is what puts its accounts here. */
  const offered = (id: CloudAddProvider) => drivers.some((d) => d.id === id);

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
    <MoreMenu name={name} items={[{
      label: "Disconnect", icon: <Icon name="unlink" size={14} />, noAgent: "cloud account", disabled: busy !== null, onSelect: () => setDisconnecting(provider),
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

  const keyName = { gcp: g.keyName, aws: a?.keyName ?? null, blaxel: b.keyName, azure: cloud.azure?.keyName ?? null };
  const disconnectingKey = disconnecting === null ? null : keyName[disconnecting];
  const disconnectingAccount = disconnecting === null ? null : cloudAccount(cloud, disconnecting);
  const keepConnected = () => setDisconnecting(null);
  const disconnect = (provider: CloudAddProvider) => { setDisconnecting(null); act(`disconnect-${provider}`, () => disconnectCloud(provider)); };

  const storedRows = (provider: CloudAddProvider) => cloud.accounts.filter((acc) => acc.provider === provider).map((acc) => {
    const state = busy === `disconnect-${acc.id}` ? "Disconnecting…" : busy === `remove-${acc.id}` ? "Removing…" : acc.disconnected ? "Disconnected" : null;
    return (
      <li key={acc.id} className="settings-row cloud-row">
        <span className="sp-tile32" aria-hidden="true"><Icon name="user" size={16} /></span>
        <div className="settings-row-main">
          <span className="settings-row-name" title={acc.name}>{acc.name}</span>
          <AccountCap detail={`${acc.method === "browser" ? "Signed in through the browser" : "Key in your Keychain"}${provider !== "gcp" ? "" : acc.project ? ` · ${acc.project}` : " · No project yet"}`}
            state={state} busy={state !== null && state !== "Disconnected"} title={acc.disconnected ? HIDDEN : "Stored by Realm."} />
        </div>
        {acc.disconnected && (
          <button type="button" className="sf-btn secondary sm" aria-label={`Reconnect ${acc.name}`} disabled={busy !== null}
            onClick={() => act(`reconnect-${acc.id}`, () => reconnectCloud(provider, acc.name, acc.id))}>
            {busy === `reconnect-${acc.id}` ? "Reconnecting…" : "Reconnect"}
          </button>
        )}
        <MoreMenu name={acc.name} items={[
          ...(acc.disconnected ? [] : [{
            label: "Disconnect", icon: <Icon name="unlink" size={14} />, noAgent: "cloud account", disabled: busy !== null, onSelect: () => setDisconnectingStored(acc),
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
          <span className="settings-row-desc">Add a computer makes machines here.</span>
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

  const gOff = isDisconnected(cloud, "gcp");
  const aOff = isDisconnected(cloud, "aws");
  const bOff = isDisconnected(cloud, "blaxel");

  return (
    <>
      <h3 className="settings-head" data-setting="cloud-accounts">Cloud accounts</h3>
      {offered("gcp") && <ul className="settings-list" aria-label={driverName("gcp")}>
        <li className="settings-row cloud-row">
          <span className="sp-tile32" aria-hidden="true"><Icon name={driverMark("gcp")} size={16} colored /></span>
          <div className="settings-row-main">
            <span className="settings-row-name">{driverName("gcp")}</span>
            {providerLine("gcp", accountLine("gcp", `Signed in as ${g.account} in gcloud`, g.problem))}
          </div>
          {g.account === null ? (
            <button type="button" className="sf-btn secondary sm" onClick={() => void run(() => loadCloud())}>Check again</button>
          ) : gOff && reconnectButton("gcp", g.account)}
          {((g.account !== null && !gOff) || g.realmKey) && disconnectMenu("gcp", driverName("gcp"), g.account !== null && !gOff)}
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
      </ul>}

      {a != null && offered("aws") && (
        <ul className="settings-list" aria-label={driverName("aws")}>
          <li className="settings-row cloud-row">
            <span className="sp-tile32" aria-hidden="true"><Icon name={driverMark("aws")} size={16} colored /></span>
            <div className="settings-row-main">
              <span className="settings-row-name">{driverName("aws")}</span>
              {providerLine("aws", accountLine("aws", `Signed in to account ${a.account} in aws`, a.problem))}
            </div>
            {a.account === null ? (
              <button type="button" className="sf-btn secondary sm" onClick={() => void run(() => loadCloud())}>Check again</button>
            ) : aOff && reconnectButton("aws", a.account)}
            {((a.account !== null && !aOff) || a.realmKey) && disconnectMenu("aws", driverName("aws"), a.account !== null && !aOff)}
          </li>
          {a.keyName && keyRow("aws", a.keyName)}
          {earlierAccounts("aws")}
          {storedRows("aws")}
          {defaultRow("aws")}
          {addAccountRow("aws")}
        </ul>
      )}

      {offered("blaxel") && (
        <ul className="settings-list" aria-label={driverName("blaxel")}>
          <li className="settings-row cloud-row">
            <span className="sp-tile32" aria-hidden="true"><Icon name={driverMark("blaxel")} size={16} colored /></span>
            <div className="settings-row-main">
              <span className="settings-row-name">{driverName("blaxel")}</span>
              {providerLine("blaxel", accountLine("blaxel", `Signed in to the ${b.workspace} workspace in bl. Pauses by itself when idle.`, b.problem))}
            </div>
            {b.workspace === null ? (
              <button type="button" className="sf-btn secondary sm" onClick={() => void run(() => loadCloud())}>Check again</button>
            ) : bOff && reconnectButton("blaxel", b.workspace)}
            {((b.workspace !== null && !bOff) || b.realmKey) && disconnectMenu("blaxel", driverName("blaxel"), b.workspace !== null && !bOff)}
          </li>
          {b.keyName && keyRow("blaxel", b.keyName)}
          {earlierAccounts("blaxel")}
          {storedRows("blaxel")}
          {defaultRow("blaxel")}
          {addAccountRow("blaxel")}
        </ul>
      )}

      {made && (made.made.length > 0 || made.problems.length > 0) && <MadeByRealmList made={made.made} problems={made.problems} driverName={driverName} driverMark={driverMark} />}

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
export function AccountCap({ detail, state, warn, busy, title }: { detail?: string; state?: string | null; warn?: boolean; busy?: boolean; title?: string }) {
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

/** A row's ⋯ and the menu it opens. */
export function MoreMenu({ name, items }: { name: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={button} type="button" className="icon-btn account-more" aria-haspopup="menu" aria-expanded={open}
        aria-label={`More for ${name}`} onClick={() => setOpen((v) => !v)}>
        <Icon name="more" size={14} />
      </button>
      {open && <Menu anchorRef={button} align="right" label={`Actions for ${name}`} className="machine-menu"
        onClose={() => setOpen(false)} items={items} />}
    </>
  );
}
