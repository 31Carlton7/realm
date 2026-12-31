import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Icon } from "@realm/ui";
import { SYSTEM_BROWSER_FRAME, figmaSinceLine, type FigmaJob, type FigmaLookResult, type FigmaPick, type FigmaRefreshResult, type FigmaStatus } from "@realm/contracts";
import { Sheet } from "../../components/Sheet";
import { SearchField } from "../../components/SearchField";
import { Radio } from "../../components/Radio";
import { Spinner } from "../../components/Spinner";
import { FoldedList } from "../../components/settings/FoldedList";
import { thisComputer } from "../../platform";
import {
  DONE_ROWS, FIGMA_SCOPES, FIGMA_TOKENS_PAGE, PICKS_BEFORE_SEARCH, allPicks, bringLabel, count, doneGroups, doneSentence, firstTicked, pickPages, sheetView, sizeOf,
} from "./figma-sheet";

/** The calls the sheet makes, so a test can hand it a fake. */
export type FigmaApi = {
  status: () => Promise<FigmaStatus>;
  connect: (token: string) => Promise<FigmaStatus>;
  disconnect: () => Promise<FigmaStatus>;
  look: (link: string) => Promise<FigmaLookResult>;
  start: (p: { link: string; nodes: string[]; keep: "board" | "mine"; replace?: string[] }) => Promise<{ job: string }>;
  cancel: (job: string) => Promise<{ cancelled: boolean }>;
  refresh: (target: { library: string } | { card: string }) => Promise<FigmaRefreshResult>;
};

/**
 * Get the latest from Figma before it has a job: Figma being asked for the file's version, Connect to
 * be done first, the file as it was (`since` it last changed), or a refusal.
 */
export type Latest = { state: "asking" } | { state: "connect" } | { state: "same"; since: string | null } | { state: "refused"; why: string };

/** What the Pick step holds, kept by the board's hook so closing the sheet does not lose it. */
export type PickDraft = { link: string; look: FigmaLookResult | null; ticked: Set<string>; keep: "board" | "mine" };

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Bringing a Figma file onto a board, in one sheet that shows one of four things: Connect the first
 * time, then Pick, Working while the job runs and Done once it lands. The job is the server's, so the
 * sheet can be closed while it runs and opened again on it.
 */
export function FigmaSheet({ api, job, seen, draft, onDraft, latest = null, refreshing = false, onConnected, onClose, onDone, onTakeFigmas }: {
  api: FigmaApi;
  /** The board's latest import, from `canvas.figmaJob` and `canvas.figma.progress`. */
  job: FigmaJob | null;
  /** The finished job whose Done was already shown, so it is not shown again. */
  seen: string | null;
  draft: PickDraft;
  onDraft: (d: PickDraft) => void;
  /** Get the latest from Figma, until its job starts. */
  latest?: Latest | null;
  /** The job on the sheet is Get the latest's own. */
  refreshing?: boolean;
  /** Figma was connected here: Get the latest goes on from there. */
  onConnected?: () => void;
  onClose: () => void;
  onDone: (job: FigmaJob) => void;
  /** Write Figma's over a component kept as it was changed here. Rejects when the import could not start. */
  onTakeFigmas: (node: string) => Promise<unknown>;
}) {
  const [status, setStatus] = useState<FigmaStatus | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.status().then((s) => { if (live) setStatus(s); }, (e) => { if (live) { setStatus({ connected: false, handle: null }); setTrouble(message(e)); } });
    return () => { live = false; };
  }, [api]);

  const view = status ? sheetView(status.connected, job, seen) : null;
  const finished = view === "done" && job ? job : null;
  // Get the latest holds the sheet until its job starts, except where Figma has to be connected first.
  const asking = latest && view !== null && view !== "connect" && view !== "working" ? latest : null;
  const close = () => { if (finished) onDone(finished); else onClose(); };

  let body: ReactNode = <div className="figma-sheet-wait" aria-busy="true" />;
  let foot: ReactNode = null;
  if (view === "connect") {
    body = <Connect api={api} trouble={trouble} onConnected={(s) => { setTrouble(null); setStatus(s); onConnected?.(); }} />;
    foot = <>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" form="figma-connect" className="btn primary">Connect</button>
    </>;
  } else if (asking) {
    body = <AskingFigma latest={asking} />;
    foot = <>
      <Account status={status!} api={api} onStatus={setStatus} quiet />
      {asking.state === "asking"
        ? <button type="button" className="btn ghost" autoFocus onClick={onClose}>Close</button>
        : <button type="button" className="btn primary" autoFocus onClick={onClose}>Done</button>}
    </>;
  } else if (view === "pick") {
    const ended = job && job.job !== seen && (job.state === "failed" || job.state === "cancelled") ? job : null;
    body = <Pick api={api} draft={draft} onDraft={onDraft} ended={ended} />;
    foot = <>
      <Account status={status!} api={api} onStatus={setStatus} />
      <button type="submit" form="figma-pick" className="btn primary" disabled={draft.look !== null && draft.ticked.size === 0}>
        {draft.look ? bringLabel(draft.look, draft.ticked) : "Look at the file"}
      </button>
    </>;
  } else if (view === "working" && job) {
    body = <Working job={job} />;
    foot = <>
      <Account status={status!} api={api} onStatus={setStatus} quiet />
      <button type="button" className="btn ghost" autoFocus onClick={() => { void api.cancel(job.job); }}>Cancel import</button>
    </>;
  } else if (finished) {
    body = <Done job={finished} onTakeFigmas={onTakeFigmas} />;
    foot = <>
      <Account status={status!} api={api} onStatus={setStatus} quiet />
      <button type="button" className="btn primary" autoFocus onClick={() => onDone(finished)}>Done</button>
    </>;
  }

  return (
    <Sheet title={latest || refreshing ? "Get the latest from Figma" : "Bring in from Figma"} onClose={close} width={600} footer={foot}
      titleAside={<Icon name="figma" size={14} colored />}>
      <div className="figma-sheet" data-view={asking ? "latest" : view ?? "wait"}>{body}</div>
    </Sheet>
  );
}

/** Where the server keeps the token: the Keychain on a Mac, a file only you can read elsewhere. */
const kept = () => `It stays on ${thisComputer()}, in ${(window.realm?.platform ?? "darwin") === "darwin" ? "your Keychain" : "a file only you can read"}.`;

/** A refusal or a failure: a glyph and Realm's sentence, never red words. */
function StatusRow({ children, tone = "alert" }: { children: ReactNode; tone?: "alert" | "info" }) {
  return (
    <div className="figma-status" role={tone === "alert" ? "alert" : "status"} data-tone={tone}>
      <Icon name={tone} size={14} /><span>{children}</span>
    </div>
  );
}

/* ── Connect ─────────────────────────────────────────────────────────────────────────────────────── */

function Connect({ api, trouble, onConnected }: { api: FigmaApi; trouble: string | null; onConnected: (s: FigmaStatus) => void }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!token.trim()) { setRefused("Paste the token Figma made for you first."); return; }
    setBusy(true);
    try {
      const s = await api.connect(token.trim());
      setToken("");
      onConnected(s);
    } catch (err) {
      setRefused(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form id="figma-connect" className="figma-connect" onSubmit={submit} aria-busy={busy || undefined}>
      <p className="figma-lede">Realm reads your file with a token you make in Figma. {kept()}</p>
      <button type="button" className="btn" onClick={() => window.open(FIGMA_TOKENS_PAGE, SYSTEM_BROWSER_FRAME)}>
        Open Figma’s settings<Icon name="external" size={14} />
      </button>
      <ol className="figma-steps">
        <li>Under Security, choose Generate new token.</li>
        <li>Set {FIGMA_SCOPES.map((s, i) => <span key={s}>{i > 0 && " and "}<b>{s}</b></span>)} to Read-only, then copy the token.</li>
      </ol>
      <label className="field figma-token">
        <span>Token</span>
        <input type="password" autoComplete="off" spellCheck={false} value={token} placeholder="figd_…" onChange={(e) => { setToken(e.target.value); setRefused(null); }} />
      </label>
      {(refused ?? trouble) && <StatusRow>{refused ?? trouble}</StatusRow>}
    </form>
  );
}

/** "Connected as <handle>", and Disconnect, which asks once in the same place. */
function Account({ status, api, onStatus, quiet }: { status: FigmaStatus; api: FigmaApi; onStatus: (s: FigmaStatus) => void; quiet?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  if (asking) {
    return (
      <div className="figma-account" data-asking="">
        <span>{refused ?? `Disconnect Figma? Realm forgets the token on ${thisComputer()}.`}</span>
        <button type="button" className="btn ghost" autoFocus onClick={() => { setAsking(false); setRefused(null); }}>Keep</button>
        <button type="button" className="btn danger" onClick={() => {
          api.disconnect().then(onStatus, (e) => setRefused(message(e)));
        }}>Disconnect</button>
      </div>
    );
  }
  return (
    <div className="figma-account">
      <span>{status.handle ? `Connected as ${status.handle}` : "Connected to Figma"}</span>
      {!quiet && <button type="button" className="danger figma-disconnect" onClick={() => setAsking(true)}>Disconnect</button>}
    </div>
  );
}

/* ── Pick ────────────────────────────────────────────────────────────────────────────────────────── */

function Pick({ api, draft, onDraft, ended }: { api: FigmaApi; draft: PickDraft; onDraft: (d: PickDraft) => void; ended: FigmaJob | null }) {
  const [looking, setLooking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  /** The link the file shown was read from; a link typed since is read before anything is brought in. */
  const asked = useRef(draft.look ? draft.link : "");
  const set = (change: Partial<PickDraft>) => onDraft({ ...draft, ...change });

  const look = async (link: string) => {
    asked.current = link;
    setLooking(true);
    setRefused(null);
    try {
      const found = await api.look(link);
      if (asked.current === link) onDraft({ ...draft, link, look: found, ticked: firstTicked(found) });
    } catch (e) {
      if (asked.current === link) { setRefused(message(e)); onDraft({ ...draft, link, look: null, ticked: new Set() }); }
    } finally {
      if (asked.current === link) setLooking(false);
    }
  };
  // A link pasted onto the board arrives with the sheet, and is looked at at once.
  useEffect(() => { if (draft.link && !draft.look && asked.current !== draft.link) void look(draft.link); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const link = draft.link.trim();
    if (!link || looking) return;
    if (!draft.look || asked.current !== link) { await look(link); return; }
    if (draft.ticked.size === 0) return;
    try {
      await api.start({ link, nodes: [...draft.ticked], keep: draft.keep });
    } catch (err) {
      setRefused(message(err));
    }
  };

  const picks = useMemo(() => (draft.look ? allPicks(draft.look) : []), [draft.look]);
  const components = picks.filter((p) => p.kind !== "frame");
  const allComponents = components.length > 0 && components.every((p) => draft.ticked.has(p.id));
  const pages = useMemo(() => (draft.look ? pickPages(draft.look, query) : []), [draft.look, query]);
  const toggle = (id: string) => {
    const ticked = new Set(draft.ticked);
    if (!ticked.delete(id)) ticked.add(id);
    set({ ticked });
  };
  const failure = ended?.state === "failed" ? ended.error : ended?.state === "cancelled" ? "The import was cancelled before anything was written." : null;

  return (
    <form id="figma-pick" className="figma-pick" onSubmit={submit} aria-busy={looking || undefined}>
      <label className="field">
        <span>Link to a Figma file, a page or a frame</span>
        <input autoFocus type="url" spellCheck={false} value={draft.link} placeholder="https://www.figma.com/design/…"
          onChange={(e) => { set({ link: e.target.value }); setRefused(null); }} />
      </label>
      {(refused ?? failure) && <StatusRow>{refused ?? failure}</StatusRow>}
      {looking && <p className="figma-quiet" role="status">Reading the file…</p>}
      {draft.look && !looking && (
        <>
          <div className="figma-file">
            <Icon name="figma" size={14} colored />
            <span className="figma-file-name">{draft.look.file.name || "Untitled file"}</span>
            <span className="figma-quiet">{count(picks.length, "thing")} to pick</span>
          </div>
          {picks.length > PICKS_BEFORE_SEARCH && (
            <SearchField aria-label="Search this file" placeholder="Search this file" value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape" && query) { e.stopPropagation(); setQuery(""); } }} />
          )}
          {components.length > 0 && (
            <label className="figma-row figma-all">
              <input type="checkbox" className="checkbox" checked={allComponents}
                onChange={() => { const ticked = new Set(draft.ticked); for (const c of components) { if (allComponents) ticked.delete(c.id); else ticked.add(c.id); } set({ ticked }); }} />
              <span className="figma-row-name">All components</span>
              <span className="figma-row-size">{components.length}</span>
            </label>
          )}
          <div className="figma-picks">
            {pages.length === 0 && <p className="figma-quiet">{query.trim() ? `Nothing on these pages matches “${query.trim()}”.` : "This file has no components or frames on its pages’ top level."}</p>}
            {pages.map((page) => (
              <section key={page.id} className="figma-page" aria-label={page.name}>
                <h4>{page.name}</h4>
                {[...page.components, ...page.frames].map((p) => <PickRow key={p.id} pick={p} on={draft.ticked.has(p.id)} onToggle={() => toggle(p.id)} />)}
              </section>
            ))}
          </div>
          <fieldset className="figma-keep">
            <legend>Where they go</legend>
            <label title="Kept in this board’s folder, so the library travels with the board.">
              <Radio name="figma-keep" checked={draft.keep === "board"} onChange={() => set({ keep: "board" })} />This board
            </label>
            <label title={`Kept in Realm on ${thisComputer()}, where every board can use it. A board does not carry it away.`}>
              <Radio name="figma-keep" checked={draft.keep === "mine"} onChange={() => set({ keep: "mine" })} />Every board on {thisComputer()}
            </label>
          </fieldset>
        </>
      )}
    </form>
  );
}

function PickRow({ pick, on, onToggle }: { pick: FigmaPick; on: boolean; onToggle: () => void }) {
  return (
    <label className="figma-row">
      <input type="checkbox" className="checkbox" checked={on} onChange={onToggle} />
      <Icon name={pick.kind === "frame" ? "boardScreen" : "boardVariants"} size={14} />
      <span className="figma-row-name">{pick.name || "Untitled"}</span>
      <span className="figma-row-size">{sizeOf(pick)}</span>
    </label>
  );
}

/* ── Working ─────────────────────────────────────────────────────────────────────────────────────── */

function Working({ job }: { job: FigmaJob }) {
  const fraction = job.total > 0 ? Math.min(1, job.done / job.total) : null;
  return (
    <div className="figma-working">
      <p className="figma-step" role="status">{fraction === null && job.state === "running" && <Spinner size={14} />}{job.step}</p>
      {fraction !== null && (
        <>
          <div className="figma-meter" role="progressbar" aria-label={job.step} aria-valuemin={0} aria-valuemax={job.total} aria-valuenow={job.done}>
            <span style={{ width: `${Math.round(fraction * 100)}%` }} />
          </div>
          <p className="figma-quiet">{job.done} of {job.total}</p>
        </>
      )}
      <p className="figma-quiet">You can close this. The import goes on, and the Library shows how far it has got.</p>
    </div>
  );
}

/* ── Get the latest, before its job ──────────────────────────────────────────────────────────────── */

function AskingFigma({ latest }: { latest: Latest }) {
  if (latest.state === "same") return <p className="figma-done-line" role="status"><Icon name="check" size={16} />{figmaSinceLine(latest.since)}</p>;
  if (latest.state === "refused") return <StatusRow>{latest.why}</StatusRow>;
  return <div className="figma-working"><p className="figma-step" role="status"><Spinner size={14} />Asking Figma what changed</p></div>;
}

/* ── Done ────────────────────────────────────────────────────────────────────────────────────────── */

function Done({ job, onTakeFigmas }: { job: FigmaJob; onTakeFigmas: (node: string) => Promise<unknown> }) {
  const [refused, setRefused] = useState<string | null>(null);
  const groups = doneGroups(job);
  return (
    <div className="figma-done">
      <p className="figma-done-line" role="status"><Icon name="check" size={16} />{doneSentence(job)}</p>
      {refused && <StatusRow>{refused}</StatusRow>}
      {groups.map((g) => (
        <section key={g.title} className="figma-group" aria-label={g.title}>
          <h4>{g.title}</h4>
          <FoldedList items={g.rows} keyOf={(r) => r.key} chosen={null} rows={DONE_ROWS} listClass="figma-notes" render={(r) => (
            <div className="figma-note">
              <span className="figma-note-text">{r.name && <b>{r.name}</b>}<span>{r.why}</span></span>
              {g.take && r.node && (
                <button type="button" className="btn" title={`Write Figma’s ${r.name} over the one changed here. ⌘Z does not bring yours back.`}
                  onClick={() => { setRefused(null); onTakeFigmas(r.node!).catch((e) => setRefused(message(e))); }}>Take Figma’s</button>
              )}
            </div>
          )} />
        </section>
      ))}
    </div>
  );
}
