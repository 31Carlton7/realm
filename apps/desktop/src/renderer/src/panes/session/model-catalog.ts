import { AGENT_FAST_MODE, AGENT_META, AGENT_MODELS, AGENT_NOTES, AGENT_SETUP, DEFAULT_MODEL_LABEL, MODEL_NOTES, SELECTABLE_AGENT_KINDS, canonicalModelKey, fastSupportKey, formatContext, formatPrice, type AgentKind, type ModelInfo } from "@realm/contracts";
import { sessionModelId, sessionModelLabel, type EffortChoice, type EffortOptions } from "@realm/view";
import { agentAvailability, availabilityNote } from "../../state/agent-availability";
import type { AgentProbe } from "../../state/store";

/**
 * Everything Realm knows about the models a session could be put on, as plain functions over plain
 * data: which models exist and which harness would run each (`modelRows`), how a list of them reads
 * (`filterRows`, `groupRows`, `modelLabel`), what each can be asked for (`effortOptions`,
 * `fastModeAvailability`), and what to say about one (`modelAbout`).
 *
 * The prompter's picker is one reader. Anything else that picks a model — a scheduled task's Model
 * row, which is the same picker, and a plan handed to sub-agents on other models — reads the same
 * answers from here, so a model offered in one place is offered, named and routed the same way in
 * every other.
 */

/** One pickable line: a MODEL, and the harness that would run it. */
export type ModelRow = {
  /** `canonicalModelKey(label)`, so the same model reached through two harnesses is one row. Adapter
   *  default rows key `default:<kind>` instead — see `modelRows`. What favourites and the catalog
   *  are keyed by. */
  key: string;
  /** The row's own identity: the React key, the DOM id, what the highlight follows. */
  id: string;
  /** The harness that would run this model if the row were picked — the session's own whenever it
   *  offers the model, so the common pick costs no agent switch. */
  kind: AgentKind;
  /** Every harness that offers this model, in the order they were considered. */
  harnesses: AgentKind[];
  /** The wire id per harness — `null` where that harness means "your own default". Picking a row
   *  transmits `ids[kind]`, and switching harness re-reads this rather than re-sending a foreign id. */
  ids: Partial<Record<AgentKind, string | null>>;
  /** `null` for an agent whose models Realm cannot enumerate — picking it leaves the adapter default. */
  modelId: string | null;
  /** The model's own name, as the harness (or Realm's curated list) gave it. */
  label: string;
  /** The resolved harness's name. */
  agentLabel: string;
  /** "not installed" / "signed out", or null when the CLI is fine (or unprobed). */
  note: string | null;
  /** The same answer for every harness that offers the model, or `NEEDS_SETUP` where it is installed
   *  but its ACP server cannot start yet. */
  notes: Partial<Record<AgentKind, string | null>>;
  /** Harnesses other than `kind` this session could actually be moved onto to run the model — every
   *  other route while the agent may still switch, none once it may not. These are the row's other
   *  ways to run, offered on the row itself. */
  alternates: AgentKind[];
  /** Why this row cannot be picked right now; `null` when it can. */
  blockedReason: string | null;
  /** The model this session is actually on: at most one row, and none while nothing has said which
   *  model an un-pinned session runs. */
  selected: boolean;
  /** Starred by the user (persisted as canonical keys, so a favourite survives a harness switch). */
  favorite: boolean;
};

/**
 * Every model the user could put behind this session — one row per MODEL, not per (harness, model).
 *
 * The rows are model-first because that is the question the user is actually asking. Realm reaches
 * Claude Fable 5.1 through the `claude` CLI and through Cursor's ACP, and listing it twice made the
 * picker read as though those were two different models. Now they are one row that remembers both
 * routes (`harnesses`, `ids`), and `kind` names the route it would take.
 *
 * Three rules carry the weight:
 *
 * - **The session's own harness wins the tie.** If the current harness offers the model, the row
 *   resolves to it, so picking costs no agent switch. Only a model this harness cannot run resolves
 *   elsewhere — preferring a harness that is installed and signed in, then declaration order (which
 *   puts the vendor's own CLI ahead of a proxy: Fable through `claude`, not through Cursor).
 * - **Agents with no enumerable model list still get a row.** Codex and Cursor report no models until
 *   probed, and a provider you cannot enumerate is still one you can pick — the row names the
 *   adapter's own frontier default (`DEFAULT_MODEL_LABEL`) and picks the harness alone. These rows
 *   are deliberately NOT deduped across harnesses: "the Cursor default" and "the Codex default" are
 *   different things that happen to be described the same way.
 * - **A model no reachable harness can run is marked, with the reason.** `sessions.setAgent` refuses
 *   once a session has any event, because a transcript, a providerSessionId and a resume are all tied
 *   to the agent that produced them. `groupRows` leaves those rows out and the picker says why in one
 *   line, rather than drawing a list of models nobody can choose. Where the session can still move by
 *   handing over (`handoff`, `sessions.switchAgent`), nothing is marked: every route is offered, and
 *   the picker asks before a pick changes the agent.
 *
 * Availability (`agentProbe`) is reported but never blocking — picking a missing CLI lands on the
 * install card with the exact command, which is somewhere to go; disabling the row hides the fix.
 *
 * Model lists come from THREE sources, most honest first:
 *
 * 1. **The probe's live catalog** (`agentProbe[kind].models`) — ids the provider itself handed over
 *    (Codex `model/list`, Claude's `supportedModels()`, Cursor's ACP `availableModels`). A catalog
 *    that marks its default (`isDefault`) selects that model's row for `model === null`; one that
 *    does not gets a leading DEFAULT row (`modelId: null`, the adapter's own default): a live
 *    catalog's ordering carries no promise that its first entry IS the default the adapter runs un-pinned (Cursor's
 *    catalog leads with "Auto" while an un-pinned session runs Composer — verified live), so
 *    `model === null` selects the explicit default row instead of guessing at index 0.
 * 2. **The static curated list** (`AGENT_MODELS[kind]`) — any kind whose probe has not answered (or
 *    answered without models).
 * 3. **The single DEFAULT_MODEL_LABEL row** — a kind with no list at all.
 *
 * `model === null` means the user has pinned nothing and the adapter is running its own default. The
 * row marked is the one `sessionModelId` names, the same model the chip does: what the session's
 * handshake reported (`ran`), else the catalog's marked default, else the explicit default row. Where
 * none of those is a row — nothing has said yet, or the handshake named a model the list does not
 * carry — the in-force row is still marked: the session's own default row, or its harness's only
 * model, or else a "Default" row added to a curated list, because what runs is the CLI's default and
 * the list says so. The effort and fast-mode answers fall back to what the harness says of its default.
 */
export function modelRows({ kind, model, agentProbe, canSwitchAgent, handoff = false, favorites = [], also = [], ran = null }: {
  kind: AgentKind; model: string | null; agentProbe: AgentProbe[]; canSwitchAgent: boolean;
  /** The session has run, but can still move to another agent by handing over — a fresh conversation
   *  briefed with a summary of this one. Every route is offered, as before its first message. */
  handoff?: boolean;
  /** Canonical keys the user has starred. */
  favorites?: readonly string[];
  /** Kinds offered after the selectable set: the scripted agent, which a session never offers fresh
   *  but a scheduled task may be put on wherever this Realm runs one — the checks that drive the app
   *  schedule their work on it. */
  also?: readonly AgentKind[];
  /** The model the session's newest handshake reported, which marks the row while none is pinned. */
  ran?: string | null;
}): ModelRow[] {
  // The session's own kind leads, then the rest of the offered set. Leading with it is what makes the
  // tie-break above fall out for free: the first harness to claim a model is the current one whenever
  // it has it. It also covers a kind that is not offered fresh (`fake`), which would otherwise have
  // no row at all.
  const offered: AgentKind[] = [...SELECTABLE_AGENT_KINDS, ...also.filter((k) => !(SELECTABLE_AGENT_KINDS as readonly AgentKind[]).includes(k))];
  const kinds: AgentKind[] = [kind, ...offered.filter((k) => k !== kind)];
  const noteOf = new Map<AgentKind, string | null>(kinds.map((k) => [k, availabilityNote(agentAvailability(k, agentProbe))]));
  // Kept off `note`, which the row prints: the strip and the tooltip say it, on the row a person is on.
  const routeNote = (k: AgentKind): string | null => noteOf.get(k)
    ?? (AGENT_SETUP[k] && agentProbe.find((p) => p.kind === k)?.acpExitCode !== undefined ? NEEDS_SETUP : null);
  const favorite = new Set(favorites);

  // Which id counts as "what this session is running" on its own harness. Null marks the explicit
  // default row where the list has one, and so nothing in a curated list.
  const selectedId = sessionModelId(kind, model, agentProbe, ran);

  const byKey = new Map<string, ModelRow>();
  const rows: ModelRow[] = [];
  for (const k of kinds) {
    // Strictly this kind's own probe entry: rendering kind A's catalog under kind B would offer ids
    // agent B rejects on the wire.
    const probed = agentProbe.find((p) => p.kind === k)?.models ?? null;
    const live = probed !== null && probed.length > 0;
    const models: ReadonlyArray<{ id: string; label: string }> = live ? probed : AGENT_MODELS[k];
    // A kind with no list at all, and the explicit default row a live catalog earns when it does not
    // say which model it runs un-pinned. One that does (Codex, Claude) has that model's own row for
    // its default; a second row under DEFAULT_MODEL_LABEL would name a model the CLI may no longer
    // default to. Both are per-harness by nature, so they never merge with another's default.
    const defaults = models.length === 0 || (live && !probed.some((m) => m.isDefault))
      ? [{ key: `default:${k}`, id: null as string | null, label: DEFAULT_MODEL_LABEL[k] }]
      : [];
    const entries = [
      ...defaults,
      ...models.map((m) => ({ key: canonicalModelKey(m.label), id: m.id as string | null, label: m.label })),
    ];

    for (const e of entries) {
      const existing = byKey.get(e.key);
      if (existing?.harnesses.includes(k)) {
        // One harness listing a model under two ids (Hermes reaches a model through `auto:` and
        // through its vendor): one row, on the id the session runs, else the first listed.
        if (e.id === selectedId) existing.ids[k] = e.id;
        continue;
      }
      if (existing) {
        // A second route to a model already listed: record the id, keep the resolved harness the
        // FIRST claimant gave it — but take the better NAME wherever it comes from. Cursor's catalog
        // labels its models with their bare ids (`claude-fable-5-1`), so a Cursor session that
        // claimed the model first would otherwise show that id where Claude's own list has a real
        // name for the very same model.
        existing.harnesses.push(k);
        existing.ids[k] = e.id;
        existing.notes[k] = routeNote(k);
        if (looksLikeId(existing.label) && !looksLikeId(e.label)) existing.label = e.label;
        continue;
      }
      const row: ModelRow = {
        key: e.key, id: e.key, kind: k, harnesses: [k], ids: { [k]: e.id }, modelId: e.id, label: e.label,
        agentLabel: AGENT_META[k].label, note: noteOf.get(k) ?? null,
        notes: { [k]: routeNote(k) }, alternates: [],
        blockedReason: null, selected: false, favorite: favorite.has(e.key),
      };
      byKey.set(e.key, row);
      rows.push(row);
    }
  }

  // Resolution runs AFTER every harness has been folded in, because "prefer one that is installed"
  // cannot be answered while the row still has routes it has not been told about.
  const switchable = canSwitchAgent || handoff;
  for (const row of rows) {
    const harness = resolveHarness(row.harnesses, { kind, canSwitchAgent: switchable, noteOf });
    if (harness === null) {
      row.blockedReason = `${AGENT_META[row.kind].label} can’t be picked — this session has already run, and a session's agent can only change before its first message.`;
    } else {
      row.kind = harness;
      row.agentLabel = AGENT_META[harness].label;
      row.note = noteOf.get(harness) ?? null;
      row.modelId = row.ids[harness] ?? null;
      // `ids[kind]` exists only for a harness that offers the model, so this already means "on the
      // session's own harness AND running the pinned id".
      row.selected = row.ids[kind] === selectedId;
      // Every other route is somewhere the session could go — while it still can. Once it has run and
      // cannot hand over, `sessions.setAgent` refuses, and a route that would refuse is a click whose
      // only outcome is a rejection.
      row.alternates = switchable ? row.harnesses.filter((h) => h !== harness) : [];
    }
  }
  if (model === null && !rows.some((r) => r.selected)) {
    const key = `default:${kind}`;
    const mine = rows.filter((r) => r.ids[kind] !== undefined);
    const own = byKey.get(key) ?? (mine.length === 1 ? mine[0] : undefined);
    if (own) own.selected = true;
    else {
      const note = noteOf.get(kind) ?? null;
      rows.unshift({
        key, id: key, kind, harnesses: [kind], ids: { [kind]: null }, modelId: null, label: "Default",
        agentLabel: AGENT_META[kind].label, note, notes: { [kind]: routeNote(kind) }, alternates: [],
        blockedReason: null, selected: true, favorite: favorite.has(key),
      });
    }
  }
  return rows;
}

/**
 * Whether a label is a bare wire id rather than a name someone wrote for humans.
 *
 * Lowercase throughout with no spaces is what every raw id looks like (`claude-fable-5-1`,
 * `gpt-5.3-codex`) and what no vendor's written name looks like. Used only to pick between two
 * labels for the SAME model, so a false positive costs nothing: the id was going to be shown anyway.
 */
function looksLikeId(label: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*$/.test(label);
}

/**
 * Which harness would actually run this model — `null` when none may.
 *
 * The current harness wins outright when it offers the model: a pick that changes nothing but the
 * model is always better than one that also swaps the agent underneath. Failing that, and only while
 * the session may still switch agents, prefer a harness with nothing wrong with it, then the order
 * the caller considered them in — which puts the vendor's own CLI ahead of a proxy.
 */
function resolveHarness(harnesses: AgentKind[], { kind, canSwitchAgent, noteOf }: {
  kind: AgentKind; canSwitchAgent: boolean; noteOf: Map<AgentKind, string | null>;
}): AgentKind | null {
  if (harnesses.includes(kind)) return kind;
  if (!canSwitchAgent) return null; // sessions.setAgent refuses; no other route is reachable
  return harnesses.find((h) => (noteOf.get(h) ?? null) === null) ?? harnesses[0] ?? null;
}

/**
 * The wire id a model needs on a given harness. `undefined` means that harness does not offer this
 * model at all, which is the caller's cue to fall back to the harness's own default and say so.
 */
export function modelIdOn(row: ModelRow, harness: AgentKind): string | null | undefined {
  return row.harnesses.includes(harness) ? row.ids[harness] ?? null : undefined;
}

/**
 * A remembered model, if the harness still offers it — else `null`, the harness's own default.
 *
 * Read from the same two lists `modelRows` draws: the probe's live catalog when it has one, else the
 * curated `AGENT_MODELS`. A kind with neither (unprobed, or a harness that cannot enumerate) has
 * nothing to check against, so the id stands as stored and the adapter has the last word on it.
 */
export function usableModel(kind: AgentKind, model: string | null, agentProbe: AgentProbe[]): string | null {
  if (model === null) return null;
  const probed = agentProbe.find((p) => p.kind === kind)?.models ?? null;
  const known: ReadonlyArray<{ id: string }> = probed !== null && probed.length > 0 ? probed : AGENT_MODELS[kind];
  if (known.length === 0) return model;
  return known.some((m) => m.id === model) ? model : null;
}

/** A harness's own default row — "whatever this agent runs when nothing is pinned". */
export const isHarnessDefault = (row: ModelRow): boolean => row.key === `default:${row.kind}`;

/**
 * Search.
 *
 * The query matches the model's name OR the name of ANY harness that could run it — not merely the
 * one the row resolved to. Typing "cursor" therefore answers "what could I get from Cursor"; a model
 * that resolved to the Claude CLI because that is installed is still a model Cursor offers.
 *
 * It deliberately does NOT match model *ids*: `claude-fable-5` would make "5" match everything, and
 * an id the row never displays is not something anyone is typing at.
 */
export function filterRows(rows: ModelRow[], query: string): ModelRow[] {
  const q = query.trim().toLowerCase();
  if (q === "") return rows;
  return rows.filter((r) =>
    r.label.toLowerCase().includes(q) ||
    r.harnesses.some((h) => AGENT_META[h].label.toLowerCase().includes(q)));
}

/** One labelled block of a model list. */
export type RowGroup = {
  /** Stable identity: the React key and the heading's DOM id. */
  id: string;
  /** The heading, or "" for a search's single unlabelled group. */
  label: string;
  rows: ModelRow[];
  /** The harness the heading names. Absent on Favourites, Other agents and a search. */
  kind?: AgentKind;
  /** The rows are agents rather than models — Other agents names each by its harness. */
  byHarness?: boolean;
};

/**
 * The list's shape: favourites, then one group per harness, then every other agent in one group.
 *
 * Grouping by harness is what makes the list teach: reading it top to bottom says "these are the
 * models your Claude CLI runs, these are the ones Codex runs". The session's own harness leads,
 * because `modelRows` builds in that order and first appearance is the order kept.
 *
 * Each model is listed ONCE, under the harness a click would run it through. A model another harness
 * can also run carries that harness on its row instead (`alternates`, drawn as one-click routes), so
 * the choice of harness appears exactly where there is one — a heading per route listed Fable twice
 * and read as two models.
 *
 * An agent that offers nothing but its own default — the ACP agents whose catalog Realm cannot ask —
 * and an agent that is not installed are one row each under "Other agents", named by the agent: a
 * heading over a single row that reads "Default" was eight headings of chrome for eight clicks. The
 * session's own agent is never folded away; it leads under its own name whatever it holds.
 *
 * Rows this session can no longer switch to are left out (see `modelRows`). A search collapses all of
 * it into one unlabelled group, because a filtered list is already an answer.
 */
export function groupRows(rows: ModelRow[], { query, kind }: { query: string; kind: AgentKind }): RowGroup[] {
  const live = rows.filter((r) => !r.blockedReason);
  if (query.trim() !== "") return live.length ? [{ id: "results", label: "", rows: live }] : [];
  const favorites = live.filter((r) => r.favorite);
  const groups: RowGroup[] = favorites.length ? [{ id: "favourites", label: "Favourites", rows: favorites }] : [];
  const byKind = new Map<AgentKind, ModelRow[]>();
  for (const r of live) {
    if (r.favorite) continue; // one row, one place: a starred model is in Favourites, not twice
    const held = byKind.get(r.kind);
    if (held) held.push(r); else byKind.set(r.kind, [r]);
  }
  const others: ModelRow[] = [];
  for (const [k, kindRows] of byKind) {
    const lone = kindRows.length === 1 && isHarnessDefault(kindRows[0]!);
    if (k !== kind && (lone || kindRows[0]!.note === "not installed")) others.push(kindRows[0]!);
    else groups.push({ id: k, label: AGENT_META[k].label, rows: kindRows, kind: k });
  }
  if (others.length) groups.push({ id: "others", label: "Other agents", rows: others, byHarness: true });
  return groups;
}

/** Every row the groups hold, in the order they are drawn — the sequence ↑/↓ walks and the one the
 *  ⌘-digit shortcuts are numbered against. */
export function flatten(groups: RowGroup[]): ModelRow[] {
  return groups.flatMap((g) => g.rows);
}

/**
 * The rows as a picker that is already open shows them: in the order, and through the harness, each
 * had when it opened — with what is LIVE taken from now: which row is ticked, which are starred, and
 * any row that has arrived since, after the rest.
 *
 * A pick leaves the picker open, and a pick can move the session to another harness, which re-sorts
 * `modelRows` — the session's own harness leads, and takes every model it also offers. Read live, the
 * list re-ordered under the pointer that had just pressed it, and Fable under the Claude heading came
 * back wearing Cursor's mark. Held, a pick moves the tick and nothing else, and a row runs through the
 * harness it said it would; the next opening lays the list out for wherever the session is by then.
 */
export function holdRows(live: readonly ModelRow[], opened: readonly ModelRow[]): ModelRow[] {
  const byId = new Map(live.map((r) => [r.id, r]));
  const held: ModelRow[] = [];
  for (const o of opened) {
    const r = byId.get(o.id);
    if (!r) continue;
    byId.delete(o.id);
    held.push(r.blockedReason || r.kind === o.kind || !r.harnesses.includes(o.kind) ? r : throughHarness(r, o.kind));
  }
  return [...held, ...byId.values()];
}

/** `row` resolved through `kind`, which is one of its own harnesses. Its other harnesses stay routes
 *  only while the session may still switch, which is what having alternates at all says. */
const throughHarness = (row: ModelRow, kind: AgentKind): ModelRow => ({
  ...row, kind, agentLabel: AGENT_META[kind].label, note: row.notes[kind] ?? null,
  modelId: row.ids[kind] ?? null, alternates: row.alternates.length > 0 ? row.harnesses.filter((h) => h !== kind) : [],
});

/**
 * A model's name as a list under its harness shows it: "Fable 5.1" beside Claude's mark, not "Claude
 * Fable 5.1" under a heading that already says Claude.
 *
 * Only a word that repeats the harness's name comes off, and only when what follows is itself a word:
 * Claude names its models by family, so "Fable 5.1" is a name, while "Grok 4.6" or "DeepSeek V4 Pro"
 * would leave a bare version standing for a model. Through any other harness the name stays whole —
 * "Claude Fable 5.1" through Cursor is information.
 */
export function modelLabel(row: ModelRow): string {
  const harness = `${AGENT_META[row.kind].label} `;
  if (!row.label.startsWith(harness)) return row.label;
  const rest = row.label.slice(harness.length);
  return /^[A-Za-z]+(\s|$)/.test(rest) ? rest : row.label;
}

/** What a row under "Other agents" says after the agent's name: the model its default runs, where
 *  the harness has a name for it ("Codex, GPT-5.6"), and nothing where that would only be "Default"
 *  or the agent's own name again. */
export function agentRowHint(row: ModelRow): string | null {
  const name = modelLabel(row);
  return name === "Default" || name === AGENT_META[row.kind].label ? null : name;
}

/** What the prompter's chip names: the session's own row, a pinned id no list carries (a model retired
 *  since), or, with none pinned, the default `sessionModelLabel` names from the probe and the model the
 *  session last reported (`ran`) — never silently another model's name. */
export function chipLabel(kind: AgentKind, model: string | null, rows: ModelRow[], agentProbe: readonly AgentProbe[], ran: string | null = null): string {
  if (model === null) return sessionModelLabel(kind, null, agentProbe, ran);
  const selected = rows.find((r) => r.selected);
  return selected ? modelLabel(selected) : model;
}

/** The chip's tooltip, which spells the whole thing out — the model's full name, the harness it runs
 *  through, the level in force and fast mode — for anyone who needs it. */
export const chipTitle = (fullName: string, kind: AgentKind, level: string | null, fast: boolean): string =>
  `${fullName} through ${AGENT_META[kind].label}${level ? ` · ${level} effort` : ""}${fast ? " · fast mode" : ""}`;

// The levels a model takes, and their names, are `@realm/view`'s, so Realm Mobile offers the same ones.
export { effortInForce, effortOptions, formatEffort, type EffortOptions } from "@realm/view";

/** The effort control as the picker draws it: the levels, what the session asked for (null for the
 *  model's own default), and the default by name where it is known. */
export type EffortControl = EffortOptions & {
  value: string | null;
  onChange: (id: string | null) => void;
};

/** The level in force: the session's own when it is one this model takes, else the default where one
 *  is named — with its place on the track, -1 for "the harness's own, unnamed". A level the model does
 *  not take (one set under another model) is not what runs, so it is not what the control shows. */
export function effortCurrent(e: Pick<EffortControl, "levels" | "value" | "defaultId">): { index: number; choice: EffortChoice | null; chosen: boolean } {
  const asked = e.levels.findIndex((l) => l.id === e.value);
  if (asked >= 0) return { index: asked, choice: e.levels[asked]!, chosen: true };
  const fallback = e.levels.findIndex((l) => l.id === e.defaultId);
  return fallback >= 0 ? { index: fallback, choice: e.levels[fallback]!, chosen: false } : { index: -1, choice: null, chosen: false };
}

/** Where an answer about fast mode came from, most direct first. */
export type FastSource = "session" | "catalog" | "remembered";

/**
 * What can honestly be said about fast mode for one model on one harness, before anything has run.
 *
 * - `none` — Realm has no way to ask this harness for it (`AGENT_FAST_MODE`). Draw nothing.
 * - `offered` — the harness said this model can: this session's own handshake, the probe's live
 *   catalog (Codex lists the `priority` tier per model), or the last session that heard the harness
 *   answer for this model (`MODEL_FAST_SUPPORT_KEY`).
 * - `unavailable` — the harness said it cannot; `alternatives` names models on the same harness it
 *   said can, which is the one useful thing to tell someone looking for it.
 * - `unknown` — the harness can be asked, and nothing has said yet. The switch works as a request
 *   and the first turn reports what happened, which is what the picker says.
 */
export type FastAvailability =
  | { state: "none" }
  | { state: "offered"; source: FastSource }
  | { state: "unavailable"; source: FastSource; alternatives: string[] }
  | { state: "unknown" };

/** A model id without its bracketed variant (`claude-opus-5-5[1m]` is the 1M build of `claude-opus-5-5`). */
const baseId = (id: string): string => id.replace(/\[[^\]]*\]$/, "");

/** What the probe's catalog says about fast mode for `model` on `kind` — the marked default for a
 *  session that pinned nothing — or undefined where it says nothing. */
function catalogFast(kind: AgentKind, model: string | null, agentProbe: AgentProbe[]): boolean | undefined {
  const models = agentProbe.find((p) => p.kind === kind)?.models ?? null;
  const m = models?.find((x) => (model === null ? x.isDefault === true : x.id === model));
  return m?.fastMode;
}

/** What is known about one model id on one harness without this session's own handshake. */
function heardFast(kind: AgentKind, model: string | null, agentProbe: AgentProbe[], remembered: Record<string, boolean>): { can: boolean; source: FastSource } | null {
  const catalog = catalogFast(kind, model, agentProbe);
  if (catalog !== undefined) return { can: catalog, source: "catalog" };
  const kept = remembered[fastSupportKey(kind, model)];
  return kept === undefined ? null : { can: kept, source: "remembered" };
}

export function fastModeAvailability({ kind, model, init, agentProbe, remembered, rows }: {
  kind: AgentKind;
  /** What the session asks for — `session.model`, null for the harness's default. */
  model: string | null;
  /** This session's own handshake, where it has one. Only believed while it describes the model the
   *  session still asks for: a pick since then made it an answer about some other model. */
  init?: { model: string; supportsFastMode?: boolean } | null;
  agentProbe: AgentProbe[];
  /** `MODEL_FAST_SUPPORT_KEY`, as the store mirrors it. */
  remembered: Record<string, boolean>;
  /** The rows the alternatives are named from. */
  rows: ModelRow[];
}): FastAvailability {
  if (!AGENT_FAST_MODE[kind]) return { state: "none" };
  const own = init?.supportsFastMode !== undefined && (model === null || baseId(init.model) === model)
    ? { can: init.supportsFastMode, source: "session" as const } : null;
  const said = own ?? heardFast(kind, model, agentProbe, remembered);
  if (!said) return { state: "unknown" };
  if (said.can) return { state: "offered", source: said.source };
  // The model the answer is about, as the tick names it, is never its own alternative.
  const about = sessionModelId(kind, model, agentProbe, init?.model ?? null);
  const alternatives: string[] = [];
  for (const r of rows) {
    const id = r.ids[kind];
    if (id === undefined || id === null || id === about) continue;
    if (heardFast(kind, id, agentProbe, remembered)?.can) alternatives.push(modelLabel({ ...r, kind }));
  }
  return { state: "unavailable", source: said.source, alternatives: alternatives.slice(0, 3) };
}

/**
 * Fast mode as the picker knows it: what the session ASKED for, what the harness last DID, and what
 * can be said about the model before either.
 *
 * The request and the report are separate fields because they disagree routinely — a plan that does
 * not include it, a rate limit, a model swapped mid-session — and a switch that showed only the
 * request would keep claiming a speed the agent is not running at. `state` is null until a turn has
 * finished, which is the honest reading of "nothing has been reported yet" rather than "off".
 */
export type FastMode = {
  /** The session's own switch. */
  on: boolean;
  /** What the last finished turn reported, or null when none has. */
  state: "off" | "cooldown" | "on" | null;
  /** The harness's reason, in its own vocabulary. */
  reason: string | null;
  /** Whether the turn that report describes asked for fast mode, or null where nothing says. */
  requested: boolean | null;
  onChange: (on: boolean) => void;
  availability: Exclude<FastAvailability, { state: "none" }>;
  /** What fast mode buys and costs, in the harness catalog's own words where it has them
   *  (`fastModeTip`) — the bolt's tooltip. */
  tip: string;
};

/**
 * What the bolt's tooltip says fast mode is: Codex's catalog describes its own tier ("1.5x speed,
 * increased usage", which is what Codex's picker shows over its bolt), and for a harness whose catalog
 * says nothing Realm says only what is true of every fast mode it can ask for.
 */
export function fastModeTip(kind: AgentKind, model: string | null, agentProbe: AgentProbe[]): string {
  const m = agentProbe.find((p) => p.kind === kind)?.models?.find((x) => (model === null ? x.isDefault === true : x.id === model));
  return m?.fastDescription ? `Fast mode: ${m.fastDescription}.` : "Fast mode: faster responses, at a higher cost.";
}

/** The harness's reason codes, said out loud. An unrecognised code is shown verbatim rather than
 *  swallowed: a build newer than this one knows something worth passing on. */
const FAST_REASON: Record<string, string> = {
  free: "your plan does not include it",
  preference: "it is turned off in Claude Code's own settings",
  extra_usage_disabled: "extra usage is turned off for this account",
  network_error: "the request to enable it did not get through",
  not_first_party: "this route does not offer it",
  disabled_by_env: "an environment variable turns it off here",
  model_not_allowed: "this model cannot run it",
  sdk_opt_in_required: "this Claude Code build needs it enabled explicitly",
  pending: "it is still being set up",
  unknown: "the harness did not say why",
};

/**
 * Whether the switch has yet to be tried: nothing has been reported, or the last report is about a
 * turn that never asked for fast mode. Switch it on after a turn that ran without it, and that turn's
 * report still says "off", with the harness's reason for a request nobody made — read as a verdict on
 * the switch, it told the user fast mode could not run, about a turn that never asked.
 */
export const fastModeUntried = (f: Pick<FastMode, "state" | "requested">): boolean => f.state === null || f.requested === false;

/** What the last turn's report says about the switch, or null when there is nothing to correct.
 *  Silent in the ordinary cases — asked for and serving, or not asked for at all — because a note
 *  that appears every time is a note nobody reads by the third session. */
export function fastModeNote(f: Pick<FastMode, "on" | "state" | "reason" | "requested">): string | null {
  if (!f.on) return null;
  if (f.state === "on") return null;
  if (fastModeUntried(f)) return "Fast mode starts on the next turn.";
  if (f.state === "cooldown") return "Fast mode is paused by a rate limit — it will resume on its own.";
  return `Fast mode isn’t running: ${FAST_REASON[f.reason ?? "unknown"] ?? f.reason ?? "the harness did not say why"}.`;
}

/** "Opus 5.5", "Opus 5.5 and Sonnet 5", "A, B and C" — the alternatives as a sentence names them. */
const listed = (names: readonly string[]): string =>
  names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;

/**
 * The line under the effort control about fast mode, or null — and it is null unless fast mode is
 * ASKED FOR, because the bolt's tooltip already says everything that is true of an unpressed bolt, and
 * a note that appears every time is a note nobody reads. Asked for, it says what the request will
 * meet: a model that cannot run it (and which can), the first turn that will check, or the report.
 */
export function fastModeHint(f: FastMode, model: string): string | null {
  if (!f.on) return null;
  const a = f.availability;
  if (a.state === "unavailable") {
    return a.alternatives.length === 0 ? `Fast mode isn’t offered on ${model}.`
      : `Fast mode isn’t offered on ${model} — ${listed(a.alternatives)} ${a.alternatives.length === 1 ? "offers" : "offer"} it.`;
  }
  if (a.state === "unknown" && f.state === null) return "Fast mode is asked for — the first turn checks it.";
  return fastModeNote(f);
}

/** The bolt's tooltip: what fast mode is, and what is known about it on this model. */
export function fastModeTitle(f: FastMode, model: string): string {
  const a = f.availability;
  if (a.state === "unavailable") {
    return a.alternatives.length === 0 ? `Fast mode isn’t offered on ${model}.`
      : `Fast mode isn’t offered on ${model} — ${listed(a.alternatives)} ${a.alternatives.length === 1 ? "offers" : "offer"} it.`;
  }
  return a.state === "unknown" ? `${f.tip} The first turn checks whether ${model} can run it.` : f.tip;
}

/** Whether the chip may wear the bolt: asked for, on a model nothing has said cannot run it, and not
 *  refused by the last turn that asked. A chip that kept it there would claim a speed nobody serves. */
export function fastModeShown(f: FastMode): boolean {
  if (!f.on || f.availability.state === "unavailable") return false;
  return !(f.state === "off" && !fastModeUntried(f));
}

/** A route's note where its CLI is installed but its ACP server exits before it answers, and Realm
 *  knows the step that fixes it (`AGENT_SETUP`). */
export const NEEDS_SETUP = "needs setup";

/**
 * What the picker says about a model on a route, in its row's tooltip and, for a setup step, the strip.
 *
 * - `note` — Realm's own line where it has one (`MODEL_NOTES`), the catalog's first sentence where
 *   it does not, and otherwise what the harness that would run it is for.
 * - `setup` — the step the route still needs before its ACP server starts, and its command to copy:
 *   only where the probe found that server exiting (`NEEDS_SETUP`).
 * - `warning` — anything about the route that would surprise someone who picked it: not installed,
 *   signed out, or a structural limit of the harness.
 * - `specs` — context and per-token price where the public catalog quotes them. API LIST prices, so
 *   `billing` (who actually charges for a session on this harness) rides with them.
 */
export function modelAbout(row: ModelRow, route: AgentKind, info: Record<string, ModelInfo>): {
  note: string; setup: { note: string; command: string } | null; warning: string | null; specs: string | null; billing: string;
} {
  const catalog = info[row.key] ?? null;
  const harness = AGENT_META[route].label;
  const availability = row.notes[route] ?? null;
  const warning = availability === "not installed" ? `${harness} isn’t installed — picking it shows how to install it.`
    : availability === "signed out" ? `${harness} is signed out — picking it shows how to sign in.`
    : AGENT_NOTES[route].limits;
  const setup = availability === NEEDS_SETUP ? AGENT_SETUP[route] ?? null : null;
  const note = MODEL_NOTES.get(row.key) ?? catalog?.blurb ?? AGENT_NOTES[route].good;
  const specs = [
    catalog?.context != null ? `${formatContext(catalog.context)} context` : null,
    catalog?.priceIn != null && catalog.priceOut != null ? `${formatPrice(catalog.priceIn)} in · ${formatPrice(catalog.priceOut)} out per Mtok` : null,
  ].filter((s): s is string => s !== null).join(" · ");
  return { note, setup, warning, specs: specs || null, billing: AGENT_NOTES[route].billing };
}
