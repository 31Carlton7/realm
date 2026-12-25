import { Icon } from "@realm/ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { PaneFor } from "../panes/registry";
import { PAGE_LABEL, pageItemOf } from "../state/page-item";
import { InPageOverlay } from "./page-nav";
import { PageEntranceProvider, replayEntrance, startNow } from "./page-entrance";
import { useApp } from "../state/store";

/**
 * An app-level page — Agents, Library, Connections, Notifications, Scheduled tasks, Settings, a
 * space's Overview, a profile — shown OVER the workspace rather than inside it.
 *
 * These were layout items with sentinel refIds. Opening one split a pane, zoomed it, and left a row
 * in the sidebar's Open list, so reading your notifications rearranged the workspace — and unzooming
 * afterwards left four pages sitting side by side with the session you were actually working in.
 * None of that is what "show me my settings" asks for: a page has no object under it, nothing to
 * keep, and no reason to outlive the moment you are looking at it.
 *
 * So it is an overlay, and one at a time. It covers the pane host and nothing else — the rail and the
 * sidebar stay reachable, because they are the way out: Home or the lit rail button pressed again, a
 * session in the sidebar, the column's Back where a menu opened the page, or Escape. Its bar draws no
 * close of its own (the owner, 10-05: "Remove the close button… Can nav this with the sidebar"). It is
 * drawn inside the panes' own column (AppShell's `.main`) rather than over the window, so its box is
 * the panes' box in every frame: when the sidebar opens or closes, the page, its bar and the panes
 * under it move as one.
 *
 * The page components are untouched. What they want from an `Item` is a kind, a refId and the space
 * to read from; `pageItemOf` hands them exactly that, built rather than stored.
 */
export function PageOverlay() {
  const page = useApp((s) => s.pageOverlay);
  const close = useApp((s) => s.closePageOverlay);
  // A space's page — its Overview, or its team, a role, a record — is named for the space in the bar,
  // as a session's crumb is: "Overview" over a team's role page named the tab, not the place.
  const spaceName = useApp((s) => (page?.kind === "space-page" ? s.spaces.find((sp) => sp.id === page.spaceId)?.name : undefined));
  const ref = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // The page itself, never its wallpaper or the bar: they hold still while the content settles in.
  const replay = useCallback(() => {
    const shown = body.current?.querySelector<HTMLElement>(":scope > .page-wall-host > .page");
    if (shown) replayEntrance(shown);
  }, []);
  // A page that replaces another mounts and plays its entrance from the stylesheet; its clock starts at
  // the click too, for the reason `replayEntrance` gives. A page whose code is still loading has no
  // `.page` yet, and plays its entrance as it arrives.
  useLayoutEffect(() => {
    const shown = body.current?.querySelector<HTMLElement>(":scope > .page-wall-host > .page");
    if (shown) startNow(shown);
  }, [page?.kind]);

  /* Escape goes back to where you were, and nothing else does from the keyboard. Registered while the
     overlay is up, so it cannot answer for a sheet opened over it: a sheet mounts later and its own
     handler runs first (App's own note about mount-order precedence). */
  useEffect(() => {
    if (!page) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, close]);

  // Focus moves in, so the keyboard is where the eye is and Escape lands here rather than in the
  // pane behind it.
  useEffect(() => { if (page) ref.current?.focus(); }, [page]);

  const item = useMemo(() => (page ? pageItemOf(page) : null), [page]);
  if (!page || !item) return null;
  const label = spaceName ?? PAGE_LABEL[page.kind] ?? "Page";

  return (
    // Not `aria-modal`: the rail and the sidebar stay live beside it, and a page's own sections may be
    // drawn in the sidebar's column (page-nav.tsx) — a modal claim would hide them from a screen reader.
    <div className="page-overlay" role="dialog" aria-label={label} ref={ref} tabIndex={-1}>
      {/* The page's name and nothing else. A page is a destination, left the way it was reached — the
          sidebar or the rail beside it — or with Escape. A × here was one more way out, at the far
          end of the bar from the ones the page was reached by. */}
      <header className="page-overlay-bar">
        <Icon name={page.kind} size={14} className="page-overlay-mark" />
        <span className="page-overlay-title">{label}</span>
      </header>
      <div className="page-overlay-body" ref={body}>
        <PageEntranceProvider value={replay}>
          <InPageOverlay value={true}><PaneFor item={item} visible focused /></InPageOverlay>
        </PageEntranceProvider>
      </div>
    </div>
  );
}
