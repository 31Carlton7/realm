import { z } from "zod";

/**
 * How long a session can go untouched before Realm cuts its long tool output to a head and a tail,
 * in days. 0 keeps every payload whole.
 *
 * **Off by default.** A cut can't be undone, so the owner turns it on. The server's rule is
 * `EventRetention` (`apps/server/src/store/event-retention.ts`); a VACUUM of free pages runs either way.
 */
export const EVENT_RETENTION_DAYS_KEY = "storage.eventRetentionDays";
export const EVENT_RETENTION_DAYS_DEFAULT = 0;
/** Retention runs this often (and first ten minutes after boot), so a new window applies within it. */
export const EVENT_RETENTION_EVERY_HOURS = 6;
/** realm.db is compacted once at least this much of it is unused. */
export const DB_COMPACT_MIN_MB = 64;

/** The stored window as the server applies it and Settings shows it: a number of days, floored to
 *  whole days. Anything else, including a negative number or NaN, is the default, off. */
export function parseRetentionDays(stored: unknown): number {
  return typeof stored === "number" && Number.isFinite(stored) && stored >= 0 ? Math.floor(stored) : EVENT_RETENTION_DAYS_DEFAULT;
}

/** The windows Settings offers. */
export const EVENT_RETENTION_CHOICES: readonly { days: number; label: string }[] = [
  { days: 0, label: "Off" }, { days: 30, label: "30 days" }, { days: 90, label: "90 days" },
];

/** The choices for a stored window: the usual three, plus the stored one when it is none of them
 *  (written over RPC, say), so the control always shows what the server will apply. */
export function retentionChoicesFor(days: number): readonly { days: number; label: string }[] {
  return EVENT_RETENTION_CHOICES.some((c) => c.days === days)
    ? EVENT_RETENTION_CHOICES
    : [...EVENT_RETENTION_CHOICES, { days, label: days === 1 ? "1 day" : `${days} days` }].sort((a, b) => a.days - b.days);
}

export const EVENT_RETENTION_COPY = {
  label: "Trim old tool output",
  detail: "Cuts long tool output in sessions untouched this long. Messages stay. This can't be undone.",
  timing: `A new choice applies at the next run, within ${EVENT_RETENTION_EVERY_HOURS} hours.`,
  compaction: `Trimming on or off, Realm compacts realm.db while no agent is working once ${DB_COMPACT_MIN_MB} MB or more is unused.`,
  rule: "Long tool output keeps its start and end, with a note of how much was cut. Messages and plans stay whole, and the session still opens. Sessions that are running, waiting on you, moving or pinned are never trimmed, and neither is a teammate's home chat.",
} as const;

/**
 * Settings ▸ Storage (`apps/server/src/storage/service.ts`): what Realm keeps on disk, measured as
 * the blocks it really holds, and what each cleanup would give back.
 *
 * On APFS a worktree's node_modules is a clone of another's, and `du` counts every clone in full. So
 * `bytes` is physical (each block once) and an entry's `freedBytes` is what deleting it returns: the
 * blocks no `keep` path also uses. `method` says how that was measured: `extents` walks every file's
 * physical extents (the `diskusage` helper); `allocated` is each file's allocation, which counts a
 * clone in full and so can say more than a delete frees.
 */
export const STORAGE_KINDS = ["database", "worktrees", "browser", "laya", "backups", "transcripts"] as const;
export const StorageKindSchema = z.enum(STORAGE_KINDS);
export type StorageKind = z.infer<typeof StorageKindSchema>;

export const StorageEntrySchema = z.object({
  /** What `storage.clean` is asked to clean: a path, an environment id, a partition's folder name. */
  id: z.string(),
  label: z.string(),
  path: z.string(),
  detail: z.string().nullable(),
  bytes: z.number().nonnegative(),
  freedBytes: z.number().nonnegative(),
  /** Null when the cleanup takes it; otherwise why it stays (uncommitted files, a running session). */
  keptBecause: z.string().nullable(),
  /** The paths whose blocks count as kept when `freedBytes` is measured. */
  keep: z.array(z.string()),
});
export type StorageEntry = z.infer<typeof StorageEntrySchema>;

export const StorageItemSchema = z.object({
  kind: StorageKindSchema,
  /** The folder or file the row is about; null when there is none on this machine. */
  path: z.string().nullable(),
  bytes: z.number().nonnegative(),
  /** What the cleanup frees, every entry it takes deleted at once, with `keep`'s blocks counted as kept. */
  freedBytes: z.number().nonnegative(),
  keep: z.array(z.string()),
  entries: z.array(StorageEntrySchema),
  /** A sentence the row says under its size, when the size needs one. */
  note: z.string().nullable(),
});
export type StorageItem = z.infer<typeof StorageItemSchema>;

export const StorageReportSchema = z.object({
  measuredAt: z.number(),
  method: z.enum(["extents", "allocated"]),
  items: z.array(StorageItemSchema),
});
export type StorageReport = z.infer<typeof StorageReportSchema>;

export const StorageCleanResultSchema = z.object({
  cleaned: z.array(z.string()),
  refused: z.array(z.object({ id: z.string(), reason: z.string() })),
});
export type StorageCleanResult = z.infer<typeof StorageCleanResultSchema>;

/** Each row's words: its name under "Where it goes", its cleanup's row and button, and the confirm's
 *  title, sentence and decision. `noun` counts the entries a cleanup takes. */
export const STORAGE_COPY: Record<StorageKind, {
  label: string; clean: string; verb: string; done: string; noun: [string, string]; none: string; title: string; consequence: string;
}> = {
  database: {
    label: "Realm's database", clean: "Compact realm.db", verb: "Compact", done: "Compacted", noun: ["file", "files"], none: "No unused pages to give back",
    title: "Compact realm.db?",
    consequence: "Realm rewrites realm.db without its unused pages. Nothing in it is removed. Realm can pause for a few seconds while it runs.",
  },
  worktrees: {
    label: "Worktrees", clean: "Remove clean worktrees", verb: "Remove", done: "Removed", noun: ["worktree", "worktrees"], none: "None that are clean, pushed and idle",
    title: "Remove these worktrees?",
    consequence: "Each folder and its branch are deleted. Each has no uncommitted files and every commit on a remote, and Realm checks again before it removes one.",
  },
  browser: {
    label: "Browser data", clean: "Clear Service Worker storage", verb: "Clear", done: "Cleared", noun: ["profile", "profiles"], none: "No Service Worker storage",
    title: "Clear Service Worker storage?",
    consequence: "Sites' Service Workers and the caches they keep are cleared. Cookies and sign-ins stay, and a site sets its worker up again on its next visit.",
  },
  laya: {
    label: "Laya", clean: "Uninstall Laya", verb: "Uninstall", done: "Uninstalled", noun: ["part", "parts"], none: "Not installed",
    title: "Uninstall Laya?",
    consequence: "Laya is switched off, and its Python environment and model are deleted. Its log, recordings and checkpoints trained here stay. Installing it again downloads the model again.",
  },
  backups: {
    label: "Backups", clean: "Delete backups", verb: "Delete", done: "Deleted", noun: ["backup", "backups"], none: "No backups",
    title: "Delete these backups?",
    consequence: "These copies are deleted from the backups folder. Realm does not read them, and they cannot be brought back.",
  },
  transcripts: {
    label: "Realm's Claude transcripts", clean: "Delete transcripts of removed worktrees", verb: "Delete", done: "Deleted", noun: ["folder", "folders"], none: "None of a removed worktree",
    title: "Delete these transcripts?",
    consequence: "Claude's transcripts of worktrees Realm has removed are deleted. Realm keeps its own record of each session it ran there. They cannot be brought back.",
  },
};
