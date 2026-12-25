import { useCallback, useEffect, useRef, useState } from "react";
import {
  CLOUD_PROVIDER_LABEL, CLOUD_SPEND_PROVIDERS, formatSpan, formatUsd,
  type CloudCredit, type CloudMachine, type CloudProviderReading, type CloudSpendFigure, type CloudSpendProviderId, type CloudSpendSnapshot,
} from "@realm/contracts";
import { Icon } from "@realm/ui";
import { rpc } from "../../../rpc/client";
import { whenLabel } from "../../schedules/schedule-model";
import { DisconnectCloudSheet } from "../CloudDisconnect";
import { useMinuteClock } from "./PlanCard";

/**
 * Settings ▸ Usage ▸ Cloud: what each cloud account Realm can run agents on has spent this month, and
 * which of its machines are up. Every figure is the provider's own, read by the server with read-only
 * keys and cached there, so each one says when it was read and where it came from.
 *
 * `refreshTick` is the page's Refresh: each new value asks the server to re-read what is free to read.
 */
export function CloudSpendCard({ refreshTick = 0 }: { refreshTick?: number }) {
  const [snapshot, setSnapshot] = useState<CloudSpendSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useMinuteClock();
  const seq = useRef(0);

  const load = useCallback(async (refresh: boolean) => {
    const mine = ++seq.current;
    try {
      const next = await rpc().call("cloud.spend", { refresh });
      if (mine === seq.current) { setSnapshot(next); setError(null); }
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => { void load(refreshTick > 0); }, [load, refreshTick]);

  if (error !== null && snapshot === null) {
    return (
      <div className="sp-card group" style={{ marginTop: 12 }} data-setting="usage-cloud">
        <div className="sp-row sp-set">
          <div className="txt">
            <div className="lbl">Cloud</div>
            <div className="cap cloud-err" title={error}><Icon name="alert" size={12} />Cloud spend could not be read: {error}</div>
          </div>
          <button type="button" className="sp-btn ghost sm" onClick={() => void load(false)}>Try again</button>
        </div>
      </div>
    );
  }

  return (
    <div className="sp-card group" style={{ marginTop: 12 }} data-setting="usage-cloud" aria-busy={snapshot === null || undefined}>
      {CLOUD_SPEND_PROVIDERS.map((id) => {
        const reading = snapshot?.providers.find((p) => p.provider === id) ?? null;
        const machines = snapshot?.machines.filter((m) => m.provider === id) ?? [];
        return <ProviderRow key={id} id={id} reading={reading} machines={machines} now={now} loading={snapshot === null} onChanged={() => load(false)} />;
      })}
    </div>
  );
}

function ProviderRow({ id, reading, machines, now, loading, onChanged }: {
  id: CloudSpendProviderId; reading: CloudProviderReading | null; machines: CloudMachine[]; now: number; loading: boolean; onChanged: () => Promise<void>;
}) {
  const label = CLOUD_PROVIDER_LABEL[id];
  const connected = reading?.status === "connected";
  const [confirming, setConfirming] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const disconnect = async () => {
    setConfirming(false);
    try {
      await rpc().call("cloud.disconnect", { provider: id });
      setDisconnectError(null);
    } catch (e) {
      setDisconnectError(e instanceof Error ? e.message : String(e));
    }
    await onChanged();
  };
  return (
    <div className="sp-row cloud-provider" data-provider={id} data-status={reading?.status}>
      <div className="sp-set">
        <div className="txt">
          <div className="lbl">
            <span className="cloud-name">{label}</span>
            {reading?.account && <span className="cloud-acct">{reading.account}{reading.billingAccount && ` · ${reading.billingAccount}`}</span>}
          </div>
          <Caption reading={reading} loading={loading} now={now} />
        </div>
        {connected && reading.spend && (
          <span className="val cloud-amt" title={`Spent since ${new Date(reading.spend.periodStart).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`}>
            {money(reading.spend)}
          </span>
        )}
        {reading?.status === "not-connected" && reading.setupCommand && <CopySetup setup={reading.setup} command={reading.setupCommand} />}
        {reading?.realmKey && reading.status !== "not-connected" && (
          <button type="button" className="btn-quiet danger" onClick={() => setConfirming(true)}>Disconnect</button>
        )}
      </div>
      {disconnectError && <div className="cap cloud-err" title={disconnectError}><Icon name="alert" size={12} />Could not disconnect: {disconnectError}</div>}
      {connected && id === "aws" && <CreditRow credit={reading.credit} spend={reading.spend} onSaved={() => void onChanged()} />}
      {connected && reading.creditNote && <div className="cap cloud-note">{reading.creditNote}</div>}
      {connected && <Machines machines={machines} now={now} />}
      {confirming && reading?.keyName && <DisconnectCloudSheet provider={id} keyName={reading.keyName} onCancel={() => setConfirming(false)} onConfirm={() => void disconnect()} />}
    </div>
  );
}

function CreditRow({ credit, spend, onSaved }: { credit: CloudCredit | null; spend: CloudSpendFigure | null; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const parsed = draft.trim() === "" ? null : Number(draft);
  const valid = parsed === null || (Number.isFinite(parsed) && parsed >= 0);

  const open = () => { setDraft(credit === null ? "" : String(credit.amount)); setError(null); setEditing(true); };
  const save = async () => {
    if (!valid) return;
    try {
      await rpc().call("cloud.setCredit", { provider: "aws", amount: parsed });
      setEditing(false);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const left = credit && spend && spend.currency === credit.currency ? credit.amount - spend.amount : null;
  return (
    <div className="cloud-credit" data-editing={editing || undefined}>
      {editing ? (
        <>
          <label className="budget-input">
            <span>AWS credit (USD)</span>
            <input type="number" min={0} step="1" value={draft} placeholder="No credit" autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEditing(false); }} />
          </label>
          {error && <span className="cap cloud-err"><Icon name="alert" size={12} />{error}</span>}
          <button type="button" className="sp-btn ghost sm" onClick={() => setEditing(false)}>Cancel</button>
          <button type="button" className="sp-btn secondary sm" disabled={!valid} onClick={() => void save()}>Save</button>
        </>
      ) : (
        <>
          <span className="cap">
            {credit === null ? "AWS credit not entered" : `AWS credit ${money(credit)}${left === null ? ", spend unknown" : ""}`}
          </span>
          {left !== null && <span className="val cloud-amt" data-over={left < 0 || undefined}>{money({ amount: left, currency: credit!.currency })} left</span>}
          <button type="button" className="sp-btn ghost sm" onClick={open}>{credit === null ? "Add credit…" : "Edit…"}</button>
        </>
      )}
    </div>
  );
}

function Caption({ reading, loading, now }: { reading: CloudProviderReading | null; loading: boolean; now: number }) {
  if (loading || !reading) return <div className="cap">Reading…</div>;
  if (reading.status === "not-connected") return <div className="cap">{reading.setupCommand === null && reading.setup ? reading.setup : "Not set up"}</div>;
  if (reading.status === "error") {
    return <div className="cap cloud-err" title={reading.error ?? undefined}><Icon name="alert" size={12} />{reading.error}</div>;
  }
  if (reading.spend) {
    const line = `This month, as of ${asOf(reading.spend.asOf, now)} · ${reading.spend.source}`;
    return <div className="cap" title={line}>{line}</div>;
  }
  return <div className="cap cloud-wrap" title={reading.spendNote ?? undefined}>{reading.spendNote ?? "No spend figure"}</div>;
}

/** The setup step is a command to paste into Terminal, so the row's one action copies it. */
function CopySetup({ setup, command }: { setup: string | null; command: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button type="button" className="sp-btn ghost sm" title={setup ? `${setup}: ${command}` : command}
      onClick={() => { void navigator.clipboard?.writeText(command).then(() => setCopied(true)); }}>
      <Icon name="copy" size={14} className="sp-glyph" />{copied ? "Copied" : "Copy setup command"}
    </button>
  );
}

function Machines({ machines, now }: { machines: CloudMachine[]; now: number }) {
  const live = machines.filter((m) => m.state !== "down");
  const stopped = machines.length - live.length;
  return (
    <ul className="cloud-vms" aria-label="Machines">
      {live.map((m) => (
        <li key={m.id} data-state={m.state}>
          <span className="n" title={m.name}>{m.name}</span>
          {m.region && <span className="r">{m.region}</span>}
          <span className="u" title={m.upSince === null && m.state === "up" ? "This provider does not say when it started" : undefined}>{uptime(m, now)}</span>
        </li>
      ))}
      {live.length === 0 && <li className="none">No machines running</li>}
      {stopped > 0 && <li className="none">{stopped} stopped</li>}
    </ul>
  );
}

function uptime(m: CloudMachine, now: number): string {
  if (m.state === "changing") return m.status.toLowerCase();
  return m.upSince === null ? "running" : `up ${formatSpan(Math.max(0, now - m.upSince))}`;
}

function money(f: { amount: number; currency: string }): string {
  if (f.currency === "USD") return formatUsd(f.amount);
  return new Intl.NumberFormat(undefined, { style: "currency", currency: f.currency }).format(f.amount);
}

function asOf(ts: number, now: number): string {
  const s = whenLabel(ts, now);
  return /^(Today|Yesterday)\b/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s;
}
