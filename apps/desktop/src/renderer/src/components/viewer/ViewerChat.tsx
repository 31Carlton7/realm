import { basenameOf, isOpenablePath, isPlayablePath, mimeForPath, sessionModeOf, type SessionStatus } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Composer } from "../../panes/session/Composer";
import { draftRun, draftSession as draftAsSession } from "../../panes/session/draft-run";
import { Transcript } from "../../panes/session/Transcript";
import { useMediaFiles } from "../../panes/session/media/use-media";
import { FALLBACK_AGENT, useApp, type PickedAttachment } from "../../state/store";
import { VIEWER_SLOT, bandOf, exchangeResults, exchangeStart, ownerOf, type ViewerFile, type ViewerState } from "../../state/viewer";
import { formatDuration } from "../../panes/session/tool-group";
import { ListRow } from "../ListRow";
import { PopoverSurface } from "../Popover";
import { Spinner } from "../Spinner";
import { composeMarks, markedName } from "./markup";
import { ViewerShowContext } from "./open";

const NO_ATTACHMENTS: PickedAttachment[] = [];
const NOOP = () => {};

/**
 * The prompter docked under the viewer, and the exchange it has had — a quick chat about the file on
 * show, in the session the viewer was opened from, or with none, the session the file came from.
 *
 * In that session and not in a side thread, because that is where the file's context is: it is the
 * session on screen behind the viewer, so closing the viewer shows the question and its answer, and
 * "make the sky warmer" is a request about the work in hand. So the question and its answer are
 * ordinary turns of that session, kept in its transcript where the file's history already is, and
 * the viewer draws only its own part of them — from the first message it sent — above its prompter.
 * The file goes with every message, as an attachment through the prompter's own wire, until it is
 * taken off.
 *
 * When the agent answers with a new version of the file — a picture it wrote, or one its answer
 * names — the viewer puts it on the stage beside the original, which ← brings back.
 */
export function ViewerChat({ viewer, file, size, onSettled }: {
  viewer: ViewerState;
  file: ViewerFile;
  /** The file's size on disk, for its chip; null while unknown or for a file that is gone. */
  size: number | null;
  /** A turn of this viewer's exchange has finished — the file on show may have been rewritten. */
  onSettled: () => void;
}) {
  const sessions = useApp((s) => s.sessions);
  const sessionSpace = useApp((s) => s.sessionSpace);
  const ownerId = ownerOf(viewer, file, (id) => sessions[id] !== undefined || id in sessionSpace);
  const owner = ownerId ? sessions[ownerId] : undefined;
  const status: SessionStatus = useApp((s) => (ownerId ? s.sessionStatus[ownerId] ?? s.sessions[ownerId]?.status ?? "idle" : "idle"));
  const entry = useApp((s) => (ownerId ? s.transcripts[ownerId] : undefined));
  const spaceName = useApp((s) => {
    const home = file.from?.spaceId ?? viewer.spaceId ?? s.activeSpaceId;
    return s.spaces.find((sp) => sp.id === home)?.name ?? "this space";
  });
  const draft = useApp((s) => s.drafts[VIEWER_SLOT] ?? "");
  const extras = useApp((s) => s.pendingAttachments[VIEWER_SLOT] ?? NO_ATTACHMENTS);
  const lastAgentKind = useApp((s) => s.lastAgentKind);
  const modelFavorites = useApp((s) => s.modelFavorites);
  const modelInfo = useApp((s) => s.modelInfo);
  const agentProbe = useApp((s) => s.agentProbe);
  const fastSupport = useApp((s) => s.fastSupport);
  const effortSupport = useApp((s) => s.effortSupport);
  const submitKey = useApp((s) => s.submitKey);
  const setDraft = useApp((s) => s.setDraft);
  const sendFromViewer = useApp((s) => s.sendFromViewer);
  const interruptSession = useApp((s) => s.interruptSession);
  const setSessionOptions = useApp((s) => s.setSessionOptions);
  const setSessionAgent = useApp((s) => s.setSessionAgent);
  const pickViewerAgent = useApp((s) => s.pickViewerAgent);
  const setViewerOptions = useApp((s) => s.setViewerOptions);
  const attachFromPicker = useApp((s) => s.attachFromPicker);
  const attachFiles = useApp((s) => s.attachFiles);
  const removeAttachment = useApp((s) => s.removeAttachment);
  const detachViewerFile = useApp((s) => s.detachViewerFile);
  const addViewerFiles = useApp((s) => s.addViewerFiles);
  const showViewerFile = useApp((s) => s.showViewerFile);
  const respondPermission = useApp((s) => s.respondPermission);
  const toggleModelFavorite = useApp((s) => s.toggleModelFavorite);
  const closeViewer = useApp((s) => s.closeViewer);
  const revealSession = useApp((s) => s.revealSession);
  const setViewerMarks = useApp((s) => s.setViewerMarks);
  const toast = useApp((s) => s.toast);
  const run = useApp((s) => s.run);
  const [sends, setSends] = useState(0);

  /* Marks on the file go as a copy of it with the marks drawn in, attached beside the file itself —
     made at the send, from what is on the stage then. A copy that cannot be made stops the send and
     gives the words back: a question about "the part I circled" without the circle is not the
     question that was asked. */
  const marks = viewer.marking?.path === file.path && viewer.marking.marks.length > 0 ? viewer.marking : null;
  const ask = (text: string) => run(async () => {
    if (marks) {
      const copy = await composeMarks(file.path, marks.natural, marks.marks);
      if (!copy) {
        setDraft(VIEWER_SLOT, text);
        toast({ tone: "warning", text: `Your marks could not be drawn onto a copy of ${file.name ?? basenameOf(file.path)}, so the question was not sent.` });
        return;
      }
      await attachFiles(VIEWER_SLOT, [copy]);
      setViewerMarks(null);
    }
    await sendFromViewer(text);
  });

  /* No session yet: the prompter still has to say which agent and model the first send will start,
     and the picker is how that is chosen — so it is handed a session the size of that choice. */
  const pickKind = viewer.pick?.agentKind ?? lastAgentKind ?? FALLBACK_AGENT;
  const pickModel = viewer.pick?.model ?? null;
  const draftSession = useMemo(() => draftAsSession({ ...(viewer.pick ?? draftRun(pickKind)), agentKind: pickKind, model: pickModel },
    { id: VIEWER_SLOT, spaceId: viewer.spaceId ?? "", projectId: null, cwd: "" }), [viewer.spaceId, viewer.pick, pickKind, pickModel]);
  const session = owner ?? draftSession;

  // This viewer's own part of the session: from its first question on, and only in that session.
  const thread = viewer.thread && viewer.thread.sessionId === ownerId ? viewer.thread : null;
  const start = thread && entry ? exchangeStart(entry.t.blocks, thread.from, thread.at) : -1;
  const exchange = useMemo(() => (entry && start >= 0
    // The session's written account is of the whole session, not of this exchange, so it stays out.
    ? { ...entry.t, blocks: entry.t.blocks.slice(start), base: (entry.t.base ?? 0) + start, summary: null, promptHint: null }
    : null), [entry, start]);

  /* What the exchange produced, confirmed on disk: media through main's media gate, which the stage
     can draw, and a written document by its stat. Each lands on the stage once, the first time it is
     seen — moving back to the original afterwards is the person's choice and is not undone. */
  const candidates = useMemo(() => (exchange ? exchangeResults(exchange.blocks, session.cwd || null) : []), [exchange, session.cwd]);
  const media = useMediaFiles(useMemo(() => candidates.filter(isPlayablePath), [candidates]));
  const written = useWrittenFiles(useMemo(() => candidates.filter((p) => !isPlayablePath(p) && p.startsWith("/") && isOpenablePath(p)), [candidates]));
  const handled = useRef(new Set<string>());
  useEffect(() => {
    const fresh = [...media.map((m) => m.path), ...written].filter((p) => !handled.current.has(p));
    if (fresh.length === 0) return;
    for (const p of fresh) handled.current.add(p);
    addViewerFiles(fresh, true);
  }, [media, written, addViewerFiles]);

  // A turn of the exchange ending is when an in-place rewrite of the file on show has landed.
  const busy = status === "running" || status === "waiting_permission";
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy && thread) onSettled();
    wasBusy.current = busy;
  }, [busy, thread, onSettled]);

  /* The file goes with the message, as the prompter's first chip, unless it was taken off — or is not
     there to send. The chip's × takes it off this message; the next file viewed brings it back. */
  const attachments = useMemo((): PickedAttachment[] => {
    if (viewer.detached === file.path || size === null) return extras;
    const viewed = { path: file.path, mime: file.mime ?? mimeForPath(file.path), name: file.name ?? basenameOf(file.path), size };
    return [viewed, ...extras.filter((a) => a.path !== viewed.path)];
  }, [viewer.detached, file.path, file.mime, file.name, size, extras]);

  const name = file.name ?? basenameOf(file.path);
  const openOwner = () => {
    if (!ownerId) return;
    closeViewer();
    run(() => revealSession(ownerId, sessionSpace[ownerId] ?? null));
  };

  return (
    <ViewerShowContext.Provider value={showViewerFile}>
      <section className="media-viewer-chat" aria-label={`Ask about ${name}`}>
        {exchange ? (
          <>
            <ExchangeBand blocks={exchange.blocks} busy={busy} onOpen={openOwner} />
            {/* A request waiting on the person, or a failure, is the transcript's to draw: the card has
                no answer to give for either. */}
            {(status === "waiting_permission" || exchange.blocks.some((x) => x.kind === "error")) && (
              <div className="media-viewer-thread">
                <Transcript transcript={exchange} sessionStatus={status} visible focused={false} cwd={session.cwd || null}
                  mode={sessionModeOf(session.permissionMode)} sends={sends}
                  onDecide={(requestId, d, answers) => { if (ownerId) run(() => respondPermission(ownerId, requestId, d, answers)); }} />
              </div>
            )}
          </>
        ) : thread && (
          // Sent while the session was working on something else: the question waits its turn, and
          // until it goes out there is nothing of this exchange's to draw.
          <p className="media-viewer-waiting">{owner ? `Your question goes to ${owner.title} when the turn it is on ends.` : "Your question goes out when the current turn ends."}</p>
        )}
        <Composer compact unsaved={!owner} session={session} status={status} gitInfo={null} hero={false} spaceName=""
          placeholder={`Ask about ${name}, or ask for a change`}
          onOpenDiff={NOOP} draft={draft} onDraftChange={(t) => setDraft(VIEWER_SLOT, t)}
          attachments={attachments}
          onAttachPick={() => run(() => attachFromPicker(VIEWER_SLOT))}
          onAttachFiles={(files) => run(() => attachFiles(VIEWER_SLOT, files))}
          onRemoveAttachment={(path) => (path === file.path ? detachViewerFile(path) : removeAttachment(VIEWER_SLOT, path))}
          onSend={(text) => { setSends((n) => n + 1); ask(text); }}
          onStop={() => { if (ownerId) run(() => interruptSession(ownerId)); }}
          onOptions={(o) => { if (owner) run(() => setSessionOptions(owner.id, o)); else setViewerOptions(o); }}
          onPickModel={(pick, modelId) => {
            if (!owner) { pickViewerAgent(pick, modelId); return; }
            run(async () => {
              // setAgent clears `model`, so the model lands after it — the pane's own order.
              if (pick !== owner.agentKind) await setSessionAgent(owner.id, pick);
              if (modelId !== null) await setSessionOptions(owner.id, { model: modelId });
            });
          }}
          onMode={NOOP} planReturn={null}
          canSwitchAgent={!owner || (entry?.t.blocks.length ?? 0) === 0}
          agentProbe={agentProbe} modelFavorites={modelFavorites} modelInfo={modelInfo}
          onToggleModelFavorite={(key) => run(() => toggleModelFavorite(key))}
          sessionInit={entry?.t.init ?? null} fastSupport={fastSupport} effortSupport={effortSupport} submitKey={submitKey} />
        {/* Where the question goes, which is what decides what the next send means: a control, not a
            caption. It names the session and changes it in place. */}
        <div className="media-viewer-foot">
          <TargetPicker viewer={viewer} file={file} ownerId={ownerId} spaceName={spaceName} />
          {/* The one outcome the prompter cannot show as a chip: marks are not a file until the send. */}
          {marks && <span className="media-viewer-marks-note">· with your marks, as {markedName(file.path)}</span>}
        </div>
      </section>
    </ViewerShowContext.Provider>
  );
}

/** The paths among `paths` that are files on disk, asked of main once each. A write that failed, or
 *  a path the agent named for a file it never made, is simply not among them. */
function useWrittenFiles(paths: readonly string[]): string[] {
  const [found, setFound] = useState<string[]>([]);
  const asked = useRef(new Set<string>());
  // Held across re-runs rather than per effect: a path is asked once, so its answer must land even
  // when the list has grown again before it came back.
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const key = paths.join("\n");
  useEffect(() => {
    const fresh = paths.filter((p) => !asked.current.has(p));
    if (fresh.length === 0) return;
    for (const p of fresh) asked.current.add(p);
    void Promise.all(fresh.map((p) => (window.realm?.files?.stat?.(p) ?? Promise.resolve(null)).catch(() => null)))
      .then((stats) => {
        const real = fresh.filter((_, i) => stats[i] != null);
        if (mounted.current && real.length > 0) setFound((cur) => [...cur, ...real]);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` IS the path list, stably
  }, [key]);
  return found;
}

/** The turn card above the prompter: the question, one line of how the turn is going, the answer. */
function ExchangeBand({ blocks, busy, onOpen }: { blocks: readonly import("../../panes/session/transcript-model").Block[]; busy: boolean; onOpen: () => void }) {
  const band = useMemo(() => bandOf(blocks, busy), [blocks, busy]);
  const initial = useApp((s) => s.userName.trim().charAt(0).toUpperCase() || "Y");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [busy]);
  if (!band) return null;
  const elapsed = formatDuration(Math.max(0, (band.endedAt ?? now) - band.startedAt));
  return (
    <div className="media-viewer-band" data-state={busy ? "working" : "done"}>
      <div className="media-viewer-ask"><span className="media-viewer-you" aria-hidden="true">{initial}</span><span className="media-viewer-ask-text">{band.ask}</span></div>
      <div className="media-viewer-run">
        {busy ? <Spinner size={12} /> : <Icon name="checkCircle" size={16} className="media-viewer-run-ok" />}
        <span>{busy ? "Working" : "Done"}</span>
        <span className="media-viewer-run-meta">· {elapsed}</span>
        {band.step && <span className="media-viewer-run-step">· {band.step}</span>}
        <button type="button" className="media-viewer-run-open" title="Opens the session; the viewer closes" onClick={onOpen}>
          Open session<Icon name="external" size={14} />
        </button>
      </div>
      {!busy && band.answer && <div className="media-viewer-answer">{band.answer}</div>}
    </div>
  );
}

/** "Sending to <session>" in the prompter's foot, and the list that changes it: the session the viewer
 *  was opened from, the one that made the file, or a new session in the file's space. */
function TargetPicker({ viewer, file, ownerId, spaceName }: { viewer: ViewerState; file: ViewerFile; ownerId: string | null; spaceName: string }) {
  const sessions = useApp((s) => s.sessions);
  const sessionSpace = useApp((s) => s.sessionSpace);
  const setViewerTarget = useApp((s) => s.setViewerTarget);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const reachable = (id: string | null | undefined): id is string => !!id && (sessions[id] !== undefined || id in sessionSpace);
  const choices: { id: string; note: string }[] = [];
  const add = (id: string | null | undefined, note: string) => { if (reachable(id) && !choices.some((c) => c.id === id)) choices.push({ id, note }); };
  add(viewer.sessionId, "This session");
  add(file.from?.sessionId, "Made this file");
  add(viewer.started, "Started here");
  const title = (id: string) => sessions[id]?.title ?? (file.from?.sessionId === id ? file.from.sessionTitle : null) ?? "A session";
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && (pop.current?.contains(e.target) || button.current?.contains(e.target))) return;
      setOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc, true);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", esc, true); };
  }, [open]);
  const pick = (id: string | null) => { setViewerTarget(id); setOpen(false); };
  return (
    <>
      <button ref={button} type="button" className="media-viewer-target" aria-haspopup="menu" aria-expanded={open} data-hover={open || undefined}
        onClick={() => setOpen((o) => !o)} title="Where your question goes">
        <Icon name="chat" size={14} />
        Sending to <b>{ownerId ? title(ownerId) : `New session in ${spaceName}`}</b>
        <Icon name="chevronDown" size={12} />
      </button>
      {open && (
        <PopoverSurface ref={pop} className="media-viewer-pick" role="menu" aria-label="Send to" style={{ transformOrigin: "bottom left" }}>
          <div className="list-head media-viewer-pick-head">Send to</div>
          {choices.map((c) => (
            <ListRow as="button" key={c.id} type="button" role="menuitemradio" aria-checked={ownerId === c.id} className="media-viewer-pick-row" data-on={ownerId === c.id || undefined} onClick={() => pick(c.id)}>
              <Icon name="chat" size={16} /><span className="media-viewer-pick-t">{title(c.id)}</span>
              <span className="media-viewer-pick-end">{c.note}</span>
              {ownerId === c.id ? <Icon name="tick2" size={16} className="media-viewer-pick-tick" /> : <span className="media-viewer-pick-gap" />}
            </ListRow>
          ))}
          {choices.length > 0 && <div className="media-viewer-pick-sep" />}
          <ListRow as="button" type="button" role="menuitemradio" aria-checked={ownerId === null} className="media-viewer-pick-row" data-on={ownerId === null || undefined} onClick={() => pick("new")}>
            <Icon name="add" size={16} /><span className="media-viewer-pick-t">New session in {spaceName}</span>
          </ListRow>
        </PopoverSurface>
      )}
    </>
  );
}
