import { AGENT_MEMORY_CHANNEL, AGENT_META, SELECTABLE_AGENT_KINDS, memorySupportNote, type AgentKind, type MemoryChannel, type MemorySource } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useApp } from "../../state/store";
import { MemoryDoc } from "./MemoryDoc";
import { InheritedMemoryRepoRow, MemoryRepoRow } from "./MemoryRepoRow";
import { FileManagerMark } from "../FileManagerMark";
import { MemoriesList } from "./MemoriesList";

/** The agents a space's memory reaches by each route, and the ones it cannot reach: the channel table
 *  decides, never a list kept here. */
const readersOn = (...channels: MemoryChannel[]): readonly AgentKind[] => SELECTABLE_AGENT_KINDS.filter((k) => channels.includes(AGENT_MEMORY_CHANNEL[k]));
const INSTRUCTION_READERS = readersOn("systemPrompt", "developerInstructions");
const FIRST_PROMPT_READERS = readersOn("firstPrompt");
const MEMORY_NON_READERS = readersOn("none");
/** "Claude and Codex". */
const names = (ks: readonly AgentKind[]): string => {
  const ls = ks.map((k) => AGENT_META[k].label);
  return ls.length <= 1 ? (ls[0] ?? "") : `${ls.slice(0, -1).join(", ")} and ${ls.at(-1)}`;
};

/**
 * The space page's Memory tab, on the Profile ▸ Memory page's design: the space's standing
 * instructions behind their row (open at once when they hold something), the memories its own repo
 * keeps (each opening in the Library's Memory section), how both reach an agent, and the repo itself.
 * When Realm grows an agent-written half of the space's memory, it renders as a second document under
 * the user's, never interleaved into it.
 */
export function MemoryPanel({ spaceId }: { spaceId: string }) {
  const memory = useApp((s) => s.spaceMemory[spaceId]);
  const profileId = useApp((s) => s.spaces.find((x) => x.id === spaceId)?.profileId ?? null);
  const repo = useApp((s) => s.spaceMemoryRepos[spaceId]?.find((r) => r.scope === "space"));
  const refreshMemory = useApp((s) => s.refreshMemory);
  const refreshSpaceMemoryRepos = useApp((s) => s.refreshSpaceMemoryRepos);
  const run = useApp((s) => s.run);
  const [notesOpen, setNotesOpen] = useState<boolean | null>(null);
  const editor = useRef<HTMLTextAreaElement | null>(null);
  const [focusNotes, setFocusNotes] = useState(false);
  useEffect(() => { run(() => refreshMemory(spaceId)); run(() => refreshSpaceMemoryRepos(spaceId)); }, [spaceId, refreshMemory, refreshSpaceMemoryRepos, run]);
  useEffect(() => { if (focusNotes) { editor.current?.focus(); setFocusNotes(false); } }, [focusNotes, editor]);
  if (!memory) return <div className="form settings-panel"><p className="env-empty">Loading…</p></div>;
  const empty = memory.doc.trim() === "";
  const open = notesOpen ?? !empty;
  const toggle = () => {
    // An empty document's row is the way to start one: it opens the editor with the caret in it.
    if (empty && !open) { setNotesOpen(true); setFocusNotes(true); return; }
    setNotesOpen(!open);
  };
  return (
    <div className="form settings-panel memory-page sp-memory space-memory">
      <div className="sp-lede">Every session in this space reads this before it starts. What you write here is yours: no model touches it.</div>

      <div className="sp-card group space-memory-card">
        <button type="button" className="sp-row sp-set" aria-expanded={open} aria-label={empty && !open ? "Write a standing instruction" : undefined} onClick={toggle}>
          <span className="sp-tile32"><Icon name="note02" size={16} /></span>
          <div className="txt"><div className="lbl">Standing instructions</div><div className="cap">Conventions, links and warnings for every session here</div></div>
          <span className="val">{empty ? "Empty" : `${memory.doc.length.toLocaleString("en-US")} characters`}</span>
          <Icon name="chevronRight" size={16} className="go" />
        </button>
      </div>
      {open && <div className="settings-row scope-doc-row space-memory-doc"><SpaceMemoryDoc spaceId={spaceId} editorRef={editor} /></div>}

      {profileId && repo?.exists && repo.valid && <MemoriesList profileId={profileId} sourceId={`realm-repo-space-${spaceId}`} />}

      <MemoryReach spaceId={spaceId} />
      {/* The space's own repo, beside the profile's it inherits: a team's, which everyone working in
          this space reads and saves to. Its sessions get both; a save goes here unless told. */}
      <div className="sp-sec"><h3 className="t">This space's memory repo</h3></div>
      <MemoryRepoRow owner={{ scope: "space", id: spaceId }} />
      <MemoryLibraryRow />
    </div>
  );
}

/** The way to every memory file — Realm's and each agent's own — from a page that edits one of them. */
export function MemoryLibraryRow() {
  const openMemoryLibrary = useApp((s) => s.openMemoryLibrary);
  const run = useApp((s) => s.run);
  return (
    <div className="settings-group">
      <div className="settings-row">
        <div className="settings-row-main">
          <span className="settings-row-name">Every memory file</span>
          <span className="settings-row-desc">Realm's, and the ones Claude, Codex, Cursor and Gemini keep for themselves, in one list.</span>
        </div>
        <button type="button" className="btn" onClick={() => run(() => openMemoryLibrary())}>Open in Library</button>
      </div>
    </div>
  );
}

/**
 * This space's document, wired to the store. Keyed by the space, so a draft never follows the page
 * from one space to the next.
 */
export function SpaceMemoryDoc({ spaceId, editorRef }: { spaceId: string; editorRef?: RefObject<HTMLTextAreaElement | null> }) {
  const memory = useApp((s) => s.spaceMemory[spaceId]);
  const saveMemoryDoc = useApp((s) => s.saveMemoryDoc);
  if (!memory) return <p className="env-empty">Loading…</p>;
  return (
    <MemoryDoc key={spaceId} label="Space memory document" doc={memory.doc} editorRef={editorRef}
      onSave={(text) => saveMemoryDoc(spaceId, text)}
      placeholder="Conventions, links, standing instructions — anything you would otherwise retype at the start of every session." />
  );
}

/**
 * How the document reaches an agent, as rows: who reads it, the opt-in AGENTS.md mirror, where the
 * file lives, and — folded — what one session actually loads. It was a disclosure called "Where this
 * goes" holding a paragraph, a switch sentence and a diagnostic; each is a row now, a label and its
 * control, and only the diagnostic stays folded, because it is the one occasional question.
 *
 * The AGENTS.md switch appears ONLY where the server would accept it (`agentsFile.writable`): a space
 * whose primary checkout is a linked directory Realm did not create shows the refusal reason instead
 * of a switch that can only error.
 */
export function MemoryReach({ spaceId }: { spaceId: string }) {
  const memory = useApp((s) => s.spaceMemory[spaceId]);
  const setAgentsFile = useApp((s) => s.setAgentsFile);
  const profileName = useApp((s) => s.profiles.find((p) => p.id === s.spaces.find((x) => x.id === spaceId)?.profileId)?.name ?? "The profile");
  const repoHere = useApp((s) => (s.spaceMemoryRepos[spaceId] ?? []).some((r) => r.scope === "space" || r.inheritedHere === true));
  const run = useApp((s) => s.run);
  if (!memory) return null;
  const af = memory.agentsFile;
  const reveal = window.realm?.files?.reveal;
  return (
    <>
      <div className="sp-sec"><h3 className="t">How agents get it</h3></div>
      <div className="settings-group memory-reach">
        {/* Every agent a user can pick reads it now, so the row says how in words: a mark for each of
            thirteen agents would only say "all of them" at length. */}
        <div className="settings-row">
          <div className="settings-row-main">
            <span className="settings-row-name">Read by</span>
            <span className="settings-row-desc">
              Every new session, never written into an agent's own config. {names(INSTRUCTION_READERS)} take it as instructions
              {FIRST_PROMPT_READERS.length > 0 ? "; the other agents find it at the top of their first message, which the transcript leaves out." : "."}
              {MEMORY_NON_READERS.length > 0 ? ` ${names(MEMORY_NON_READERS)} take no per-session context.` : ""}
              {repoHere ? " Agents reach the rest of the memory repo through Realm's memory tools." : ""}
            </span>
          </div>
        </div>
        <InheritedMemoryRepoRow spaceId={spaceId} profileName={profileName} />
        {af.writable || af.enabled ? (
          <label className="settings-row">
            <div className="settings-row-main">
              <span className="settings-row-name">Also write AGENTS.md</span>
              <span className="settings-row-desc">
                Agents started from a terminal in this folder read it too. Turning it off removes the
                file{af.exists && !af.managedByRealm ? " — except this one, which Realm did not write" : ""}.
              </span>
            </div>
            <input type="checkbox" role="switch" className="switch" aria-label="Write AGENTS.md into the space folder"
              title={af.path} checked={af.enabled} onChange={(e) => run(() => setAgentsFile(spaceId, e.target.checked))} />
          </label>
        ) : (
          // The server would refuse (not a Realm-created folder, or a foreign AGENTS.md sits there):
          // the reason is shown INSTEAD of a switch, never a switch that can only error.
          <div className="settings-row">
            <div className="settings-row-main">
              <span className="settings-row-name">AGENTS.md</span>
              <span className="settings-row-desc">No AGENTS.md here: {af.reason}.</span>
            </div>
          </div>
        )}
        <div className="settings-row memory-path-row">
          <div className="settings-row-main">
            <span className="settings-row-name">Stored at</span>
            <code className="env-path settings-row-desc">{memory.path}</code>
          </div>
          {/* Only where the bridge can do it: a button that reveals nothing is a promise broken. */}
          {reveal && <button type="button" className="btn-quiet" onClick={() => { void reveal(memory.path); }}><FileManagerMark size={14} fallback={null} />Show in Finder</button>}
        </div>
        <details className="settings-row settings-disclosure">
          <summary>
            <div className="settings-row-main">
              <span className="settings-row-name">What a session loads</span>
              <span className="settings-row-desc">The files each agent reads, session by session.</span>
            </div>
            <Icon name="chevronRight" size={14} className="settings-disclosure-caret" />
          </summary>
          <div className="settings-disclosure-body"><SourcesView spaceId={spaceId} /></div>
        </details>
      </div>
    </>
  );
}

const ORIGIN_LABEL = { user: "user file", project: "project file", import: "imported", reported: "reported by the agent" } as const;
const VIA_LABEL = { cli: "loaded by the CLI", realm: "re-injected by Realm", none: "not loaded" } as const;
const BASIS_LABEL = { modeled: "modeled by Realm", reported: "reported by the agent", none: "no report yet" } as const;

/**
 * "What each agent actually loads", per session, on the authority `memory.sources` names: Claude
 * modeled from the paths the CLI reads, Codex from its own reported `instructionSources`, Cursor an
 * honest nothing. With no session to ask about, the per-agent honesty lines stand in.
 */
function SourcesView({ spaceId }: { spaceId: string }) {
  const sessions = useApp((s) => s.sessions);
  const sources = useApp((s) => s.sessionMemorySources);
  const refreshMemorySources = useApp((s) => s.refreshMemorySources);
  const run = useApp((s) => s.run);
  const here = Object.values(sessions).filter((s) => s.spaceId === spaceId);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const sessionId = pickedId ?? here[0]?.id ?? null;
  useEffect(() => { if (sessionId) run(() => refreshMemorySources(sessionId)); }, [sessionId, refreshMemorySources, run]);

  if (here.length === 0) {
    return (
      <div className="field">
        <span className="memory-sub">What each agent loads</span>
        <ul className="settings-list">
          {SELECTABLE_AGENT_KINDS.map((kind) => (
            <li key={kind} className="settings-agent-row">
              <Icon name={AGENT_META[kind].icon} size={14} colored />
              <span className="settings-agent-note">{memorySupportNote(kind)}</span>
            </li>
          ))}
        </ul>
        <p className="settings-hint">Start a session to see the exact files its agent loads.</p>
      </div>
    );
  }

  const m = sessionId ? sources[sessionId] : undefined;
  return (
    <div className="field">
      <span className="memory-sub">What this session's agent loads</span>
      <select aria-label="Session" value={sessionId ?? ""} onChange={(e) => setPickedId(e.target.value)}>
        {here.map((s) => <option key={s.id} value={s.id}>{s.title} · {AGENT_META[s.agentKind].label}</option>)}
      </select>
      {m && (
        <>
          <p className="settings-agent-note">
            {m.note} <span className="chip-base settings-chip">{BASIS_LABEL[m.basis]}</span>
          </p>
          {m.channel !== "none" && (
            <p className="settings-hint">{m.realmMemoryInjected ? "This space's Realm memory travels into this session." : "This space's Realm memory is empty, so nothing extra travels into this session."}</p>
          )}
          {m.sources.length > 0 && (
            <ul className="settings-list">
              {m.sources.map((f: MemorySource) => (
                <li key={f.path} className="settings-source-row" data-missing={!f.exists || undefined}>
                  <code className="env-path">{f.path}</code>
                  <span className="settings-hint">{ORIGIN_LABEL[f.origin]} · {f.exists ? VIA_LABEL[f.via] : "missing"}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
