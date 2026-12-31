import { AGENT_META, HOLD_KEY_LABEL, findLeafOfItem, sessionModeOf, type Space } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Composer } from "../panes/session/Composer";
import { emptyTranscript } from "../panes/session/transcript-model";
import { Transcript } from "../panes/session/Transcript";
import { useApp, useAppStore, useBrowserRects, type AppState } from "../state/store";
import { useOpenTranscript } from "../state/use-transcript-hold";
import { Menu } from "./Menu";
import { orderSpaces } from "./sidebar/model";
import { SpaceIcon } from "./SpaceIcon";
import { useFileDrop } from "./use-file-drop";
import { complementOf } from "../state/no-overlay";
import { MediaSessionContext } from "./viewer/open";
import type { MeetingAssistant } from "../meeting/assistant";
import {
  ASSISTANT_PLACEHOLDER, AssistantBody, AssistantStrip, AutoAnswersSwitch, ListeningMark, isListening, useAssistantState, type AssistantTarget,
} from "../meeting/MeetingAssistantView";
import { PANEL_ROOMY, isPanel, putPanelAway, usePanelFit } from "./quick-chat-panel-frame";
import { answerPill } from "./quick-chat-answer";
import { Spinner } from "./Spinner";
import { focusAtEnd } from "../panes/session/ComposerInput";

/** The window's size. Fixed rather than resizable: it is a corner of the screen you ask something
 *  in, and a chat you want to size is a chat that wanted a pane. */
const W = 380;
const H = 520;
/** How far the window sits from the window's edges when it has not been dragged. */
const MARGIN = 16;

/**
 * The quick chat — a session in a window instead of a pane.
 *
 * The thing it is FOR is the question you do not want to rearrange your workspace to ask. Opening a
 * session normally splits a pane, which is right when the answer is the work and wrong when the
 * answer is one paragraph you wanted while looking at something else. So this takes no layout at
 * all: it floats over whatever is already on screen, it drags to wherever it is in the way least,
 * and closing it takes the conversation with it.
 *
 * It is an ORDINARY session underneath — the same row in the space, the same transcript, the same
 * agent, the same skills. What the window drops is chrome, never capability: no browser, no
 * documents, no terminal, no summary, no permission or mode chips, because every one of those is a
 * fact about a workspace and this is a question in a corner. The model picker stays, and files still
 * drop onto the card, because those change what the next send IS.
 */
export function QuickChat({ assistant = null, onNewChat }: {
  /** The meeting assistant, which only the quick chat panel carries (QuickChatPanelApp.tsx). */
  assistant?: MeetingAssistant | null;
  /** The panel's new chat: this one closed (deleted unless saved) and an empty one opened. */
  onNewChat?: () => void;
} = {}) {
  const chat = useApp((s) => s.quickChat);
  /* Whichever space is active, and across relaunches. It belongs to the app, not to a space's list
     of work — it has no item row to be in one — so a space switch neither hides it nor closes it.
     The session's own row still names a space, because an agent needs a working directory to run
     commands in; that is where its work lands, not where the window lives. */
  if (!chat) return null;
  return <ChatWindow key={chat.sessionId} sessionId={chat.sessionId} assistant={assistant} onNewChat={onNewChat} />;
}

/** Split out so every hook below belongs to one live chat and is discarded with it — a closed chat
 *  must not leave a drag listener or a transcript subscription behind. */
function ChatWindow({ sessionId, assistant, onNewChat }: { sessionId: string; assistant: MeetingAssistant | null; onNewChat?: () => void }) {
  const session = useApp((s) => s.sessions[sessionId]);
  const status = useApp((s) => s.sessionStatus[sessionId] ?? s.sessions[sessionId]?.status ?? "idle");
  const entry = useApp((s) => s.transcripts[sessionId]);
  useOpenTranscript(sessionId);
  const draft = useApp((s) => s.drafts[sessionId] ?? "");
  const attachments = useApp((s) => s.pendingAttachments[sessionId] ?? NO_ATTACHMENTS);
  const modelFavorites = useApp((s) => s.modelFavorites);
  const modelInfo = useApp((s) => s.modelInfo);
  const agentProbe = useApp((s) => s.agentProbe);
  const fastSupport = useApp((s) => s.fastSupport);
  const effortSupport = useApp((s) => s.effortSupport);
  const submitKey = useApp((s) => s.submitKey);
  const formatAsYouType = useApp((s) => s.formatAsYouType);
  const pos = useApp((s) => s.quickChatPos);
  const setQuickChatPos = useApp((s) => s.setQuickChatPos);
  const closeQuickChat = useApp((s) => s.closeQuickChat);
  const keepQuickChat = useApp((s) => s.keepQuickChat);
  const openKeptQuickChat = useApp((s) => s.openKeptQuickChat);
  const keptIn = useApp((s) => s.quickChat?.keptIn ?? null);
  const spaces = useApp((s) => s.spaces);
  const store = useAppStore();
  const setDraft = useApp((s) => s.setDraft);
  const sendMessage = useApp((s) => s.sendMessage);
  const interruptSession = useApp((s) => s.interruptSession);
  const setSessionOptions = useApp((s) => s.setSessionOptions);
  const setSessionAgent = useApp((s) => s.setSessionAgent);
  const attachFromPicker = useApp((s) => s.attachFromPicker);
  const attachFiles = useApp((s) => s.attachFiles);
  const removeAttachment = useApp((s) => s.removeAttachment);
  const respondPermission = useApp((s) => s.respondPermission);
  const retryLastTurn = useApp((s) => s.retryLastTurn);
  const toggleModelFavorite = useApp((s) => s.toggleModelFavorite);
  const run = useApp((s) => s.run);

  const transcript = entry?.t ?? EMPTY_TRANSCRIPT;
  const [sends, setSends] = useState(0);
  /* The WINDOW takes a dropped file, not the card inside it — the same reach the session pane gives
     a file dropped anywhere on it, and for a stronger reason here: the card is the bottom fifth of a
     380px window, and everything above it is the transcript you were reading when you picked the
     file up. The prompter does not claim the drag in compact (Composer.tsx), so one drag lights one
     thing wherever it is held. */
  const fileDrop = useFileDrop((files) => run(() => attachFiles(sessionId, files)));
  const drag = useDrag({ pos, onMove: setQuickChatPos });
  const said = transcript.blocks.length > 0;
  const [confirming, setConfirming] = useState(false);
  /* New chat's own confirm, in the toolbar: the card's head has one for its trash. */
  const [renewing, setRenewing] = useState(false);
  /* The assistant is the same window's other view: the chat stays as it was under it, and a run that
     is listening goes on while the chat is shown. Which one is up is the assistant's, so a key
     pressed in another app can turn it to the assistant before this chat has mounted. */
  const assistantState = useAssistantState(assistant);
  const view = assistantState?.shown ? "assistant" : "chat";
  const [target, setTarget] = useState<AssistantTarget>("ask");
  const [assistantDraft, setAssistantDraft] = useState("");
  const showing = assistant && view === "assistant" ? assistant : null;
  const listening = assistantState ? isListening(assistantState) : false;
  /* In the panel the window is the bar alone until there is a conversation, or the assistant, to
     show above it (quick-chat-panel-frame.ts). */
  const grown = said || showing !== null || listening;
  /* In the panel a conversation is first the answer over a toolbar, as ChatGPT's companion shows it,
     and the whole of it, with the prompter and the Save row, is one click up (expand). A question the
     agent is waiting on you for opens it, since a pill cannot hold the card that answers it. */
  const inPanel = isPanel();
  const [expanded, setExpanded] = useState(false);
  const waiting = status === "waiting_permission";
  const cardShown = !inPanel || showing !== null || (said && (expanded || waiting));
  const pill = inPanel && said && !cardShown ? answerPill(transcript.blocks, status === "running" || status === "waiting_permission") : null;
  const frame = useRef<HTMLElement>(null);
  usePanelFit(frame);
  /* Fn T: the prompter takes the keyboard, and what it sends is a question. */
  const typeKeyPresses = assistantState?.typeKeyPresses ?? 0;
  useEffect(() => {
    if (typeKeyPresses === 0) return;
    setTarget("ask");
    document.querySelector<HTMLElement>(".quick-chat .composer-input")?.focus();
  }, [typeKeyPresses]);
  /* A key typed over the answer is the start of the next question: the card opens with it in the
     prompter. */
  const typed = useRef(false);
  useEffect(() => {
    if (!pill) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.length !== 1 || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      setDraft(sessionId, draft + e.key);
      typed.current = true;
      setExpanded(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pill, draft, sessionId, setDraft]);
  useEffect(() => {
    if (!expanded || !typed.current) return;
    typed.current = false;
    const input = document.querySelector<HTMLElement>(".quick-chat .composer-input");
    if (input) focusAtEnd(input);
  }, [expanded]);

  /* Saving is offered once there is an answer to keep, and from then on: a second question does not
     take the row away while it runs. */
  const answered = transcript.blocks.some((b) => b.kind === "assistant" && !b.streaming);
  /* The space it ran in, held from the start: saving it elsewhere changes the session's space and
     leaves its folder where it was, and the row has to be able to say whose folder that is. */
  const [ranIn] = useState(session?.spaceId ?? "");
  /* Ordered once, when the row appears. Read live, a session writing in another space would reorder
     the chips under the pointer. */
  const recent = useMemo(() => (answered ? recentSpaceIds(store.getState(), ranIn) : []), [answered, ranIn, store]);
  const saveSpaces = recent.flatMap((id) => spaces.find((sp) => sp.id === id) ?? []);
  /* Where Save to space files it: the space it ran in until another is picked beside the button. */
  const [saveTo, setSaveTo] = useState<string | null>(null);
  const saveSpace = saveSpaces.find((sp) => sp.id === saveTo) ?? saveSpaces[0];
  const saveAndOpen = useCallback(() => run(async () => {
    if (!keptIn && saveSpace) await keepQuickChat(saveSpace.id);
    await openKeptQuickChat();
  }), [run, keptIn, saveSpace, keepQuickChat, openKeptQuickChat]);

  /* ⌘Return takes the chat to the big surface, with nothing typed. With a draft it is the
     prompter's own send, as in every prompter, and this leaves it alone. */
  const nothingTyped = draft.trim() === "" && attachments.length === 0;
  useEffect(() => {
    if (!answered || !nothingTyped || showing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return;
      e.preventDefault(); e.stopPropagation();
      saveAndOpen();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [answered, nothingTyped, showing, saveAndOpen]);

  /* A saved chat is a session in a list, and a click on its row opens it in a pane. A session is on
     screen once, so the window gives way to the pane. */
  const inPane = useApp((s) => {
    if (!s.quickChat?.keptIn || !s.layout) return false;
    const item = s.items.find((i) => i.kind === "session" && i.refId === sessionId);
    return item !== undefined && findLeafOfItem(s.layout, item.id) !== null;
  });
  useEffect(() => { if (inPane) run(() => closeQuickChat()); }, [inPane, closeQuickChat, run]);

  /* Escape closes an EMPTY chat and nothing else. A chat with a conversation in it is something a
     stray key would cost you, and Escape is not a key anyone presses deliberately to delete. */
  useEffect(() => {
    if (said) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); run(() => closeQuickChat()); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [said, closeQuickChat, run]);

  /* The panel's empty bar goes when the keyboard leaves it, as ChatGPT's does. Anything that would be
     lost or interrupted keeps it: a conversation, the assistant, something typed or attached, an open
     menu, or the file picker, which takes the keyboard while it is up. */
  const picking = useRef(false);
  const empty = !grown && draft.trim() === "" && attachments.length === 0;
  useEffect(() => {
    const panel = window.realm?.quickChatPanel;
    if (!panel || !empty || !isPanel()) return;
    /* A screenshot being framed takes the keyboard too (⌘⇧4, ⌘⇧5, CleanShot), and the bar must still
       be there to be captured, so main is asked whether this blur is a dismissal. */
    let turns = 0;
    const onFocus = () => { turns++; };
    const onBlur = async () => {
      if (picking.current || document.querySelector(PANEL_ROOMY)) return;
      const turn = ++turns;
      if ((await panel.blurDismisses?.()) === false || turn !== turns) return;
      putPanelAway(() => panel.hide());
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => { turns++; window.removeEventListener("blur", onBlur); window.removeEventListener("focus", onFocus); };
  }, [empty]);

  if (!session) return null;
  const kind = session.agentKind;
  /* Cluely's keycaps: what the assistant's chords do, beside the capsule's controls, while it is up. */
  const held = showing ? assistantState?.chordsHeld : null;
  const hints = inPanel && held && (
    <span className="quick-chat-hints" aria-hidden="true">
      {([["Ask", "T"], ["Hide", "R"]] as const).map(([label, key]) => (
        <span key={key} className="quick-chat-hint">{label}<kbd>{held === "fn" ? "fn" : HOLD_KEY_LABEL[held]}</kbd><kbd>{key}</kbd></span>
      ))}
    </span>
  );
  /* The assistant is one control in the panel's one capsule, as ChatGPT's voice button is in its: in
     the bar beside send, or in the toolbar under an answer. A red dot while it listens. */
  const mic = assistant && (
    <button type="button" className="icon-btn quick-chat-mic" aria-label="Meeting assistant" aria-pressed={view === "assistant"}
      title={view === "assistant" ? "Back to the chat" : "Meeting assistant"} data-listening={listening || undefined}
      onMouseDown={(e) => e.preventDefault() /* the prompter keeps its caret */}
      onClick={() => assistant.show(view !== "assistant")}>
      <Icon name="mic" size={16} />
    </button>
  );

  return createPortal(
    <MediaSessionContext.Provider value={sessionId}>
    <section ref={frame} className="quick-chat" style={{ left: drag.x, top: drag.y, width: W, height: H }}
      role="dialog" aria-label="Quick chat" data-grown={grown || undefined} data-roomy={showing ? "" : undefined}
      data-expanded={inPanel && cardShown && grown ? "" : undefined}
      data-dropping={fileDrop.dropping || undefined} {...(showing ? {} : fileDrop.handlers)}>
      <div className="quick-chat-card">
      {/* The bar is the handle. There is no title to speak of — the chat has no name until it has a
          conversation — so what it carries is the agent it will ask and the way out. */}
      <header className="quick-chat-bar" data-dragging={drag.dragging || undefined} onPointerDown={drag.onPointerDown}>
        {/* The agent's mark says who a question goes to. Under the assistant the head names the
            assistant, and at the panel's width its title needs the room. */}
        {!showing && <Icon name={AGENT_META[kind].icon} size={14} colored className="quick-chat-mark" />}
        {/* "Quick chat" until it is saved, and then the name it has in that space. The session's own
            title is "New session" until the agent writes one, and a window whose bar says "New
            session" is a window telling you the one thing you already knew. The name the first
            message gives it reaches this page only when it is saved: an unsaved chat has no row for
            the server to tell anyone about, and its question is under the bar already. */}
        <span className="quick-chat-title">{showing ? "Meeting assistant" : keptIn ? session.title : "Quick chat"}</span>
        {assistant && <ListeningMark assistant={assistant} />}
        {showing && <AutoAnswersSwitch assistant={showing} />}
        {inPanel && !showing && said && (
          <button type="button" className="btn icon sm ghost" aria-label="Show the answer only" title="Show the answer only"
            onClick={() => setExpanded(false)}>
            <Icon name="chevronDown" size={14} />
          </button>
        )}
        {/* The trash, not a ×. Closing DELETES — this window is the only place the conversation was
            ever shown, so a close that promised to keep it would be promising what it does not do
            (design.md: name the consequence, and distinguish removing from a layout from deleting
            the object). It arms first once there is something to lose, and not before: a confirm on
            an empty chat guards nothing. A saved chat is the exception: closing it deletes nothing,
            so it gets the ×. */}
        {showing ? null : keptIn ? (
          <button type="button" className="btn icon sm ghost" aria-label="Close quick chat" title="Close"
            onClick={() => run(() => closeQuickChat())}>
            <Icon name="close" size={14} />
          </button>
        ) : confirming && answered && saveSpace ? (
          <span className="quick-chat-closing" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setConfirming(false); }}>
            <button type="button" className="btn-quiet" autoFocus
              onClick={() => run(async () => { await keepQuickChat(saveSpace.id); await closeQuickChat(); })}>
              Save to {saveSpace.name}
            </button>
            <button type="button" className="btn-quiet quick-chat-confirm" onClick={() => run(() => closeQuickChat())}>
              Delete chat
            </button>
          </span>
        ) : confirming ? (
          <button type="button" className="btn-quiet quick-chat-confirm" autoFocus
            onClick={() => run(() => closeQuickChat())} onBlur={() => setConfirming(false)}>
            Delete this chat?
          </button>
        ) : (
          <button type="button" className="btn icon sm ghost" aria-label="Close quick chat" title={said ? "Delete this chat" : "Close"}
            onClick={() => (said ? setConfirming(true) : run(() => closeQuickChat()))}>
            <Icon name="trash" size={14} />
          </button>
        )}
      </header>
      {/* The window's middle, as its own box — the transcript or the empty state, and the drag glow
          that belongs to exactly that region. It exists for the glow: an overlay hung off the WINDOW
          spans the prompter too, and a drop target drawn around the card says the card takes the
          file, which it does not. The box ends where the prompter begins, so the ring cannot reach
          it by construction rather than by a z-index that has to be got right. */}
      <div className="quick-chat-body">
        {/* An empty chat says what this window IS, and — once — what closing it does. Stated here
            rather than only at the moment of deletion, because "closing removes the chat" is a fact
            worth having before you have typed anything into one, not after. It is also the only thing
            that keeps 400px of empty surface from reading as a pane that failed to load. */}
        {showing ? (
          <AssistantBody assistant={showing} />
        ) : said ? (
          <Transcript transcript={transcript} sessionStatus={status} visible focused
            cwd={session.cwd} mode={sessionModeOf(session.permissionMode)} sends={sends} scrollKey={sessionId}
            onDecide={(requestId, d, answers) => run(() => respondPermission(sessionId, requestId, d, answers))}
            onRetry={() => { setSends((n) => n + 1); run(() => retryLastTurn(sessionId)); }} />
        ) : (
          <p className="quick-chat-empty">
            A chat that floats over your work and takes no pane.
            <span>Drag the bar to move it. Closing it deletes the conversation unless you save it to a space.</span>
          </p>
        )}
        {/* The pane's own glow, over the reading area alone — one layer now, wash and stroke
            together, because a ring inside this box has no card to be hidden behind. It names the
            gesture in the middle: at 380px the glow alone is a lit rectangle, and a rectangle is
            not an instruction. The word is the whole of the label's job — what actually happens is
            said by the attachment tile that lands in the prompter. */}
        {!showing && fileDrop.dropping && (
          <div className="session-drop quick-chat-drop" aria-hidden="true">
            <span className="quick-chat-drop-label"><Icon name="attach" size={14} />Drop files to attach</span>
          </div>
        )}
      </div>
      {showing && <AssistantStrip assistant={showing} target={target} onTarget={setTarget} draft={assistantDraft} />}
      {!showing && answered && saveSpace && (
        <SaveRow spaces={spaces} saveSpaces={saveSpaces} chosen={saveSpace} onChoose={setSaveTo} keptIn={keptIn} ranIn={ranIn}
          onKeep={(spaceId) => run(() => keepQuickChat(spaceId))} onOpen={() => run(() => openKeptQuickChat())} />
      )}
      </div>
      {pill && (
        <button type="button" className="quick-chat-answer" data-state={pill.state} title="Show the whole chat"
          onClick={() => setExpanded(true)}>
          {pill.state === "done" ? <Icon name="checkCircle" size={14} className="quick-chat-answer-mark" />
            : pill.state === "failed" ? <Icon name="errorCircle" size={14} className="quick-chat-answer-mark" />
            : <Spinner size={16} className="quick-chat-answer-mark" />}
          <span className="quick-chat-answer-title">{pill.title}</span>
          {pill.answer && <span className="quick-chat-answer-text">{pill.answer}</span>}
        </button>
      )}
      <div className="quick-chat-foot">
      {pill ? (
        <div className="quick-chat-tools" role="toolbar" aria-label="Quick chat">
          {renewing && answered && saveSpace ? (
            <span className="quick-chat-closing" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setRenewing(false); }}>
              <button type="button" className="btn-quiet" autoFocus
                onClick={() => run(async () => { await keepQuickChat(saveSpace.id); onNewChat?.(); })}>
                Save to {saveSpace.name}
              </button>
              <button type="button" className="btn-quiet quick-chat-confirm" onClick={() => onNewChat?.()}>Delete chat</button>
            </span>
          ) : renewing ? (
            <button type="button" className="btn-quiet quick-chat-confirm" autoFocus
              onClick={() => onNewChat?.()} onBlur={() => setRenewing(false)}>
              Delete this chat?
            </button>
          ) : (
            <button type="button" className="icon-btn" aria-label="New chat"
              title={keptIn ? "New chat" : "New chat (this one is deleted unless you save it)"}
              onClick={() => (keptIn ? onNewChat?.() : setRenewing(true))}>
              <Icon name="edit" size={16} />
            </button>
          )}
          {mic}
          <button type="button" className="icon-btn" aria-label="Show the whole chat" title="Show the whole chat"
            onClick={() => setExpanded(true)}>
            <Icon name="chevronUp" size={16} />
          </button>
        </div>
      ) : (
      <>
      {/* The pane's own prompter, in compact: no plan strip, no branch, no permission or mode chips,
          no under-strip. One card, the model, and send. Under the assistant it sends to the
          assistant, a question or something to keep in mind, with no files and no model. */}
      {showing ? (
        <Composer compact session={session} status="idle" gitInfo={null} hero={false} spaceName="" bare
          onOpenDiff={NOOP} draft={assistantDraft} onDraftChange={setAssistantDraft} placeholder={ASSISTANT_PLACEHOLDER[target]}
          attachments={NO_ATTACHMENTS} onAttachPick={NOOP} onAttachFiles={NOOP} onRemoveAttachment={NOOP}
          onSend={(text) => (target === "ask" ? showing.ask(text) : showing.addContext(text))} accessory={<>{hints}{mic}</>}
          onStop={NOOP} onOptions={NOOP} onPickModel={NOOP} onMode={NOOP} planReturn={null} canSwitchAgent={false}
          agentProbe={agentProbe} modelFavorites={modelFavorites} modelInfo={modelInfo} onToggleModelFavorite={NOOP}
          submitKey={submitKey} formatAsYouType={formatAsYouType} />
      ) : (
      <Composer compact session={session} status={status} gitInfo={null} hero={false} spaceName=""
        onOpenDiff={NOOP} draft={draft} onDraftChange={(t) => setDraft(sessionId, t)}
        attachments={attachments}
        onAttachPick={() => {
          picking.current = true;
          run(async () => { try { await attachFromPicker(sessionId); } finally { picking.current = false; } });
        }}
        onAttachFiles={(files) => run(() => attachFiles(sessionId, files))}
        onRemoveAttachment={(path) => removeAttachment(sessionId, path)}
        onSend={(text) => { setSends((n) => n + 1); run(() => sendMessage(sessionId, text)); }}
        onStop={() => run(() => interruptSession(sessionId))}
        onOptions={(o) => run(() => setSessionOptions(sessionId, o))}
        onPickModel={(pickKind, modelId) => run(async () => {
          // Same order as the pane's, and for the same reason: setAgent clears `model`, so the model
          // has to land after it or the pick would drop the one thing the user actually chose.
          if (pickKind !== kind) await setSessionAgent(sessionId, pickKind);
          if (modelId !== null || pickKind === kind) await setSessionOptions(sessionId, { model: modelId });
        })}
        onMode={NOOP} planReturn={null}
        canSwitchAgent={transcript.blocks.length === 0}
        agentProbe={agentProbe} modelFavorites={modelFavorites} modelInfo={modelInfo}
        onToggleModelFavorite={(key) => run(() => toggleModelFavorite(key))}
        sessionInit={transcript.init} fastSupport={fastSupport} effortSupport={effortSupport}
        submitKey={submitKey} formatAsYouType={formatAsYouType} accessory={<>{hints}{mic}</>} />
      )}
      </>
      )}
      </div>
    </section>
    </MediaSessionContext.Provider>,
    document.body,
  );
}

/** Every space in the order Save offers them: the one the chat ran in, then its profile's others by
 *  how recently each was used. */
function recentSpaceIds(s: AppState, ranIn: string): string[] {
  const profileId = s.spaces.find((sp) => sp.id === ranIn)?.profileId;
  const others = s.spaces.filter((sp) => sp.profileId === profileId && sp.id !== ranIn);
  return [ranIn, ...orderSpaces(others, true, s).map((sp) => sp.id)];
}

/**
 * The row under the prompter that files the chat into a space.
 *
 * It lives inside the chat's own box and reads nothing of the window around it, so the same row
 * serves wherever this chat is drawn.
 */
function SaveRow({ spaces, saveSpaces, chosen, onChoose, keptIn, ranIn, onKeep, onOpen }: {
  spaces: readonly Space[]; saveSpaces: readonly Space[]; chosen: Space; onChoose: (spaceId: string) => void;
  keptIn: string | null; ranIn: string; onKeep: (spaceId: string) => void; onOpen: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const pickRef = useRef<HTMLButtonElement>(null);
  const nameOf = (id: string) => spaces.find((sp) => sp.id === id)?.name ?? "";
  /* A chat that has run keeps its folder when its space changes (`sessions.moveToSpace`), so saved
     anywhere but where it ran it goes on working in the first space's folder. */
  const folderNote = `Still works in the ${nameOf(ranIn)} folder.`;

  if (keptIn) {
    return (
      <footer className="quick-chat-save" data-kept="">
        <span className="quick-chat-saved"><Icon name="check" size={12} />Saved to {nameOf(keptIn)}</span>
        <span aria-hidden="true">·</span>
        <button type="button" className="btn sm ghost" title="Open it in Realm (⌘↩)" onClick={onOpen}>Open</button>
        {keptIn !== ranIn && <span className="quick-chat-save-note" title={folderNote}>{folderNote}</span>}
      </footer>
    );
  }
  /* The chat's own profile's spaces in the order Save offers them, then every other profile's. */
  const choices = [...saveSpaces, ...spaces.filter((sp) => !saveSpaces.includes(sp))];
  return (
    <footer className="quick-chat-save">
      <button ref={pickRef} type="button" className="btn sm ghost quick-chat-save-space" aria-haspopup="menu" aria-expanded={picking}
        aria-label={`Save in ${chosen.name}`} title={chosen.id === ranIn ? undefined : folderNote} onClick={() => setPicking(true)}>
        <SpaceIcon icon={chosen.icon} size={14} /><span>{chosen.name}</span><Icon name="chevronDown" size={12} />
      </button>
      <button type="button" className="btn sm secondary" aria-label={`Save to ${chosen.name}`}
        title="⌘↩ saves it and opens it." onClick={() => onKeep(chosen.id)}>
        <Icon name="folder" size={14} />Save to space
      </button>
      {picking && (
        <Menu anchorRef={pickRef} placement="up" align="right" label="Save to a space" onClose={() => setPicking(false)}
          items={choices.map((sp) => ({ label: sp.name, icon: <SpaceIcon icon={sp.icon} size={14} />, onSelect: () => onChoose(sp.id) }))} />
      )}
    </footer>
  );
}

const NO_ATTACHMENTS: never[] = [];
const EMPTY_TRANSCRIPT = emptyTranscript();
const NOOP = () => {};

/**
 * Dragging the window by its bar, and keeping it on screen.
 *
 * Pointer events rather than mouse: they carry capture, so a fast drag that outruns the pointer does
 * not drop the window the moment the cursor leaves the 34px bar. Position is committed to the store
 * on every move — the drag is the only writer, and a local copy would have to be reconciled with the
 * store's on every mount.
 *
 * Where it sits when it has NOT been dragged is the bottom-right corner of the largest part of the
 * window no browser pane is covering. A `WebContentsView` composites above everything the renderer
 * draws (design.md), so a window placed in a corner a browser is filling is a window that is simply
 * not there — and the one thing a floating chat cannot afford is to open invisibly.
 */
function useDrag({ pos, onMove }: { pos: { x: number; y: number } | null; onMove: (p: { x: number; y: number }) => void }) {
  const browserRects = useBrowserRects();
  const [dragging, setDragging] = useState(false);
  // The viewport, as state: the clamp below reads it, and a resize has to re-render for the window
  // to be drawn back inside the new bounds.
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const from = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  const free = useMemo(
    () => complementOf({ x: 0, y: 0, width: viewport.w, height: viewport.h }, browserRects),
    [browserRects, viewport],
  );
  /* Total, and that is not defensiveness for its own sake: a pointer event that arrives without
     coordinates makes `p.x` NaN, and NaN survives min/max unchanged — so the clamp would return NaN,
     the re-clamp below would compare `NaN !== NaN` as "still wrong", and the two would write to the
     store forever. A non-finite coordinate is no coordinate; it takes the axis's floor. */
  const clamp = useCallback((p: { x: number; y: number }) => {
    const fit = (v: number, max: number) => (Number.isFinite(v) ? Math.min(Math.max(v, MARGIN), Math.max(MARGIN, max)) : MARGIN);
    return { x: fit(p.x, viewport.w - W - MARGIN), y: fit(p.y, viewport.h - H - MARGIN) };
  }, [viewport]);
  const corner = clamp({ x: free.x + free.width - W - MARGIN, y: free.y + free.height - H - MARGIN });
  const at = pos ? clamp(pos) : corner;

  /* The clamp is a RENDERING concern, and the stored position is the user's decision — so a window
     that is briefly too small to hold the chat draws it pulled in, and does not write that back.

     The bug this closes: Electron's window is fractionally sized for a moment during startup, which
     fires a resize while the restored position is still the one the user dragged to. Writing the
     clamped value back moved the window to that transient window's corner and forgot where they had
     put it — permanently, and only on some launches. Rendering clamped costs nothing and forgets
     nothing: grow the window back and the chat returns to where it was left. */

  const onPointerDown = (e: React.PointerEvent) => {
    // Only the bar itself, never a control on it: the close button is inside the handle, and a drag
    // that started on it would eat the click.
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).closest(".quick-chat-title")) return;
    e.preventDefault();
    /* Capture is a NICETY — it keeps the browser delivering moves to this element when the pointer
       outruns a 34px bar — and the window-level listeners below are what actually carry the drag.
       It is also the one call here that can throw: `setPointerCapture` rejects a pointer id it does
       not recognise, and jsdom does not implement it at all. Either way the drag must still start,
       so the failure is swallowed rather than allowed to take the gesture with it. */
    try { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* the listeners below carry it */ }
    from.current = { px: e.clientX, py: e.clientY, x: at.x, y: at.y };
    setDragging(true);
  };
  useEffect(() => {
    if (!dragging) return;
    const onMoveEv = (e: PointerEvent) => {
      const f = from.current; if (!f) return;
      onMove(clamp({ x: f.x + (e.clientX - f.px), y: f.y + (e.clientY - f.py) }));
    };
    const onUp = () => { from.current = null; setDragging(false); };
    window.addEventListener("pointermove", onMoveEv);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMoveEv);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragging, clamp, onMove]);

  return { x: at.x, y: at.y, dragging, onPointerDown };
}
