import { Icon } from "@realm/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { basenameOf, formatAttachmentSize, isOpenableArtifact, isOpenablePath } from "@realm/contracts";
import { useApp } from "../../state/store";
import { type FileProvenance, type ViewerState } from "../../state/viewer";
import { Menu, type MenuItem } from "../Menu";
import { SpaceTile } from "../SpaceIcon";
import { canQuickLook, canShare, quickLook, shareFile } from "../file-actions";
import { downloadPdfItems, removeFromLibraryItem } from "../file-menu";
import { ViewerChat } from "./ViewerChat";
import { ViewerStage, typingIn } from "./ViewerStage";
import { FileManagerMark } from "../FileManagerMark";

/** What main said about the file on show. `null` is "not there"; facts of null are a renderer with no
 *  bridge to ask, which shows the file rather than calling it gone. */
type Facts = { size: number | null; mtimeMs: number | null } | null;

/**
 * The media viewer: one file, over the workspace, with the session's prompter docked under it.
 *
 * The one place a file is looked at. A picture in a message, a chip in the prompter, a tile in the
 * Library, a row of the documents pane's home, a session's summary and its file browser all open
 * here, and the same file reached from any of them is the same view with the same actions — the
 * lightbox and the preview sheet this replaces were two answers to one question.
 *
 * A portal into the frame's own content box (`main.main`), so the rail and the title bar stay and the
 * person still sees which space they are in; over everything in that box, a pane's stacking context
 * would clip it otherwise. While it is up the transcript's own video frames are hidden, because Chromium has
 * painted a video layer through an overlay however it was stacked (`data-media-viewer`, styles.css),
 * and every browser pane's native view steps out of the way, as it does for a page (`shouldShowView`):
 * a native view composites over anything the renderer draws.
 */
export function MediaViewer() {
  const viewer = useApp((s) => s.viewer);
  if (!viewer) return null;
  return <ViewerWindow key={viewer.look} viewer={viewer} />;
}

function ViewerWindow({ viewer }: { viewer: ViewerState }) {
  const file = viewer.files[viewer.index]!;
  const name = file.name ?? basenameOf(file.path);
  const closeViewer = useApp((s) => s.closeViewer);
  const stepViewer = useApp((s) => s.stepViewer);
  const ref = useRef<HTMLDivElement>(null);

  /* Focus goes into the prompter, so a question can be typed at once — the viewer is a quick chat
     about the file as much as a look at it — and back to the control that opened it on the way out,
     which in a long transcript is nowhere near the top of the document. */
  const opener = useRef(viewer.opener);
  // Before the first paint: the frame's one sheet and the hidden split come with the viewer's first frame.
  useLayoutEffect(() => {
    document.body.dataset["mediaViewer"] = "";
    return () => { delete document.body.dataset["mediaViewer"]; };
  }, []);
  useEffect(() => {
    (ref.current?.querySelector<HTMLElement>("textarea.composer-input") ?? ref.current)?.focus();
    // A playing video goes on playing behind an overlay, and its sound does not care that it cannot be seen.
    for (const v of Array.from(document.querySelectorAll<HTMLVideoElement>(".app video"))) v.pause();
    const back = opener.current;
    return () => { if (back?.isConnected) back.focus(); };
  }, []);

  /* A surface opened over the window while the viewer is up — ⌘K, a sheet, a page, the quick chat —
     is the newer thing asked for, and it would open UNDER the viewer, unseen and holding the keyboard.
     The viewer is a look, not a place, so it gives way. */
  const others = useApp((s) => [s.paletteOpen, s.spacesOpen, s.sheet?.kind ?? "", s.pageOverlay?.kind ?? "", s.quickChat?.sessionId ?? ""].join("|"));
  const opened = useRef(others);
  useEffect(() => { if (others !== opened.current) closeViewer(); }, [others, closeViewer]);

  /* The pen, read by the key handler below as it is at the keystroke: Escape out of drawing is a step
     out of the tool, the way every markup tool takes it, not out of the viewer with the marks in it. */
  const setViewerMarks = useApp((s) => s.setViewerMarks);
  const marking = useRef(viewer.marking);
  marking.current = viewer.marking;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const root = ref.current; if (!root) return;
      if (e.key === "Escape") {
        /* A menu or a picker open from inside answers its own Escape: both listen on the window, and
           this one, registered first, would otherwise close the viewer under it (design.md: Escape
           answers in mount order). Capture, so it is caught before a request card in the exchange
           could take it as Deny — here Escape is the way out and never an answer. */
        if (root.querySelector('[aria-haspopup]:not([aria-haspopup="false"])[aria-expanded="true"]')) return;
        // So do the words being typed onto the picture: Escape there drops them, not the viewer.
        if (e.target instanceof Element && e.target.matches(".media-viewer-text-mark")) return;
        e.preventDefault(); e.stopPropagation();
        const m = marking.current;
        if (m?.drawing) setViewerMarks(m.marks.length > 0 ? { ...m, drawing: false } : null);
        else closeViewer();
        return;
      }
      // ⌘W closes the frontmost thing, and over the whole window that is the viewer, not a pane under it.
      if (e.key.toLowerCase() === "w" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault(); e.stopPropagation(); closeViewer(); return;
      }
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      /* The arrows walk the files unless something is reading them: a field with text in it moves its
         caret, the scrubber seeks. The prompter starts empty and focused, so from the first frame they
         walk — and stop the moment there is a word to edit. */
      const t = e.target;
      const emptyPrompter = t instanceof HTMLTextAreaElement && t.value === "" && t.closest(".media-viewer-chat") !== null;
      if (typingIn(t) && !emptyPrompter) return;
      // A video with the keyboard seeks with them, as every player does; the step buttons still walk.
      if (t instanceof Element && t.closest(".video-player")) return;
      e.preventDefault();
      stepViewer(e.key === "ArrowRight" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [closeViewer, stepViewer, setViewerMarks]);

  /* What is on disk, asked again whenever a turn of the exchange ends: an agent rewriting the file in
     place moves its modification time, and that is the version the stage reads. */
  const [beat, setBeat] = useState(0);
  const settled = useCallback(() => setBeat((n) => n + 1), []);
  const facts = useFacts(file.path, beat);
  // A picture's pixels, known once it has loaded; the head says them beside its size on disk.
  const [pixels, setPixels] = useState<{ path: string; w: number; h: number } | null>(null);

  /* A file dropped anywhere on the viewer goes with the next question — a reference picture, the
     palette to match — the way the quick chat's whole window takes one: the prompter is the bottom
     strip of a window that is otherwise the file, and aiming at it with a file in hand is a chore. */
  /* The prompter floats over the stage, so the stage is told how tall it is: a picture fits above it,
     and anything else stops short of it. */
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = body.current, chat = el?.querySelector<HTMLElement>(".media-viewer-chat");
    if (!el || !chat) return;
    const measure = () => el.style.setProperty("--viewer-chat-h", `${chat.offsetHeight}px`);
    measure();
    if (typeof ResizeObserver === "undefined") return; // jsdom
    const ro = new ResizeObserver(measure);
    ro.observe(chat);
    return () => ro.disconnect();
  }, []);

  return createPortal(
    <div ref={ref} className="media-viewer" role="dialog" aria-modal="true" aria-label={name} tabIndex={-1}>
      <ViewerCrumb viewer={viewer} name={name} />
      <ViewerHead viewer={viewer} facts={facts} pixels={pixels?.path === file.path ? pixels : null} onClose={closeViewer} />
      <div ref={body} className="media-viewer-body">
        <div className="media-viewer-stagewrap">
          {facts !== undefined && (
            <ViewerStage key={file.path} file={file} gone={facts === null} version={facts?.mtimeMs ?? null} onBackdrop={closeViewer}
              onNatural={(size) => setPixels({ path: file.path, ...size })} />
          )}
        </div>
        <ViewerChat viewer={viewer} file={file} onSettled={settled} />
      </div>
    </div>,
    // The frame's own content box: the rail and the title bar stay, so the person still sees which space this is.
    document.querySelector("main.main") ?? document.body,
  );
}

/**
 * The title bar's line (30-image-viewer .crumb): the space, the session the viewer was opened from and
 * the file, so the person still reads where they are with the rest of the window put behind the file.
 * The window's back and forward stay at its left, above this row.
 */
function ViewerCrumb({ viewer, name }: { viewer: ViewerState; name: string }) {
  const space = useApp((s) => s.spaces.find((x) => x.id === (viewer.spaceId ?? viewer.files[viewer.index]?.from?.spaceId ?? s.activeSpaceId)));
  const session = useApp((s) => (viewer.sessionId ? s.sessions[viewer.sessionId] : undefined));
  return (
    <div className="media-viewer-crumb">
      {space && <SpaceTile icon={space.icon} color={space.color} size={18} glyph={12} />}
      {space?.name}
      {session && (
        <>
          <Icon name="chevronRight" size={14} className="media-viewer-crumb-sep" />
          <span className="media-viewer-crumb-session">{session.title}</span>
        </>
      )}
      <Icon name="chevronRight" size={14} className="media-viewer-crumb-sep" />
      <b>{name}</b>
    </div>
  );
}

/** The file's size and modification time, or null when it is not on disk. Undefined while asked:
 *  collapsing that into null would flash "no longer on disk" over every file for one stat. */
/** How often an open viewer asks the disk again (`useFacts`). */
const RECHECK_MS = 1000;

/**
 * The file's size and modification time, asked again on every beat and, while the window can be
 * seen, once a second. The second half is what makes the viewer live: an agent in ANOTHER session (or
 * the one this viewer was opened from) rewriting the file ends no turn of this viewer's exchange, so
 * the beat alone left the first version on the stage until the viewer was closed and reopened. The
 * viewer shows any file anywhere, which no Documents watch covers, and one stat a second for the one
 * file on screen is cheaper than a watch of its own. A stat that finds nothing new keeps the old
 * object, so the stage is not redrawn for it.
 */
function useFacts(path: string, beat: number): Facts | undefined {
  const [facts, setFacts] = useState<{ path: string; facts: Facts } | null>(null);
  useEffect(() => {
    let live = true;
    const stat = window.realm?.files?.stat;
    if (!stat) { setFacts({ path, facts: { size: null, mtimeMs: null } }); return; }
    const ask = () => void stat(path).catch(() => null).then((s) => {
      if (!live) return;
      const next: Facts = s ? { size: s.size, mtimeMs: s.mtimeMs } : null;
      setFacts((prev) => (prev?.path === path && sameFacts(prev.facts, next) ? prev : { path, facts: next }));
    });
    ask();
    const timer = setInterval(() => { if (document.visibilityState === "visible") ask(); }, RECHECK_MS);
    // Coming back to the window asks at once rather than on the next tick.
    const onShow = () => { if (document.visibilityState === "visible") ask(); };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [path, beat]);
  return facts && facts.path === path ? facts.facts : undefined;
}

const sameFacts = (a: Facts, b: Facts): boolean =>
  a === b || (a !== null && b !== null && a.size === b.size && a.mtimeMs === b.mtimeMs);

/**
 * The file's name and what Realm can do with it: open it in the documents pane, reveal it in the
 * Finder, save a copy, and the rest behind ⋯ — each drawn only where it would work. A file that is no
 * longer on disk gets none of them, only the way out: three buttons that fail in turn are a worse way
 * to learn it is gone than the sentence on the stage. A file the person added to the Library ends
 * its ⋯ the way its tile's menu does, with the row that takes it back out; the viewer then goes on to
 * the next file it holds.
 */
function ViewerHead({ viewer, facts, pixels, onClose }: { viewer: ViewerState; facts: Facts | undefined; pixels: { w: number; h: number } | null; onClose: () => void }) {
  const file = viewer.files[viewer.index]!;
  const stepViewer = useApp((s) => s.stepViewer);
  const name = file.name ?? basenameOf(file.path);
  const sessions = useApp((s) => s.sessions);
  const openDocumentPath = useApp((s) => s.openDocumentPath);
  const removeLibraryFiles = useApp((s) => s.removeLibraryFiles);
  // An added file is its profile's, and the viewer is seen from the space whose page opened it.
  const profileId = useApp((s) => s.spaces.find((x) => x.id === viewer.spaceId)?.profileId ?? s.activeProfileId);
  const run = useApp((s) => s.run);
  // The checkout the file lives in is its maker's, whichever session the prompter asks.
  const homeId = [file.from?.sessionId, viewer.sessionId, viewer.started].find((id) => id && sessions[id]);
  const environmentId = homeId ? sessions[homeId]!.environmentId ?? null : null;
  const [menuOpen, setMenuOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);

  const gone = facts === null;
  // The documents pane's own answer, which is what makes "Open" mean one thing across the app.
  const inPane = file.inPane ?? isOpenableArtifact(file.path);
  // macOS `open` RUNS an `.app` or a `.command`, so handing a file over stays behind the mime table.
  const toOs = isOpenablePath(file.path);
  const openInPane = () => { onClose(); run(() => openDocumentPath(file.path, environmentId)); };
  const toApp = () => { void window.realm?.openAttachment?.(file.path); };

  const items: MenuItem[] = [
    ...(canQuickLook() ? [{ label: "Quick Look", kbd: "Space", onSelect: () => quickLook(file.path) } as MenuItem] : []),
    ...(canShare() ? [{ label: "Share…", noAgent: "share", onSelect: () => shareFile(file.path, more.current) } as MenuItem] : []),
    ...(canQuickLook() || canShare() ? [{ kind: "separator" } as MenuItem] : []),
    // Beside the pane, not instead of it: "open it in the app I edit pictures in" is its own request.
    ...(toOs && inPane ? [{ label: "Open with the default app", onSelect: toApp } as MenuItem] : []),
    ...downloadPdfItems(file.path),
    { label: "Copy path", onSelect: () => { void navigator.clipboard?.writeText?.(file.path); } },
    ...(file.from?.kind === "added" && profileId
      ? [{ kind: "separator" } as MenuItem, removeFromLibraryItem(() => run(async () => { await removeLibraryFiles(profileId, [file.path]); }))]
      : []),
  ];

  return (
    <header className="media-viewer-head">
      {/* Back and forward through the files it was opened with, by the name they change, on the row
          that holds the close (the owner, 12-04: "in line with the X button"). */}
      <div className="media-viewer-nav">
        <button type="button" className="icon-btn" aria-label="Previous file" title="Previous (←)"
          disabled={viewer.index === 0} onClick={() => stepViewer(-1)}>
          <Icon name="chevronLeft" size={16} />
        </button>
        <button type="button" className="icon-btn" aria-label="Next file" title="Next (→)"
          disabled={viewer.index === viewer.files.length - 1} onClick={() => stepViewer(1)}>
          <Icon name="chevronRight" size={16} />
        </button>
      </div>
      <div className="media-viewer-title">
        <span className="media-viewer-name" title={file.path}>{name}</span>
        <span className="media-viewer-detail">
          {[facts?.size != null ? formatAttachmentSize(facts.size) : null, pixels ? `${pixels.w} × ${pixels.h}` : null, viewer.files.length > 1 ? `${viewer.index + 1} of ${viewer.files.length}` : null].filter(Boolean).join(" · ")}
        </span>
        {file.from && <Provenance from={file.from} onLeave={onClose} />}
      </div>
      <div className="media-viewer-actions">
        {!gone && facts !== undefined && (
          <>
            {inPane && (
              <button type="button" className="icon-btn" aria-label="Open in the documents pane" title="Open in the documents pane" onClick={openInPane}>
                <Icon name="libraryBook" size={16} />
              </button>
            )}
            {toOs && !inPane && (
              <button type="button" className="icon-btn" aria-label="Open with the default app" title="Open with the default app" onClick={toApp}>
                <Icon name="focusPane" size={16} />
              </button>
            )}
            <button type="button" className="icon-btn" aria-label="Reveal in Finder" title="Reveal in Finder"
              onClick={() => { void window.realm?.files?.reveal?.(file.path); }}>
              <FileManagerMark />
            </button>
            <button type="button" className="icon-btn" aria-label="Save a copy…" title="Save a copy…"
              onClick={() => { void window.realm?.files?.saveCopy?.(file.path); }}>
              <Icon name="settingsImport" size={16} />
            </button>
            <button ref={more} type="button" className="icon-btn" aria-label="More actions" title="More actions"
              aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
              <Icon name="more" size={16} />
            </button>
          </>
        )}
        <span className="media-viewer-vr" aria-hidden="true" />
        <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </div>
      {menuOpen && <Menu items={items} anchorRef={more} align="right" onClose={() => setMenuOpen(false)} label={name} />}
    </header>
  );
}

/** Where a Library file came from, as the one line the Library knows. A session Realm can still reach
 *  is a way to it; a deleted one is named, not offered — a jump that lands on nothing is a worse way
 *  to learn it is gone than the sentence. A file the person added has no session to go to, and says
 *  only that. */
function Provenance({ from, onLeave }: { from: FileProvenance; onLeave: () => void }) {
  const sessionSpace = useApp((s) => s.sessionSpace);
  const revealSession = useApp((s) => s.revealSession);
  const run = useApp((s) => s.run);
  const sessionId = from.sessionId;
  if (from.kind === "added" || sessionId === null) return <span className="media-viewer-from">Added by you</span>;
  const said = `${from.kind === "upload" ? "Attached to " : "Made in "}${from.sessionTitle ?? "a session"}`;
  if (!(sessionId in sessionSpace)) return <span className="media-viewer-from">{said} — that session is gone.</span>;
  return (
    <button type="button" className="btn-quiet media-viewer-from" onClick={() => { onLeave(); run(() => revealSession(sessionId, from.spaceId)); }}>
      {said}
    </button>
  );
}
