import { Icon } from "@realm/ui";
import { STORAGE_COPY, type StorageCleanResult, type StorageEntry, type StorageItem, type StorageKind, type StorageReport } from "@realm/contracts";
import { useCallback, useEffect, useState } from "react";
import { Sheet } from "../../components/Sheet";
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

const ORDER: StorageKind[] = ["database", "worktrees", "browser", "laya", "backups", "transcripts"];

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

  if (!report) return <p className="env-empty">Measuring…</p>;
  const items = ORDER.map((k) => report.items.find((i) => i.kind === k)).filter((i): i is StorageItem => i !== undefined);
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
    <>
      <ul className="settings-list">
        <li className="settings-row ram-total">
          <div className="settings-row-main">
            <span className="settings-row-name">Realm keeps <span className="ram-size">{bytesLabel(total)}</span> on disk</span>
            <span className="settings-row-detail">{back > 0 ? `${bytesLabel(back)} of it can be given back below` : "Nothing below can be given back now"}</span>
          </div>
          <button type="button" className="btn" disabled={measuring} onClick={() => run(() => load(true))}>
            {measuring && <Spinner size={12} />}
            Measure again
          </button>
        </li>
      </ul>

      <h3 className="settings-head">Where it goes</h3>
      <ul className="settings-list ram-categories">
        {items.map((i) => <Category key={i.kind} item={i} />)}
      </ul>

      <h3 className="settings-head">Give space back</h3>
      <ul className="settings-list">
        {items.map((i) => {
          const copy = STORAGE_COPY[i.kind];
          const go = taken(i);
          const result = done?.kind === i.kind ? done.result : null;
          return (
            <li key={i.kind} className="settings-row" data-storage-clean={i.kind}>
              <div className="settings-row-main">
                <span className="settings-row-name">{copy.clean}</span>
                <span className="settings-row-detail" aria-live="polite">
                  {result ? resultLine(i.kind, result) : go.length === 0 ? copy.none : WHOLE.has(i.kind) ? bytesLabel(i.freedBytes) : `${count(go.length, copy.noun)}, ${bytesLabel(i.freedBytes)}`}
                </span>
              </div>
              {/* Held while a measurement is out: a list read before the last cleanup is not the disk's. */}
              <button type="button" className="btn" disabled={go.length === 0 || measuring} title={go.length === 0 ? copy.none : undefined}
                onClick={() => { setDone(null); setAsking(i.kind); }}>{`${copy.verb}…`}</button>
            </li>
          );
        })}
      </ul>

      <p className="settings-hint">
        {report.method === "extents"
          ? "Sizes are the blocks each thing really holds, a block shared by APFS clones counted once. What a cleanup frees leaves out blocks something that stays still uses."
          : "Sizes are allocated space: this Mac cannot read which blocks APFS clones share, so a worktree can read larger than deleting it frees."}
      </p>

      {item && <ConfirmClean item={item} onClose={() => setAsking(null)} onConfirm={(entries, settled) => run(() => clean(item.kind, entries).finally(settled))} />}
    </>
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
    <li className="settings-row ram-category" data-storage={item.kind}>
      <details>
        <summary aria-label={`${label}, ${bytesLabel(item.bytes)}`}>
          <Icon name="chevronRight" size={12} className="disclosure-mark" />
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
    <Sheet title={copy.title} onClose={onClose} width={520}>
      <div className="form storage-confirm" data-kind={item.kind}>
        <p>{copy.consequence}</p>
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
        <div className="sheet-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn destructive" disabled={busy || go.length === 0}
            onClick={() => { setBusy(true); onConfirm(go, () => setBusy(false)); }}>
            {busy && <Spinner size={12} />}
            {WHOLE.has(item.kind) ? copy.clean : `${copy.verb} ${count(go.length, copy.noun)}`}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
