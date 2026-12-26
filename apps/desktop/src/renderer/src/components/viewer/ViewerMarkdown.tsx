import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { basenameOf } from "@realm/contracts";
import { rpc } from "../../rpc/client";
import { splitFrontMatter } from "../../panes/documents/split-front-matter";
import { useDissolve } from "../ScrollFades";

const RichTextEditor = lazy(() => import("../../panes/documents/RichTextEditor").then((m) => ({ default: m.RichTextEditor })));

const NOOP = () => {};

/** How long the reader stays quiet before an edit is written: the documents pane's `AUTOSAVE_MS`. */
const SAVE_AFTER_MS = 700;

/**
 * Front-matter as one line: each top-level `key: value`, in the file's order. A nested block or a
 * list contributes its key alone, since its values are not one line's worth.
 */
export function frontMatterLine(frontMatter: string): { key: string; value: string }[] {
  const fields: { key: string; value: string }[] = [];
  for (const line of frontMatter.split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_][\w.-]*):(?:\s+(.*))?$/.exec(line);
    if (!m) continue;
    fields.push({ key: m[1]!, value: (m[2] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2") });
  }
  return fields;
}

type Read = { key: string; text: string; hash: string | null } | { key: string; text: null };

/**
 * A Markdown file on the viewer's stage, read as a page: a measured column on the stage's own ground,
 * its front-matter folded into one line over the title, and the documents pane's rich editor under
 * it. A file in the space's folder edits in place — a small bar floats over selected text — and is
 * written back after a pause, through the same lost-update guard the documents pane saves with. A
 * file anywhere else reads the same and takes no edits.
 */
export function ViewerMarkdown({ path, version, spaceId, onWarn = NOOP, fallback }: {
  path: string;
  version: number | null;
  /** The space whose folder may hold the file, which is what makes it editable. */
  spaceId: string | null;
  /** An edit that did not reach the disk, said to the person. */
  onWarn?: (text: string) => void;
  fallback: ReactNode;
}) {
  const [read, setRead] = useState<Read | null>(null);
  /** Bumped when a refused save brings the disk's text back, so the editor starts over from it. */
  const [reloads, setReloads] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  useDissolve(stage);
  // The file, not its version: a re-read of the file on screen keeps the page up until it lands.
  const key = path;
  const hash = useRef<string | null>(null);
  const pending = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  /** Saves in flight, and how many were ever started (`save`). */
  const saving = useRef(0);
  const saves = useRef(0);
  useEffect(() => {
    let live = true;
    const viaBridge = () => {
      const readText = window.realm?.files?.readText;
      if (!readText) return Promise.resolve<Read>({ key, text: null });
      return readText(path).catch(() => null).then((r): Read => (r?.ok ? { key, text: r.text, hash: null } : { key, text: null }));
    };
    // Through a promise, so a renderer with no server (a test) falls to the bridge rather than throwing.
    const inSpace = spaceId
      ? Promise.resolve().then(() => rpc().call("documents.readInSpace", { spaceId, path })).then((r): Read => ({ key, text: r.text, hash: r.hash }), viaBridge)
      : viaBridge();
    void inSpace.then((r) => {
      if (!live) return;
      setRead((prev) => {
        if (!prev || prev.key !== key || prev.text === null) return r;
        /* The version moved under the page on screen. The person's typing is never replaced: while an
           edit waits to be written, or is being written, the page stays theirs — even if the file can
           no longer be read — and that save's lost-update guard says when disk has moved on. Nor is it
           replaced by itself — the viewer's own save moves the version too, and redrawing the editor
           for it would throw the caret out of a sentence being typed. Anything else is somebody
           else's edit, and is shown. */
        if (pending.current || saving.current > 0) return prev;
        if (r.text === null) return r;
        // Adopted in place: the editor takes new text without remounting, so the page keeps its scroll.
        return (r.hash !== null ? r.hash === hash.current : r.text === prev.text) ? prev : r;
      });
    });
    return () => { live = false; };
  }, [path, key, version, spaceId]);

  useEffect(() => { hash.current = read && read.text !== null ? read.hash : null; }, [read]);

  const save = useCallback(async (text: string) => {
    if (!spaceId || hash.current === null) return;
    saving.current += 1;
    const mine = ++saves.current;
    const res = await rpc().call("documents.writeInSpace", { spaceId, path, text, baseHash: hash.current })
      .finally(() => { saving.current -= 1; });
    if (res.ok) {
      hash.current = res.hash;
      /* The page now holds what was written, so the next re-read is compared with that. Left on the
         text first read, an agent putting that text back changed nothing the editor could see, and the
         next keystroke wrote over the revert. Only the latest save, and only with no newer typing —
         asked as the page is drawn, after any keystroke that came first — or the editor would be
         handed older text than it holds. */
      if (mine === saves.current) {
        setRead((prev) => (prev && prev.key === key && !pending.current && mine === saves.current ? { key, text, hash: res.hash } : prev));
      }
      return;
    }
    onWarn(`${basenameOf(path)} changed on disk, so your last edit was not saved.`);
    hash.current = res.currentHash;
    setRead({ key, text: res.currentText, hash: res.currentHash });
    setReloads((n) => n + 1);
  }, [spaceId, path, key, onWarn]);

  const flush = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    void save(p.text).catch(() => onWarn(`${basenameOf(path)} could not be saved.`));
  }, [save, path, onWarn]);
  // Leaving the file, or the viewer, writes what was typed rather than dropping it.
  useEffect(() => flush, [flush, key]);

  if (!read || read.key !== key) return <div className="media-viewer-stage" />;
  if (read.text === null) return <>{fallback}</>;
  const { frontMatter, body } = splitFrontMatter(read.text);
  // The newline that ended the front-matter, kept as the file had it.
  const joint = read.text.slice(frontMatter.length, read.text.length - body.length);
  const fields = frontMatter ? frontMatterLine(frontMatter) : [];
  const editable = read.hash !== null;
  const onChange = (markdown: string) => {
    const text = frontMatter + joint + markdown;
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { text, timer: setTimeout(flush, SAVE_AFTER_MS) };
  };
  return (
    <div ref={stage} className="media-viewer-stage media-viewer-read">
      <article className="viewer-md">
        {fields.length > 0 && (
          <p className="viewer-md-meta" title={frontMatter.replace(/^---\r?\n|\r?\n---$/g, "")}>
            {fields.map((f) => (
              <span key={f.key} className="viewer-md-field"><span className="viewer-md-key">{f.key}</span>{f.value && ` ${f.value}`}</span>
            ))}
          </p>
        )}
        <Suspense fallback={null}>
          <RichTextEditor key={`${key}:${reloads}`} text={body} onChange={onChange} readOnly={!editable} toolbar="floating" />
        </Suspense>
      </article>
    </div>
  );
}
