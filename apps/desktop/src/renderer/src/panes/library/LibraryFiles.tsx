import { Icon } from "@realm/ui";
import { useCallback, useDeferredValue, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { PaneLoader } from "../../components/PaneLoader";
import { Spinner } from "../../components/Spinner";
import { LIBRARY_FILE_KINDS, LIBRARY_PAGE_SIZE, LIBRARY_QUERY_MAX, LIBRARY_SORTS, libraryFilterKey, type LibraryAddResult, type LibraryBrowseEntry, type LibraryBrowseResult, type LibraryFilter, type LibrarySort, type Teammate } from "@realm/contracts";
import { useApp } from "../../state/store";
import { folderOffer, folderOfferText, nameList, offerCount } from "../../state/library-add";
import { EmptyState } from "../../components/EmptyState";
import { LIBRARY_KINDS, LibraryItem, LibrarySpaceTile } from "../../components/library-item/LibraryItem";
import { Menu } from "../../components/Menu";
import { PageRail } from "../../components/page-nav";
import { useDissolve } from "../../components/ScrollFades";
import { tileToward } from "../../components/walk-grid";
import { flipPlaces, flipPlay, type FlipPlaces } from "../../components/flip";

/** The day a file landed, as a person asks about one. Groups the grid, the way a file browser does. */
function dayLabel(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(new Date(now)) - startOf(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  if (d.getFullYear() === new Date(now).getFullYear()) return d.toLocaleDateString(undefined, { month: "long", day: "numeric" });
  return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

/** Consecutive runs of entries sharing a day. A `Map` keyed by label would silently merge two runs a
 *  year apart that happen to render the same words.
 *
 *  Generic over anything with a timestamp, because the session's file browser groups a directory
 *  listing by the same days with the same words — "Today" has to mean one thing in this app. */
export function groupByDay<T extends { ts: number }>(entries: T[], now = Date.now()): { label: string; entries: T[] }[] {
  const out: { label: string; entries: T[] }[] = [];
  for (const e of entries) {
    const label = dayLabel(e.ts, now);
    const last = out.at(-1);
    if (last && last.label === label) last.entries.push(e);
    else out.push({ label, entries: [e] });
  }
  return out;
}

const QUICK_FILTERS = [
  { by: "recents", label: "Recents", icon: "clock" },
  { by: "sessions", label: "Made in sessions", icon: "sparkles" },
  { by: "you", label: "Added by you", icon: "user" },
  { by: "starred", label: "Starred", icon: "star" },
] as const;
const FILTER_KINDS = LIBRARY_FILE_KINDS.filter((kind) => kind !== "other");
const SORT_LABELS = { modified: "Modified", name: "Name", kind: "Kind" } as const;
const DAY_LABELS: Record<string, string> = { today: "Today", yesterday: "Yesterday", week: "Earlier this week", older: "Older" };
const EMPTY: LibraryBrowseResult = { entries: [], total: 0, counts: {}, days: {}, next: null };

function walkGrid(event: KeyboardEvent<HTMLElement>) {
  if (event.metaKey || event.altKey || event.ctrlKey) return;
  const from = (event.target as HTMLElement).closest<HTMLElement>(".library-open");
  if (!from) return;
  const next = tileToward(event.key, from, [...event.currentTarget.querySelectorAll<HTMLElement>(".library-open")]);
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.scrollIntoView({ block: "nearest" });
}

export type LibraryFilesHandle = { drop(files: File[]): void };

export function LibraryFiles({ spaceId, visible, rail, onFilter, initialFilter, ref }: {
  spaceId: string;
  visible: boolean;
  /** The Library's column, given what this section narrows by. */
  rail: (narrowing: ReactNode) => ReactNode;
  /** A filter row was clicked, chosen or not. */
  onFilter: () => void;
  /** Where the list starts. A session's filter holds it to that session: no other filter is offered. */
  initialFilter?: LibraryFilter;
  ref?: Ref<LibraryFilesHandle>;
}) {
  const openLibrary = useApp((s) => s.openLibrary);
  const browseLibrary = useApp((s) => s.browseLibrary);
  const starLibraryFile = useApp((s) => s.starLibraryFile);
  const allSpaces = useApp((s) => s.spaces);
  const profileId = allSpaces.find((space) => space.id === spaceId)?.profileId;
  const spaces = useMemo(() => allSpaces.filter((space) => space.profileId === profileId), [allSpaces, profileId]);
  const teammates = useApp((s) => s.teammates);
  const teammatesBySession = useMemo(() => new Map(Object.values(teammates).flatMap((list) => list.flatMap((teammate) => [teammate.homeSessionId, ...teammate.taskSessions.map((task) => task.id)].map((id) => [id, teammate] as const)))), [teammates]);
  const view = useApp((s) => s.libraryView);
  const setLibraryView = useApp((s) => s.setLibraryView);
  const openViewer = useApp((s) => s.openViewer);
  const openLibraryView = useApp((s) => s.openLibraryView);
  const addLibraryFiles = useApp((s) => s.addLibraryFiles);
  const removeLibraryFiles = useApp((s) => s.removeLibraryFiles);
  const pickFiles = useApp((s) => s.pickFiles);
  const pathForFile = useApp((s) => s.pathForFile);
  const toast = useApp((s) => s.toast);
  const revision = useApp((s) => s.libraryRevision);
  const run = useApp((s) => s.run);

  const [filter, setFilter] = useState<LibraryFilter>(initialFilter ?? { by: "recents" });
  const sessionTitle = useApp((s) => filter.by === "session" ? (s.sessions[filter.sessionId] ?? s.allSessions[filter.sessionId])?.title : undefined);
  const [sort, setSort] = useState<LibrarySort>("modified");
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query);
  const params = useMemo(() => profileId ? { profileId, filter, sort, query: search } : null, [profileId, filter, sort, search]);
  const [browse, setBrowse] = useState<{ params: typeof params; page: LibraryBrowseResult } | null>(null);
  /* While a new order is on its way the old one stays up, so the items can travel from where they
     were rather than the list blanking and refilling. */
  const resorting = browse !== null && params !== null && browse.params !== null && browse.params !== params
    && browse.params.profileId === params.profileId && browse.params.filter === params.filter && browse.params.query === params.query;
  const { entries, total, days, next } = browse?.params === params || resorting ? browse!.page : EMPTY;
  const shownSort = resorting ? browse!.params!.sort : sort;
  const counts = browse?.params?.profileId === params?.profileId && browse?.params?.query === params?.query
    ? browse?.page.counts ?? EMPTY.counts
    : EMPTY.counts;
  const [loading, setLoading] = useState(true);
  const waiting = loading || (browse !== null && browse.params !== params);
  const waitingWithFiles = waiting && entries.length > 0;
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [offer, setOffer] = useState<LibraryAddResult["folders"]>([]);
  const [adding, setAdding] = useState(false);

  const filterButton = useRef<HTMLButtonElement>(null);
  const sortButton = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement>(null);
  const focusNext = useRef<string | null>(null);
  const reorder = useRef<FlipPlaces | null>(null);
  const activeRequest = useRef(0);
  const showing = useRef(0);
  showing.current = entries.length;
  useDissolve(scroller);

  const visit = useRef<{ profileId: string; opened: ReturnType<typeof openLibrary> } | null>(null);
  const previousParams = useRef(params);
  useEffect(() => {
    if (!visible) { visit.current = null; return; }
    if (!params) return;
    if (visit.current?.profileId !== params.profileId) {
      visit.current = { profileId: params.profileId, opened: openLibrary(params.profileId) };
    }
    const opened = visit.current.opened;
    const same = previousParams.current === params;
    const limit = same ? Math.min(LIBRARY_QUERY_MAX, Math.max(LIBRARY_PAGE_SIZE, showing.current)) : LIBRARY_PAGE_SIZE;
    if (!same) scroller.current?.scrollTo?.(0, 0);
    previousParams.current = params;
    const request = ++activeRequest.current;
    setLoading(true);
    run(async () => {
      try {
        const { seenSince } = await opened;
        if (activeRequest.current !== request) return;
        const first = await browseLibrary({ ...params, seenSince, limit });
        if (activeRequest.current === request) setBrowse({ params, page: first });
      } catch (error) {
        if (activeRequest.current === request) setBrowse({ params, page: EMPTY });
        throw error;
      } finally {
        if (activeRequest.current === request) setLoading(false);
      }
    });
    return () => { activeRequest.current++; };
  }, [params, revision, visible, openLibrary, browseLibrary, run]);

  const more = useCallback(() => {
    if (!visible || !params || !next || loading) return;
    const request = ++activeRequest.current;
    setLoading(true);
    run(async () => {
      try {
        const { seenSince } = (await visit.current?.opened) ?? { seenSince: null };
        const following = await browseLibrary({ ...params, seenSince, before: next });
        if (activeRequest.current !== request) return;
        setBrowse((prior) => prior && { params, page: { ...following, entries: [...prior.page.entries, ...following.entries] } });
      } finally {
        if (activeRequest.current === request) setLoading(false);
      }
    });
  }, [browseLibrary, loading, next, params, run, visible]);

  useEffect(() => {
    if (!next || !sentinel.current) return;
    const observer = new IntersectionObserver((observed) => { if (observed.some((row) => row.isIntersecting)) more(); });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [more, next]);

  useEffect(() => {
    const id = focusNext.current;
    if (id === null || !entries.some((entry) => entry.id === id)) return;
    focusNext.current = null;
    scroller.current?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(id)}"] > .library-open`)?.focus();
  }, [entries]);

  useEffect(() => {
    const find = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.key !== "f") return;
      if (!searchField.current?.getClientRects().length) return;
      event.preventDefault();
      searchField.current.focus();
      searchField.current.select();
    };
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, []);

  const sortBy = (order: LibrarySort) => {
    if (order === sort) return;
    if (scroller.current) reorder.current = flipPlaces(scroller.current);
    setSort(order);
  };
  useLayoutEffect(() => {
    if (reorder.current === null || browse?.params !== params || !scroller.current) return;
    flipPlay(scroller.current, reorder.current);
    reorder.current = null;
  }, [browse, params]);

  const remove = useCallback((entry: LibraryBrowseEntry) => run(async () => {
    if (!profileId) return;
    const held = scroller.current?.querySelector(`[data-entry="${CSS.escape(entry.id)}"]`)?.contains(document.activeElement);
    const at = entries.indexOf(entry);
    const neighbor = entries[at + 1] ?? entries[at - 1];
    if (held && neighbor) focusNext.current = neighbor.id;
    const removed = await removeLibraryFiles(profileId, [entry.path]);
    if (!removed?.removal) focusNext.current = null;
  }), [entries, profileId, removeLibraryFiles, run]);

  const preview = useCallback((entry: LibraryBrowseEntry) => {
    // A saved view is drawn again only in its sandboxed frame, as a tab: never in the viewer.
    if (entry.kind === "view") {
      run(() => openLibraryView(spaceId, entry.id, entry.name));
      return;
    }
    if (entry.fileKind === "folder") {
      run(async () => { await window.realm?.openAttachment?.(entry.path); });
      return;
    }
    const files = entries.filter((file) => file.fileKind !== "folder" && file.kind !== "view");
    openViewer({
      files: files.map((file) => ({
        path: file.path, name: file.name,
        from: { sessionId: file.sessionId, spaceId: file.spaceId, sessionTitle: file.sessionTitle, kind: file.kind },
        ...(file.kind === "added" ? { inPane: false } : {}),
      })),
      index: files.indexOf(entry), spaceId,
    });
  }, [entries, openViewer, openLibraryView, run, spaceId]);

  /* Drawn once per list: while the old order waits for a new one, the sort, the loading state and the
     closing menu each re-render this page, and with 2,000 items each redraw was a long frame. */
  const items = useMemo(() => new Map(entries.map((entry) => [entry.id, (
    <LibraryItem key={entry.id} view={view} entry={entry} wide
      space={spaces.find((candidate) => candidate.id === entry.spaceId)} teammate={entry.sessionId ? teammatesBySession.get(entry.sessionId) : undefined}
      onOpen={() => preview(entry)}
      onStar={() => run(async () => {
        if (profileId) await starLibraryFile({ profileId, path: entry.path, starred: !entry.starred });
      })}
      onRemove={entry.kind === "added" || entry.kind === "view" ? () => remove(entry) : undefined} />
  )])), [entries, view, spaces, teammatesBySession, preview, remove, run, profileId, starLibraryFile]);

  const active = libraryFilterKey(filter);
  const choose = (nextFilter: LibraryFilter) => {
    if (libraryFilterKey(nextFilter) !== active) setFilter(nextFilter);
  };

  const add = async (paths: string[], folders = false) => {
    if (!profileId || paths.length === 0) return;
    setAdding(true);
    try {
      const r = await addLibraryFiles(profileId, paths, { folders });
      if (!r) return;
      if (r.added.length > 0) {
        if (filter.by !== "you") choose({ by: "recents" });
        if (r.added.some((entry) => !entry.name.toLowerCase().includes(query.trim().toLowerCase()))) setQuery("");
      }
      const asked = folderOffer(r.folders);
      for (const notice of asked.notices) toast(notice);
      setOffer(asked.offer ?? []);
    } finally { setAdding(false); }
  };
  const addFromPicker = () => run(async () => {
    const picked = await pickFiles();
    await add(picked.map((p) => p.path));
  });
  /* A drop names files by where they are on disk. One with no place on disk — dragged out of a web
     page, say — is not a file Realm can copy, and says so rather than vanishing. */
  useImperativeHandle(ref, () => ({
    drop(dropped) {
      const paths = dropped.map((f) => pathForFile(f));
      const nowhere = dropped.filter((_, i) => !paths[i]).map((f) => f.name || "a file");
      if (nowhere.length > 0) toast({ tone: "warning", text: `Only files on this Mac can be added: ${nameList(nowhere)}.` });
      run(() => add(paths.filter(Boolean)));
    },
  }));

  const space = filter.by === "space" ? spaces.find((candidate) => candidate.id === filter.spaceId) : undefined;
  const title = filter.by === "kind" ? LIBRARY_KINDS[filter.kind].label
    : filter.by === "space" ? space?.name ?? "Space"
    : filter.by === "session" ? sessionTitle ?? "Session"
    : QUICK_FILTERS.find((row) => row.by === filter.by)!.label;
  const spaceCount = `${spaces.length} ${spaces.length === 1 ? "space" : "spaces"}`;
  const lede = search.trim() ? `${total} ${total === 1 ? "file matches" : "files match"} your search.` : {
    recents: `Everything made or added in your ${spaceCount}${sort === "modified" ? ", newest first" : ""}.`,
    sessions: `What your sessions made, across your ${spaceCount}.`,
    you: "Files you dropped in, attached or added yourself, and views you saved.",
    starred: "The files you starred, in every space.",
    kind: `${total} ${title === "PDFs" ? title : title.toLowerCase()} across your ${spaceCount}${sort === "modified" ? ", newest first" : ""}.`,
    space: `Everything in ${title}${sort === "modified" ? ", newest first" : ""}.`,
    session: `${total} ${total === 1 ? "file" : "files"} this session made${sort === "modified" ? ", newest first" : ""}.`,
  }[filter.by];

  const row = (rowFilter: LibraryFilter, label: string, glyph: React.ReactNode) => {
    const key = libraryFilterKey(rowFilter);
    return <button key={key} type="button" className={`sb-row${key === active ? " on" : ""}`}
      aria-pressed={key === active} onClick={() => { onFilter(); choose(rowFilter); }}>
      {glyph}<span className="t">{label}</span>{rowFilter.by !== "recents" && <span className="n">{counts[key] ?? 0}</span>}
    </button>;
  };

  const groups = new Map<string, LibraryBrowseEntry[]>();
  for (const entry of entries) {
    const day = shownSort === "modified" ? entry.day : "";
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day)!.push(entry);
  }

  return (
    <div className="library-body">
      <PageRail label="Library">
        {rail(
          <nav className="library-file-filters" aria-label="Library filters">
            <div className="sb-label">Browse</div>
            {QUICK_FILTERS.map(({ by, label, icon }) => row({ by }, label, <Icon name={icon} size={16} />))}
            <div className="sb-label">Kinds</div>
            {FILTER_KINDS.map((kind) => row({ by: "kind", kind }, LIBRARY_KINDS[kind].label, <Icon name={LIBRARY_KINDS[kind].icon} size={16} />))}
            <div className="sb-label">Spaces</div>
            {spaces.map((profileSpace) => row({ by: "space", spaceId: profileSpace.id }, profileSpace.name, <LibrarySpaceTile space={profileSpace} />))}
          </nav>,
        )}
      </PageRail>
      <main className="libpage library-items page-content" ref={scroller} data-wide>
        <header className="lp-head page-head">
          <div><h1>{title}</h1><div className="lede">{lede}</div></div>
          {filter.by !== "session" && <div className="end">
            <button type="button" className="library-add" onClick={addFromPicker} disabled={adding} aria-busy={adding || undefined}
              title="Add files from this Mac to the Library. Realm keeps its own copy of each.">
              <Icon name="add" size={16} />Add files
            </button>
          </div>}
        </header>
        <div className="lp-tools">
          <div className="desktop-search">
            <label className="search-glass"><Icon name="search" size={16} />
              <input ref={searchField} type="search" aria-label="Search files" placeholder={filter.by === "session" ? "Search this session's files" : "Search every space"}
                value={query} onChange={(event) => setQuery(event.target.value)} />
              <kbd className="library-kbd" aria-hidden="true">⌘F</kbd>
            </label>
            {filter.by !== "session" && <button ref={filterButton} type="button" className={`search-action${filter.by === "kind" ? " on" : ""}`}
              aria-label="Filter" title="Filter" aria-haspopup="menu" aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}>
              <Icon name="filter" size={16} />
            </button>}
            <button ref={sortButton} type="button" className="search-action" aria-label="Sort" title="Sort"
              aria-haspopup="menu" aria-expanded={sortOpen} onClick={() => setSortOpen(!sortOpen)}>
              <Icon name="librarySort" size={16} />
            </button>
          </div>
          <div className="end">
            <div className="library-view" role="group" aria-label="View files as">
              {(["list", "grid"] as const).map((mode) => (
                <button key={mode} type="button" className={`v-${mode}${view === mode ? " on" : ""}`}
                  aria-label={mode === "list" ? "List" : "Grid"} title={mode === "list" ? "List" : "Grid"}
                  aria-pressed={view === mode} onClick={() => run(() => setLibraryView(mode))}>
                  <Icon name={mode === "list" ? "listView" : "grid"} size={16} />
                </button>
              ))}
            </div>
          </div>
        </div>
        {filterOpen && <Menu className="library-search-menu" align="right" anchorRef={filterButton} label="Browse by kind" onClose={() => setFilterOpen(false)}
          items={[
            { kind: "header", label: "Browse by kind" },
            { label: "All kinds", checked: filter.by === "recents", onSelect: () => choose({ by: "recents" }) },
            ...FILTER_KINDS.map((kind) => ({
              label: LIBRARY_KINDS[kind].label,
              checked: filter.by === "kind" && filter.kind === kind,
              onSelect: () => choose({ by: "kind", kind }),
            })),
          ]} />}
        {sortOpen && <Menu className="library-search-menu" align="right" anchorRef={sortButton} label="Sort by" onClose={() => setSortOpen(false)}
          items={[{ kind: "header", label: "Sort by" }, ...LIBRARY_SORTS.map((order) => ({ label: SORT_LABELS[order], checked: sort === order, onSelect: () => sortBy(order) }))]} />}
        {offer.length > 0 && (
          /* A decision, so it stays until it is answered, where the drop was — never a toast, which
             would leave before the person had read it. Escape leaves the page, and is no answer. */
          <div className="library-offer" role="group" aria-label="Add the files in a folder">
            <p className="library-offer-text">{folderOfferText(offer)}</p>
            <div className="library-offer-actions">
              <button type="button" className="btn" onClick={() => setOffer([])}>Not now</button>
              <button type="button" className="btn primary" disabled={adding}
                onClick={() => { const paths = offer.map((f) => f.path); setOffer([]); run(() => add(paths, true)); }}>
                Add {offerCount(offer) === 1 ? "1 file" : `${offerCount(offer)} files`}
              </button>
            </div>
          </div>
        )}
        <div className="lib-scroll" aria-busy={waiting}>
          {waiting && !entries.length && <PaneLoader label="Loading files" />}
          {!waiting && !entries.length && (
            (counts.recents ?? 0) === 0 && !search.trim() ? (
              <EmptyState icon="artifact" title="No files yet">
                Files made in sessions, attached to messages, or added to the Library appear here.
              </EmptyState>
            ) : <EmptyState icon="search" title="Nothing matches">No file here matches that.</EmptyState>
          )}
          {[...groups].map(([day, files], index) => (
            <section key={day} aria-label={DAY_LABELS[day] ?? "Files"}>
              <div className={`lib-h${view === "list" && index === 0 ? " cols" : ""}`}>
                {view === "list" && index === 0
                  ? <span className="lbl">{DAY_LABELS[day] ?? "Files"}<span className="n">{day ? days[day] : total}</span></span>
                  : <>{DAY_LABELS[day] ?? "Files"}<span className="n">{day ? days[day] : total}</span></>}
                {view === "list" && index === 0 && <>
                  <span className="c">Space</span><span className="c">Made by</span>
                  <span className={`c r${sort === "modified" ? " on" : ""}`}>Modified{sort === "modified" && <Icon name="arrowDown" size={12} />}</span>
                </>}
              </div>
              <div className={view === "grid" ? "lib-grid" : "lib-rows"} role="list" onKeyDown={view === "grid" ? walkGrid : undefined}>
                {files.map((entry) => items.get(entry.id))}
              </div>
            </section>
          ))}
          {(next || waitingWithFiles) && (
            <div ref={sentinel} className="library-more">
              {waitingWithFiles && <span role="status" aria-label="Loading files"><Spinner /></span>}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
