import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathDelimiter } from "@realm/contracts";
import { mergePath } from "./login-shell-path";

/**
 * The login shell's PATH, kept from one launch to the next, so a launch does not wait on the shell.
 *
 * Asking the login shell (`loginShellPath`) runs the user's whole `.zshrc` — plugins, version
 * managers — and took 4.6 s on a real Mac, all of it before the server or the first window could
 * start. Its answer barely changes between launches, so it is kept in userData and used at once.
 *
 * The invariant: the server child is never spawned on launchd's bare PATH. With a saved answer it
 * gets the PATH the login shell gave at an earlier launch, and the shell is asked again in the
 * background: the fresh answer goes to main's own later spawns and is saved for the next launch. The
 * server keeps the PATH it was spawned with, so a PATH changed since is picked up one launch late. With
 * nothing saved (the first launch, a different shell) the launch waits for the shell as it always did.
 * A lookup that fails never replaces a good saved answer.
 */

type Saved = { shell: string; path: string; savedAt: number };

/** The saved answer for `shell`, or null when there is none, it is for another shell, or it is unreadable. */
export function readSavedLoginPath(file: string, shell: string): string | null {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>;
    return saved.shell === shell && typeof saved.path === "string" && saved.path.length > 0 ? saved.path : null;
  } catch {
    return null;
  }
}

/** Save `path` as `shell`'s answer, whole or not at all (written aside, then renamed over). */
export function saveLoginPath(file: string, shell: string, path: string, now = Date.now()): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ shell, path, savedAt: now } satisfies Saved));
    renameSync(tmp, file);
  } catch (e) {
    console.warn("[env] could not save the login-shell PATH:", e instanceof Error ? e.message : e);
  }
}

/**
 * The login PATH this launch starts on, and the lookup behind it. With a saved answer, `login` is that
 * answer at once and `fresh` settles when the shell has answered again (null when it failed). Without
 * one, `login` waits for the shell and `fresh` is the same answer. Either way a good answer is saved.
 */
export async function startupLoginPath(o: {
  file: string;
  shell: string;
  lookup: () => Promise<string | null>;
}): Promise<{ login: string | null; source: "saved" | "shell"; fresh: Promise<string | null> }> {
  const asked = o.lookup().then((path) => {
    if (path) saveLoginPath(o.file, o.shell, path);
    return path;
  }, () => null);
  const saved = readSavedLoginPath(o.file, o.shell);
  if (saved) return { login: saved, source: "saved", fresh: asked };
  return { login: await asked, source: "shell", fresh: asked };
}

/**
 * The PATH once the shell's fresh answer is in: built on the PATH main has NOW, so a dir added since
 * launch stays. The saved answer's dirs that the fresh one dropped go, unless the launch PATH had them.
 */
export function refreshedPath(o: { current: string | undefined; launch: string | undefined; saved: string | null; fresh: string; platform?: string }): string {
  const sep = pathDelimiter(o.platform ?? process.platform);
  const split = (p: string | null | undefined) => new Set((p ?? "").split(sep).filter(Boolean));
  const [launch, fresh] = [split(o.launch), split(o.fresh)];
  const stale = [...split(o.saved)].filter((d) => !fresh.has(d) && !launch.has(d));
  const kept = (o.current ?? "").split(sep).filter((d) => d && !stale.includes(d)).join(sep);
  return mergePath(kept, o.fresh, o.platform);
}
