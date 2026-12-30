import { fenceUntrusted, shownArrows, type BoardArrow, type BoardCard, type BoardLibrary, type CommentThread } from "@realm/contracts";
import { cardName, selectorOf, shownMessages } from "./board-comments";

/** The cards Build this takes: the chosen screens with a file, in the order they were chosen. */
export const buildable = (cards: readonly BoardCard[], chosen: readonly string[]): BoardCard[] =>
  chosen.map((id) => cards.find((c) => c.id === id)).filter((c): c is BoardCard => !!c && c.kind === "screen" && !!c.file);

export type BuildInput = {
  /** The board by its name, and the chip naming its folder, or null for a session that cannot open this Mac's paths. */
  board: { name: string; chip: string | null };
  /** Each screen with the chip naming its file, null on the same terms. */
  screens: { card: BoardCard; chip: string | null }[];
  arrows: readonly BoardArrow[];
  libraries: readonly BoardLibrary[];
  threads: readonly CommentThread[];
};

const COMMENTS_SUBJECT = "COMMENTS LEFT ON A BOARD, some of them by an agent";

/** "A", "A and B", "A, B and C". */
function listed(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * The request Build this leaves in a prompter, in words the person can edit before sending: the board and
 * each screen (as chips where the session can open their files), the arrows between them, the components
 * they use, their open comments, and one sentence asking for them to be built in this project. A comment
 * by anyone but the person goes in fenced as data.
 */
export function buildDraft(i: BuildInput): string {
  const ids = new Set(i.screens.map((s) => s.card.id));
  const name = (id: string) => cardName(i.screens.find((s) => s.card.id === id)!.card);
  const one = i.screens.length === 1;
  const lines = [`From the board ${i.board.chip ?? i.board.name}: ${listed(i.screens.map((s) => (s.chip ? `${cardName(s.card)} ${s.chip}` : cardName(s.card))))}`];

  for (const a of shownArrows(i.arrows, i.screens.map((s) => s.card))) {
    if (ids.has(a.from) && ids.has(a.to)) lines.push(`${name(a.from)} → ${name(a.to)}${a.label?.trim() ? `: ${a.label.trim()}` : ""}`);
  }

  const used = new Map<string, Set<string>>();
  for (const s of i.screens) {
    for (const u of s.card.uses ?? []) {
      const [lib, ...rest] = u.component.split("/");
      used.set(lib!, (used.get(lib!) ?? new Set()).add(rest.join("/")));
    }
  }
  if (used.size) {
    const parts = [...used].map(([lib, names]) => `${i.libraries.find((l) => l.id === lib)?.name || lib}: ${[...names].join(", ")}`);
    lines.push(`${one ? "It uses" : "They use"} ${parts.join("; ")}.`);
  }

  const open = i.threads.filter((t) => !t.resolved && ids.has(t.card) && shownMessages(t).length > 0);
  if (open.length) {
    const said: string[] = [];
    let others = false;
    for (const t of open) {
      const selector = selectorOf(t);
      const [first, ...rest] = shownMessages(t);
      const who = (by: string) => (by === "you" ? "" : `${by}: `);
      said.push(`- On ${name(t.card)}${selector ? `, at \`${selector}\`` : ""}: ${who(first!.by)}${first!.text.replace(/\n+/g, " ")}`);
      for (const m of rest) said.push(`  ${m.by === "you" ? "You" : m.by}: ${m.text.replace(/\n+/g, " ")}`);
      others ||= shownMessages(t).some((m) => m.by !== "you");
    }
    lines.push(`Open comments on ${one ? "it" : "them"}:`, others ? fenceUntrusted(said.join("\n"), COMMENTS_SUBJECT) : said.join("\n"));
  }

  lines.push(one ? "Build this screen in this project." : `Build these ${i.screens.length} screens in this project.`);
  return lines.join("\n");
}
