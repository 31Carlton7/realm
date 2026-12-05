import { Icon } from "@realm/ui";
import { STORAGE_COPY, STORAGE_KINDS, type StorageCleanResult, type StorageEntry, type StorageItem, type StorageKind, type StorageReport } from "@realm/contracts";
import { useCallback, useEffect, useState } from "react";
import { ConfirmSheet } from "../../components/ConfirmSheet";
import { Spinner } from "../../components/Spinner";
import { useApp } from "../../state/store";
import { bytesLabel } from "./RamPanel";

/**
 * Settings ▸ Storage, in the order a person asks the questions, as the RAM page is:
 *
 *   1. **How much does Realm keep on disk?** — one row, the total of the rows below.
 *   2. **Where does it go?** — realm.db, the worktrees, the browser's partitions, Laya, the backups and
 *      Claude's transcripts, each folding open to what it is made of.
 *   3. **Can I have some back?** — one button per row, which says what it would take and asks first:
 *      the sheet lists every entry it takes, what each frees, and every one it leaves and why.
 *
 * Sizes are the blocks a thing really holds (`apps/server/src/storage`): a worktree's node_modules is
 * a clone, so du's count of it is several times what deleting it gives back. What a cleanup frees
 * leaves out blocks something kept still uses.
 */

/** Cleanups of one thing rather than of a list: their row and button name it, not a count. */
const WHOLE = new Set<StorageKind>(["database", "laya"]);

const taken = (item: StorageItem) => item.entries.filter((e) => e.keptBecause === null);
const count = (n: number, noun: [string, string]) => `${n} ${n === 1 ? noun[0] : noun[1]}`;

export function StoragePanel() {
  const storageReport = useApp((s) => s.storageReport);
  const storageClean = useApp((s) => s.storageClean);
  const run = useApp((s) => s.run);
  const [report, setReport] = useState<StorageReport | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [asking, setAsking] = useState<StorageKind | null>(null);
  const [done, setDone] = useState<{ kind: StorageKind; result: StorageCleanResult } | null>(null);

  const load = useCallback(async (fresh: boolean) => {
    setMeasuring(true);
    try { setReport(await storageReport(fresh)); } finally { setMeasuring(false); }
  }, [storageReport]);
  useEffect(() => { void run(() => load(false)); }, [run, load]);

  if (!report) return <div className="sp-card group"><p className="sp-empty"><span className="c">Measuring…</span></p></div>;
  const items = STORAGE_KINDS.map((k) => report.items.find((i) => i.kind === k)).filter((i): i is StorageItem => i !== undefined);
  const total = items.reduce((n, i) => n + i.bytes, 0);
  const back = items.reduce((n, i) => n + i.freedBytes, 0);
  const item = asking ? items.find((i) => i.kind === asking) ?? null : null;

  const clean = async (kind: StorageKind, entries: StorageEntry[]) => {
    const result = await storageClean(kind, entries);
    setAsking(null);
    setDone({ kind, result });
    await load(true);
  };

  return (
    <div className="form sm-page">
      <div className="sp-card sm-disk">
        <div className="sm-disk-head">
          <span className="txt">
            <span className="sm-disk-total">Realm keeps <b>{bytesLabel(total)}</b> on disk</span>
            <span className="cap">{back > 0 ? `${bytesLabel(back)} of it can be given back below` : "Nothing below can be given back now"}</span>
          </span>
          <button type="button" className="btn" disabled={measuring} aria-busy={measuring || undefined} onClick={() => run(() => load(true))}>
            {measuring && <Spinner size={12} />}
            Measure again
          </button>
        </div>
        <UsageBar items={items} total={total} />
      </div>

      <div className="sp-sec"><span className="t" role="heading" aria-level={2}>Where it goes</span></div>
      <ul className="sp-card sm-cats">
        {items.map((i) => <Category key={i.kind} item={i} />)}
      </ul>

      <div className="sp-sec"><span className="t" role="heading" aria-level={2}>Give space back</span></div>
      <ul className="sp-card group sm-list">
        {items.map((i) => {
          const copy = STORAGE_COPY[i.kind];
          const go = taken(i);
          const result = done?.kind === i.kind ? done.result : null;
          return (
            <li key={i.kind} className="sp-row sp-set" data-storage-clean={i.kind}>
              <span className="txt">
                <span className="lbl">{copy.clean}</span>
                <span className="cap" aria-live="polite">
                  {result ? resultLine(i.kind, result) : go.length === 0 ? copy.none : WHOLE.has(i.kind) ? bytesLabel(i.freedBytes) : `${count(go.length, copy.noun)}, ${bytesLabel(i.freedBytes)}`}
                </span>
              </span>
              {/* Held while a measurement is out: a list read before the last cleanup is not the disk's. */}
              <button type="button" className="btn" disabled={go.length === 0 || measuring} title={go.length === 0 ? copy.none : undefined}
                onClick={() => { setDone(null); setAsking(i.kind); }}>{`${copy.verb}…`}</button>
            </li>
          );
        })}
      </ul>

      <p className="sp-lede sm-caption sm-foot">
        {report.method === "extents"
          ? "Sizes are the blocks each thing really holds, a block shared by APFS clones counted once. What a cleanup frees leaves out blocks something that stays still uses."
          : "Sizes are allocated space: this Mac cannot read which blocks APFS clones share, so a worktree can read larger than deleting it frees."}
      </p>

      {item && <ConfirmClean item={item} onClose={() => setAsking(null)} onConfirm={(entries, settled) => run(() => clean(item.kind, entries).finally(settled))} />}
    </div>
  );
}

/** Each kind's identity colour, from the chart palette: which thing it is, never a state. */
const KIND_COLOUR: Record<StorageKind, string> = {
  database: "var(--series-1)", worktrees: "var(--series-2)", browser: "var(--series-3)",
  laya: "var(--series-7)", backups: "var(--series-4)", transcripts: "var(--series-5)",
};

/** Where the total goes as one stacked bar, each kind a slice as wide as its share, with its key. */
function UsageBar({ items, total }: { items: StorageItem[]; total: number }) {
  const shown = items.filter((i) => i.bytes > 0);
  if (total === 0 || shown.length === 0) return null;
  return (
    <div className="sm-split-wrap">
      <div className="sm-split" aria-hidden="true">
        {shown.map((i) => <span key={i.kind} style={{ flexGrow: i.bytes, background: KIND_COLOUR[i.kind] }} />)}
      </div>
      <ul className="sm-key" aria-label="Where it goes">
        {shown.map((i) => (
          <li key={i.kind}><b style={{ background: KIND_COLOUR[i.kind] }} aria-hidden="true" /><span>{STORAGE_COPY[i.kind].label}</span><span className="ram-size">{bytesLabel(i.bytes)}</span></li>
        ))}
      </ul>
    </div>
  );
}

function resultLine(kind: StorageKind, r: StorageCleanResult): string {
  const copy = STORAGE_COPY[kind];
  const parts = [];
  if (r.cleaned.length > 0) parts.push(WHOLE.has(kind) ? copy.done : `${copy.done} ${count(r.cleaned.length, copy.noun)}`);
  if (r.refused.length > 0) parts.push(WHOLE.has(kind) ? `Not done: ${r.refused[0]!.reason}` : `${count(r.refused.length, copy.noun)} kept: ${r.refused[0]!.reason}`);
  return parts.length > 0 ? parts.join(" · ") : "Nothing changed";
}

/** One row's total, folding open to its entries, largest first. */
function Category({ item }: { item: StorageItem }) {
  const label = STORAGE_COPY[item.kind].label;
  const entries = [...item.entries].sort((a, b) => b.bytes - a.bytes);
  return (
    <li className="sm-cat" data-storage={item.kind}>
      <details>
        <summary aria-label={`${label}, ${bytesLabel(item.bytes)}`}>
          <Icon name="chevronRight" size={12} className="disclosure-mark" />
          <b className="sm-swatch" style={{ background: KIND_COLOUR[item.kind] }} aria-hidden="true" />
          <span className="settings-row-name">{label}</span>
          <span className="ram-size">{bytesLabel(item.bytes)}</span>
        </summary>
        <ul className="ram-parts">
          {item.note && <li className="ram-part"><span className="settings-row-detail">{item.note}</span></li>}
          {entries.length === 0 && <li className="ram-part"><span className="settings-row-detail">{STORAGE_COPY[item.kind].none}</span></li>}
          {entries.map((e) => (
            <li key={e.id} className="ram-part" title={e.path}>
              <span className="ram-part-main">
                <span className="ram-part-name">{e.label}</span>
                <span className="settings-row-detail">{e.keptBecause ?? `Frees ${bytesLabel(e.freedBytes)}`}</span>
              </span>
              <span className="ram-size">{bytesLabel(e.bytes)}</span>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

/** The dry run: every entry the cleanup takes and what each frees, every one it leaves and why, and
 *  the one decision. Nothing happens until it is pressed. */
function ConfirmClean({ item, onClose, onConfirm }: { item: StorageItem; onClose: () => void; onConfirm: (entries: StorageEntry[], settled: () => void) => void }) {
  const copy = STORAGE_COPY[item.kind];
  const go = taken(item);
  const stay = item.entries.filter((e) => e.keptBecause !== null);
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmSheet title={copy.title} width={520} body={copy.consequence}
      cancelLabel="Cancel" confirmDisabled={busy || go.length === 0}
      confirmLabel={<>{busy && <Spinner size={12} />}{WHOLE.has(item.kind) ? copy.clean : `${copy.verb} ${count(go.length, copy.noun)}`}</>}
      onCancel={onClose} onConfirm={() => { setBusy(true); onConfirm(go, () => setBusy(false)); }}>
      <div className="form storage-confirm" data-kind={item.kind}>
        <ul className="ram-parts" aria-label={`What ${copy.verb.toLowerCase()} takes`}>
          {go.map((e) => (
            <li key={e.id} className="ram-part" data-entry={e.id}>
              <span className="ram-part-main">
                <span className="ram-part-name">{e.label}</span>
                <code className="wt-path"><bdi>{e.path}</bdi></code>
              </span>
              <span className="ram-size">{bytesLabel(e.freedBytes)}</span>
            </li>
          ))}
        </ul>
        <p className="storage-confirm-total">Frees {bytesLabel(item.freedBytes)} in all</p>
        {stay.length > 0 && (
          <p className="settings-hint">
            {`Stays: ${stay.slice(0, 3).map((e) => `${e.label}: ${e.keptBecause!}`).join("; ")}${stay.length > 3 ? `; and ${stay.length - 3} more` : ""}.`}
          </p>
        )}
      </div>
    </ConfirmSheet>
  );
}
