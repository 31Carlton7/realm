import type { MemoryLibraryEntry, MemoryLibraryType } from "@realm/contracts";

/** The filter chips, in the order the mockup draws them. */
export const MEMORY_CHIPS: readonly { id: "all" | MemoryLibraryType; label: string }[] = [
  { id: "all", label: "All" },
  { id: "user", label: "About you" },
  { id: "feedback", label: "Feedback" },
  { id: "project", label: "Projects" },
  { id: "reference", label: "References" },
];

/** The memories a repo holds: its files, less the index that lists them. */
export const memoriesOf = (entries: readonly MemoryLibraryEntry[]): MemoryLibraryEntry[] => entries.filter((e) => !e.index);

/**
 * Every chip's count, and the header's, read off the one array the rows are drawn from. Nothing here
 * is typed in: a chip can only say a number the list could show. A memory with no type (or one the chips
 * do not know) is counted in All and in no other chip.
 */
export function memoryCounts(memories: readonly MemoryLibraryEntry[]): Record<"all" | MemoryLibraryType, number> {
  const counts = { all: memories.length, user: 0, feedback: 0, project: 0, reference: 0 };
  for (const m of memories) if (m.type === "user" || m.type === "feedback" || m.type === "project" || m.type === "reference") counts[m.type]++;
  return counts;
}

/** What the list draws for a chip and a search: the chip's type (All is every memory), then rows whose title or description holds the query. */
export function visibleMemories(memories: readonly MemoryLibraryEntry[], chip: "all" | MemoryLibraryType, query: string): MemoryLibraryEntry[] {
  const q = query.trim().toLowerCase();
  return memories
    .filter((m) => chip === "all" || m.type === chip)
    .filter((m) => q === "" || m.title.toLowerCase().includes(q) || (m.description ?? "").toLowerCase().includes(q))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** How long ago, in the row's two characters: "5m", "2d", "1w", "1mo". */
export function shortAge(at: number, now: number): string {
  const s = Math.max(0, Math.floor((now - at) / 1000));
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  const d = Math.floor(s / 86_400);
  if (d < 7) return `${d}d`;
  if (d < 30) return `${Math.floor(d / 7)}w`;
  if (d < 365) return `${Math.floor(d / 30)}mo`;
  return `${Math.floor(d / 365)}y`;
}

/** The glyph a memory wears, by its type. */
export const MEMORY_ICON: Record<string, string> = { user: "user", feedback: "chat", project: "folder02", reference: "link" };
export const memoryIcon = (type: string | null): string => (type ? MEMORY_ICON[type] : undefined) ?? "note02";
