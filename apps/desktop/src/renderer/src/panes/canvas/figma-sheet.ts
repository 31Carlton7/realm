import { figmaDoneLine, figmaLink, figmaShownName, figmaShownNames, pickedPhrase, type FigmaJob, type FigmaLookResult, type FigmaPick, type FigmaReport, type LibraryListing } from "@realm/contracts";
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

export { pickedPhrase };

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

/** The one sentence of a finished import, as the agent's `figma_refresh` says it too. */
export const doneSentence = (job: FigmaJob): string => figmaDoneLine(job.result!);

export type DoneRow = { key: string; name: string; why: string; node?: string };
export type DoneGroup = { title: string; rows: DoneRow[]; take?: boolean };

/** Past this many rows a group of the Done list folds the rest behind "Show all". */
export const DONE_ROWS = 3;

/** Layers that come in as Figma's picture as a matter of course: nothing a person needs to hear about. */
const ORDINARY = new Set(["vector", "boolean operation", "mask", "star", "line", "ellipse", "regular polygon", "rectangle"]);
const FONT = /^font not on this Mac: (.+)$/;

/** Why a layer came in as Figma's picture, as a sentence; null for what is ordinary. */
function islandSentence(reason: string): string | null {
  if (ORDINARY.has(reason) || FONT.test(reason)) return null;
  if (reason === "turned 45 degrees") return "Layers turned at an angle came in as Figma’s pictures, so they cannot be edited here.";
  if (reason === "turned auto layout") return "A turned auto layout frame came in as Figma’s picture, so it cannot be edited here.";
  const blend = /^blend (.+)$/.exec(reason);
  if (blend) return `Layers using the ${blend[1]} blend mode came in as Figma’s pictures.`;
  return `Some layers came in as Figma’s pictures (${reason}).`;
}

/** "Alert", "Alert and Card", "Alert, Card and 3 more". */
function some(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return names.length === 3 ? `${names[0]}, ${names[1]} and ${names[2]}` : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** "Used by 9 components and 2 screens". */
function usedBy(reports: readonly FigmaReport[]): string {
  return pickedPhrase(reports.filter((r) => r.kind === "component").length, reports.filter((r) => r.kind === "screen").length);
}

/** Each report's name as a person reads it: Figma's own, without emoji or version, kept apart from any it would read the same as. */
export function shownNames(reports: readonly FigmaReport[]): (r: FigmaReport) => string {
  const shown = figmaShownNames(reports.map((r) => r.figmaName ?? r.name));
  return (r) => shown.get(r.figmaName ?? r.name) ?? r.name;
}

/**
 * What a person needs to know about a finished import, a group per kind in the order the sheet lists
 * them. A fact many share is one row (a missing font for the whole import, a reason with the parts it
 * touches); a fact about one part is a row for that part. Kinds with nothing in them are left out, so
 * a clean import has none.
 */
export function doneGroups(job: FigmaJob): DoneGroup[] {
  const reports = job.result?.reports ?? [];
  const name = shownNames(reports);

  const fonts = new Map<string, FigmaReport[]>();
  for (const r of reports) for (const f of r.fontsMissing) fonts.set(f, [...(fonts.get(f) ?? []), r]);
  const fontRows = [...fonts].map(([font, users]): DoneRow => {
    const pictured = users.some((r) => r.islands.some((i) => FONT.exec(i.reason)?.[1] === font));
    return {
      key: `f${font}`, name: font,
      why: `Used by ${usedBy(users)}. ${pictured
        ? "Its text and icons came in as Figma’s pictures, so they look right but cannot be retyped until it is installed."
        : "A stand-in font draws it until it is installed."}`,
    };
  });

  const pictures = reports.filter((r) => r.score?.kind === "picture").map((r): DoneRow => {
    const s = r.score!;
    const what = s.worst ? `${s.worst.what[0]!.toUpperCase()}${s.worst.what.slice(1)}` : "";
    const why = s.failed === undefined || s.variants === undefined || !s.worst ? s.why
      : s.variants === 1 ? `${what}, so it came in as Figma’s picture.`
      : `${s.failed} of ${s.variants} variants do not match Figma when Realm draws them, so it came in as Figma’s picture. ${s.worst.name} differs most: ${s.worst.what}.`;
    return { key: `p${r.node}`, name: name(r), why };
  });

  // A reason many parts share is one row naming them, in the order the import lists them.
  const byReason = new Map<string, FigmaReport[]>();
  const add = (sentence: string, r: FigmaReport) => {
    const list = byReason.get(sentence) ?? [];
    if (!list.includes(r)) list.push(r);
    byReason.set(sentence, list);
  };
  for (const r of reports) {
    for (const i of r.islands) { const s = islandSentence(i.reason); if (s) add(s, r); }
    for (const line of r.leftOut) add(line, r);
  }
  const drawn = [...byReason].map(([sentence, parts]): DoneRow => ({ key: `d${sentence}`, name: some(parts.map(name)), why: sentence }));

  const hidden = reports.filter((r) => r.hidden?.length).map((r): DoneRow => {
    const layers = [...new Set(r.hidden!.map((h) => figmaShownName(h.name)))];
    return {
      key: `h${r.node}`, name: name(r),
      why: `${some(layers)} ${layers.length === 1 ? "is" : "are"} hidden in Figma, and Figma draws no picture of a hidden layer, so turned on here ${layers.length === 1 ? "it is an empty box" : "they are empty boxes"}.`,
    };
  });

  // Instances that could not stay linked, a row per part and component they would link to.
  const unlinked = new Map<string, { r: FigmaReport; to: string; n: number }>();
  for (const r of reports) for (const u of r.unlinked) {
    const to = figmaShownName(u.name);
    const key = `${r.node}\u0000${to}`;
    unlinked.set(key, { r, to, n: (unlinked.get(key)?.n ?? 0) + 1 });
  }

  const groups: DoneGroup[] = [
    { title: `Fonts ${thisComputer()} does not have`, rows: fontRows },
    { title: "Came in as Figma’s picture", rows: pictures },
    { title: "Drawn differently here", rows: drawn },
    { title: "Hidden in Figma", rows: hidden },
    { title: "Kept as you changed it", take: true, rows: reportRows(reports, "kept", "Changed here since the last import, so Realm kept your version.", name) },
    { title: "Gone from Figma and kept", rows: reportRows(reports, "gone", "Figma no longer has it, so Realm kept the copy here.", name) },
    {
      title: "Could not stay linked",
      rows: [...unlinked.values()].map(({ r, to, n }) => ({
        key: `u${r.node}${to}`, name: name(r),
        why: `${n === 1 ? `Its ${to} changes` : `${n} of its ${to} instances change`} more than ${to}’s properties allow, so ${n === 1 ? "it is" : "they are"} drawn here and not linked to ${to}.`,
      })),
    },
    { title: "Also", rows: (job.result?.notices ?? []).map((n) => ({ key: `n${n}`, name: "", why: n })) },
  ];
  return groups.filter((g) => g.rows.length > 0);
}

function reportRows(reports: readonly FigmaReport[], outcome: FigmaReport["outcome"], why: string, name: (r: FigmaReport) => string): DoneRow[] {
  return reports.filter((r) => r.outcome === outcome).map((r) => ({ key: `${outcome}${r.node}`, name: name(r), why, node: r.node }));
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
