import { Icon } from "@realm/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { AGENT_SUPPORTS_PERMISSION_MODES, MAC_SKILL_ID, PERMISSION_MODES, attachmentDisposition, elementChipToken, isDirectoryMime, sessionModeOf, type AgentKind, type Session, type SessionMode, type SessionStatus, type Skill, type TerminalPrompterStyle, type UnlabelledRef } from "@realm/contracts";
import { useApp, type DraftTab, type PermissionDecision, type PickedAttachment } from "../../state/store";
import { inlineDecisionFor } from "./TerminalPermission";
import type { PendingPermission } from "./transcript-model";
import { sessionModelLabel } from "../agents-tab/subagent-state";
import { mentionQueryAt } from "./MentionPicker";
import { labelCandidatesFor, mentionOptions, mentionRows, refFor, useMentionAnswers, type MentionRow, type MentionSources } from "./mention-sources";
import { indexSlashSkills } from "./slash-skills";
import { slashCallIn, slashQueryAt, type SlashCommand } from "./slash-commands";
import { buildSlashMenu, slashRowOpens, type SlashControl, type SlashRow, type SlashView } from "./slash-menu";
import { modelIdOn, modelRows } from "./model-catalog";
import { useBypassConfirm } from "./Composer";
import { useDictation, type DictationPort } from "../../voice/use-dictation";
import { placeDictation } from "../../voice/dictation-draft";

/** The prompt grows with what is typed up to this many lines, then scrolls. */
const MAX_LINES = 8;
/** How many rows of a list show at once; the rest are reached with the arrows. */
const LIST_ROWS = 8;
const MODE_WORDS = { build: "Build", plan: "Plan", ask: "Ask mode", goal: "Goal" } as const;
const NO_ATTACHMENTS: PickedAttachment[] = [];
const NO_TABS: DraftTab[] = [];
const NO_COMMANDS: SlashCommand[] = [];
const NO_SKILLS: Skill[] = [];
const NO_MODES: SessionMode[] = [];
const NO_RECENT: readonly string[] = [];

/** One line of an inline list: a name and what it is. */
type ListLine = { key: string; name: string; detail: string; noAgent?: string };

/** How an attached thing is printed: `[image #1]` for a picture, numbered among the pictures as a
 *  terminal agent numbers pasted images, and `[file: name]` or `[folder: name]` for anything else. */
export function attachmentText(attachments: readonly PickedAttachment[]): string[] {
  let images = 0;
  return attachments.map((a) => a.mime.startsWith("image/") ? `[image #${++images}]`
    : `[${isDirectoryMime(a.mime) ? "folder" : "file"}: ${a.name}]`);
}

/**
 * Terminal view's prompter: one `>` line with a quiet line under it saying what the next send runs on
 * and the keys that act on it. Compact (mockup A) draws the line between two rules across the pane;
 * raised (mockup B) puts it on the prompter's own surface at its usual width, centred. It writes the
 * same draft the Composer does and sends through the same path, so switching views keeps what was
 * typed.
 *
 * Everything Chat view's prompter does with a message is here, printed as text: attachments as
 * `[image #1]` lines, the `/` and `@` lists and the model list as rows under the prompt, the mode on
 * Shift+Tab, and dictation's state on the status line. The lists read the same sources the Composer's
 * pickers do (`slashQueryAt`, `mentionRows`, `modelRows`) and pick through the same handlers.
 *
 * While a permission is printed inline and nothing is typed, y, a and n answer it, as they would in
 * a terminal agent. Once there is a draft those keys are just letters.
 */
export function TerminalPrompter({
  session, status, placeholder, layout = "compact", permission, onDecide, onSend, onStop,
  attachments = NO_ATTACHMENTS, onAttachFiles, onRemoveAttachment, tabs = NO_TABS, onRemoveTab,
  slashCommands = NO_COMMANDS, mentions, mentionSkills = NO_SKILLS, allSkills = NO_SKILLS, recentSkills = NO_RECENT, onToggleSkill,
  modes = NO_MODES, mode: modeInForce, onMode, canSwitchAgent = false, ran = null, onPickModel, onPermission, onParkPermission, planReturn = null, onCompact, dictation = null,
}: {
  session: Session; status: SessionStatus; placeholder?: string; layout?: TerminalPrompterStyle;
  /** The oldest request waiting on an answer, which the keys answer. */
  permission?: PendingPermission; onDecide?: (requestId: string, d: PermissionDecision) => void;
  onSend: (text: string) => void; onStop: () => void;
  attachments?: PickedAttachment[]; onAttachFiles?: (files: File[]) => void; onRemoveAttachment?: (path: string) => void;
  /** Panes put beside the draft from the `@` list. */
  tabs?: DraftTab[]; onRemoveTab?: (itemId: string) => void;
  slashCommands?: SlashCommand[];
  mentions?: MentionSources & { addRef(ref: UnlabelledRef, candidates: readonly string[]): string }; mentionSkills?: Skill[];
  /** Every skill this space can see, on or off, for the `/` list's skills (the Composer's own). */
  allSkills?: Skill[]; onToggleSkill?: (id: string, enabled: boolean) => void;
  /** The skills last sent in this space, newest first — what a bare `/` leads with. */
  recentSkills?: readonly string[];
  /** Set the session's permission rung, for the `/` list's Permission mode row. */
  onPermission?: (permissionMode: string) => void;
  /** In Plan or Ask the rung is parked for the mode's end rather than set (the Composer's own pair). */
  onParkPermission?: (permissionMode: string) => void; planReturn?: string | null;
  /** Send Claude Code's own `/compact`, where the session has a conversation to compact. */
  onCompact?: () => void;
  /** The modes this agent can be put into, in the order Shift+Tab steps through them. */
  modes?: SessionMode[]; mode?: SessionMode; onMode?: (mode: SessionMode) => void;
  /** Before the first event the session may still change agent, so every harness's models are offered. */
  canSwitchAgent?: boolean;
  /** The model the session's handshake reported, which marks the row while none is pinned. */
  ran?: string | null;
  onPickModel?: (kind: AgentKind, modelId: string | null) => void;
  dictation?: DictationPort | null;
}) {
  const id = session.id;
  const kind = session.agentKind;
  const draft = useApp((s) => s.drafts[id] ?? "");
  const setDraft = useApp((s) => s.setDraft);
  const probe = useApp((s) => s.agentProbe);
  const favorites = useApp((s) => s.modelFavorites);
  const field = useRef<HTMLTextAreaElement>(null);
  const running = status === "running" || status === "waiting_permission";
  const onDraftChange = (text: string) => setDraft(id, text);

  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  /** Where the caret goes once a pick has rewritten the draft. */
  const pendingCaret = useRef<number | null>(null);
  /** The list Escape closed: it stays shut until its token is left or retyped. */
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [modelsOpen, setModelsOpen] = useState(false);

  const dictate = useDictation({
    port: dictation, draft, onDraftChange,
    caret: () => field.current?.selectionEnd ?? draft.length,
    select: (at) => { pendingCaret.current = at; },
  });
  const heard = dictate.live ? placeDictation(draft, dictate.live.at, dictate.live.words) : null;
  const shown = heard?.text ?? draft;

  // Grows a line at a time with the draft, up to MAX_LINES, then scrolls inside itself.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    const line = parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.style.height = `${Math.min(el.scrollHeight, line * MAX_LINES)}px`;
  }, [shown]);
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    const at = pendingCaret.current;
    pendingCaret.current = null;
    field.current?.focus();
    field.current?.setSelectionRange(at, at);
    setCaret(at);
  }, [draft]);

  // ── The lists: `/` commands, `@` names, models. One open at a time, drawn the same way. ──
  const at = Math.min(caret, draft.length);
  const slashToken = useMemo(() => (slashCommands.length > 0 || allSkills.length > 0 ? slashQueryAt(draft, at) : null), [slashCommands.length, allSkills.length, draft, at]);
  // The same menu as the Composer's `/` popover (slash-menu.ts), printed as lines.
  const slashSkillIndex = useMemo(() => indexSlashSkills(allSkills), [allSkills]);
  const [slashView, setSlashView] = useState<SlashView>("root");
  /** Full access asks twice here as it does on the chip: the first pick only arms it, for 5s. */
  const [confirmBypass, setConfirmBypass] = useBypassConfirm();
  // As in the Composer: a `/` list that matched nothing by name opens unlit, so Enter still sends (`slashLitRow`).
  const [slashChosen, setSlashChosen] = useState(false);
  const mentionToken = useMemo(() => (mentions || mentionSkills.length > 0 ? mentionQueryAt(draft, at) : null), [mentions, mentionSkills.length, draft, at]);
  const answers = useMentionAnswers(mentions, mentionToken ? mentionToken.query : null);
  const macSkill = mentions ? mentions.mac : mentionSkills.find((s) => s.id === MAC_SKILL_ID) ?? null;
  const mentionMatches = useMemo((): MentionRow[] => {
    if (!mentionToken) return [];
    const options = mentionOptions({ mac: macSkill, skills: mentionSkills, files: answers.files, cwd: mentions?.cwd ?? session.cwd,
      library: answers.library, apps: mentions?.apps ?? [], teammates: mentions?.teammates ?? [], agents: mentions?.agents ?? [], tabs: answers.tabs });
    return mentionRows(options, mentionToken.query, { accessibility: mentions?.accessibility ?? null });
  }, [mentionToken, macSkill, mentionSkills, answers, mentions, session.cwd]);
  // Once the session has run, a pick may not change its agent, so only its own harness's models are rows.
  const models = useMemo(() => modelRows({ kind, model: session.model, agentProbe: probe, canSwitchAgent, favorites, ran })
    .filter((r) => r.blockedReason === null && (canSwitchAgent || r.kind === kind)), [kind, session.model, probe, canSwitchAgent, favorites, ran]);
  /* Plan and Ask hold the session read-only, so the rung shown and picked is the one parked for the
     mode's end, as on the Composer's chip — a pick here must not quietly lift the mode. */
  const modeNow = modeInForce ?? sessionModeOf(session.permissionMode);
  const readOnly = modeNow === "plan" || modeNow === "ask";
  const rung = readOnly ? planReturn ?? "default" : session.permissionMode;
  const slashControls: SlashControl[] = [
    ...(onPickModel && models.length > 1 && !running ? [{ id: "model", label: "Model", value: sessionModelLabel(kind, session.model, probe), icon: "cpu", opens: true,
      run: () => setModelsOpen(true) } satisfies SlashControl] : []),
    ...(onPermission && AGENT_SUPPORTS_PERMISSION_MODES[kind] ? [{ id: "permission", label: "Permission mode", value: PERMISSION_MODES.find((m) => m.id === rung)?.label ?? rung, icon: "shield", noAgent: "permission mode",
      options: PERMISSION_MODES.map((m) => ({
        key: m.id, label: m.id === "bypassPermissions" && confirmBypass ? "Allow everything? Choose again to confirm" : m.label, checked: rung === m.id, noAgent: "permission mode",
        onSelect: () => {
          if (m.id === "bypassPermissions" && rung !== m.id && !confirmBypass) { setConfirmBypass(true); return; }
          setConfirmBypass(false);
          if (readOnly) onParkPermission?.(m.id);
          else onPermission(m.id);
        },
      })) } satisfies SlashControl] : []),
    ...(onCompact && !running && attachments.length === 0 && tabs.length === 0
      ? [{ id: "compact", label: "Compact session", icon: "archive", title: "Summarise the conversation so far to free up context", run: onCompact } satisfies SlashControl] : []),
  ];
  // Past the draft's start a `/` offers only skills, as the Composer's does (`skillsOnly`).
  const slashMenu = slashToken ? buildSlashMenu({ view: slashView, query: slashToken.query, index: slashSkillIndex, recentIds: recentSkills,
    commands: slashCommands, controls: slashControls, skillsOnly: slashToken.start > 0 }) : null;
  const slashLine = (r: SlashRow): ListLine => {
    switch (r.kind) {
      case "skill": return { key: r.dom, name: `@${r.skill.id}`, detail: r.skill.enabled ? r.skill.description : `off in this space, picking turns it on · ${r.skill.description}` };
      case "command": return { key: r.dom, name: `/${r.command.id}`, detail: r.command.hint, noAgent: r.command.noAgent };
      case "view": return { key: r.dom, name: `${r.label} ›`, detail: "" };
      case "control": return { key: r.dom, name: r.control.label, detail: `${r.control.value ?? ""}${slashRowOpens(r) ? " ›" : ""}`.trim(), noAgent: r.control.noAgent };
      case "option": return { key: r.dom, name: r.option.label, detail: r.option.checked ? "in force" : "", noAgent: r.option.noAgent };
      case "back": return { key: r.dom, name: `‹ ${r.label}`, detail: "" };
    }
  };

  type Open =
    | { kind: "slash"; token: string; lines: ListLine[]; pick: (i: number) => void }
    | { kind: "mention"; token: string; lines: ListLine[]; pick: (i: number) => void }
    | { kind: "model"; token: string; lines: ListLine[]; pick: (i: number) => void };
  const list: Open | null = modelsOpen && onPickModel && models.length > 0
    ? { kind: "model", token: "model", lines: models.map((r) => ({ key: r.id, name: r.label, detail: r.selected ? "in use" : canSwitchAgent ? r.agentLabel : "" })), pick: (i) => pickModel(i) }
    : slashToken && slashMenu && slashMenu.rows.length > 0 && dismissed !== `slash:${slashToken.start}`
      ? { kind: "slash", token: `slash:${slashToken.start}`, lines: slashMenu.rows.map(slashLine), pick: (i) => pickSlashAt(i) }
      : mentionToken && mentionMatches.length > 0 && dismissed !== `mention:${mentionToken.start}`
        ? { kind: "mention", token: `mention:${mentionToken.start}`, lines: mentionMatches.map((r) => ({ key: r.key, name: `@${r.name}`, detail: r.detail })), pick: (i) => pickMention(mentionMatches[i]!) }
        : null;
  const cur = !list ? 0 : list.kind === "slash" && slashMenu && !slashChosen
    ? slashMenu.lit
    : Math.min(active, list.lines.length - 1);
  const listToken = list?.token ?? null;
  // A list that opens or changes what it lists starts on its first row.
  useEffect(() => { setActive(0); setSlashChosen(false); }, [listToken, list?.lines.length, draft]);
  // Leaving the token clears the dismissal, so a fresh `/` or `@` opens again.
  useEffect(() => { if (dismissed && !slashToken && !mentionToken) setDismissed(null); }, [dismissed, slashToken, mentionToken]);
  // A fresh `/`, or another one in the draft, opens on the menu, with nothing armed.
  const slashStart = slashToken?.start ?? null;
  useEffect(() => { setSlashView("root"); setConfirmBypass(false); }, [slashStart]);
  useEffect(() => { if (modelsOpen && running) setModelsOpen(false); }, [modelsOpen, running]);

  function pickSlash(c: SlashCommand) {
    if (!slashToken) return;
    const rest = draft.slice(slashToken.end).replace(/^\s+/, "");
    if (c.takesArgument && !rest && c.onBare) { onDraftChange(""); pendingCaret.current = 0; c.onBare(); return; }
    if (c.takesArgument && !rest) { const armed = `/${c.id} `; onDraftChange(armed); pendingCaret.current = armed.length; return; }
    onDraftChange(rest);
    pendingCaret.current = 0;
    c.run(rest);
  }
  /** A skill from the `/` list: `@<id> ` over the typed `/query` wherever it sits, switched on first
   *  when it is off. The trailing space lets the next `/` open the list again. */
  function pickSlashSkill(skill: Skill) {
    if (!slashToken) return;
    if (!skill.enabled) onToggleSkill?.(skill.id, true);
    const head = draft.slice(0, slashToken.start) + `@${skill.id} `;
    // Spaces only: a newline after the token is the person's line break, not padding.
    onDraftChange(head + draft.slice(slashToken.end).replace(/^[ \t]+/, ""));
    pendingCaret.current = head.length;
  }
  /** Take the `/` token out of the draft, keeping anything typed after it. */
  function clearSlashToken() {
    if (!slashToken) return;
    onDraftChange(draft.slice(slashToken.end).replace(/^\s+/, ""));
    pendingCaret.current = 0;
  }
  // A level changed disarms Full access: its confirm is a second pick in the same place, not a later one.
  function openSlashView(view: SlashView) { setSlashView(view); setSlashChosen(false); setActive(0); setConfirmBypass(false); }
  /** The row at `i` chosen, as the Composer's `pickSlashAt` chooses it. */
  function pickSlashAt(i: number) {
    const row = slashMenu?.rows[i];
    if (!row) return;
    if (row.kind === "skill") pickSlashSkill(row.skill);
    else if (row.kind === "command") pickSlash(row.command);
    else if (row.kind === "view") openSlashView(row.view);
    else if (row.kind === "back") openSlashView("root");
    else if (row.kind === "control") {
      if (row.control.options) openSlashView(`control:${row.control.id}`);
      else { clearSlashToken(); row.control.run?.(); }
    } else if (row.option.key === "bypassPermissions" && !confirmBypass && rung !== "bypassPermissions") row.option.onSelect();
    else { clearSlashToken(); row.option.onSelect(); }
  }
  function pickMention(row: MentionRow) {
    if (!mentionToken) return;
    if (row.kind === "tab" || row.kind === "tabs") {
      mentions?.addTabs?.(row.kind === "tab" ? [row.tab] : row.tabs);
      onDraftChange(draft.slice(0, mentionToken.start) + draft.slice(mentionToken.end).replace(/^ /, ""));
      pendingCaret.current = mentionToken.start;
      return;
    }
    let token: string;
    if (row.kind === "skill") token = `@${row.skill.id}`;
    else if (row.kind === "mac") token = `@${MAC_SKILL_ID}`;
    else {
      const ref = refFor(row);
      if (!ref || !mentions) return;
      token = elementChipToken(mentions.addRef(ref, labelCandidatesFor(row)));
    }
    const insert = `${token} `;
    onDraftChange(draft.slice(0, mentionToken.start) + insert + draft.slice(mentionToken.end));
    pendingCaret.current = mentionToken.start + insert.length;
  }
  function pickModel(i: number) {
    const row = models[i];
    setModelsOpen(false);
    field.current?.focus();
    if (row && onPickModel && !row.selected) onPickModel(row.kind, modelIdOn(row, row.kind) ?? null);
  }

  const mode: SessionMode = modeInForce ?? sessionModeOf(session.permissionMode);
  const nextMode = modes.length > 1 && onMode ? modes[(modes.indexOf(mode) + 1) % modes.length]! : null;
  const deliverable = attachments.some((a) => attachmentDisposition(kind, a.mime) !== "ignored") || tabs.length > 0;

  const send = () => {
    const call = slashCallIn(draft, slashCommands);
    if (call) {
      if (!call.rest) return;
      onDraftChange("");
      call.command.run(call.rest);
      return;
    }
    const text = draft.trim();
    if (!text && !deliverable) return;
    onSend(text);
    onDraftChange("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (dictate.live && e.key === "Escape") { e.preventDefault(); dictate.stop(); return; }
    if (e.key === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && dictate.undo()) { e.preventDefault(); return; }
    if (list) {
      const n = list.lines.length;
      if (e.key === "ArrowDown") { e.preventDefault(); setSlashChosen(true); setActive((cur + 1) % n); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setSlashChosen(true); setActive(cur < 0 ? n - 1 : (cur - 1 + n) % n); return; }
      // A held key's repeats pick nothing: one press must not both arm Full access and confirm it.
      if (((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") && cur >= 0) { e.preventDefault(); if (!e.repeat) list.pick(cur); return; }
      if (list.kind === "slash" && slashMenu && slashToken) {
        // → opens the lit row's level; ← and Escape step back out of one, as in the Composer.
        const atEnd = e.currentTarget.selectionStart === e.currentTarget.selectionEnd && e.currentTarget.selectionEnd === slashToken.end;
        if (e.key === "ArrowRight" && atEnd && cur >= 0 && slashRowOpens(slashMenu.rows[cur])) { e.preventDefault(); pickSlashAt(cur); return; }
        if ((e.key === "ArrowLeft" && !slashToken.query || e.key === "Escape") && slashView !== "root") { e.preventDefault(); openSlashView("root"); return; }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (list.kind === "model") setModelsOpen(false); else setDismissed(list.token);
        return;
      }
    }
    const answer = permission && !draft && !e.metaKey && !e.ctrlKey && !e.altKey ? inlineDecisionFor(permission, e.key) : null;
    if (answer && permission && onDecide) {
      e.preventDefault();
      onDecide(permission.requestId, answer);
    } else if (e.key === "Tab" && e.shiftKey && nextMode && onMode) {
      e.preventDefault();
      onMode(nextMode);
    } else if (e.key === "Backspace" && !draft && e.currentTarget.selectionStart === 0 && (attachments.length > 0 || tabs.length > 0)) {
      // As a terminal agent takes back a pasted image: Backspace on an empty prompt drops the last one.
      e.preventDefault();
      const last = attachments[attachments.length - 1];
      if (last) onRemoveAttachment?.(last.path);
      else onRemoveTab?.(tabs[tabs.length - 1]!.itemId);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    } else if (e.key === "Escape" && running) {
      e.preventDefault();
      onStop();
    }
  };

  /** A pasted picture or file attaches, as it does in Chat view; a paste of text is text. */
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length === 0 || !onAttachFiles) return;
    e.preventDefault();
    onAttachFiles(files);
  };

  const access = PERMISSION_MODES.find((m) => m.id === session.permissionMode)?.label;
  const asking = permission ? inlineDecisionFor(permission, "y") !== null : false;
  const attached = attachmentText(attachments);
  const modelLabel = sessionModelLabel(kind, session.model, probe);
  const hint = list ? ["↑↓ to choose", "⏎ to pick", "esc to close"]
    : dictate.live ? ["esc to stop listening"]
    : asking && !draft ? ["y to allow", "n to deny"]
    : running ? ["esc to stop"]
    : nextMode ? ["⏎ to send", "⇧⇥ for mode"]
    : ["⏎ to send", "⇧⏎ for a new line"];
  const first = list ? Math.max(0, Math.min(cur - LIST_ROWS + 1, list.lines.length - LIST_ROWS)) : 0;
  const listId = `tp-list-${id}`;
  return (
    <div className="terminal-prompter" data-layout={layout} data-listening={dictate.live ? "" : undefined}>
      {(attached.length > 0 || tabs.length > 0) && (
        <ul className="tp-attached" aria-label="Attachments">
          {attachments.map((a, i) => (
            <li key={a.path}>
              <span title={a.name}>{attached[i]}</span>
              {onRemoveAttachment && <button type="button" className="tp-remove" aria-label={`Remove ${a.name}`} title={`Remove ${a.name}`} onClick={() => onRemoveAttachment(a.path)}><Icon name="close" size={12} /></button>}
            </li>
          ))}
          {tabs.map((t) => (
            <li key={t.itemId}>
              <span>[tab: {t.title}]</span>
              {onRemoveTab && <button type="button" className="tp-remove" aria-label={`Remove ${t.title}`} title={`Remove ${t.title}`} onClick={() => onRemoveTab(t.itemId)}><Icon name="close" size={12} /></button>}
            </li>
          ))}
        </ul>
      )}
      <label className="tp-input">
        <span className="g" aria-hidden="true">&gt;</span>
        <textarea ref={field} rows={1} value={shown} readOnly={dictate.live !== null}
          placeholder={placeholder ?? "Ask, or type / for commands"} aria-label="Message"
          role={list ? "combobox" : undefined} aria-expanded={list ? true : undefined} aria-controls={list ? listId : undefined}
          aria-activedescendant={list && cur >= 0 ? `${listId}-${cur}` : undefined}
          spellCheck={false} onChange={(e) => { onDraftChange(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); }} onKeyDown={onKeyDown} onPaste={onPaste}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)} />
      </label>
      {list && (
        <ul id={listId} className="tp-list" role="listbox" data-kind={list.kind}
          aria-label={list.kind === "slash" ? slashMenu?.label : list.kind === "mention" ? "Mentions" : "Models"}>
          {list.lines.slice(first, first + LIST_ROWS).map((line, j) => {
            const i = first + j;
            return (
              <li key={line.key} id={`${listId}-${i}`} role="option" aria-selected={i === cur} data-active={i === cur || undefined} data-no-agent={line.noAgent}
                onMouseMove={() => { if (i !== cur) { setSlashChosen(true); setActive(i); } }}
                onMouseDown={(e) => e.preventDefault() /* the prompt keeps the keyboard */}
                onClick={() => list.pick(i)}>
                <span className="g" aria-hidden="true">{i === cur ? "❯" : ""}</span>
                <span className="name">{line.name}</span>
                {line.detail && <span className="detail">{line.detail}</span>}
              </li>
            );
          })}
          {list.lines.length > LIST_ROWS && <li className="more" aria-hidden="true">{Math.max(cur, 0) + 1} of {list.lines.length}</li>}
        </ul>
      )}
      {dictate.live?.fetching && (
        <p className="tp-note" role="status">getting this Mac's speech model…{dictate.live.fetching.progress !== null && ` ${Math.round(dictate.live.fetching.progress * 100)}%`}</p>
      )}
      {dictate.note && (
        <p className="tp-note" role="status" data-problem={dictate.note.kind === "problem" || undefined}>
          {dictate.note.kind === "problem" ? dictate.note.text : "cleaned up · ⌘Z puts back what was heard"}
        </p>
      )}
      <div className="tp-status">
        {onPickModel && models.length > 1
          ? <button type="button" className="tp-word" aria-haspopup="listbox" aria-expanded={modelsOpen} title="Choose a model"
              onMouseDown={(e) => e.preventDefault()} onClick={() => { setModelsOpen((v) => !v); field.current?.focus(); }}>{modelLabel}</button>
          : <span>{modelLabel}</span>}
        {session.effort && <span className="q">{session.effort}</span>}
        <span className="sep">·</span>
        {nextMode && onMode
          ? <button type="button" className="tp-word" title={`Switch to ${MODE_WORDS[nextMode]} (⇧⇥)`}
              onMouseDown={(e) => e.preventDefault()} onClick={() => onMode(nextMode)}>{MODE_WORDS[mode]}</button>
          : <span>{MODE_WORDS[mode]}</span>}
        {mode === "build" && access && <><span className="sep">·</span><span className="q">{access}</span></>}
        {dictation && (
          <>
            <span className="sep">·</span>
            <button type="button" className="tp-word tp-dictate" aria-pressed={dictate.live !== null}
              title={dictate.live ? "Stop dictation (Esc)" : "Dictate"}
              onMouseDown={(e) => e.preventDefault()} onClick={() => (dictate.live ? dictate.stop() : dictate.start())}>
              {dictate.live ? "● listening" : "dictate"}
            </button>
          </>
        )}
        <span className="q tp-hint">{hint.map((key, i) => <span key={key}>{i > 0 && " · "}{key}</span>)}</span>
      </div>
    </div>
  );
}
