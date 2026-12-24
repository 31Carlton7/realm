import { fuzzyMatch, type Skill, type SkillOrigin } from "@realm/contracts";

/**
 * The `/` list's Skills section: every skill this space can see, on or off, ranked for what is typed
 * after the slash and grouped by where it came from.
 *
 * A machine easily has six hundred skills (a Realm library and a `~/.claude/skills` of three hundred
 * each), so two things here are about size. The folded names are built once per library rather than
 * per keystroke (`indexSlashSkills`), and the list draws at most `SLASH_SKILL_CAP` rows: past that a
 * person is scrolling, not choosing, and the line under the rows says to keep typing instead.
 */
export const SLASH_SKILL_CAP = 40;

export type SlashSkillEntry = { skill: Skill; id: string; tail: string; name: string; desc: string; source: number };
export type SlashSkillGroup = { key: string; label: string; skills: Skill[] };

/**
 * Where a skill came from, as a head over its rows, and the order the heads stand in. Realm's own
 * library leads, then the agents' own folders, then a plugin's, then the project's, then a folder the
 * person added. Keys come from the server's scan (`discovery.ts`'s USER_DIRS and PROJECT_DIRS).
 */
export function skillSource(origin: SkillOrigin): { key: string; label: string; order: number } {
  if (origin.kind === "library") return { key: "library", label: "Realm skills", order: 0 };
  if (origin.kind === "user") {
    if (origin.key.startsWith("claude")) return { key: "claude", label: "Claude skills", order: 1 };
    if (origin.key.startsWith("codex")) return { key: "codex", label: "Codex skills", order: 2 };
    if (origin.key.startsWith("agents")) return { key: "agents", label: "Agent skills", order: 3 };
    if (origin.key.startsWith("cursor")) return { key: "cursor", label: "Cursor skills", order: 4 };
    return { key: `user:${origin.key}`, label: origin.label, order: 5 };
  }
  if (origin.kind === "plugin") return { key: "plugin", label: "Plugin skills", order: 6 };
  if (origin.kind === "project") return { key: "project", label: "Project skills", order: 7 };
  return { key: `extra:${origin.key}`, label: origin.label, order: 8 };
}

/** The library folded once: a valid skill each, its names lowercased. Rebuilt only when the space's
 *  list changes, so a keystroke reads strings it already has. */
export function indexSlashSkills(skills: readonly Skill[]): SlashSkillEntry[] {
  return skills.filter((s) => s.valid).map((skill) => {
    const id = skill.id.toLowerCase();
    // The unqualified tail (`claude.ui-design` → `ui-design`) is what a person thinks the skill is
    // called, so it is matched as if the root's prefix were not there.
    const tail = id.includes(".") ? id.slice(id.indexOf(".") + 1) : id;
    return { skill, id, tail, name: skill.name.toLowerCase(), desc: skill.description.toLowerCase(), source: skillSource(skill.origin).order };
  });
}

/** Below this a score is not a match on the skill's NAME (`score`): the list shows it, but does not
 *  light it, so Enter on `/compact` still sends `/compact` rather than taking a skill whose
 *  description happens to say "compact". */
export const NAMED_SCORE = 60;
/** At or above this the typed letters START the skill's name (`score`). */
const PREFIX_SCORE = 80;
/** What has to be typed before the description, or a name with letters skipped, is searched: two
 *  letters are inside nearly every description. */
const LOOSE_MIN = 3;

/**
 * How well one skill answers `q` (already lowercased); null is no match. Whole words first, in the
 * order the `+ → Skills` search ranks them (`rankSkill`), then, from three letters, the description
 * as a substring and a fuzzy match on the name, so `uidsn` still finds `ui-design`. Fuzzy over a
 * paragraph would match nearly any query, and a list that answers everything narrows nothing.
 */
function score(e: SlashSkillEntry, q: string): number | null {
  if (e.id === q || e.tail === q || e.name === q) return 100;
  if (e.tail.startsWith(q) || e.name.startsWith(q)) return 80;
  if (e.id.includes(q) || e.name.includes(q)) return 60;
  if (q.length < LOOSE_MIN) return null;
  if (e.desc.includes(q)) return 30;
  const fuzzy = fuzzyMatch(e.tail, q) ?? fuzzyMatch(e.name, q);
  return fuzzy ? 10 : null;
}

/**
 * The rows the `/` list shows for `query`, grouped, capped, and how many more matched.
 *
 * Skills on in this space come first under a head of their own: they are the ones this session's
 * agent already has, and the issue's "already enabled come first". The rest are grouped by source.
 * Typed, each group keeps its best match first and the groups stand in the order of their best match,
 * so the grouping never pushes the best answer below a weaker one of the same kind.
 */
export function slashSkillGroups(index: readonly SlashSkillEntry[], query: string, cap = SLASH_SKILL_CAP): { groups: SlashSkillGroup[]; shown: Skill[]; more: number; named: boolean; prefixed: boolean } {
  const q = query.trim().toLowerCase();
  const hits: Array<{ e: SlashSkillEntry; r: number }> = [];
  for (const e of index) {
    const r = q ? score(e, q) : 0;
    if (r !== null) hits.push({ e, r });
  }
  hits.sort((a, b) => Number(b.e.skill.enabled) - Number(a.e.skill.enabled)
    || (q ? b.r - a.r : a.e.source - b.e.source)
    || (a.e.id < b.e.id ? -1 : a.e.id > b.e.id ? 1 : 0));
  const kept = hits.slice(0, cap);
  const groups = new Map<string, SlashSkillGroup>();
  for (const { e } of kept) {
    const src = e.skill.enabled ? { key: "on", label: "On in this space" } : skillSource(e.skill.origin);
    const g = groups.get(src.key) ?? { key: src.key, label: src.label, skills: [] };
    g.skills.push(e.skill);
    groups.set(src.key, g);
  }
  // Typed, the off groups are reordered by their best hit; the sort above already put each group's
  // best first, and Map keeps first appearance, so this is the order the hits arrived in.
  const ordered = [...groups.values()];
  // `named`: a bare `/`, or a skill matched by its name. Only then does the list light a row unasked.
  // `prefixed`: something was typed and a skill's name starts with it — the stricter bar a `/`
  // mid-sentence has to clear before it lights a row (slash-menu.ts).
  return { groups: ordered, shown: ordered.flatMap((g) => g.skills), more: hits.length - kept.length, named: !q || hits.some((h) => h.r >= NAMED_SCORE),
    prefixed: !!q && hits.some((h) => h.r >= PREFIX_SCORE) };
}

/** How many skills a space remembers as used. */
const RECENT_KEEP = 12;
const recentKey = (spaceId: string): string => `realm.recentSkills:${spaceId}`;

/**
 * The skills last sent in this space, newest first — what a bare `/` leads with. Kept in the window's
 * localStorage, as a video's place is: it is a convenience for the hand, not a record anyone reads,
 * and losing it costs only the order of three rows.
 */
export function recentSkillIds(spaceId: string): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(recentKey(spaceId));
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

/** Put the skills a sent message named at the head of the space's list. */
export function rememberSkillUse(spaceId: string, ids: readonly string[]): void {
  if (ids.length === 0) return;
  const kept = [...new Set([...ids, ...recentSkillIds(spaceId)])].slice(0, RECENT_KEEP);
  try { globalThis.localStorage?.setItem(recentKey(spaceId), JSON.stringify(kept)); } catch { /* storage full or gone */ }
}
