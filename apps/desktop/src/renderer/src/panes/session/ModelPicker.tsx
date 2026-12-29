import { OnboardingAgentMark } from "../../components/OnboardingGlyph";
import { AGENT_META, AGENT_SETUP, accountName, formatContext, type Account, type AgentKind, type AgentSignIn, type ModelInfo } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { ScrollFades } from "../../components/ScrollFades";
import { AccountSignInSteps, signInLive } from "../../components/AccountSignIn";
import { ListRow } from "../../components/ListRow";
import { Popover, usePopover } from "../../components/Popover";
import { useAutoHideScrollbar } from "../../components/use-auto-hide-scrollbar";
import { CommandCopy, useCopied } from "../../components/CommandCopy";
import { plainCode, withCode } from "../../components/with-code";
import {
  NEEDS_SETUP, agentRowHint, chipLabel, chipTitle, effortCurrent, fastModeHint, fastModeShown, fastModeTitle, fastModeUntried, filterRows, flatten,
  formatEffort, groupRows, holdRows, modelAbout, modelIdOn, modelLabel, type EffortControl, type FastMode, type ModelRow,
} from "./model-catalog";
import { prefersReducedMotion } from "../../reduced-motion";
import { attachFx, levelFx } from "./effort-charge";
import type { AgentProbe } from "../../state/store";

export { formatEffort };

/** How many favourites get a ⌘-digit shortcut. Nine because ⌘0 is not a tenth — it is a different
 *  key users read as "zero", and a tenth badge nobody can press is worse than no badge. */
const MAX_SHORTCUTS = 9;

/** How much of the list a box held after a pick would rather keep (`ModelPopover`'s `floor`): three
 *  rows and the list's own padding, which is enough to see the row just pressed and its neighbours.
 *  A box at its cap gives it up before it lets the card run past its edge. */
const LIST_FLOOR = 32 * 3 + 22;

/** Controls the prompter's control row could not fit: when its left group overflows, the permission
 *  chip collapses into this popover as a labelled group instead of wrapping the row. Items mirror the
 *  chip's own menu items exactly — same labels, same handlers. `noAgent` is a menu row's own (Menu.tsx). */
export type OverflowGroup = { label: string; items: { label: string; checked?: boolean; noAgent?: string; onSelect: () => void }[] };

/** How a session that has run moves to another agent (`sessions.switchAgent`). The new agent starts
 *  fresh with a summary of this conversation, so a pick that would change the agent asks first.
 *  `busy` is a turn in flight, which a switch waits out; `onSwitch` throws what went wrong. */
export type SwitchAgent = { busy: boolean; onSwitch: (kind: AgentKind, modelId: string | null) => Promise<void> };

/** The accounts the session's agent can run on (contracts/accounts.ts), set from the picker's foot:
 *  which one this session is on, the others, and adding one — its CLI's own sign-in, started from
 *  here and followed here. `onPick` and `onAdd` throw what went wrong. */
export type AccountControl = {
  accounts: Account[];
  /** The account in force: the session's, or its CLI's own where it names none. */
  current: string;
  onPick: (id: string) => Promise<void>;
  /** Make a new account and start its sign-in; answers with its id. */
  onAdd: () => Promise<string>;
  signInOf: (accountId: string) => AgentSignIn | undefined;
  onCode: (accountId: string, code: string) => void;
  /** Stop the sign-in of an account `onAdd` just made — which takes the account back. */
  onCancel: (accountId: string) => void;
  /** Ask the CLIs again who each account is, when the list is opened. */
  onOpen: () => void;
};

/** The levels Realm's light answers to — the track's field, the knob's shine, the chip's pass. Below
 *  these it stays out of the way entirely: a treatment every level wore would say nothing about the
 *  one that was picked. */
export const HEAVY_EFFORTS = new Set(["xhigh", "max", "ultra"]);

/** Whether the app is holding its motion still: the reader asked (`prefers-reduced-motion`, which the
 *  app's own Reduce motion setting drives), or Low power is on. A moment that cannot play is not
 *  started, rather than started and frozen at its first frame. */
const motionHeld = (): boolean => prefersReducedMotion() || document.documentElement.dataset.quiet === "always";

/**
 * Play a one-shot animation by setting `attr` on `el`, and take the attribute off when THAT animation
 * ends. Stateless in the same way the hero greeting's nod is: the mark goes on, the `animationend` the
 * browser is about to fire takes it off. Returns the listener's cleanup.
 */
function replay(el: HTMLElement | null, attr: string, value: string, animation: string): (() => void) | undefined {
  if (!el || motionHeld()) return;
  // Removing and re-adding in one frame would replay nothing: reading a layout property forces the
  // removal to land first.
  el.removeAttribute(attr);
  void el.offsetWidth;
  el.setAttribute(attr, value);
  // Its OWN end, by name: the focus ring's halo can be running on the same element and end first.
  const done = (e: AnimationEvent) => {
    if (e.animationName !== animation) return;
    el.removeAttribute(attr);
    el.removeEventListener("animationend", done);
  };
  el.addEventListener("animationend", done);
  return () => el.removeEventListener("animationend", done);
}

/**
 * The chip answers when the session commits to more: a pass of light when it moves up to one of the
 * heavy levels (two at Max), and a quicker glint when fast mode is switched on. Switching either off
 * is quiet.
 *
 * One mechanism for both, because the chip has one `animation`: two that each claimed it would cancel
 * each other, and the later commit is the one the chip should answer. Watches what the session
 * actually holds rather than a click — the chip is the control that outlives the change — so a level
 * the session was opened at, or a re-render that changed nothing, plays nothing.
 */
function useChipSweep(ref: RefObject<HTMLButtonElement | null>, effort: string | null, fastOn: boolean) {
  const previous = useRef({ effort, fastOn });
  useEffect(() => {
    const was = previous.current;
    previous.current = { effort, fastOn };
    const kind = fastOn && !was.fastOn ? "fast"
      : effort !== was.effort && effort && HEAVY_EFFORTS.has(effort) ? effort : null;
    if (kind) return replay(ref.current, "data-sweep", kind, "rl-chip-sweep");
  }, [ref, effort, fastOn]);
}

/**
 * The model's name turns over in the chip when the model changes, the way a glyph that carries a
 * state turns over in its box. Keyed on the name the chip shows, so a level or fast mode changing
 * under the same model, or the chip first drawing, plays nothing.
 */
function useChipSwap(ref: RefObject<HTMLButtonElement | null>, label: string) {
  const previous = useRef(label);
  useEffect(() => {
    if (label === previous.current) return;
    previous.current = label;
    return replay(ref.current, "data-swap", "", "rl-chip-swap");
  }, [ref, label]);
}

/**
 * The prompter's model selector: one chip, and one compact list behind it.
 *
 * The chip says who is answering — the harness's mark, the model, its effort, a bolt when fast mode
 * is asked for — and the popover is the shortest path to changing any of it:
 *
 * - **A list, one click per model.** Grouped by the harness a click would run it through, the current
 *   model ticked and in view the moment it opens, search at the top, the keyboard everywhere.
 * - **The harness only where there is a choice.** A model another harness can also run carries that
 *   harness's mark on its row, one click away; every other row shows nothing about routes at all.
 * - **Specs as a line, not a column.** What the highlighted model is for, its context and its price
 *   sit in one fixed strip under the list.
 * - **How it runs, on the same surface.** Effort and fast mode are the popover's foot — Codex's own
 *   card: the bolt, the level by name, a reset to the model's default, a track with a dot per level —
 *   adjusted without leaving it, and each drawn only where the harness will actually receive it.
 * - **Open until you leave it.** A pick changes the model and leaves the card to set its level and its
 *   speed in the same visit; a click outside, the chip again, or Escape put the picker away.
 */
export function ModelPicker({ kind, model, agentProbe, ran = null, effort, rows, info, onToggleFavorite, onPick, switchAgent, account, overflow, fast, eggs = false, onPlace, showAgentName = false, openRef }: {
  kind: AgentKind;
  model: string | null;
  /** What names the chip while no model is pinned: the probe's marked default, and the model the
   *  session's handshake reported once it has run. */
  agentProbe: readonly AgentProbe[];
  ran?: string | null;
  /** The session's reasoning level and what its model takes, or absent where the harness takes none —
   *  the chip's grey suffix names the level in force. */
  effort?: EffortControl;
  /** Built by the Composer, so anything else that resolves a route resolves it against these rows. */
  rows: ModelRow[];
  /** The model catalog by canonical key (`store.modelInfo`). Empty is a supported state: rows render
   *  without prices rather than waiting for a network round trip. */
  info: Record<string, ModelInfo>;
  onToggleFavorite: (key: string) => void;
  onPick: (kind: AgentKind, modelId: string | null) => void;
  /** Present once the session has run and can still change agents by handing over. */
  switchAgent?: SwitchAgent;
  /** The session's agent's accounts, where its CLI can hold more than one. */
  account?: AccountControl;
  /** Fast mode, or absent where Realm cannot ask this harness for it at all. */
  fast?: FastMode;
  overflow?: OverflowGroup[];
  /** Whether the easter eggs are on. They run the heavy levels' light hot, and nothing else here. */
  eggs?: boolean;
  /** Told whether the open picker sits above the chip, and `false` once it has gone. */
  onPlace?: (above: boolean) => void;
  showAgentName?: boolean;
  /** Filled with a way to open the picker from elsewhere: the `/` list's Model row opens this same
   *  panel, on its chip, rather than a second one. */
  openRef?: MutableRefObject<(() => void) | null>;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!openRef) return;
    openRef.current = () => setOpen(true);
    return () => { openRef.current = null; };
  }, [openRef]);
  const closePicker = useRef<(() => void) | null>(null);
  const label = chipLabel(kind, model, rows, agentProbe, ran);
  // The tooltip spells the whole thing out, the vendor's word included, for anyone who needs it.
  const fullName = (model !== null && rows.find((r) => r.selected)?.label) || label;
  const bolt = fast ? fastModeShown(fast) : false;
  // The level in force, by name — the session's own, or the model's default where one is named.
  const level = effort && effort.levels.length > 0 ? effortCurrent(effort).choice?.label ?? null : null;
  const levelId = effort && effort.levels.length > 0 ? effortCurrent(effort).choice?.id ?? null : null;
  const fx = levelFx(levelId).lv;
  useChipSweep(btn, effort?.value ?? null, fast?.on ?? false);
  useChipSwap(btn, label);

  return (
    <>
      {/* The mark is the HARNESS's, in colour: the one fact the model's own name cannot carry, and the
          only place a session says which CLI is running it. */}
      <button ref={btn} type="button" className="chip-base ghost-chip model-chip" aria-label="Model"
        title={chipTitle(fullName, kind, level, bolt)}
        aria-haspopup="dialog" aria-expanded={open}
        onClick={() => (open && closePicker.current ? closePicker.current() : setOpen(true))}>
        {showAgentName && model === null && !ran ? <><OnboardingAgentMark kind={kind} size={14} />{kind === "claude" ? "Claude Code" : AGENT_META[kind].label}</> : <>
          <ModelChipText kind={kind} label={label} level={level} fast={bolt} levelClass={fx === "max" ? "shimmer" : fx === "ultra" ? "rainbow-text" : undefined} />
          <Icon name="chevronDown" size={12} className="chip-caret" />
        </>}
      </button>
      {open && <ModelPopover kind={kind} name={label === "Default" ? "the default model" : label} rows={rows} info={info} anchorRef={btn} closeRef={closePicker} onClose={() => { closePicker.current = null; setOpen(false); }} onPick={onPick}
        switchAgent={switchAgent} account={account} onToggleFavorite={onToggleFavorite} effort={effort} overflow={overflow} fast={fast} eggs={eggs} onPlace={onPlace} />}
    </>
  );
}

/**
 * What the model chip says, in its own words: the harness's mark, the model, the level in force and
 * the bolt. Anything else that names how work will run reads the same way — a scheduled task's card
 * and its row in the column — because they are the same four facts about the same session to come.
 */
export function ModelChipText({ kind, label, level, fast, mark, levelClass }: { kind: AgentKind; label: string; level: string | null; fast: boolean; mark?: ReactNode; levelClass?: string }) {
  return (
    <>
      {mark ?? <Icon name={AGENT_META[kind].icon} size={14} colored className="chip-brand" />}
      <span className="chip-label">{label}</span>
      {/* The heavy levels' light is on the word alone, inside the suffix, so the dot before it holds still. */}
      {level && <span className="chip-effort">{levelClass ? <span className={levelClass}>{level}</span> : level}</span>}
      {/* The bolt Codex's own chip wears for its Fast tier: the speed asked for, on a model nothing
          has said cannot serve it. */}
      {fast && <Icon name="flash" size={12} className={`chip-fast bolt${levelClass === "rainbow-text" ? " rb" : ""}`} />}
    </>
  );
}

function ModelPopover({ kind, name, rows, info, anchorRef, closeRef, onClose, onPick, switchAgent, account, onToggleFavorite, effort, overflow, fast, eggs, onPlace }: {
  kind: AgentKind;
  /** The current model's name, as the chip shows it — what the fast-mode line talks about. */
  name: string;
  rows: ModelRow[];
  info: Record<string, ModelInfo>;
  anchorRef: RefObject<HTMLButtonElement | null>;
  /** Handed the popover's own dismissal, so the chip pressed again leaves on the same exit. */
  closeRef: RefObject<(() => void) | null>;
  onClose: () => void; onPick: (kind: AgentKind, modelId: string | null) => void;
  switchAgent?: SwitchAgent;
  account?: AccountControl;
  onToggleFavorite: (key: string) => void;
  effort?: EffortControl;
  fast?: FastMode;
  overflow?: OverflowGroup[];
  eggs?: boolean;
  onPlace?: (above: boolean) => void;
}) {
  // Right-aligned, opening upward from the chip, which sits at the right end of the control row.
  const popover = usePopover({ anchorRef, placement: "up", align: "right", onClose, exit: true, withinPane: true, onPlace });
  const { ref, pos, room } = popover;
  closeRef.current = popover.close;
  const placeRef = useRef(onPlace);
  placeRef.current = onPlace;
  useEffect(() => () => placeRef.current?.(false), []);
  /* No taller than the roomier side of the chip, inside its pane and the placement's margins. A
     brand-new session's prompter sits mid-window, where neither side held the whole list, and the
     picker either landed on the chip that opened it or ran off the bottom of the window. Capped, the
     list, the one part that can give, gives, and the popover opens whole beside its chip. */
  const cap = room ? Math.max(room.above, room.below) : null;
  const [query, setQuery] = useState("");
  /** The highlighted row by id, starting on the current model. Anchored to the ROW rather than an
   *  index: ⌥↩ re-sorts a starred row into Favourites from under the highlight. Null with an empty
   *  search highlights nothing, so a session with no ticked row does not open looking like it runs
   *  the first one; ↓ or a search lights a row. */
  const [activeKey, setActiveKey] = useState<string | null>(() => rows.find((r) => r.selected)?.id ?? null);
  /** The harness chosen for a row with more than one, where the user changed it with ←/→ or picked it
   *  through one. Keyed by row, so re-routing one model never re-routes the next one looked at. */
  const [routes, setRoutes] = useState<Record<string, AgentKind>>({});
  /* The list and the harness it leads with, as they were when the picker opened (`holdRows`): a pick
     that moves the session to another harness must not re-sort the list under the pointer. */
  const [opened] = useState(() => ({ rows, kind }));
  const held = useMemo(() => holdRows(rows, opened.rows), [rows, opened]);
  /* The routes whose ACP server needed setup when the picker opened. A probe answers about 30 s after
     launch, and one landing while the picker is open would otherwise mount the strip under the pointer. */
  const setupRoutes = useMemo(() => new Set(opened.rows.flatMap((r) => r.harnesses.filter((h) => r.notes[h] === NEEDS_SETUP))), [opened]);
  /** The least height the box keeps from the first pick on. The new model's card can be another size —
   *  more levels, none, no bolt — and the popover hangs from its chip, so a card that changed height
   *  moved everything above it, the row just pressed included. Held, the list takes up the difference:
   *  it is the one part that scrolls. A card that needs more grows the box, and the box keeps that
   *  height too, so the next smaller card does not bring its top back down. A search lets go, because
   *  a shorter list is a smaller box. */
  const [height, setHeight] = useState<number | null>(null);
  /** How much of the list a held box keeps, so a card that grew cannot squeeze it to nothing: past
   *  that, the box grows by what the card still needs, and only a box at its cap takes more from the
   *  list. */
  const [floor, setFloor] = useState(0);
  /** Room under the list's last row, for a list scrolled near its end when a card smaller than the one
   *  it replaces gives the list the difference: with nothing more to show, the browser pulls the
   *  scroll back and every row comes down under the pointer. */
  const [slack, setSlack] = useState(0);
  /** A model has just been picked here: until the highlight moves or the search changes, ←/→ in the
   *  search field step that model's level, which is what the keyboard reaches for next. */
  const [tuning, setTuning] = useState(false);
  /** A pick that would move the session to another agent, waiting on the person's yes; then the
   *  switch in flight, and what it answered if it failed. */
  const [asking, setAsking] = useState<{ row: ModelRow; harness: AgentKind } | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useAutoHideScrollbar(list);
  // Once PLACED, not at mount: until then the picker is `visibility: hidden`, which takes no focus.
  const focusedIn = useRef(false);
  useEffect(() => {
    if (!pos || focusedIn.current) return;
    focusedIn.current = true;
    search.current?.focus();
  }, [pos]);
  /* Raised to whatever the held box grows to, and never lowered. Watched through the box's own size
     rather than on this component's renders, so a sign-in panel that grew inside the account section
     raises it too. */
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight((h) => (h !== null && el.offsetHeight > h ? el.offsetHeight : h)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  const queried = useMemo(() => filterRows(held, query), [held, query]);
  const groups = useMemo(() => groupRows(queried, { query, kind: opened.kind }), [queried, query, opened.kind]);
  const shown = useMemo(() => flatten(groups), [groups]);
  /** Matches this session can no longer switch to — left out of the list, and said so. */
  const locked = queried.filter((r) => r.blockedReason).length;
  // Numbered by position in the list, so the badges read 1, 2, 3 down the page.
  const shortcuts = useMemo(() => shown.filter((r) => r.favorite).slice(0, MAX_SHORTCUTS), [shown]);
  const cur = activeKey === null && query === "" ? -1 : Math.max(0, shown.findIndex((r) => r.id === activeKey));
  const activeRow = shown[cur];
  const routeOf = (r: ModelRow): AgentKind => (routes[r.id] && r.harnesses.includes(routes[r.id]!) ? routes[r.id]! : r.kind);
  const waysOf = (r: ModelRow): AgentKind[] => (r.alternates.length > 0 ? [r.kind, ...r.alternates] : []);

  /* The pointer takes the highlight only once it MOVES (MentionPicker's rule): Chromium sends a resting
     pointer mouse events whenever rows move under it, and a row the pointer lit is never scrolled, or a
     pointer resting in a faded band would walk the highlight down the list a row at a time. */
  const pointerAt = useRef<{ x: number; y: number } | null>(null);
  const pointed = useRef<string | null>(null);
  const pointAt = (r: ModelRow) => (e: ReactMouseEvent) => {
    const at = pointerAt.current;
    pointerAt.current = { x: e.screenX, y: e.screenY };
    if (at === null || (at.x === e.screenX && at.y === e.screenY)) return;
    pointed.current = r.id;
    setActiveKey(r.id);
  };

  // The current model in view the moment the list can be measured: centred on the first placement,
  // then only nudged as the keyboard walks the highlight past an edge.
  const placed = useRef(false);
  const activeId = activeRow?.id;
  useLayoutEffect(() => {
    const row = activeId && document.getElementById(`mp-${activeId}`);
    const box = list.current;
    if (!row || !box || !pos) return;
    if (activeId === pointed.current) { placed.current = true; return; }
    if (!placed.current) {
      placed.current = true;
      const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
      box.scrollTop += r.top - b.top - (b.height - r.height) / 2;
      return;
    }
    row.scrollIntoView?.({ block: "nearest" });
  }, [activeId, pos]);

  /* The box holds its height from here on (`height`), and the list gets room under its last row for
     the part of the box below it that is about to be replaced — at most the whole of it. */
  const hold = (replaced?: string) => {
    const box = ref.current?.offsetHeight ?? 0;
    if (height === null && box > 0) {
      setHeight(box);
      setFloor(Math.min(wrap.current?.offsetHeight ?? 0, LIST_FLOOR));
    }
    let below = 0;
    if (replaced) ref.current?.querySelectorAll<HTMLElement>(replaced).forEach((el) => { below += el.offsetHeight; });
    const l = list.current;
    if (l && below > 0) setSlack((was) => was + Math.max(0, below - (l.scrollHeight - l.clientHeight - l.scrollTop)));
  };

  /* A pick changes the model and leaves the picker open, so the card under the list can set how the
     new model runs in the same visit (the owner, 10-05). */
  const pick = (row: ModelRow | undefined, harness?: AgentKind) => {
    if (!row || row.blockedReason) return;
    const target = harness && row.harnesses.includes(harness) ? harness : row.kind;
    // Another agent, for a session that has run: it starts fresh, so the card asks before anything moves.
    if (switchAgent && target !== kind) {
      hold(".mp-about, .mp-foot");
      setActiveKey(row.id);
      setTuning(false);
      setSwitchError(null);
      setAsking({ row, harness: target });
      return;
    }
    hold(asking ? ".mp-switch" : ".mp-foot");
    if (!switching) { setAsking(null); setSwitchError(null); }
    setRoutes((rs) => ({ ...rs, [row.id]: target }));
    setActiveKey(row.id);
    setTuning(true);
    // `modelIdOn` re-reads the id for THAT harness rather than re-sending the resolved one: a foreign
    // id is rejected on the wire.
    onPick(target, modelIdOn(row, target) ?? null);
    // The keyboard stays in the search with its words selected, so the next one typed starts afresh
    // and the list stays as it is until then.
    search.current?.focus();
    search.current?.select();
  };
  const confirmSwitch = async () => {
    if (!asking || !switchAgent || switchAgent.busy || switching) return;
    const { row, harness } = asking;
    setSwitching(true);
    setSwitchError(null);
    try {
      await switchAgent.onSwitch(harness, modelIdOn(row, harness) ?? null);
      setRoutes((rs) => ({ ...rs, [row.id]: harness }));
      setAsking(null);
      setTuning(true);
    } catch (e) {
      setSwitchError(e instanceof Error ? e.message : String(e));
    } finally {
      setSwitching(false);
      search.current?.focus();
    }
  };
  const move = (by: number) => {
    pointed.current = null;
    if (!switching) setAsking(null);
    setTuning(false);
    setActiveKey(shown[Math.min(shown.length - 1, Math.max(0, cur + by))]?.id ?? null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "PageDown") { e.preventDefault(); move(8); }
    else if (e.key === "PageUp") { e.preventDefault(); move(-8); }
    // Right after a pick, ←/→ step the picked model's level, as they do on the track.
    else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && tuning && effort && effort.levels.length > 1) {
      e.preventDefault();
      stepLevel(effort, e.key === "ArrowRight" ? 1 : -1);
    }
    // Otherwise they walk the highlighted model's harnesses, where it has more than one; anywhere
    // else they are the search field's own caret keys.
    else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && activeRow && waysOf(activeRow).length > 1) {
      e.preventDefault();
      const ways = waysOf(activeRow);
      const at = ways.indexOf(routeOf(activeRow));
      setRoutes({ ...routes, [activeRow.id]: ways[(at + (e.key === "ArrowRight" ? 1 : ways.length - 1)) % ways.length]! });
    }
    // ⌥↩ stars the highlighted row — the keyboard's path to a star focus never enters.
    else if (e.key === "Enter" && e.altKey) { e.preventDefault(); if (activeRow) onToggleFavorite(activeRow.key); }
    else if (e.key === "Enter" && asking) { e.preventDefault(); void confirmSwitch(); }
    else if (e.key === "Enter") { e.preventDefault(); if (activeRow) pick(activeRow, routeOf(activeRow)); }
    // ⌘1…⌘9 pick a favourite. Free to bind here: the window's ⌘-digit space binding does not run
    // while this search field, focused for the popover's whole life, holds the keyboard.
    else if (e.metaKey && e.key >= "1" && e.key <= "9") { e.preventDefault(); pick(shortcuts[Number(e.key) - 1]); }
  };

  /** Some listed row needs setup, so the strip's room stays for every highlight. */
  const setupShown = shown.some((r) => setupRoutes.has(routeOf(r)));
  /* Tab can put the keyboard on the strip's Copy, and a pointer that then lights another row unmounts
     it: the keys go back to the search rather than to nothing. */
  useLayoutEffect(() => {
    if (focusedIn.current && document.activeElement === document.body) search.current?.focus();
  }, [activeId]);
  const harness = AGENT_META[kind].label;
  const runs = (effort?.levels.length ?? 0) > 0 || !!fast;
  const hasFoot = runs || (overflow?.length ?? 0) > 0 || !!account;
  return (
    <Popover state={popover} className="model-picker" aria-label="Model picker" role="dialog"
      style={{ maxHeight: cap ?? undefined, minHeight: height === null ? undefined : Math.min(height, cap ?? height), "--mp-floor": `${floor}px`, "--mp-slack": `${slack}px` } as CSSProperties}
      data-held={height !== null || undefined} data-eggs={eggs || undefined}>
      <div className="mp-search">
        <Icon name="search" />
        {/* Focused on open because the picker opens for typing — the command palette's bargain. */}
        <input ref={search} type="text" value={query} placeholder="Search models" aria-label="Search models"
          role="combobox" aria-expanded aria-controls="mp-list" aria-activedescendant={activeRow ? `mp-${activeRow.id}` : undefined}
          onChange={(e) => { setQuery(e.target.value); setActiveKey(null); setTuning(false); setHeight(null); pointed.current = null; if (!switching) setAsking(null); }} onKeyDown={onKeyDown} />
        <span className="kbd" aria-hidden="true"><b>⌘M</b></span>
      </div>
      <div ref={wrap} className="mp-list-wrap">
        <ScrollFades scroller={list} />
        <div ref={list} className="mp-list" id="mp-list" role="listbox" aria-label="Models">
          {groups.map((g) => (
            <div key={g.id} id={`mp-group-${g.id}`} className="mp-group" role="group" aria-label={g.label || "Results"}>
              {g.label && <div className="list-head mp-group-label" aria-hidden="true">{g.label}</div>}
              {g.rows.map((r) => {
                const active = r === activeRow;
                const ways = waysOf(r);
                const title = g.byHarness ? AGENT_META[r.kind].label : modelLabel(r);
                const hint = g.byHarness ? agentRowHint(r) : null;
                const n = shortcuts.indexOf(r);
                const context = info[r.key]?.context;
                const about = modelAbout(r, routeOf(r), info);
                const setup = active && setupRoutes.has(routeOf(r)) ? AGENT_SETUP[routeOf(r)] : undefined;
                return (
                  <ListRow key={r.id} id={`mp-${r.id}`} role="option" tabIndex={-1} className="mp-row"
                    aria-selected={r.selected}
                    title={plainCode([about.note, about.setup?.note, about.warning, about.specs, about.billing].filter(Boolean).join("\n"))}
                    aria-label={[g.byHarness ? AGENT_META[r.kind].label : r.label, hint, r.note].filter(Boolean).join(", ")}
                    active={active}
                    onMouseMove={pointAt(r)}
                    // A press keeps the keyboard in the search field, star and routes included: the
                    // picker outlives the click, and the keys it answers next are the field's.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(r, routeOf(r))}>
                    <MakerMark kind={routeOf(r)} />
                    <span className="mp-row-name">{title}</span>
                    {hint && <span className="mp-row-hint">{hint}</span>}
                    {r.note && <span className="mp-row-hint" data-tone="warning">{r.note}</span>}
                    <span className="end mp-row-end">
                      {/* The model's other harnesses, on the row a person is looking at and nowhere
                          else: one click runs it through that one. The lit mark is where Enter goes. */}
                      {active && ways.length > 1 && (
                        <span className="mp-ways" role="group" aria-label={`Run ${r.label} through`}>
                          {ways.map((h) => (
                            <button key={h} type="button" className="mp-way" tabIndex={-1} aria-pressed={h === routeOf(r)}
                              aria-label={`Run ${r.label} through ${AGENT_META[h].label}`} title={`Through ${AGENT_META[h].label}${r.notes[h] ? ` — ${r.notes[h]}` : ""}`}
                              onClick={(e) => { e.stopPropagation(); pick(r, h); }}>
                              <Icon name={AGENT_META[h].icon} size={12} colored />
                            </button>
                          ))}
                        </span>
                      )}
                      {setup && <RowCopy command={setup.command} />}
                      {n >= 0 && <kbd className="mp-kbd">⌘{n + 1}</kbd>}
                      {/* On the row under the pointer, and on a starred one — never a column of
                          hollow stars down the whole list. Starring a model is not choosing it. */}
                      {(active || r.favorite) && (
                        <button type="button" className="mp-star" tabIndex={-1} aria-pressed={r.favorite}
                          aria-label={r.favorite ? `Unfavourite ${r.label}` : `Favourite ${r.label}`}
                          title={r.favorite ? "Unfavourite (⌥↩)" : "Favourite (⌥↩)"}
                          onClick={(e) => { e.stopPropagation(); onToggleFavorite(r.key); }}>
                          <Icon name="star" size={12} />
                        </button>
                      )}
                      {context != null && <span className="meta">{formatContext(context)}</span>}
                      {r.selected && <Icon name="check02" className="tick mp-check" />}
                    </span>
                  </ListRow>
                );
              })}
            </div>
          ))}
          {shown.length === 0 && (
            <div className="mp-empty">{locked > 0
              ? `No ${harness} model matches “${query.trim()}” — this session has already run, so other agents’ models are not offered.`
              : `No models match “${query.trim()}”.`}</div>
          )}
          {shown.length > 0 && !query.trim() && locked > 0 && (
            <p className="mp-locked">This session has already run on {harness}, so other agents’ models are not offered.</p>
          )}
        </div>
      </div>
      {asking && switchAgent ? (
        <SwitchAsk agent={AGENT_META[asking.harness].label} from={harness} busy={switchAgent.busy} switching={switching} error={switchError}
          onCancel={() => { setAsking(null); setSwitchError(null); search.current?.focus(); }}
          onSwitch={() => void confirmSwitch()} />
      ) : <>
        {/* Price and description ride each row's tooltip; the strip is drawn only where a listed route's
            ACP server cannot start yet. While one is listed, the strip's box stays, empty for the other
            rows: hover moves the highlight, and a box that came and went with it would move the rows
            under the pointer. A press keeps the keyboard in the search, as the rows do. */}
        {setupShown && (
          <div className="mp-about" onMouseDown={(e) => e.preventDefault()}>
            {activeRow && setupRoutes.has(routeOf(activeRow)) && <SetupStrip route={routeOf(activeRow)} />}
          </div>
        )}
        {hasFoot && (
          <div className="mp-foot">
            {/* Nothing on this surface closes it: the model, the level, fast mode and a folded chip's
                choice are settings on the card you are looking at, and each answers in place. */}
            {runs && <RunCard effort={effort} fast={fast} model={name} />}
            {(overflow ?? []).map((g) => <Segments key={g.label} label={g.label} items={g.items} />)}
            {/* The box keeps its height as the list opens, and the models above give way to it. */}
            {account && <AccountSection control={account} onGrow={() => hold()} />}
          </div>
        )}
      </>}
    </Popover>
  );
}

/**
 * The step the highlighted route still needs before its ACP server starts, in two lines, and its
 * command to copy. Fixed in height, because the popover grows UPWARD from the chip: a strip that took
 * a line more for one row than the next would move every row above it, and the row under the pointer
 * with them. So the picker draws the box, and this fills it.
 */
function SetupStrip({ route }: { route: AgentKind }) {
  const { note, command } = AGENT_SETUP[route]!;
  return (
    <>
      <p className="mp-about-note" data-tone="warning"><Icon name="alert" size={12} />{withCode(note)}</p>
      <CommandCopy command={command} />
    </>
  );
}

/** The setup command's copy on the highlighted row, beside its star: the pointer's way to it. The
 *  keyboard's is the strip's own Copy, which Tab reaches. */
function RowCopy({ command }: { command: string }) {
  const [copied, copy] = useCopied();
  return (
    <button type="button" className="tool-copy mp-copy" tabIndex={-1} aria-label="Copy setup command"
      title={copied ? "Copied" : `Copy ${command}`} data-copied={copied || undefined}
      onClick={(e) => { e.stopPropagation(); copy(command); }}>
      <Icon name="copy" size={12} className="copy-icon" />
      <Icon name="check" size={12} className="copied-icon" />
    </button>
  );
}

/**
 * The one question a switch of agents asks, where the picked model's card would be: the new agent
 * starts fresh with a summary of this conversation, and that is worth a yes before it happens. While
 * a turn runs it says what the switch is waiting on instead of offering one the server would refuse.
 */
function SwitchAsk({ agent, from, busy, switching, error, onCancel, onSwitch }: {
  agent: string; from: string; busy: boolean; switching: boolean; error: string | null;
  onCancel: () => void; onSwitch: () => void;
}) {
  const note = error ?? (busy ? `${from} is still working. Stop the turn or let it finish, then switch.`
    : switching ? `Writing a summary of this conversation for ${agent}…`
    : "It starts fresh with a summary of this conversation.");
  return (
    <div className="mp-switch" role="group" aria-label={`Switch to ${agent}`}>
      <p className="mp-switch-title">Switch to {agent}?</p>
      <p className="mp-switch-note" data-tone={error ? "warning" : undefined} aria-live="polite">{note}</p>
      {/* A press keeps the keyboard in the search, as the rows do: Return there is Switch. */}
      <div className="mp-switch-actions" onMouseDown={(e) => e.preventDefault()}>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn primary" disabled={busy || switching} onClick={onSwitch}>{switching ? "Switching…" : "Switch"}</button>
      </div>
    </div>
  );
}

/**
 * Which login the session's agent runs on, as one well in the foot: "Account" and the one in force.
 * Opened, the well holds the agent's accounts in that place instead, each once as a row of one kind —
 * its name and the email its CLI says it is signed in as, or "CLI sign-in" for the CLI's own folder
 * before it has said one — the current one ticked, with "Add account…" last, so the account in force
 * is never named twice. Adding runs the CLI's own sign-in in a new folder and follows it in the same
 * well — the page, a code if the page shows one — and the list comes back with the account in it.
 */
function AccountSection({ control, onGrow }: { control: AccountControl; onGrow: () => void }) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  /** Opened from the keyboard: the trigger it was on is gone, so the keyboard goes to the ticked row. */
  const [byKey, setByKey] = useState(false);
  const current = control.accounts.find((a) => a.id === control.current) ?? null;
  const signIn = adding ? control.signInOf(adding) : undefined;
  const live = signInLive(signIn) ? signIn : null;
  // A sign-in that ended puts the list back, with what happened said where the row was.
  useEffect(() => {
    if (!adding || !signIn || live) return;
    setAdding(null);
    setError(signIn.state === "failed" ? "The sign-in didn't finish. Try again from Settings ▸ Engines." : null);
  }, [adding, signIn, live]);
  // A press anywhere else on the picker puts the list away; one outside the picker closes the picker.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);
  // The list and the trigger take each other's place, so the keyboard is handed across each way.
  useEffect(() => {
    if (!byKey) return;
    box.current?.querySelector<HTMLElement>(open ? '[aria-selected="true"]' : ".mp-account-head")?.focus();
  }, [open, byKey]);
  const act = async (work: () => Promise<void>) => {
    setError(null);
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const pick = (id: string) => {
    setOpen(false);
    if (id !== control.current) void act(() => control.onPick(id));
  };
  return (
    <div className="mp-account" role="group" aria-label="Account">
      {live && adding ? (
        <AccountSignInSteps signIn={live} name={control.accounts.find((a) => a.id === adding)?.label ?? "the new account"}
          onCode={(code) => control.onCode(adding, code)} onCancel={() => { setAdding(null); control.onCancel(adding); }} />
      ) : (
        <div className="mp-account-well" ref={box} data-open={open || undefined}>
          {open ? (
            <div className="mp-account-list" role="listbox" aria-label="Accounts">
              {control.accounts.map((a) => (
                <button key={a.id} type="button" role="option" aria-selected={a.id === control.current} className="mp-account-row"
                  title={accountName(a)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(a.id)}>
                  <span className="mp-account-name">{a.label}</span>
                  {a.email ? <span className="mp-account-email">{a.email}</span>
                    : a.configDir === null && <span className="mp-account-email">CLI sign-in</span>}
                  {a.signedIn === false && <span className="mp-row-hint" data-tone="warning">Signed out</span>}
                  {a.id === control.current && <Icon name="check" size={14} className="mp-check" />}
                </button>
              ))}
              <button type="button" className="mp-account-row mp-account-add" onMouseDown={(e) => e.preventDefault()}
                onClick={() => { setOpen(false); void act(async () => { setAdding(await control.onAdd()); }); }}>
                <Icon name="add" size={14} />Add account…
              </button>
            </div>
          ) : (
            <ListRow as="button" type="button" className="mp-account-head" aria-expanded={false} aria-haspopup="listbox"
              title={current ? accountName(current) : undefined} onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => { onGrow(); control.onOpen(); setByKey(e.detail === 0); setOpen(true); }}>
              <Icon name="user" className="hi" />
              Account
              <span className="end mp-account-cur"><span className="mp-account-name">{current?.label ?? "Default"}</span><Icon name="chevronDown" size={14} /></span>
            </ListRow>
          )}
        </div>
      )}
      {error && <p className="mp-account-note" data-tone="warning">{error}</p>}
    </div>
  );
}

/** Each row wears its agent's own mark, in the vendor's colour where the vendor declares one: the
 *  same marks the model chip and the route segments draw. A vendor with no colour stays in ink. */
function MakerMark({ kind }: { kind: AgentKind }) {
  return <Icon name={AGENT_META[kind].icon} className="hi mp-row-mark" colored />;
}

function Segments({ label, items }: { label: string; items: OverflowGroup["items"] }) {
  return (
    <div className="mp-seg-group" role="group" aria-label={label}>
      <span className="mp-seg-label">{label}</span>
      <div className="seg mp-seg">
        {items.map((it, i) => (
          <button key={i} type="button" className="seg-opt mp-seg-opt" aria-pressed={!!it.checked} data-no-agent={it.noAgent} onClick={it.onSelect}>{it.label}</button>
        ))}
      </div>
    </div>
  );
}

/** Put the level at the `i`th of the model's own, held to the ends of the list. A pointer event
 *  without a position (a synthetic one) names no dot, and changes nothing. */
function setLevel(effort: EffortControl, i: number) {
  if (!Number.isFinite(i)) return;
  const level = effort.levels[Math.max(0, Math.min(effort.levels.length - 1, i))]!;
  if (level.id !== effort.value) effort.onChange(level.id);
}

/** One level up or down from the one in force; from a level nobody chose and the harness never named,
 *  the lightest is the first step. */
function stepLevel(effort: EffortControl, by: number) {
  const { index } = effortCurrent(effort);
  setLevel(effort, index < 0 ? 0 : index + by);
}

/**
 * How the answer is produced — Codex's card, laid into the picker's foot. The bolt is fast mode, the
 * name in the middle is the level in force with the model it is for, the arrow puts the level back to
 * the model's own default, and the track under them has a dot for every level the model takes.
 *
 * Every part is drawn only where it means something: no bolt where Realm cannot ask the harness for
 * fast mode, no track where the harness takes no level, no reset when nothing has been changed.
 */
function RunCard({ effort, fast, model }: { effort?: EffortControl; fast?: FastMode; model: string }) {
  const levels = effort?.levels ?? [];
  const cur = effort && levels.length > 0 ? effortCurrent(effort) : null;
  const def = levels.find((l) => l.id === effort?.defaultId) ?? null;
  const hint = fast ? fastModeHint(fast, model) : null;
  /* Switching fast mode on is a moment: the bolt charges and a glint runs the length of the track,
     the chip catching the same light below. Off is quiet. Read from the request the session holds, so
     the card answers whatever switched it — the bolt, the keyboard, another window — and opening the
     picker on a session already asking for it plays nothing. */
  const bolt = useRef<HTMLSpanElement>(null);
  const [glint, setGlint] = useState(0);
  const wasOn = useRef(fast?.on ?? false);
  useEffect(() => {
    const on = fast?.on ?? false;
    const switchedOn = on && !wasOn.current;
    wasOn.current = on;
    if (!switchedOn || motionHeld()) return;
    setGlint((n) => n + 1);
    return replay(bolt.current, "data-charge", "", "rl-bolt-charge");
  }, [fast?.on]);
  // A refusal of a turn that DID ask is a warning; everything else on this line is information.
  const refused = !!fast && fast.on && fast.state !== null && fast.state !== "on" && !fastModeUntried(fast);
  const unavailable = fast?.availability.state === "unavailable";
  return (
    <>
      {effort && levels.length > 1 && (
        <>
          <div className="hr" />
          <div className="eff mp-run">
            <div className="eff-head">
              <span className="l">Effort</span>
              <span className={`v mp-run-level${cur?.choice && levelFx(cur.choice.id).lv === "max" ? " shimmer" : cur?.choice && levelFx(cur.choice.id).lv === "ultra" ? " rainbow-text" : ""}`} data-unset={cur && !cur.choice ? "" : undefined}>{cur ? cur.choice?.label ?? "Default" : ""}</span>
              {cur?.chosen && effort.value !== effort.defaultId && (
                <button type="button" className="mp-run-reset" aria-label="Reset effort"
                  title={def ? `Back to ${model}’s default, ${def.label}` : "Back to the model’s own default"}
                  onClick={() => effort.onChange(null)}>
                  <Icon name="undo" size={14} />
                </button>
              )}
            </div>
            <EffortTrack effort={effort} glint={glint} />
          </div>
        </>
      )}
      {fast && (
        <>
          <div className="hr" />
          {/* data-no-agent: fast mode bills the person's plan at a higher rate for the same work, a
              spend an agent driving the window does not get to choose. */}
          <ListRow as="button" type="button" data-no-agent="fast mode" className={`fastrow mp-fastrow${fast.on && !unavailable ? " on-fx" : ""}${fast.on && !unavailable && levelFx(effort ? effortCurrent(effort).choice?.id : null).lv === "ultra" ? " rb" : ""}`} data-on={fast.on && !unavailable ? "" : undefined} aria-label="Fast mode"
            aria-pressed={fast.on && !unavailable} aria-disabled={unavailable || undefined} title={fastModeTitle(fast, model)}
            onClick={() => { if (!unavailable) fast.onChange(!fast.on); }}>
            <span ref={bolt} className={`hi mp-bolt${fast.on && !unavailable ? " bolt" : ""}`}><Icon name="flash" /></span>
            Fast mode
            <span className="info" data-tone={hint && (refused || unavailable) ? "warning" : undefined} title={hint ?? undefined}><Icon name="info" size={14} /></span>
            <span className="end"><span className={`mp-switch-pill${fast.on && !unavailable ? " on" : ""}`} /></span>
          </ListRow>
          {/* What a refused or unavailable ask means, said where it happened; every other line is the info mark's hover. */}
          {hint && (refused || unavailable) && <p className="mp-fast-note" data-tone="warning">{hint}</p>}
        </>
      )}
    </>
  );
}

/** A canvas the shared loop in effort-charge.ts draws into while it is mounted. */
function FxCanvas({ fx, className, n }: { fx: string; className?: string; n?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => (ref.current ? attachFx(ref.current) : undefined), []);
  return <canvas ref={ref} className={className} data-fx={fx} data-n={n} aria-hidden="true" />;
}

/**
 * The level as a track: a stop for every level the model takes, the knob on the one in force and the
 * fill up to it. A slider for the keyboard — ←/→ (and ↑/↓) step a level, Home and End go to the ends —
 * and for the pointer a press or a drag lands on the nearest stop. A level the session never chose and
 * the harness never named has no knob at all: there is nothing to point at.
 *
 * One energy level drives every effect (10-model-picker): `data-energy` on the track is the number the
 * `energy` canvas eases toward, and `lv-*` carries the CSS half. `glint` counts fast mode being
 * switched on, and each count runs one pass of light along the whole track.
 */
function EffortTrack({ effort, glint = 0 }: { effort: EffortControl; glint?: number }) {
  const { levels } = effort;
  const cur = effortCurrent(effort);
  const { lv, energy } = levelFx(cur.choice?.id);
  const ref = useRef<HTMLDivElement>(null);
  const span = levels.length - 1;
  const set = (i: number) => setLevel(effort, i);
  // The stop nearest the pointer, along the run between the first and the last, which starts and ends
  // half the track's height in from each end.
  const nearest = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const inset = r.height / 2;
    return Math.round(((clientX - r.left - inset) / Math.max(1, r.width - inset * 2)) * span);
  };
  // The spectrum layer spans the whole track, so the fill can grow over it without the canvas resizing.
  useLayoutEffect(() => { ref.current?.style.setProperty("--tw", `${ref.current.offsetWidth}px`); }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
    if (step !== 0) { e.preventDefault(); stepLevel(effort, step); }
    else if (e.key === "Home") { e.preventDefault(); set(0); }
    else if (e.key === "End") { e.preventDefault(); set(span); }
  };
  const at = cur.index < 0 ? 0 : cur.index / span;
  return (
    <div ref={ref} className={`track mp-track lv-${cur.index < 0 ? "calm" : lv}`} role="slider" tabIndex={0} aria-label="Effort"
      aria-valuemin={0} aria-valuemax={span} aria-valuenow={Math.max(0, cur.index)} aria-valuetext={cur.choice?.label ?? "Default"}
      data-effort={cur.chosen ? cur.choice?.id : undefined} data-energy={cur.index < 0 ? 0 : energy}
      style={{ "--at": at } as CSSProperties}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); set(nearest(e.clientX)); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture?.(e.pointerId)) set(nearest(e.clientX)); }}>
      {cur.index >= 0 && <div className="glow" aria-hidden="true" />}
      {cur.index >= 0 && (
        <div className="fill mp-track-fill">
          <div className="l-max"><i className="sa" /><i className="sc" /><i className="sb" /></div>
          <div className="l-ultra">{lv === "ultra" && <FxCanvas fx="spectrum" />}</div>
        </div>
      )}
      {levels.map((l, i) => (
        <span key={l.id} className={`stop mp-track-dot${i <= cur.index ? " in" : ""}`} data-passed={i <= cur.index || undefined}
          style={{ "--f": i / span } as CSSProperties} />
      ))}
      {/* Keyed by the count, so each switch-on mounts a fresh pass rather than replaying a finished one. */}
      {glint > 0 && <span key={glint} className="mp-track-glint" aria-hidden="true" />}
      {/* Only the heavy levels throw anything off, so only they hold a canvas: a level below them
          leaves nothing drawing (the owner, 12-04: Max's wind kept going after a drop to Medium). */}
      {cur.index >= 0 && HEAVY_EFFORTS.has(lv) && <FxCanvas fx="energy" className="fxc" />}
      {cur.index >= 0 && (
        <div className="knob mp-track-knob">
          <i className="k-halo" /><i className="k-rim" /><i className="k-ring" /><i className="k-face" />
        </div>
      )}
    </div>
  );
}
