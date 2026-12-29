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
 * space yet, and has nothing the preview hides (see `askFirst`). Nothing is read until the sheet
 * opens and nothing is written until Add; the other tools' files are never changed.
 *
 * Each row is one line: the server, where it was found and one short status. Everything wordy (what
 * it runs, the settings it copies, the full reason behind the status) is one click under the row, so
 * forty servers read as a list rather than a page of fine print.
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
  /** Rows whose details are open, kept here so a row that moves group after an Add stays open. */
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const loaded = useRef(false);
  /** Why each server the last Add left out was left out, shown on its row. */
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

  const flip = (key: string) => setOpened((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const toggle = (key: string) => setChecked((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  /** Tick or clear every row of a group that can be ticked. */
  const setAll = (keys: readonly string[], on: boolean) => setChecked((prev) => {
    const n = new Set(prev);
    for (const k of keys) if (on) n.add(k); else n.delete(k);
    return n;
  });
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
        <span className="t" aria-hidden>Add to</span>
        <div className="seg" role="radiogroup" aria-label="Add to">
          {([["every", "Every space"], ["space", spaceName]] as const).map(([id, label]) => (
            <label key={id} className="seg-opt" data-selected={addTo === id || undefined}>
              <input type="radio" name="cx-import-addto" className="visually-hidden" checked={addTo === id} onChange={() => setAddTo(id)} />{label}
            </label>
          ))}
        </div>
      </div>
      <div className="sheet-actions">
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        {/* data-no-agent: each server added is more an agent can reach, and the person's to add. */}
        <button type="button" className="btn primary" disabled={busy || checked.size === 0} onClick={add} data-no-agent="connection reach">
          {busy ? "Adding…" : checked.size === 1 ? "Add 1 server" : `Add ${checked.size} servers`}
        </button>
      </div>
    </>
  );

  const groups = found ? groupsOf(found, leftOut) : [];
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
        <p className="sheet-lede">Servers set up in your other tools and this space's projects. Realm only reads their files.</p>
        {groups.map((g) => g.id === "added"
          ? (
            <details key={g.id} className="cx-import-group cx-builtin">
              <summary className="cx-sec"><Icon name="chevronRight" size={12} className="disclosure-mark" />{g.title}<span className="cnt">{g.rows.length}</span></summary>
              <ImportGroupRows g={g} checked={checked} opened={opened} leftOut={leftOut} onToggle={toggle} onFlip={flip} />
            </details>
          )
          : (
            <section key={g.id} className="cx-import-group" aria-labelledby={`cx-import-${g.id}`}>
              <GroupHead g={g} checked={checked} onSetAll={setAll} />
              <ImportGroupRows g={g} checked={checked} opened={opened} leftOut={leftOut} onToggle={toggle} onFlip={flip} />
            </section>
          ))}
        <p className="cx-note">{MCP_SECRET_STORAGE_NOTE}</p>
      </>}
    </Sheet>
  );
}

/** The servers that are on where they were found, not here yet, and need no second look (see
 *  `askFirst`: a project's own, or one whose limits don't carry over). */
const tickedAtFirst = (s: McpImportCandidate) => !s.existingId && !s.disabled && !s.blocked && !s.askFirst;

type GroupId = "ready" | "connectors" | "check" | "added";
interface Group { id: GroupId; title: string; rows: McpImportCandidate[] }

/** Ready to add first, the catalog's apps next, then what wants a look, and what is already here
 *  folded away at the end. A server lands in exactly one, so every row is still shown once. */
function groupsOf(found: readonly McpImportCandidate[], leftOut: ReadonlyMap<string, string>): Group[] {
  const by: Record<GroupId, McpImportCandidate[]> = { ready: [], connectors: [], check: [], added: [] };
  for (const s of found) {
    if (s.existingId) by.added.push(s);
    else if (status(s, leftOut.get(s.key))?.warn) by.check.push(s);
    else if (s.connectorId) by.connectors.push(s);
    else by.ready.push(s);
  }
  const titles: Record<GroupId, string> = { ready: "Ready to add", connectors: "Sign in through Realm", check: "Check before adding", added: "Already in Realm" };
  return (Object.keys(by) as GroupId[]).filter((id) => by[id].length > 0).map((id) => ({ id, title: titles[id], rows: by[id] }));
}

/** A group's head: its name, how many it holds, and one checkbox for every row in it that can be ticked. */
function GroupHead({ g, checked, onSetAll }: { g: Group; checked: ReadonlySet<string>; onSetAll: (keys: readonly string[], on: boolean) => void }) {
  // What starts unticked on purpose is ticked one at a time, after a look at why.
  const keys = g.id === "check" ? [] : g.rows.filter((s) => !s.blocked).map((s) => s.key);
  const on = keys.filter((k) => checked.has(k)).length;
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (box.current) box.current.indeterminate = on > 0 && on < keys.length; }, [on, keys.length]);
  return (
    <div className="cx-sec cx-import-head">
      <label className="cx-import-all">
        {keys.length > 0 && (
          <input ref={box} type="checkbox" className="checkbox" checked={on === keys.length}
            aria-label={`Select all ${keys.length} in ${g.title}`} onChange={() => onSetAll(keys, on < keys.length)} />
        )}
        <span id={`cx-import-${g.id}`}>{g.title}</span>
      </label>
      <span className="cnt">{g.rows.length}</span>
    </div>
  );
}

function ImportGroupRows({ g, checked, opened, leftOut, onToggle, onFlip }: {
  g: Group; checked: ReadonlySet<string>; opened: ReadonlySet<string>; leftOut: ReadonlyMap<string, string>;
  onToggle: (key: string) => void; onFlip: (key: string) => void;
}) {
  return (
    // A section's list is named by its head already; the folded group's is named here.
    <ul className="cx-card cx-import" aria-label={g.id === "added" ? g.title : undefined}>
      {g.rows.map((s) => <ImportRow key={s.key} s={s} leftOut={leftOut.get(s.key)} checked={checked.has(s.key)} open={opened.has(s.key)}
        onToggle={() => onToggle(s.key)} onFlip={() => onFlip(s.key)} />)}
    </ul>
  );
}

function ImportRow({ s, leftOut, checked, open, onToggle, onFlip }: {
  s: McpImportCandidate; leftOut: string | undefined; checked: boolean; open: boolean; onToggle: () => void; onFlip: () => void;
}) {
  const connector = s.connectorId ? connectorById(s.connectorId) : undefined;
  const name = connector?.name ?? displayName(s.name);
  const locked = s.existingId !== null || s.blocked;
  const st = status(s, leftOut);
  const id = useId();
  const keys = [...s.envKeys, ...s.headerKeys];
  const notes = [...(why(s) ? [why(s)!] : []), ...s.notes, ...(leftOut && !s.existingId && !s.notes.includes(leftOut) ? [`Left out: ${leftOut}`] : [])];
  return (
    <li className="cx-import-item" data-name={s.name}>
      <div className="cx-import-row" data-added={locked ? "" : undefined}>
        <label className="cx-import-pick" data-tip="clipped">
          {/* Already here, a tick in the green of "added" rather than a checkbox that can't be used. */}
          {s.existingId ? <Icon name="check" size={16} className="cx-import-done" />
            : <input type="checkbox" className="checkbox" checked={checked} disabled={locked} onChange={onToggle}
              aria-label={`${name}${st ? `, ${st.label}` : ""}`} aria-describedby={notes.length > 0 ? `${id}-why` : undefined} />}
          <ConnectionMark icon={connector?.icon ?? s.name.toLowerCase()} size={24} />
          <span className="n" data-tip-text>{name}</span>
          <span className="a">{foundIn(s)}</span>
        </label>
        {st && <span className="state" data-warn={st.warn || undefined}>{st.warn && <Icon name="alertCircle" size={14} />}{st.label}</span>}
        <button type="button" className="icon-btn cx-import-more" aria-expanded={open}
          aria-label={`Details for ${name}`} title="Details" onClick={onFlip}>
          <Icon name="chevronRight" size={14} className="disclosure-mark" />
        </button>
      </div>
      {/* The reasons, read with the checkbox whether or not the details are open. */}
      {notes.length > 0 && !open && <span id={`${id}-why`} hidden>{notes.join(" ")}</span>}
      {open && (
        <div className="cx-import-detail">
          {notes.length > 0 && (
            <ul className="notes" id={`${id}-why`}>
              {notes.map((n) => <li key={n}><Icon name="alertCircle" size={14} /><span>{n}</span></li>)}
            </ul>
          )}
          <dl>
          {connector
            ? <><dt>Signs in</dt><dd>Through Realm, like adding {connector.name} by hand. Nothing from the other tool's sign-in is copied.</dd></>
            : <><dt>{s.transport === "stdio" ? "Runs" : "Address"}</dt><dd className="mono">{what(s)}</dd></>}
          {keys.length > 0 && <><dt>Copies</dt><dd>{keys.length === 1 ? "1 setting" : `${keys.length} settings`}: <span className="mono">{keys.join(", ")}</span></dd></>}
          <dt>Added as</dt><dd className="mono">{s.name}</dd>
          <dt>Found in</dt><dd>{foundIn(s)}</dd>
          </dl>
        </div>
      )}
    </li>
  );
}

/**
 * One short status for a row, the most pressing first. `warn` sends the row to "Check before adding"
 * and puts the warning's orange on its glyph; the sentence behind it is in the row's details.
 */
function status(s: McpImportCandidate, leftOut: string | undefined): { label: string; warn: boolean } | null {
  if (s.existingId) return { label: "Added", warn: false };
  if (s.blocked) return { label: "Can't add here", warn: true };
  if (leftOut) return { label: "Left out", warn: true };
  if (s.disabled) {
    const tools = [...new Set(s.sources.map((x) => x.tool))];
    return { label: tools.length === 1 ? `Off in ${MCP_IMPORT_TOOL_NAMES[tools[0]!]}` : "Off in one tool", warn: true };
  }
  if (fromProject(s)) return { label: "From a project", warn: true };
  if (s.hidden) return { label: "Hidden value", warn: true };
  if (s.askFirst) return { label: "Check first", warn: true };
  if (s.notes.length > 0) return { label: "Needs setup", warn: true };
  return null;
}

/** Set up only in a project's own config, which arrives with the repository rather than from the user. */
const fromProject = (s: McpImportCandidate) => s.sources.every((x) => x.project);

/** Why a row starts unticked when no note from the scan already says so. */
function why(s: McpImportCandidate): string | null {
  if (s.existingId || s.blocked) return null;
  if (s.disabled) return "It's switched off where it was found, so it starts unticked.";
  if (fromProject(s)) return "It comes from a project's own settings, which arrive with the repository, so it starts unticked.";
  return null;
}

/** A config key as a name: `node_repl` reads "Node repl". The key itself is in the details, and is
 *  what the server is added under. */
function displayName(key: string): string {
  const words = key.replace(/[-_.]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : key;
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
