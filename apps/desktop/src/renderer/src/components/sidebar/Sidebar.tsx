import { Icon } from "@realm/ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import type { Item, Teammate } from "@realm/contracts";
import { useApp, useProfileSpaces } from "../../state/store";
import { teammateOfHome } from "../../state/teammates-slice";
import { usePageNavHost } from "../page-nav";
import { useDissolve } from "../ScrollFades";
import { NeedsYou } from "./NeedsYou";
import { PinnedList, PinnedTeammate } from "./PinnedList";
import { RecentList } from "./RecentList";
import { SidebarHeader } from "./SidebarHeader";
import { SidebarLens } from "./SidebarLens";
import { SidebarResizer } from "./SidebarResizer";
import { SpaceSections } from "./SpaceSections";
import { SpaceTitle } from "./SpaceTitle";
import { pinnedItems } from "./model";
import { usePrefetchNeighbours } from "./prefetch";
import { useAllItemsFresh, useOpenAnywhere, useProfileRows, useSidebarState } from "./use-sidebar-model";

/**
 * The sidebar (Plan 27): get me to my work, and tell me what needs me.
 *
 * One space at a time (direction A, the owner 11-03), and nothing the window already shows: its
 * toggle, search and a new session in the head row; the space's name under it; what waits on you,
 * from every space and profile; the profile's pinned items; the space's team and sessions, or every
 * session by time. The app's destinations, the spaces and the profile are the rail's. It lists
 * SESSIONS — a terminal, a browser or a diff is something a session opens, and lives in that
 * session's side pane, not here.
 *
 * One scroller holds the list, so a long one lengthens the column rather than pushing anything
 * around; it dissolves at an end only while there are rows past it (`useDissolve`), so the list at
 * rest starts close under the title with its first row whole.
 *
 * The column is a box that opens and closes (`--sidebar-open`, styles.css) and everything in it rides
 * one wrapper that slides with its edge (`.sidebar-slide`): head and list move together, clipped to
 * the column, so nothing of the sidebar is ever drawn over the rail or under the traffic lights.
 */
export function Sidebar({ collapsed = false }: { collapsed?: boolean }) {
  const lens = useApp((s) => s.sidebarLens);
  // A page over the panes whose own rail has this column (components/page-nav.tsx). Its spaces stay
  // mounted underneath, hidden, so coming Back finds them as they were left.
  const pageNav = usePageNavHost();
  const page = pageNav?.claimed ?? null;
  const hydrateSidebarPrefs = useApp((s) => s.hydrateSidebarPrefs);
  const run = useApp((s) => s.run);
  useEffect(() => { run(() => hydrateSidebarPrefs()); }, [hydrateSidebarPrefs, run]);
  const state = useSidebarState();
  // The column's box, its slide and the head row's clip are all this number, so it is one variable
  // on the column. Not on `.app`: a custom property is inherited, and a new value there restyles every
  // element in the window, which in a long chat is a hundred thousand of them on every pixel of a drag.
  const width = useApp((s) => s.sidebarWidth);
  // The frame's rim ends at the column's gap (sidebar.css, `--rim-w`), so the frame is told the width
  // too, in a property its children do not inherit.
  const column = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const frame = column.current?.parentElement;
    frame?.style.setProperty("--rim-w", `${width}px`);
    return () => { frame?.style.removeProperty("--rim-w"); };
  }, [width]);
  const rows = useProfileRows(state);
  const refresh = useAllItemsFresh();
  const scroller = useRef<HTMLDivElement>(null);
  useDissolve(scroller);
  usePrefetchNeighbours(scroller);
  return (
    <aside id="app-sidebar" ref={column} className="sidebar" data-collapsed={collapsed || undefined} inert={collapsed || undefined}
      data-page-nav={page !== null || undefined} style={{ "--sidebar-w": `${width}px` } as CSSProperties}>
      <div className="sidebar-slide">
        <SidebarHeader />
        {page !== null && pageNav && <PageNavColumn label={page.label} back={page.back} title={page.title} setSlot={pageNav.setSlot} />}
        <div className="sb-list" hidden={page !== null || undefined}>
          {/* The space is what the column lists, so it heads the column — outside the scroller, where
              it holds still while the list moves under it. */}
          <div className="sb-title"><SpaceTitle /></div>
          <div className="space-body" ref={scroller}>
            <NeedsYou />
            <Pinned onChanged={refresh} />
            {lens === "recent"
              ? <><SidebarLens /><RecentList rows={rows} onChanged={refresh} /></>
              : <SpaceSections state={state} rows={rows} onChanged={refresh} />}
          </div>
        </div>
      </div>
      {/* Inside the column rather than between it and the panes, so that `inert` above reaches it:
          a collapsed sidebar is off-screen, and a handle for a column nobody can see would still
          answer the keyboard. On the column, not the slide: it is the column's edge that it moves. */}
      <SidebarResizer />
    </aside>
  );
}

/**
 * The column while a page's rail has it: the slot the page draws its rail into, under a Back that
 * closes the page and gives the spaces back when the page asks for one (`PageRail`'s `back`). Back is
 * the column's own way out for a page opened from a menu — the page's bar draws no close, and nothing
 * on the rail is lit — because a sidebar that changed what it lists needs to say, where it changed,
 * how to change it back. It stands where the profile does, at the head of what the column lists.
 * Escape goes back from every page, with or without it. A page the rail opened is headed by its name
 * instead, where its sections bring no head of their own (`PageRail`'s `title`).
 */
function PageNavColumn({ label, back, title, setSlot }: {
  label: string; back: boolean; title: string | null; setSlot: (el: HTMLElement | null) => void;
}) {
  const close = useApp((s) => s.closePageOverlay);
  /* The slot scrolls when a page's rail is longer than the column, and dissolves like the spaces it
     stands in for. The page finds it through the same ref, handed over before the first paint. */
  const nav = useRef<HTMLDivElement>(null);
  useDissolve(nav);
  useLayoutEffect(() => { setSlot(nav.current); return () => setSlot(null); }, [setSlot]);
  return (
    <div className="sb-page">
      {back && (
        <div className="sb-page-head">
          <button type="button" className="sb-page-back" title={`Close ${label} and go back to your spaces (Esc)`} onClick={close}>
            <Icon name="chevronLeft" size={14} /><span>Back</span>
          </button>
        </div>
      )}
      {/* Outside the slot's scroller, as Scheduled's and Code review's heads are outside theirs, so the
          name holds still over the sections. An h2: the page's one h1 is its own head, which names the
          section it shows. */}
      {title !== null && <div className="sb-page-head"><h2 className="sb-page-title">{title}</h2></div>}
      <div className="sb-page-nav" ref={nav} />
    </div>
  );
}

/**
 * The profile's own favourites, from any of its spaces. Pinned teammates come first, as a row of
 * their icons with the Lead first (Grok's bots), each with its state on the icon; anything else
 * pinned — a session, a page — is a row under them, with the state the rows below wear.
 */
function Pinned({ onChanged }: { onChanged: () => void }) {
  const state = useSidebarState();
  const spaces = useProfileSpaces();
  const teammates = useApp((s) => s.teammates);
  const { mates, others } = useMemo(() => {
    const mates: Teammate[] = [];
    const others: Item[] = [];
    for (const item of pinnedItems(state, spaces)) {
      const mate = item.kind === "session" ? teammateOfHome(teammates, item.refId, item.spaceId) : null;
      if (mate) mates.push(mate); else others.push(item);
    }
    return { mates: mates.sort((a, b) => Number(b.lead) - Number(a.lead)), others };
  }, [state, spaces, teammates]);
  const spaceName = useCallback((id: string) => spaces.find((sp) => sp.id === id)?.name, [spaces]);
  const open = useOpenAnywhere();
  if (mates.length === 0 && others.length === 0) return null;
  return (
    <section className="sb-pinned" aria-label="Pinned">
      {mates.length > 0 && <div className="sb-pinned-mates">{mates.map((t) => <PinnedTeammate key={t.id} teammate={t} />)}</div>}
      {others.length > 0 && <PinnedList items={others} state={state} spaceName={spaceName} onOpen={open} onChanged={onChanged} />}
    </section>
  );
}
