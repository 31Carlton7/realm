import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Which version of the open file the viewer shows, and whether a newer one is on disk.
 *
 * The file on show never changes under the person (the owner, 12-29): an agent or another app may
 * rewrite it while it is open, and the viewer keeps drawing the version it opened until "Refresh for
 * latest" is pressed. The pill comes only for a real change: a rewrite with the same bytes moves the
 * modification time and nothing else, and says nothing. Dismissed, it stays away until the file
 * changes again.
 */

/** One look at the file: its size and modification time, and a digest of its bytes where it is small
 *  enough to read whole (null past that, where the size and the time stand in for the bytes). A
 *  renderer with no bridge to ask reads nulls, and shows the file rather than calling it gone. */
export type Reading = { size: number | null; mtimeMs: number | null; digest: string | null };

export type Fresh = {
  /** The version on the stage. */
  shown: Reading | null;
  /** The newest version read from disk. */
  latest: Reading | null;
  /** The content the person said no to, so the pill does not come back for it. */
  dismissed: string | null;
};

export const FRESH_START: Fresh = { shown: null, latest: null, dismissed: null };

const contentOf = (r: Reading): string => r.digest ?? `${r.size}:${r.mtimeMs}`;

/** A new reading from disk. The first one is what the stage shows; later ones only become `latest`.
 *  A file that has gone keeps the version already shown. */
export function took(f: Fresh, r: Reading | null): Fresh {
  if (f.shown === null) return { shown: r, latest: r, dismissed: null };
  return { ...f, latest: r };
}

/** Whether "Refresh for latest" is up: the disk holds other content than the stage, and the person
 *  has not dismissed that content. */
export function hasNewer(f: Fresh): boolean {
  if (!f.shown || !f.latest) return false;
  const latest = contentOf(f.latest);
  return latest !== contentOf(f.shown) && latest !== f.dismissed;
}

/** The pill pressed: the newest version goes on the stage. */
export function refreshed(f: Fresh): Fresh {
  if (!f.latest) return f;
  return { shown: f.latest, latest: f.latest, dismissed: null };
}

/** The pill's × pressed: this content is not asked about again; the next change brings it back. */
export function dismissed(f: Fresh): Fresh {
  return f.latest ? { ...f, dismissed: contentOf(f.latest) } : f;
}

/** Files up to this size are read whole and digested, so a rewrite with the same bytes is told apart
 *  from a change; past it the size and the time say whether it changed. */
export const DIGEST_MAX_BYTES = 32 * 1024 * 1024;
const CHUNK = 1024 * 1024;

export type ReadDisk = {
  /** Undefined when there is no bridge to ask; null when nothing is at the path. */
  stat: (path: string) => Promise<{ size: number; mtimeMs: number } | null | undefined>;
  digest: (path: string, size: number) => Promise<string | null>;
};

/** The bridge's own stat, and a SHA-256 of the bytes read in 1 MB ranges (main caps a range there). */
export const BRIDGE_DISK: ReadDisk = {
  stat: async (path) => {
    const stat = window.realm?.files?.stat;
    if (!stat) return undefined;
    const s = await stat(path).catch(() => null);
    return s ? { size: s.size, mtimeMs: s.mtimeMs } : null;
  },
  digest: async (path, size) => {
    const range = window.realm?.files?.readRange;
    const subtle = globalThis.crypto?.subtle;
    if (!range || !subtle || size > DIGEST_MAX_BYTES) return null;
    const bytes = new Uint8Array(size);
    for (let at = 0; at < size; at += CHUNK) {
      const part = await range(path, at, Math.min(CHUNK, size - at)).catch(() => null);
      if (!part) return null;
      bytes.set(part.subarray(0, size - at), at);
    }
    const hash = new Uint8Array(await subtle.digest("SHA-256", bytes));
    return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
  },
};

/** Read the file once: a stat, and the bytes only when the stat moved since `prev`. */
export async function readFile(path: string, prev: Reading | null, disk: ReadDisk): Promise<Reading | null> {
  const s = await disk.stat(path);
  if (s === undefined) return { size: null, mtimeMs: null, digest: null };
  if (s === null) return null;
  if (prev && prev.size === s.size && prev.mtimeMs === s.mtimeMs) return prev;
  return { size: s.size, mtimeMs: s.mtimeMs, digest: await disk.digest(path, s.size) };
}

/** How often an open file is looked at while the window is in front of the person. */
export const LOOK_EVERY_MS = 1000;

/**
 * The open file's versions, read now, every second while the page is visible, when the window takes
 * focus, and whenever `beat` moves (a turn of the viewer's exchange ending). Undefined until the first
 * read lands. `refresh` puts the newest on the stage; `dismiss` puts the pill away.
 */
export function useFreshFile(path: string, beat: number, disk: ReadDisk = BRIDGE_DISK, every = LOOK_EVERY_MS) {
  const [state, setState] = useState<{ path: string; fresh: Fresh; read: boolean }>({ path, fresh: FRESH_START, read: false });
  // A slow read must neither delay the next file nor update a later visit to the same path.
  const visit = useRef<{ latest: Reading | null; busy: boolean }>({ latest: null, busy: false });
  const look = useCallback(async () => {
    const file = visit.current;
    if (file.busy) return;
    file.busy = true;
    try {
      const r = await readFile(path, file.latest, disk).catch(() => file.latest);
      if (file !== visit.current) return;
      file.latest = r;
      setState((s) => (s.path === path ? { path, fresh: took(s.fresh, r), read: true } : s));
    } finally { file.busy = false; }
  }, [path, disk]);
  useEffect(() => {
    visit.current = { latest: null, busy: false };
    setState({ path, fresh: FRESH_START, read: false });
  }, [path]);
  useEffect(() => { void look(); }, [look, beat]);
  useEffect(() => {
    const tick = setInterval(() => { if (document.visibilityState === "visible") void look(); }, every);
    const onFocus = () => { void look(); };
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(tick); window.removeEventListener("focus", onFocus); };
  }, [look, every]);
  const fresh = state.path === path ? state.fresh : FRESH_START;
  return {
    /** Undefined while the first read is out; null when nothing is at the path. */
    shown: state.path === path && state.read ? fresh.shown : undefined,
    newer: hasNewer(fresh),
    refresh: useCallback(() => setState((s) => ({ ...s, fresh: refreshed(s.fresh) })), []),
    dismiss: useCallback(() => setState((s) => ({ ...s, fresh: dismissed(s.fresh) })), []),
  };
}
