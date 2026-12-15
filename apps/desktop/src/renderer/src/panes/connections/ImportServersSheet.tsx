import { MCP_IMPORT_TOOL_NAMES, MCP_SECRET_STORAGE_NOTE, McpImportToolSchema, connectorById, type McpImportCandidate } from "@realm/contracts";
import { useEffect, useState } from "react";
import { EmptyState } from "../../components/EmptyState";
import { Sheet } from "../../components/Sheet";
import { useApp } from "../../state/store";
import { ConnectionMark } from "./ConnectionMark";

const TOOLS = McpImportToolSchema.options.map((t) => MCP_IMPORT_TOOL_NAMES[t]);

/**
 * Import from other tools: the MCP servers Claude Code, Codex, Cursor and the rest are set up with,
 * one row and one checkbox each, ticked unless the server is already in Realm or switched off where
 * it was found. Nothing is read until the sheet opens and nothing is written until Add; the other
 * tools' files are never changed.
 */
export function ImportServersSheet({ spaceId, spaceName, initialAddTo, onClose }: {
  spaceId: string; spaceName: string; initialAddTo: "every" | "space"; onClose: () => void;
}) {
  const scanMcpImport = useApp((s) => s.scanMcpImport);
  const importMcpServers = useApp((s) => s.importMcpServers);
  const run = useApp((s) => s.run);
  const [found, setFound] = useState<McpImportCandidate[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [addTo, setAddTo] = useState(initialAddTo);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    run(async () => {
      const servers = await scanMcpImport(spaceId);
      if (cancelled) return;
      setFound(servers);
      setChecked(new Set(servers.filter((s) => !s.existingId && !s.disabled).map((s) => s.key)));
    });
    return () => { cancelled = true; };
  }, [spaceId, scanMcpImport, run]);

  const toggle = (key: string) => setChecked((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const add = () => {
    if (busy || checked.size === 0) return;
    setBusy(true);
    run(async () => {
      try { await importMcpServers(spaceId, [...checked], addTo); onClose(); } finally { setBusy(false); }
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
      {found === null && <p className="muted">Reading your other tools' settings…</p>}
      {found !== null && found.length === 0 && (
        <EmptyState icon="plug-01" title="No servers found">Realm looked in {TOOLS.join(", ")}, and in this space's projects.</EmptyState>
      )}
      {found !== null && found.length > 0 && <>
        <p className="sheet-lede">Servers set up in your other tools and in this space's projects. Their files are only read.</p>
        <ul className="cx-import" aria-label="Servers in other tools">
          {found.map((s) => <ImportRow key={s.key} s={s} checked={checked.has(s.key)} onToggle={() => toggle(s.key)} />)}
        </ul>
        <p className="cx-note">{MCP_SECRET_STORAGE_NOTE}</p>
      </>}
    </Sheet>
  );
}

function ImportRow({ s, checked, onToggle }: { s: McpImportCandidate; checked: boolean; onToggle: () => void }) {
  const connector = s.connectorId ? connectorById(s.connectorId) : undefined;
  const name = connector?.name ?? s.name;
  const keys = [...s.envKeys, ...s.headerKeys];
  return (
    <li>
      <label className="cx-import-row" data-added={s.existingId ? "" : undefined} title={keys.length > 0 ? `Copies ${keys.join(", ")}` : undefined}>
        <input type="checkbox" className="checkbox" checked={checked} disabled={s.existingId !== null} onChange={onToggle}
          aria-label={s.existingId ? `${name}, already added` : `Add ${name}`} />
        <ConnectionMark icon={connector?.icon ?? s.name.toLowerCase()} size={28} />
        <div className="b">
          <div className="n">{name}</div>
          <div className="a">{[foundIn(s), what(s, connector?.name)].join(" · ")}</div>
          {s.notes.map((n) => <div key={n} className="a note">{n}</div>)}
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

/** What Realm will run or reach. */
function what(s: McpImportCandidate, connector: string | undefined): string {
  if (connector) return `Signs in to ${connector} in Realm`;
  if (s.transport === "stdio") return [s.command.split("/").pop(), ...s.args].join(" ");
  try { const u = new URL(s.url); return `${u.host}${u.pathname === "/" ? "" : decodeURI(u.pathname)}`; } catch { return s.url; }
}
