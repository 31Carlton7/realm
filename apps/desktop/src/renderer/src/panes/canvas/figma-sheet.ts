import { figmaLink, type FigmaJob, type FigmaLookResult, type FigmaPick, type FigmaReport, type LibraryListing } from "@realm/contracts";
import { thisComputer } from "../../platform";

/** Where Figma makes a personal access token, opened in the person's own browser. */
export const FIGMA_TOKENS_PAGE = "https://www.figma.com/settings";

/** The two scopes an import needs, by the names Figma's token dialog gives them. */
export const FIGMA_SCOPES = ["File content", "Library content"] as const;

/** Past this many things to pick, the list gets a search field. */
export const PICKS_BEFORE_SEARCH = 12;

export type SheetView = "connect" | "pick" | "working" | "done";

/** A job still under way: it holds the sheet on Working and the Library's row on its progress. */
export const isRunning = (job: FigmaJob | null): boolean => job?.state === "running" || job?.state === "waiting";

/** Which of the four the sheet shows: Connect until a token is kept, then the job's, else Pick. */
export function sheetView(connected: boolean, job: FigmaJob | null, seen: string | null): SheetView {
  if (isRunning(job)) return "working";
  if (job?.state === "done" && job.job !== seen) return "done";
  return connected ? "pick" : "connect";
}

/** "1 component", "3 screens". */
export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const isComponent = (p: FigmaPick) => p.kind !== "frame";

/** "12 components and 3 screens", "1 screen", or "" for nothing. */
export function pickedPhrase(components: number, screens: number): string {
  return [components ? count(components, "component") : "", screens ? count(screens, "screen") : ""].filter(Boolean).join(" and ");
}

/** What the import button says for what is ticked. */
export function bringLabel(look: FigmaLookResult, ticked: ReadonlySet<string>): string {
  const picks = allPicks(look).filter((p) => ticked.has(p.id));
  const phrase = pickedPhrase(picks.filter(isComponent).length, picks.filter((p) => !isComponent(p)).length);
  return phrase ? `Bring in ${phrase}` : "Bring in";
}

/** Every pick on every page, once each, the linked node included when it is on no page's top level. */
export function allPicks(look: FigmaLookResult): FigmaPick[] {
  const seen = new Map<string, FigmaPick>();
  for (const page of look.pages) for (const p of page.picks) if (!seen.has(p.id)) seen.set(p.id, p);
  if (look.linked && !seen.has(look.linked.id)) seen.set(look.linked.id, look.linked);
  return [...seen.values()];
}

/** The pages as the sheet lists them: components first, then frames, each narrowed by every word typed. */
export function pickPages(look: FigmaLookResult, query: string): { id: string; name: string; components: FigmaPick[]; frames: FigmaPick[] }[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const match = (p: FigmaPick) => words.every((w) => p.name.toLowerCase().includes(w));
  return look.pages
    .map((page) => ({ id: page.id, name: page.name, components: page.picks.filter((p) => isComponent(p) && match(p)), frames: page.picks.filter((p) => !isComponent(p) && match(p)) }))
    .filter((page) => page.components.length + page.frames.length > 0);
}

/** What is ticked when a file is first looked at: the node the link points at, and nothing else. */
export const firstTicked = (look: FigmaLookResult): Set<string> => new Set(look.linked ? [look.linked.id] : []);

/** "390 × 844", or nothing when Figma gave no size. */
export const sizeOf = (p: FigmaPick): string => (p.width !== null && p.height !== null ? `${Math.round(p.width)} × ${Math.round(p.height)}` : "");

/** The one sentence of a finished import. */
export function doneSentence(job: FigmaJob): string {
  const r = job.result!;
  const components = r.reports.filter((x) => x.kind === "component" && x.outcome !== "gone").length;
  const phrase = pickedPhrase(components, r.cards.length);
  if (!phrase) return "Nothing new came in.";
  return `${phrase} ${components + r.cards.length === 1 ? "is" : "are"} on your board.`;
}

export type DoneRow = { key: string; name: string; why: string; node?: string };
export type DoneGroup = { title: string; rows: DoneRow[]; take?: boolean };

/**
 * What a person needs to know about a finished import, a group per kind and a row per thing, in the
 * order the sheet lists them. Kinds with nothing in them are left out, so a clean import has none.
 */
export function doneGroups(job: FigmaJob): DoneGroup[] {
  const reports = job.result?.reports ?? [];
  const picture: DoneRow[] = [];
  for (const r of reports) {
    if (r.score?.kind === "picture") picture.push({ key: `p${r.node}`, name: r.name, why: r.score.why });
    for (const i of r.islands) picture.push({ key: `i${r.node}${i.node}`, name: `${r.name}, ${i.name}`, why: i.reason });
  }
  const fonts = new Map<string, string[]>();
  for (const r of reports) for (const f of r.fontsMissing) fonts.set(f, [...(fonts.get(f) ?? []), r.name]);
  const groups: DoneGroup[] = [
    { title: "Came in as a picture", rows: picture },
    { title: `Fonts ${thisComputer()} does not have`, rows: [...fonts].map(([font, names]) => ({ key: `f${font}`, name: font, why: `Used by ${names.join(", ")}. A stand-in draws it until it is installed.` })) },
    { title: "Kept as you changed it", take: true, rows: reportRows(reports, "kept", "Changed here since the last import, so Realm kept your version.") },
    { title: "Gone from Figma and kept", rows: reportRows(reports, "gone", "Figma no longer has it, so Realm kept the copy here.") },
    { title: "Could not stay linked", rows: reports.flatMap((r) => r.unlinked.map((u) => ({ key: `u${r.node}${u.node}`, name: `${r.name}, ${u.name}`, why: u.reason }))) },
    { title: "Also", rows: (job.result?.notices ?? []).map((n) => ({ key: `n${n}`, name: "", why: n })) },
  ];
  return groups.filter((g) => g.rows.length > 0);
}

function reportRows(reports: readonly FigmaReport[], outcome: FigmaReport["outcome"], why: string): DoneRow[] {
  return reports.filter((r) => r.outcome === outcome).map((r) => ({ key: `${outcome}${r.node}`, name: r.name, why, node: r.node }));
}

/** A Figma link pasted onto the board, or null for anything else. */
export function pastedFigmaLink(text: string): string | null {
  const t = text.trim();
  return t && !/\s/.test(t) && figmaLink(t) ? t : null;
}

/** A link to the file a library was imported from, read from the library's source, for Take Figma's. */
export function libraryLink(listing: readonly LibraryListing[], id: string): string | null {
  const key = (listing.find((l) => l.id === id)?.source as { kind: string; file?: unknown } | undefined)?.file;
  return typeof key === "string" ? `https://www.figma.com/design/${key}/` : null;
}

/**
 * Where a library from Figma came from, as the Library panel says it beside the library's name: Figma,
 * as Realm's kits say Realm, with the file, its version and its licence in the title text.
 */
export function figmaSource(library: LibraryListing): { label: string; title: string } | null {
  const source = library.source as { kind: string; version?: string };
  if (source.kind !== "figma") return null;
  const licence = library.license.scope === "user-import" ? `licensed for use on ${thisComputer()} only` : "kept with this board";
  return { label: "Figma", title: [`From the Figma file ${library.name}`, source.version ? `version ${source.version}` : "", licence].filter(Boolean).join(", ") + "." };
}
