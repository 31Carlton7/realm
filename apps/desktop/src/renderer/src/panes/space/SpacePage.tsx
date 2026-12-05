import { SPACE_COLORS, isRunTerminal, type Checkpoint, type Environment, type Run, type RunAttemptOutcome, type RunState, type Ship, type Teammate } from "@realm/contracts";
import { Icon, teammateFill, type IconName } from "@realm/ui";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { spaceIsPlainFolder, useApp, type SpacePageTab } from "../../state/store";
import { relativeTime } from "../../components/CheckpointsSheet";
import { ORIGIN_META, SESSION_STATUS_LABEL } from "../session-labels";
import { BrowserOrigins } from "../../components/sidebar/BrowserOrigins";
import { TeamAccessRow } from "../../components/sidebar/TeamAccess";
import { ComputerApps } from "../../components/sidebar/ComputerApps";
import { teammateLastMoved } from "../../components/sidebar/TeamSection";
import { IconPicker } from "../../components/IconPicker";
import { SkillsPanel } from "../../components/settings/SkillsPanel";
import { MemoryPanel } from "../../components/settings/MemoryPanel";
import type { PaneProps } from "../registry";
import { PageRail } from "../../components/page-nav";
import { EmptyState } from "../../components/EmptyState";
import { PageScroll, useDissolve } from "../../components/ScrollFades";
import { FoldedList } from "../../components/settings/FoldedList";
import { SpaceIcon, SpacePicture, useSpacePicture } from "../../components/SpaceIcon";
import { useSpaceTint } from "../../components/sidebar/use-sidebar-model";
import { SessionsList } from "./SessionsList";
import { SpaceConnections } from "./SpaceConnections";
import { ScriptsPanel } from "../../components/settings/ScriptsPanel";
import { SandboxPanel } from "../../components/settings/SandboxPanel";

const HEX = /^#[0-9a-f]{6}$/i;

const KIND_LABEL = { primary: "Space folder", checkout: "Linked checkout", worktree: "Worktree" } as const;

/**
 * Every checkout this space knows about (Plan 7 W1/W2), and which sessions are in each (W3).
 *
 * This is the only place the split Plan 7 made is actually visible as a list — the prompter shows a
 * session its OWN environment, which answers "where am I" but never "what else is running". Removal
 * lives here too, because a worktree outlives the session that opened it: after that session is
 * deleted there is otherwise nothing left pointing at the directory.
 *
 * Each card says what git says about the checkout now — the branch it is on, how many files are
 * changed, how far it is ahead of and behind its upstream — and when anything last happened in it,
 * so the one that can go is the one that has been quiet. The branch is asked of git, not read off
 * the row: the space's folder is on whatever branch the person last checked out. The space folder
 * leads, then the rest by last activity.
 *
 * `environments.list` is empty for a brand-new space — the primary row is created lazily on first
 * use — so an empty list is a normal state and says so rather than rendering nothing.
 */
export function EnvironmentList({ spaceId }: { spaceId: string }) {
  const environments = useApp((s) => s.environments);
  const sessions = useApp((s) => s.sessions);
  const sessionStatus = useApp((s) => s.sessionStatus);
  const sessionActivityAt = useApp((s) => s.sessionActivityAt);
  const gitInfo = useApp((s) => s.gitInfo);
  const spaceName = useApp((s) => s.spaces.find((x) => x.id === spaceId)?.name ?? "");
  const plainFolder = useApp((s) => spaceIsPlainFolder(s, spaceId));
  const refreshGitInfo = useApp((s) => s.refreshGitInfo);
  const openDiff = useApp((s) => s.openDiff);
  const askRemoveWorktree = useApp((s) => s.askRemoveWorktree);
  const askNewWorktree = useApp((s) => s.askNewWorktree);
  const run = useApp((s) => s.run);
  const mine = Object.values(environments).filter((e) => e.spaceId === spaceId);
  const paths = mine.map((e) => e.path).join("\n");
  // Asked once per checkout as the list appears; the server caches each answer for a few seconds.
  useEffect(() => {
    for (const path of paths ? paths.split("\n") : []) void run(() => refreshGitInfo(path));
  }, [paths, refreshGitInfo, run]);
  const now = Date.now();
  const rows = mine.map((e) => {
    const here = Object.values(sessions).filter((x) => x.environmentId === e.id);
    const lastAt = Math.max(e.createdAt, ...here.map((x) => sessionActivityAt[x.id] ?? x.activityAt ?? x.updatedAt));
    const running = here.filter((x) => sessionStatus[x.id] === "running" || sessionStatus[x.id] === "waiting_permission").length;
    return { e, here: here.length, running, lastAt, git: gitInfo[e.path] };
  }).sort((a, b) => (a.e.kind === "primary" ? -1 : b.e.kind === "primary" ? 1 : b.lastAt - a.lastAt));
  return (
    <div className="field env-field">
      <div className="env-field-head">
        <span>Checkouts</span>
        {!plainFolder && (
          <button type="button" className="btn" onClick={() => run(() => askNewWorktree(spaceId))}>
            <Icon name="add" size={14} />New worktree…
          </button>
        )}
      </div>
      {rows.length === 0
        ? <p className="env-empty">This space has not run anything yet, so it has no checkout on record.</p>
        : (
          // Three cards, then the rest behind "Show all", in the same order (design.md).
          <FoldedList items={rows} keyOf={(r) => r.e.id} chosen={null} listClass="env-list" render={({ e, here, running, lastAt, git }) => {
              const branch = git?.branch ?? e.branch;
              // A worktree is named by its branch — its folder keeps the name it was made with, which
              // an untitled session's branch has since outgrown — so its git line carries only counts.
              const name = e.kind === "primary" ? spaceName : e.kind === "worktree" && branch ? branch : e.path.replace(/\/+$/, "").split("/").pop();
              const counts = git ? [git.dirty > 0, git.ahead > 0, git.behind > 0].some(Boolean) : false;
              return (
                <div className="env-row" data-kind={e.kind}>
                  <div className="env-main">
                    <Icon name={e.kind === "worktree" ? "branch" : "folder"} size={14} />
                    <span className="env-name" title={name}>{name}</span>
                    <span className="env-kind">{KIND_LABEL[e.kind]}</span>
                  </div>
                  {branch && (e.kind !== "worktree" || counts) && (
                    // What git says now. Each count is drawn only when it is not zero; a clean checkout
                    // on its upstream is just its branch.
                    <div className="env-git" title={git ? undefined : "Not asked of git yet"}>
                      {e.kind !== "worktree" && <code className="env-branch">{branch}</code>}
                      {git && git.dirty > 0 && <span className="env-dirty">{git.dirty} changed</span>}
                      {git && git.ahead > 0 && <span className="env-sync" title={`${git.ahead} ${git.ahead === 1 ? "commit" : "commits"} not on its upstream`}>↑{git.ahead}</span>}
                      {git && git.behind > 0 && <span className="env-sync" title={`${git.behind} ${git.behind === 1 ? "commit" : "commits"} on its upstream it does not have`}>↓{git.behind}</span>}
                    </div>
                  )}
                  <div className="env-meta">
                    <span className="env-when">{here === 0 ? `Made ${relativeTime(e.createdAt, now)}` : `Active ${relativeTime(lastAt, now)}`}</span>
                    <span className="env-sessions">
                      {here === 0 ? "no sessions" : here === 1 ? "1 session" : `${here} sessions`}{running > 0 ? ` · ${running} running` : ""}
                    </span>
                    {/* A RANGE Realm reserved, not a claim about what is listening on it. */}
                    {e.portBlockStart !== null && <span className="env-ports">ports {e.portBlockStart}–{e.portBlockStart + 9} reserved</span>}
                    <code className="env-path">{e.path}</code>
                  </div>
                  <div className="env-actions">
                    <button type="button" className="btn-quiet" onClick={() => run(() => openDiff(e.id))}>Changes</button>
                    {e.kind === "worktree" && (
                      <button type="button" className="btn-quiet" onClick={() => run(() => askRemoveWorktree(e.id))}>Remove…</button>
                    )}
                  </div>
                </div>
              );
            }} />
        )}
    </div>
  );
}

/** A teammate's mark: its colour, and its first letter (the Lead's is a star). */
function TeammateMark({ teammate: t }: { teammate: Teammate }) {
  return <span className="sf-tm-mark" aria-hidden="true" style={{ background: teammateFill(t.icon.color) }}>{t.lead ? "★" : t.name.slice(0, 1).toUpperCase()}</span>;
}

/** How long since a teammate last moved, in the mockup's compact words ("10m"); empty when it never has. */
function movedAgo(t: Teammate, now: number, activityAt: Readonly<Record<string, number>>): string {
  const last = teammateLastMoved(t, activityAt);
  if (last === null) return "";
  const m = Math.max(1, Math.round((now - last) / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

/**
 * The General tab (mockup 20): the space's name, icon and colour, its profile, and the delete. Its head
 * is the space itself, large. Team is a page of its own (TeamTab).
 */
function GeneralTab({ spaceId }: { spaceId: string }) {
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  const profiles = useApp((s) => s.profiles);
  const updateSpace = useApp((s) => s.updateSpace);
  const deleteSpace = useApp((s) => s.deleteSpace);
  const run = useApp((s) => s.run);
  const [name, setName] = useState(space?.name ?? "");
  const [hex, setHex] = useState(space?.color ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const picture = useSpacePicture(space?.icon ?? "");
  useEffect(() => { if (space) setHex(space.color); }, [space?.color]);
  if (!space) return null;

  const commitName = () => { const n = name.trim(); if (n && n !== space.name) run(() => updateSpace({ id: space.id, name: n })); else setName(space.name); };
  const commitHex = (v: string) => { const h = v.trim().toLowerCase(); setHex(h); if (HEX.test(h) && h !== space.color) run(() => updateSpace({ id: space.id, color: h })); };
  return (
    <>
      <header className="page-head sf-head sf-hero">
        {/* off-ladder: the mockup's hero glyph is 24 in its 48 tile, a rung above the ladder's 20 */}
        {picture
          ? <span className="sf-tile"><SpacePicture src={picture} /></span>
          : <span className="sf-tile" style={{ background: space.color }}><SpaceIcon icon={space.icon} size={24} /></span>}
        <div className="txt">
          <h1>{space.name}</h1>
          <div className="sf-lede"><span className="mono">{space.folderPath}</span>
            <span className="sf-info" title="The folder this space opens in"><Icon name="info" size={14} /></span></div>
        </div>
      </header>
      <div className="sf-page space-general">
      <div className="sf-sec"><span className="t">General</span></div>
      <div className="sf-card group">
        <label className="sf-row sf-set">
          <div className="txt"><div className="lbl">Name</div></div>
          <span className="sf-field sm name-field">
            <input aria-label="Space name" value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} onBlur={commitName}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
          </span>
        </label>
        <div className="sf-row sf-set">
          <div className="txt"><div className="lbl">Icon and colour</div></div>
          <div className="sf-swatches" role="radiogroup" aria-label="Color">
            {SPACE_COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={space.color === c} aria-label={`Color ${c}`} className={`sf-sw${space.color === c ? " on" : ""}`}
                style={{ background: c }} onClick={() => commitHex(c)} />
            ))}
          </div>
          <span className="sf-field sm" style={{ width: 96 }}>
            <input aria-label="Custom color" value={hex} onChange={(e) => commitHex(e.target.value)} placeholder="#rrggbb" spellCheck={false} />
          </span>
          <IconPicker icon={space.icon} profileId={space.profileId} buttonClass="sf-btn secondary icon" iconOnly onPick={(ic) => run(() => updateSpace({ id: space.id, icon: ic }))} />
        </div>
        <label className="sf-row sf-set">
          <div className="txt"><div className="lbl">Profile</div></div>
          <span className="sf-btn secondary drop space-select">
            {profiles.find((p) => p.id === space.profileId)?.name}
            <select aria-label="Profile" value={space.profileId} onChange={(e) => run(() => updateSpace({ id: space.id, profileId: e.target.value }))}>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <Icon className="sf-glyph" name="chevronDown" size={14} />
          </span>
        </label>
      </div>

      <div className="sf-sec"><span className="t">Delete</span></div>
      <div className="sf-card group">
        <div className="sf-row sf-set danger-zone">
          {confirmDelete ? (
            <>
              <div className="txt"><div className="lbl">Delete “{space.name}” and its items?</div></div>
              <button type="button" className="sf-btn secondary" onClick={() => setConfirmDelete(false)}>Cancel</button>
              {/* No sheet to close (the page dies with the space): deleteSpace removes the space, its
                  items — this page included — and activates a neighbour. */}
              <button type="button" className="sf-btn danger" onClick={() => run(() => deleteSpace(space.id))}>Delete</button>
            </>
          ) : (
            <>
              <div className="txt"><div className="lbl">Delete this space</div></div>
              <button type="button" className="sf-btn secondary danger-text" onClick={() => setConfirmDelete(true)}>Delete space…</button>
            </>
          )}
        </div>
      </div>
      </div>
    </>
  );
}

/** The Team tab: what teammates may do without asking, and the teammates themselves, each row opening
 *  its teammate. The sidebar's Team header lands here. */
function TeamTab({ spaceId }: { spaceId: string }) {
  const teammates = useApp((s) => s.teammates[spaceId]);
  const openTeammate = useApp((s) => s.openTeammate);
  const openSheet = useApp((s) => s.openSheet);
  const activityAt = useApp((s) => s.sessionActivityAt);
  const run = useApp((s) => s.run);
  const now = Date.now();
  const members = teammates ?? [];
  return (
    <div className="sf-page space-team">
      <div className="sf-sec">
        <span className="t">Team</span><span className="n">{members.length}</span>
        <span className="end"><button type="button" className="sf-btn ghost sm" onClick={() => openSheet({ kind: "teammate", spaceId })}>
          <Icon className="sf-glyph" name="userAdd" size={16} />Add teammate</button></span>
      </div>
      <div className="sf-card group">
        <TeamAccessRow spaceId={spaceId} />
        {members.map((t) => (
          <button key={t.id} type="button" className="sf-row sf-set" aria-label={`Open ${t.name}`} onClick={() => run(() => openTeammate(t.id))}>
            <TeammateMark teammate={t} />
            <div className="txt"><div className="lbl"><b>{t.name}</b></div>{t.brief && <div className="cap">{t.brief}</div>}</div>
            <span className="time">{movedAgo(t, now, activityAt)}</span>
            <Icon className="go" name="chevronRight" size={16} />
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The Memory tab (Plan 12 W3): the transcription's standing-instruction framing over the existing
 * MemoryPanel. Realm's memory doc is ONE user-editable document today, so the framing tells the true
 * half of Universe's story — "yours, no model touches it" — and stops there.
 *
 * SEAM (out of scope here): Universe splits this page at a marker line — above it the user's standing
 * instructions, below it what the agent has learned working in the space. When Realm grows an
 * agent-written half, it renders as a SECOND document under this one (its own field + provenance),
 * never interleaved into the user's doc; nothing here fakes that section in the meantime.
 */
function MemoryTab({ spaceId }: { spaceId: string }) {
  const memory = useApp((s) => s.spaceMemory[spaceId]);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const empty = memory !== undefined && memory.doc.trim() === "";
  return (
    <div className="form">
      <p className="page-lede">Every session in this space reads this before it starts. What you write here is yours — no model touches it.</p>
      {empty && (
        <EmptyState icon="context" title="No standing instructions"
          actions={<button type="button" className="btn primary" onClick={() => editorRef.current?.focus()}>Write a standing instruction</button>}>
          A convention, a warning, a preference: it travels into every new session in this space.
        </EmptyState>
      )}
      <MemoryPanel spaceId={spaceId} editorRef={editorRef} />
    </div>
  );
}

/** How a run's state reads in the lens. Deliberately not the raw state word: `blocked` is the one
 *  the user has to ACT on, so it says so. */
const RUN_STATE_LABEL: Record<RunState, string> = {
  queued: "Queued", running: "Running", blocked: "Needs you",
  succeeded: "Finished", failed: "Failed", cancelled: "Cancelled", expired: "Expired",
};
const RUN_STATE_ICON: Record<RunState, string> = {
  queued: "clock", running: "bot", blocked: "alert",
  succeeded: "checkCircle", failed: "alert", cancelled: "close", expired: "clock",
};
const ATTEMPT_WORD: Record<RunAttemptOutcome, string> = {
  running: "in flight", succeeded: "finished", failed: "failed", blocked: "asked for a person",
  cancelled: "cancelled", expired: "expired", abandoned: "abandoned (the server restarted)",
};

/**
 * The Tasks tab — a LENS over what this space has dispatched, in two halves.
 *
 * **Durable runs** (`runs.list`) are first-class rows: a run owns a goal across attempts and outlives
 * the process, so it is the thing the user tracks, and its session is a detail of it.
 *
 * **Dispatched sessions** are the older half (Plan 13 W2): this space's sessions with a non-null
 * dispatch origin, from store data the Sessions tab already holds. Sessions whose origin is `run` are
 * EXCLUDED here — they are already on screen as their run, and listing both is the same task twice.
 * Reaching one is the run detail panel's "Open session".
 *
 * Selecting a run opens the detail panel beside the list, which is where a run's answerable states
 * live: a `blocked` run cannot be approved from a row, and its result — the deliverable — has
 * nowhere to be read in one.
 *
 * Scoped HARD to `spaceId` — the named mutant is this lens listing another space's work, and both
 * halves read the prop, never "the active space".
 */
function TasksTab({ spaceId }: { spaceId: string }) {
  const sessions = useApp((s) => s.sessions);
  const sessionStatus = useApp((s) => s.sessionStatus);
  const environments = useApp((s) => s.environments);
  const items = useApp((s) => s.items);
  const openItem = useApp((s) => s.openItem);
  const runsBySpace = useApp((s) => s.runs);
  const selectedRunId = useApp((s) => s.selectedRunId[spaceId] ?? null);
  const refreshRuns = useApp((s) => s.refreshRuns);
  const selectRun = useApp((s) => s.selectRun);
  const run = useApp((s) => s.run);
  const runs = runsBySpace[spaceId];

  // Mount-fetch, once per space. The `runs.changed` handler is held-only, so nothing arrives for a
  // space until this has asked at least once.
  useEffect(() => { run(() => refreshRuns(spaceId)); }, [spaceId, refreshRuns, run]);

  const sessionRows = Object.values(sessions)
    .filter((s) => s.spaceId === spaceId && s.dispatchedBy !== null && s.dispatchedBy.kind !== "run")
    .sort((a, b) => b.createdAt - a.createdAt);
  const runRows = (runs ?? []).filter((r) => r.spaceId === spaceId);
  const selected = runRows.find((r) => r.id === selectedRunId) ?? null;

  const jumpTo = (sessionId: string) => {
    const it = items.find((i) => i.kind === "session" && i.refId === sessionId);
    if (it) run(() => openItem(it.id));
  };

  return (
    <div className="task-lens">
      <div className="task-lens-list">
        <NewRun spaceId={spaceId} />
        {runRows.length === 0 && sessionRows.length === 0 && (
          <p className="env-empty">Nothing has been dispatched here yet. ⌘⇧↩ in a composer dispatches the draft into its own session; delegated and reviewer sessions land here too. A run is a goal that keeps its own session across attempts and survives a restart.</p>
        )}
        {runRows.length > 0 && (
          <section>
            <h3 className="task-lens-heading">Runs</h3>
            <ul className="page-list">
              {runRows.map((r) => {
                const env = r.environmentId ? environments[r.environmentId] : undefined;
                const envLabel = env ? (env.branch ?? env.path.replace(/\/+$/, "").split("/").pop()) : null;
                return (
                  <li key={r.id}>
                    <button type="button" className="page-row" data-selected={r.id === selectedRunId || undefined}
                      aria-pressed={r.id === selectedRunId}
                      aria-label={`${r.title} — run — ${RUN_STATE_LABEL[r.state]}`}
                      onClick={() => run(() => selectRun(spaceId, r.id === selectedRunId ? null : r.id))}>
                      <Icon name={RUN_STATE_ICON[r.state]} size={16} />
                      <span className="page-row-title">{r.title}</span>
                      {envLabel && <span className="page-row-dim"><Icon name={env!.kind === "worktree" ? "branch" : "folder"} size={12} /> {envLabel}</span>}
                      {/* Attempts are only worth saying once there has been more than one — a run on
                          its first try should not read like it has already struggled. */}
                      {r.attempt > 1 && <span className="page-row-dim">attempt {r.attempt}/{r.maxAttempts}</span>}
                      <span className="page-row-dim" title={new Date(r.createdAt).toLocaleString()}>created {relativeTime(r.createdAt, Date.now())}</span>
                      <span className="run-state" data-state={r.state}>{RUN_STATE_LABEL[r.state]}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {sessionRows.length > 0 && (
          <section>
            {runRows.length > 0 && <h3 className="task-lens-heading">Dispatched sessions</h3>}
            <ul className="page-list">
              {sessionRows.map((s) => {
                const origin = s.dispatchedBy!;
                const meta = ORIGIN_META[origin.kind];
                const status = sessionStatus[s.id];
                const env = environments[s.environmentId];
                const envLabel = env ? (env.branch ?? env.path.replace(/\/+$/, "").split("/").pop()) : null;
                const settled = status !== undefined && status !== "running" && status !== "waiting_permission";
                const parentId = origin.sessionId;
                const parent = parentId ? sessions[parentId] : undefined;
                return (
                  <li key={s.id}>
                    <button type="button" className="page-row"
                      aria-label={status ? `${s.title} — ${meta.label} — ${SESSION_STATUS_LABEL[status]}` : `${s.title} — ${meta.label}`}
                      onClick={() => jumpTo(s.id)}>
                      <Icon name={meta.icon} size={16} />
                      <span className="page-row-title">{s.title}</span>
                      {parentId && (
                        // The agent origins link their parent. A span styled as a link, not a nested button
                        // (the row is already one); the parent may be deleted — then the words stand alone.
                        parent
                          ? <span className="page-row-dim page-row-link" role="link" tabIndex={0}
                              onClick={(e) => { e.stopPropagation(); jumpTo(parentId); }}
                              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); jumpTo(parentId); } }}>
                              from {parent.title}
                            </span>
                          : <span className="page-row-dim">parent session gone</span>
                      )}
                      {envLabel && <span className="page-row-dim"><Icon name={env!.kind === "worktree" ? "branch" : "folder"} size={12} /> {envLabel}</span>}
                      <span className="page-row-dim" title={new Date(s.createdAt).toLocaleString()}>started {relativeTime(s.createdAt, Date.now())}</span>
                      {settled && <span className="page-row-dim" title="From the session's last update — no separate settle clock exists">settled {relativeTime(s.updatedAt, Date.now())}</span>}
                      {status && <span className="status-dot item-status" data-status={status} title={SESSION_STATUS_LABEL[status]} />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
      {selected && <RunDetail run={selected} spaceId={spaceId} onJump={jumpTo} />}
    </div>
  );
}

/**
 * Starting a run. Collapsed to one button until asked for, because the lens's job is watching work,
 * not composing it — but a lens over a thing nothing can create is a lens over an empty room, and
 * until a trigger subsystem exists this is the only way a run begins.
 *
 * Goal only. Every other knob a run has (`constraints`, `dedupeKey`, `deadlineAt`, `maxAttempts`)
 * belongs to whatever fires runs on a schedule; guessing at them in a form the user opened to type
 * one sentence would be inventing policy nobody asked for.
 */
function NewRun({ spaceId }: { spaceId: string }) {
  const createRun = useApp((s) => s.createRun);
  const run = useApp((s) => s.run);
  const [open, setOpen] = useState(false);
  const [goal, setGoal] = useState("");
  const submit = () => {
    const g = goal.trim();
    if (!g) return;
    setGoal(""); setOpen(false);
    run(() => createRun(spaceId, g));
  };
  if (!open) {
    return (
      <div className="task-lens-new">
        <button type="button" className="btn" onClick={() => setOpen(true)}><Icon name="add" size={14} /> New run</button>
      </div>
    );
  }
  return (
    <div className="task-lens-new task-lens-new-open">
      <label className="visually-hidden" htmlFor={`new-run-${spaceId}`}>Run goal</label>
      <textarea id={`new-run-${spaceId}`} className="task-detail-note" rows={3} autoFocus value={goal}
        placeholder="What should this run accomplish? It works unattended and stops to ask if it needs you."
        onChange={(e) => setGoal(e.target.value)}
        // ⌘↩ submits, Esc backs out — the composer's own gestures, so the muscle memory carries.
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
          if (e.key === "Escape") { e.preventDefault(); setOpen(false); setGoal(""); }
        }} />
      <div className="task-detail-actions">
        <button type="button" className="btn primary" disabled={goal.trim() === ""} onClick={submit}>Start run</button>
        <button type="button" className="btn" onClick={() => { setOpen(false); setGoal(""); }}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * The run detail panel — where a run's answerable states live.
 *
 * Three things a row cannot carry: the GOAL as written, the RESULT (a run's whole deliverable is its
 * final report, and a one-line row would truncate the thing the user is waiting for), and the
 * ACTIONS. `blocked` is the one that matters most: an unattended run that stopped to ask a person is
 * useless if the person has nowhere to answer, so Approve/Decline is the panel's primary control and
 * the note field rides with it.
 *
 * Every button is guarded by the same rule the server enforces, so the UI never offers a call that
 * will be refused: approve only when blocked, cancel only while live, retry only once terminal.
 */
function RunDetail({ run: r, spaceId, onJump }: { run: Run; spaceId: string; onJump: (sessionId: string) => void }) {
  const attempts = useApp((s) => s.runAttempts[r.id]) ?? [];
  const items = useApp((s) => s.items);
  const selectRun = useApp((s) => s.selectRun);
  const cancelRun = useApp((s) => s.cancelRun);
  const retryRun = useApp((s) => s.retryRun);
  const approveRun = useApp((s) => s.approveRun);
  const run = useApp((s) => s.run);
  const [note, setNote] = useState("");
  const result = useRef<HTMLParagraphElement>(null);
  useDissolve(result);
  // The note belongs to the run being answered, not to the panel — switching runs must not carry one
  // run's half-typed reply onto another's approval.
  useEffect(() => { setNote(""); }, [r.id]);

  const terminal = isRunTerminal(r.state);
  const hasSession = r.sessionId !== null && items.some((i) => i.kind === "session" && i.refId === r.sessionId);

  return (
    <aside className="task-detail" aria-label={`Run: ${r.title}`}>
      <header className="task-detail-head">
        <h3>{r.title}</h3>
        <span className="run-state" data-state={r.state}>{RUN_STATE_LABEL[r.state]}</span>
        <button type="button" className="icon-btn" aria-label="Close run detail" onClick={() => run(() => selectRun(spaceId, null))}>
          <Icon name="close" size={14} />
        </button>
      </header>

      <section className="task-detail-block">
        <h4>Goal</h4>
        <p className="task-detail-goal">{r.goal}</p>
      </section>

      {r.state === "blocked" && (
        <section className="task-detail-block task-detail-ask">
          <h4>This run needs you</h4>
          {/* The ask itself is the run's last report — shown verbatim, because paraphrasing the
              question is how a person answers the wrong one. */}
          {r.result && <p className="task-detail-result" ref={result}>{r.result}</p>}
          <label className="visually-hidden" htmlFor={`run-note-${r.id}`}>Your reply</label>
          <textarea id={`run-note-${r.id}`} className="task-detail-note" rows={3} value={note}
            placeholder="Your answer — sent to the run when you approve it."
            onChange={(e) => setNote(e.target.value)} />
          <div className="task-detail-actions">
            <button type="button" className="btn primary" onClick={() => run(() => approveRun(r.id, true, note.trim() || null))}>Approve &amp; resume</button>
            <button type="button" className="btn" onClick={() => run(() => approveRun(r.id, false, note.trim() || null))}>Decline</button>
          </div>
        </section>
      )}

      {r.state !== "blocked" && (r.result ?? r.error) && (
        <section className="task-detail-block">
          <h4>{r.error && !r.result ? "Why it stopped" : "Result"}</h4>
          {r.result && <p className="task-detail-result" ref={result}>{r.result}</p>}
          {r.error && <p className="task-detail-error">{r.error}</p>}
        </section>
      )}

      <section className="task-detail-block">
        <h4>Attempts</h4>
        {attempts.length === 0
          ? <p className="page-row-dim">Not dispatched yet.</p>
          : <ol className="task-attempts">
              {attempts.map((a) => (
                <li key={a.id}>
                  <span className="task-attempt-n">#{a.n}</span>
                  <span className="task-attempt-outcome" data-outcome={a.outcome}>{ATTEMPT_WORD[a.outcome]}</span>
                  {a.detail && <span className="page-row-dim">{a.detail}</span>}
                  <span className="page-row-dim" title={new Date(a.startedAt).toLocaleString()}>{relativeTime(a.startedAt, Date.now())}</span>
                </li>
              ))}
            </ol>}
      </section>

      <div className="task-detail-actions task-detail-foot">
        {/* Only offered when the session's ITEM still exists — a dead link into a deleted transcript
            is worse than no link. */}
        {hasSession && <button type="button" className="btn" onClick={() => onJump(r.sessionId!)}>Open session</button>}
        {!terminal && r.state !== "blocked" && <button type="button" className="btn" onClick={() => run(() => cancelRun(r.id))}>Cancel</button>}
        {terminal && <button type="button" className="btn" onClick={() => run(() => retryRun(r.id))}>Retry</button>}
      </div>
    </aside>
  );
}

const CP_KIND_LABEL: Record<Checkpoint["kind"], string> = { turn: "Turn", "pre-restore": "Undo point", manual: "Manual", design: "Design edit" };

/** The push leg's outcome as row copy. Verbatim from the log — a row must never say more than the
 *  push actually did (a rejected push saying "pushed" is the named W1 mutant, on the write side). */
const PUSH_STATE_LABEL: Record<Ship["pushState"], string> = {
  pushed: "pushed", "up-to-date": "up to date", "no-remote": "no remote", "no-upstream": "no upstream",
  rejected: "push rejected", detached: "detached", skipped: "not pushed", failed: "push failed",
};

/** One row per union member, typed so the sort below cannot silently drop a source. */
type HistoryRow =
  | { kind: "checkpoint"; at: number; key: string; c: Checkpoint; env: Environment }
  | { kind: "ship"; at: number; key: string; ship: Ship };

/**
 * The History tab: checkpoints ∪ ships (Plan 14 W1), interleaved newest first.
 *
 * Checkpoints come from `checkpoints.list` across this space's environments; ships from the durable
 * `ships.list` log — one row per commit/push that actually happened, surviving reload, so the old
 * "commits are not recorded durably" apology is gone because it stopped being true. The two get
 * distinct row treatments: a checkpoint row opens the checkpoints sheet (restore lives there); a
 * ship row is a record — its one action is the PR link, when the ship produced one.
 */
function HistoryTab({ spaceId }: { spaceId: string }) {
  const environments = useApp((s) => s.environments);
  const checkpoints = useApp((s) => s.checkpoints);
  const ships = useApp((s) => s.ships[spaceId]);
  const refreshCheckpoints = useApp((s) => s.refreshCheckpoints);
  const refreshShips = useApp((s) => s.refreshShips);
  const openCheckpoints = useApp((s) => s.openCheckpoints);
  const run = useApp((s) => s.run);
  const envs = Object.values(environments).filter((e) => e.spaceId === spaceId);
  const envIdsKey = envs.map((e) => e.id).sort().join(",");
  useEffect(() => {
    for (const id of envIdsKey.split(",")) if (id) run(() => refreshCheckpoints(id, null));
  }, [envIdsKey, refreshCheckpoints, run]);
  useEffect(() => { run(() => refreshShips(spaceId)); }, [spaceId, refreshShips, run]);

  const all: HistoryRow[] = [
    ...envs.flatMap((e) => (checkpoints[e.id] ?? []).map((c): HistoryRow => ({ kind: "checkpoint", at: c.createdAt, key: `cp-${c.id}`, c, env: e }))),
    ...(ships ?? []).map((s): HistoryRow => ({ kind: "ship", at: s.createdAt, key: `ship-${s.id}`, ship: s })),
  ].sort((a, b) => b.at - a.at);

  if (all.length === 0) {
    return (
      <p className="env-empty">
        Nothing here yet — Realm takes a checkpoint before every turn and records every commit shipped
        from the diff pane, so this fills up as the space works.
      </p>
    );
  }
  return (
    <ul className="page-list">
      {all.map((row) => row.kind === "checkpoint" ? (
        <li key={row.key}>
          <button type="button" className="page-row" aria-label={`${row.c.label} — open checkpoints for ${row.env.branch ?? row.env.path}`}
            onClick={() => run(() => openCheckpoints(row.env.id, null))}>
            <span className="cp-kind">{CP_KIND_LABEL[row.c.kind]}</span>
            <span className="page-row-title">{row.c.label}</span>
            <span className="page-row-dim">{row.env.branch ?? row.env.path.replace(/\/+$/, "").split("/").pop()}</span>
            <span className="page-row-dim">{relativeTime(row.at, Date.now())}</span>
          </button>
        </li>
      ) : (
        <li key={row.key}>
          <div className="page-row ship-row" aria-label={`Shipped ${row.ship.subject}`}>
            <span className="cp-kind ship-kind"><Icon name="commit" size={12} /> Ship</span>
            <span className="page-row-title">{row.ship.subject}</span>
            <span className="page-row-dim"><code className="ship-sha">{row.ship.sha.slice(0, 7)}</code></span>
            {row.ship.branch && <span className="page-row-dim"><Icon name="branch" size={12} /> {row.ship.branch}</span>}
            <span className="page-row-dim">{PUSH_STATE_LABEL[row.ship.pushState]}</span>
            {row.ship.prUrl && (
              <span className="page-row-dim">
                <a href={row.ship.prUrl} target="_blank" rel="noreferrer"><Icon name="pullRequest" size={12} /> PR</a>
              </span>
            )}
            <span className="page-row-dim">{relativeTime(row.at, Date.now())}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * The space page's nav. A page may hold more than one section: the sections are the store's tabs
 * (`SpacePageTab`), so an opener that names one (`openSpacePage(id, "worktrees")`) lights the page that
 * holds it and lands on that section.
 */
type SpacePageNav = { id: SpacePageTab; label: string; icon: IconName; sections?: { id: SpacePageTab; label: string }[] };
const PAGES: SpacePageNav[] = [
  { id: "general", label: "General", icon: "settings" },
  { id: "team", label: "Team", icon: "team" },
  { id: "memory", label: "Memory", icon: "context" },
  { id: "skills", label: "Skills", icon: "sparkles" },
  { id: "connections", label: "Connections", icon: "plug" },
  { id: "scripts", label: "Environment", icon: "terminal", sections: [{ id: "scripts", label: "Scripts" }, { id: "sandbox", label: "Sandbox" }] },
];
/** Under the rail's "Work" heading, as in mockup 20. */
const WORK_PAGES: SpacePageNav[] = [
  { id: "sessions", label: "Sessions", icon: "session", sections: [{ id: "sessions", label: "Sessions" }, { id: "worktrees", label: "Worktrees" }, { id: "history", label: "History" }] },
  { id: "tasks", label: "Tasks", icon: "plan" },
];
const pageOfTab = (tab: SpacePageTab): SpacePageNav =>
  [...PAGES, ...WORK_PAGES].find((p) => p.id === tab || p.sections?.some((s) => s.id === tab)) ?? PAGES[0]!;

function Section({ spaceId, tab }: { spaceId: string; tab: SpacePageTab }) {
  switch (tab) {
    case "scripts": return <ScriptsPanel spaceId={spaceId} />;
    case "sandbox": return <SandboxPanel spaceId={spaceId} />;
    case "sessions": return <SessionsList spaceId={spaceId} />;
    case "worktrees": return <div className="form"><EnvironmentList spaceId={spaceId} /></div>;
    case "history": return <HistoryTab spaceId={spaceId} />;
    default: return null;
  }
}

/** A page that holds several sections, each under its own heading, scrolled to the one asked for. */
function MergedPage({ spaceId, page, tab }: { spaceId: string; page: SpacePageNav; tab: SpacePageTab }) {
  const target = useRef<HTMLElement>(null);
  useEffect(() => { if (tab !== page.id) target.current?.scrollIntoView?.({ block: "start" }); }, [tab, page.id, spaceId]);
  return (
    <div className="space-merged">
      {page.sections!.map((s) => (
        <section key={s.id} className="space-merged-section" aria-label={s.label} ref={s.id === tab ? target : undefined}>
          <h3 className="space-merged-head">{s.label}</h3>
          <Section spaceId={spaceId} tab={s.id} />
        </section>
      ))}
    </div>
  );
}

/**
 * The space PAGE (Plan 12 W3) — the space-settings sheet promoted to a pane, per the Universe
 * transcription (screenshot 4): a head naming the section and the space, tabs down a left rail. This is the app's first full page pane; W4/W5/W6 (Library, Notifications, Settings)
 * copy its pattern: `.page` root, `.page-head` header, `.page-rail` (~180px) of radio tabs,
 * `.page-content` column capped at ~720px.
 *
 * `item.refId` is the SPACE id (the diff pane's precedent of a non-session refId). Everything is
 * read live off the store by that id — a renamed or recolored space moves the page with it, and
 * every tab's panel receives THIS spaceId, never "the active space", so a pane surviving a space
 * switch can never show another space's data.
 *
 * The tab lives in the store PER SPACE (`spacePageTab`), not in component state: openers land on a
 * section (`openSpacePage(id, "connections")`) whether or not the page is already open, and two
 * spaces' pages never share a selection.
 */
export function SpacePage({ item }: PaneProps) {
  const spaceId = item.refId;
  const railStrip = useRef<HTMLFieldSetElement>(null);
  useDissolve(railStrip, "x");
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  const tab = useApp((s) => s.spacePageTab[spaceId] ?? "general");
  const openSkillPage = useApp((s) => s.openSkillPage);
  const run = useApp((s) => s.run);
  const tint = useSpaceTint(space?.color);
  const picture = useSpacePicture(space?.icon ?? "");

  if (!space) return <div className="pane-placeholder muted">This space no longer exists.</div>;
  const page = pageOfTab(tab);

  return (
    // `.page` establishes the pattern; the modifier is `space-page-pane`.
    <div className="page space-page-pane">
      <div className="page-body">
        {/* The sheet's native-radio tab idiom, stood upright: arrow keys move, one tab stop. Over the
            panes it takes the sidebar's column (page-nav.tsx). */}
        <PageRail label="Overview" back>
        <fieldset className="page-rail" ref={railStrip}>
          <legend className="visually-hidden">Space page section</legend>
          {PAGES.map((p) => <RailTab key={p.id} spaceId={spaceId} itemId={item.id} page={p} on={page.id === p.id} />)}
          <span className="page-rail-head">Work</span>
          {WORK_PAGES.map((p) => <RailTab key={p.id} spaceId={spaceId} itemId={item.id} page={p} on={page.id === p.id} />)}
        </fieldset>
        </PageRail>
        <PageScroll wide={page.id === "tasks" || page.id === "sessions"}>
          {/* A space's page is about one thing, the space, so its head is the space — its icon in its
              colour and its name — and the section it shows is the line under it (design.md). */}
          {page.id !== "general" && (
            <header className="page-head space-page-head">
              {picture
                ? <span className="space-page-icon" data-picture="" aria-hidden="true"><SpacePicture src={picture} /></span>
                : <span className="space-page-icon" style={tint ? { color: tint, "--space-tint": tint } as CSSProperties : undefined} aria-hidden="true"><SpaceIcon icon={space.icon} size={20} /></span>}
              <div className="page-title">
                <h1>{space.name}</h1>
                <h2 className="space-page-section">{page.label}</h2>
              </div>
            </header>
          )}
          {page.id === "general" && <GeneralTab spaceId={spaceId} />}
          {page.id === "team" && <TeamTab spaceId={spaceId} />}
          {tab === "memory" && <MemoryTab spaceId={spaceId} />}
          {/* The same skill rows, opening the same viewer. It lives on the Library page, so this
              list names the skill and goes there rather than growing a second copy of it — a skill
              reached from two lists has to open ONE way (design.md). */}
          {tab === "skills" && <SkillsPanel spaceId={spaceId} onOpen={(id) => run(() => openSkillPage(id))} />}
          {tab === "connections" && <>
            <SpaceConnections spaceId={spaceId} />
            {/* The per-space browser origin and computer-use allowlists: the other lists of what
                agents in this space may reach outside it. */}
            <div className="form settings-panel"><BrowserOrigins spaceId={spaceId} /></div>
            <div className="form settings-panel"><ComputerApps spaceId={spaceId} /></div>
          </>}
          {page.sections && <MergedPage spaceId={spaceId} page={page} tab={tab} />}
          {tab === "tasks" && <TasksTab spaceId={spaceId} />}
        </PageScroll>
      </div>
    </div>
  );
}

/** One page in the rail: the sheet's native-radio tab idiom, stood upright. */
function RailTab({ spaceId, itemId, page, on }: { spaceId: string; itemId: string; page: SpacePageNav; on: boolean }) {
  const setSpacePageTab = useApp((s) => s.setSpacePageTab);
  // A tab IS a change of what this pane shows, so it is a stop on the pane's back/forward trail.
  const navigateInPane = useApp((s) => s.navigateInPane);
  return (
    <label className="settings-tab page-rail-tab" data-selected={on || undefined}>
      <input type="radio" name={`space-page-tab-${spaceId}`} value={page.id} checked={on} onChange={() => { setSpacePageTab(spaceId, page.id); navigateInPane(itemId, page.id); }} />
      <Icon name={page.icon} size={16} className="page-rail-glyph" />
      {page.label}
    </label>
  );
}
