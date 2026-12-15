import { MCP_IMPORT_TOOL_NAMES, MCP_SECRET_STORAGE_NOTE, connectorById, type McpImportCandidate } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useId, useRef, useState } from "react";
import { EmptyState } from "../../components/EmptyState";
import { Sheet } from "../../components/Sheet";
import { useApp } from "../../state/store";
import { ConnectionMark } from "./ConnectionMark";

/**
 * Import from other tools: the MCP servers Claude Code, Codex, Cursor and the rest are set up with,
 * one row and one checkbox each. A server starts ticked only when it is the user's own (not from a
 * project's config, which arrives with the repository), switched on where it was found, not in this
 * space yet, and has nothing the preview hides (see `askFirst`). Nothing is read until the sheet opens and nothing is written until Add; the other
 * tools' files are never changed.
 */
export function ImportServersSheet({ spaceId, spaceName, initialAddTo, onClose }: {
  spaceId: string; spaceName: string; initialAddTo: "every" | "space"; onClose: () => void;
}) {
  const scanMcpImport = useApp((s) => s.scanMcpImport);
  const importMcpServers = useApp((s) => s.importMcpServers);
  const run = useApp((s) => s.run);
  const toast = useApp((s) => s.toast);
  const [found, setFound] = useState<McpImportCandidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [addTo, setAddTo] = useState(initialAddTo);
  const [busy, setBusy] = useState(false);
  /** Why each server the last Add left out was left out, shown on its row. */
  const loaded = useRef(false);
  const [leftOut, setLeftOut] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    let cancelled = false;
    run(async () => {
      try {
        const servers = await scanMcpImport(spaceId);
        if (cancelled) return;
        setFound(servers);
        // The defaults on the first read only. Read again after an Add that left some out, the
        // user's own choice stands, less what is now added or can't be.
        // Read before the updater runs: React calls it later, after `loaded` has been set.
        const again = loaded.current;
        loaded.current = true;
        setChecked((prev) => new Set(servers.filter(again ? (s) => prev.has(s.key) && !s.existingId && !s.blocked : tickedAtFirst).map((s) => s.key)));
      } catch (e) {
        if (!cancelled) setFailed(true);
        throw e;
      }
    });
    return () => { cancelled = true; };
  }, [spaceId, scanMcpImport, run, attempt]);

  const toggle = (key: string) => setChecked((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const add = () => {
    if (busy || checked.size === 0) return;
    setBusy(true);
    run(async () => {
      try {
        const { skipped } = await importMcpServers(spaceId, [...checked], addTo);
        if (skipped.length === 0) { onClose(); return; }
        // A count and one reason; the sheet stays, read again, with each one's reason on its row.
        const n = skipped.length;
        toast({ tone: "warning", text: `Left out ${n === 1 ? "1 server" : `${n} servers`}. ${skipped[0]!.reason}${new Set(skipped.map((x) => x.reason)).size > 1 ? " Each row says why." : ""}` });
        setLeftOut(new Map(skipped.map((x) => [x.key, x.reason])));
        setAttempt((a) => a + 1);
      } finally { setBusy(false); }
    });
  };

  const footer = found && found.length > 0 && (
    <>
      <div className="cx-addto">
        <div className="t">Add them to</div>
        <div className="seg" role="radiogroup" aria-label="Add them to">
          {([["every", "Every space"], ["space", spaceName]] as const).map(([id, label]) => (
            <label key={id} className="seg-opt" data-selected={addTo === id || undefined}>
              <input type="radio" name="cx-import-addto" className="visually-hidden" checked={addTo === id} onChange={() => setAddTo(id)} />{label}
            </label>
          ))}
        </div>
      </div>
      <div className="sheet-actions">
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={busy || checked.size === 0} onClick={add}>
          {busy ? "Adding…" : checked.size === 1 ? "Add 1 server" : `Add ${checked.size} servers`}
        </button>
      </div>
    </>
  );

  return (
    <Sheet title="Import from other tools" onClose={onClose} width={640} footer={footer || undefined}>
      {found === null && !failed && <p className="muted">Reading your other tools' settings…</p>}
      {found === null && failed && (
        <EmptyState icon="plug-01" title="Couldn't read their settings"
          actions={<button type="button" className="btn" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>Try again</button>}>
          Realm couldn't read the other tools' settings files.
        </EmptyState>
      )}
      {found !== null && found.length === 0 && (
        <EmptyState icon="plug-01" title="No servers found">Nothing set up in your other tools or this space's projects.</EmptyState>
      )}
      {found !== null && found.length > 0 && <>
        <p className="sheet-lede">Servers set up in your other tools and in this space's projects. Their files are only read.</p>
        <ul className="cx-import" aria-label="Servers in other tools">
          {found.map((s) => <ImportRow key={s.key} s={s} leftOut={leftOut.get(s.key)} checked={checked.has(s.key)} onToggle={() => toggle(s.key)} />)}
        </ul>
        <p className="cx-note">{MCP_SECRET_STORAGE_NOTE}</p>
      </>}
    </Sheet>
  );
}

/** The servers that are on where they were found, not here yet, and need no second look (see
 *  `askFirst`: a project's own, or one whose limits don't carry over). */
const tickedAtFirst = (s: McpImportCandidate) => !s.existingId && !s.disabled && !s.blocked && !s.askFirst;

function ImportRow({ s, leftOut, checked, onToggle }: { s: McpImportCandidate; leftOut: string | undefined; checked: boolean; onToggle: () => void }) {
  const connector = s.connectorId ? connectorById(s.connectorId) : undefined;
  const name = connector?.name ?? s.name;
  const keys = [...s.envKeys, ...s.headerKeys];
  const locked = s.existingId !== null || s.blocked;
  const detail = useId();
  return (
    <li>
      <label className="cx-import-row" data-added={locked ? "" : undefined}>
        <input type="checkbox" className="checkbox" checked={checked} disabled={locked} onChange={onToggle} aria-describedby={detail}
          aria-label={s.existingId ? `${name}, already added` : s.blocked ? `${name}, can't be added here` : `Add ${name}`} />
        <ConnectionMark icon={connector?.icon ?? s.name.toLowerCase()} size={28} />
        <div className="b" id={detail}>
          <div className="n">{name}</div>
          <div className="a">{foundIn(s)}</div>
          {connector ? <div className="a">Signs in to {connector.name} in Realm</div> : <div className="a run">{what(s)}</div>}
          {keys.length > 0 && <div className="a">Copies {keys.join(", ")}</div>}
          {[...s.notes, ...(leftOut && !s.existingId && !s.notes.includes(leftOut) ? [`Left out: ${leftOut}`] : [])].map((n) => <div key={n} className="a note"><Icon name="alertCircle" size={14} />{n}</div>)}
        </div>
        {s.existingId ? <span className="state">Added</span> : s.disabled && <span className="state">Off there</span>}
      </label>
    </li>
  );
}

/** "Claude Code, Codex", with the project's folder when that is where it was set up. */
function foundIn(s: McpImportCandidate): string {
  const tools = [...new Set(s.sources.map((x) => MCP_IMPORT_TOOL_NAMES[x.tool]))].join(", ");
  const project = s.sources.find((x) => x.project)?.project;
  return project ? `${tools} in ${project.split("/").pop()}` : tools;
}

/** What Realm will run or reach, as the scan shows it: every word, and a mark where a value is hidden. */
function what(s: McpImportCandidate): string {
  return s.transport === "stdio" ? [s.command, ...s.args].join(" ") : s.url;
}
