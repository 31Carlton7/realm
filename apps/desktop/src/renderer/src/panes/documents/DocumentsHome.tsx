import { Icon } from "@realm/ui";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { LIBRARY_FILE_KINDS, chordsForCommand, displayKeyChord, type DocumentKind, type LibraryEntry, type MeetingNotesList } from "@realm/contracts";
import { useApp } from "../../state/store";
import { rpc } from "../../rpc/client";
import { tileToward } from "../../components/walk-grid";
import { LIBRARY_KINDS, LibraryItem } from "../../components/library-item/LibraryItem";
import { Menu } from "../../components/Menu";
import { EmptyState } from "../../components/EmptyState";
import { useDissolve } from "../../components/ScrollFades";
import { SEARCH_DEBOUNCE_MS } from "../../components/CommandPalette";
import { CodeFilePrompt, NEW_KINDS, NewMenu } from "./NewMenu";
import { canReveal, revealPath, showInLabel } from "./shown-file";
import { capabilities } from "../../platform";
import { recallHomeBrowse, rememberHomeBrowse, type HomeSort } from "./view-memory";
import {
  browseEntryOf, checkoutFileOf, fileKindOf, folderName, homeFilesOf, identityOf, libraryDetail, matchRun, meetingFileOf, paneTabOf, planNewFile, sessionDetail, withoutShown, type HomeFile,
} from "./home-model";

/** Rows a section shows before folding the rest: enough to read the shape of a session's work in a
 *  side pane at a glance, few enough that the Library under it is still on the first screen. */
const SECTION_ROWS = 8;
/** The card's narrowest column and the gap between columns, as the stylesheet lays the grid out
 *  (`.docs-cards`): what a folded section reads its column count from. */
const CARD_MIN = 132;
const CARD_GAP = 8;
/** One page of the index for each list. The session's own is every file it has touched, near enough;
 *  the Library's is the newest of the profile's, and its page is where the rest are browsed. */
const SESSION_LIMIT = 100;
const LIBRARY_LIMIT = 60;
const HOME_SORTS: readonly (readonly [HomeSort, string])[] = [["modified", "Modified"], ["name", "Name"], ["kind", "Kind"]];

type Lists = { forQuery: string; session: LibraryEntry[] | null; meetings: MeetingNotesList | null; library: LibraryEntry[]; checkout: string[] | null };

/**
 * The documents pane before a file is open, and whenever its Files tab is: what this session has
 * made and been given, the space's meetings, what the Library holds, and a search over them and the
 * checkout — the one place a file is found, opened, made, or added to the next message.
 *
 * It replaces "Nothing open yet" over a void, and a ⌘P palette that found a file in one place and
 * then opened a pane somewhere else. Every list here is a real record: the session's files and the
 * Library's are the artifacts index (a file the agent wrote or edited, a file attached to a message),
 * and the checkout's are `project.files`, which is git's own list. A meeting's notes are written by
 * Realm when the meeting ends, by no session, so the index never holds them: they are read from the
 * space's `meetings/` folder. Nothing is folded, guessed or kept on the side.
 */
export function DocumentsHome({ spaceId, root, sessionId, searchAsk, onOpen, onNewKind, onNewFile, onBrowse, taken }: {
  spaceId: string;
  /** The checkout the pane is rooted at; null until its environment has loaded. */
  root: string | null;
  /** The session the pane serves — the owner of the side pane it is a tab of — or null for a pane of
   *  its own, which has no session to list or to add a file to. */
  sessionId: string | null;
  /** Bumped to put the keyboard in the search: ⌘P, from anywhere. */
  searchAsk: number;
  /** Open a file in the pane, by its tab path. */
  onOpen: (rel: string) => void;
  onNewKind: (kind: DocumentKind, ext: string, stem: string) => void;
  onNewFile: (name: string) => void;
  onBrowse: () => void;
  taken: () => Promise<ReadonlySet<string>>;
}) {
  const libraryArtifacts = useApp((s) => s.libraryArtifacts);
  const searchProjectFiles = useApp((s) => s.searchProjectFiles);
  const listMeetingNotes = useApp((s) => s.listMeetingNotes);
  const profileId = useApp((s) => s.spaces.find((x) => x.id === spaceId)?.profileId ?? null);
  /* What the session has DONE, as two numbers: re-reading on them is what makes a file the agent just
     wrote appear without a watcher, because the transcript growing is the same event as the agent
     having run something. The session's file browser listens the same way. The media a turn left on
     disk (`files_made`) arrives after the settle and adds no block, so it is counted beside them. */
  const beat = useApp((s) => {
    const t = sessionId ? s.transcripts[sessionId]?.t : undefined;
    return t ? t.blocks.length + Object.keys(t.made ?? {}).length : 0;
  });
  const status = useApp((s) => (sessionId ? s.sessionStatus[sessionId] ?? null : null));
  const pending = useApp((s) => (sessionId ? s.pendingAttachments[sessionId] : undefined));
  // Files added to the Library from this window — the page over this pane, say — are asked for again.
  const libraryRevision = useApp((s) => s.libraryRevision);
  const attachPaths = useApp((s) => s.attachPaths);
  const removeAttachment = useApp((s) => s.removeAttachment);
  const removeLibraryFiles = useApp((s) => s.removeLibraryFiles);
  const openDestinationPage = useApp((s) => s.openDestinationPage);
  const openViewer = useApp((s) => s.openViewer);
  const keybindings = useApp((s) => s.keybindings);
  const run = useApp((s) => s.run);
  const view = useApp((s) => s.documentsView);
  const setDocumentsView = useApp((s) => s.setDocumentsView);
  const grid = view === "grid";

  const [query, setQuery] = useState("");
  const [browse, setBrowse] = useState(() => recallHomeBrowse(spaceId));
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const sortButton = useRef<HTMLButtonElement>(null);
  const choose = (next: typeof browse) => { setBrowse(next); rememberHomeBrowse(spaceId, next); };
  const [lists, setLists] = useState<Lists | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [codePrompt, setCodePrompt] = useState<ReadonlySet<string> | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const codeButton = useRef<HTMLButtonElement>(null);
  useDissolve(scroller);
  const columns = useColumns(scroller, grid);
  /* Every fetch carries the generation it was started under, so an answer for a query already retyped
     can never land on top of the answer for the one on screen. */
  const generation = useRef(0);
  const q = query.trim();
  // A meeting that ends while the home is up is listed when its file is written, and again when final.
  const [meetingsSaved, setMeetingsSaved] = useState(0);
  useEffect(() => rpc().on("meetings.notesProgress", (p) => { if (p.spaceId === spaceId) setMeetingsSaved((n) => n + 1); }), [spaceId]);

  useEffect(() => {
    const gen = ++generation.current;
    // Rested, so a word typed or a burst of tool calls in one turn is one round of asking.
    const t = setTimeout(() => {
      void Promise.all([
        sessionId ? libraryArtifacts({ sessionId, perFile: true, query: q, limit: SESSION_LIMIT }) : null,
        listMeetingNotes(spaceId).catch(() => null),
        libraryArtifacts({ profileId, perFile: true, query: q, limit: LIBRARY_LIMIT }),
        q && root ? searchProjectFiles(q, root).catch(() => null) : null,
      ]).then(([session, meetings, library, checkout]) => {
        if (generation.current !== gen) return;
        setLists({ forQuery: q, session: session?.entries ?? null, meetings, library: library.entries, checkout: checkout?.hits.map((h) => h.path) ?? null });
      }).catch(() => { /* the lists keep what they last showed; the next beat asks again */ });
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [sessionId, spaceId, profileId, root, q, beat, status, libraryRevision, meetingsSaved, libraryArtifacts, searchProjectFiles, listMeetingNotes]);

  // ⌘P: the keyboard in the search, with what was typed last selected so the next word replaces it.
  useEffect(() => {
    if (searchAsk === 0) return;
    search.current?.focus();
    search.current?.select();
  }, [searchAsk]);

  /* The four lists, each one minus what a list above it already shows: a file is one file on this
     page, listed where it says the most — the session's own, then the space's meetings, then the
     Library's, then the checkout's. */
  const sections = useMemo(() => {
    if (!lists) return null;
    const session = lists.session ? homeFilesOf(lists.session, root, (e, place) => sessionDetail(e, place, e.path)) : null;
    const shown = new Set((session ?? []).map(identityOf));
    const { root: folder, notes } = lists.meetings ?? { root: "", notes: [] };
    const named = notes.map((note) => meetingFileOf(note, folder, root)).filter((f) => !lists.forQuery || matchRun(f.name, lists.forQuery));
    const meetings = withoutShown(named, shown);
    for (const f of meetings) shown.add(identityOf(f));
    const library = withoutShown(homeFilesOf(lists.library, root, libraryDetail), shown);
    for (const f of library) shown.add(identityOf(f));
    const checkout = lists.checkout && root ? withoutShown(lists.checkout.map((rel) => checkoutFileOf(rel, root)), shown) : null;
    return { session, meetings, library, checkout };
  }, [lists, root]);

  /* The kind chosen in Filter and the order chosen in Sort, applied to each list in turn: a file is
     still listed once, under the head that says the most about it. */
  const shape = (files: HomeFile[]): HomeFile[] => {
    const kept = browse.kind === "all" ? files : files.filter((f) => fileKindOf(f.name) === browse.kind);
    if (browse.sort === "modified") return kept;
    const by = browse.sort === "name" ? (f: HomeFile) => f.name.toLowerCase() : (f: HomeFile) => fileKindOf(f.name);
    return [...kept].sort((a, b) => by(a).localeCompare(by(b)));
  };
  const shown = useMemo(() => sections && {
    session: sections.session && shape(sections.session), meetings: shape(sections.meetings),
    library: shape(sections.library), checkout: sections.checkout && shape(sections.checkout),
  }, [sections, browse]);

  const attached = useMemo(() => new Set((pending ?? []).map((a) => a.path)), [pending]);
  const attach = (f: HomeFile) => (sessionId && f.abs ? {
    on: attached.has(f.abs),
    toggle: () => {
      if (attached.has(f.abs!)) removeAttachment(sessionId, f.abs!);
      else run(() => attachPaths(sessionId, [f.abs!]));
    },
  } : null);
  /* A file the pane has an editor or a page for opens HERE, as a tab — inside the checkout, or outside
     it read-only when the pane draws it from text (`paneTabOf`): a REPORT.md in another worktree is
     markdown, never Quick Look's grey picture of its source. A picture, a video or a sound opens in
     the media viewer, which is where media is looked at — with this session's prompter under it — and
     so does anything else, a PDF elsewhere, a download the user attached, an archive: the viewer every
     other list of files opens, which says what Realm can do with it. Beside it, the home's other files the viewer would show, so ← and →
     walk the list as it reads. */
  const inPane = (f: HomeFile) => paneTabOf(f) !== null;
  const opensHere = (f: HomeFile) => inPane(f) && f.type !== "image" && f.type !== "video" && f.type !== "audio";
  const open = (f: HomeFile) => {
    if (opensHere(f)) { onOpen(paneTabOf(f)!); return; }
    if (!f.abs) return;
    const beside = [...(shown?.session ?? []), ...(shown?.meetings ?? []), ...(shown?.library ?? []), ...(shown?.checkout ?? [])]
      .filter((x) => x.abs && !opensHere(x));
    openViewer({
      files: beside.map((x) => ({ path: x.abs!, name: x.name, from: x.from, inPane: inPane(x) })),
      index: Math.max(0, beside.findIndex((x) => x.key === f.key)), sessionId, spaceId,
    });
  };

  const searching = lists !== null && lists.forQuery !== "";
  const names = new Set([...(sections?.session ?? []), ...(sections?.meetings ?? []), ...(sections?.library ?? []), ...(sections?.checkout ?? [])].map((f) => f.name.toLowerCase()));
  /* A query that is a file name nothing here has is an offer to make it: ⌘P, "notes.md", Return.
     Only a name this pane would make — `planNewFile` refuses a path, a kind it cannot write, a name
     the folder already has. */
  const creatable = searching && !names.has(lists.forQuery.toLowerCase()) ? planNewFile(lists.forQuery) : null;
  const chord = chordsForCommand(keybindings, "palette.files")[0];
  const nothing = sections !== null && !searching && (sections.session ?? []).length === 0 && sections.meetings.length === 0 && sections.library.length === 0;

  const onKeyDown = (e: ReactKeyboardEvent) => {
    const rows = [...(scroller.current?.querySelectorAll<HTMLButtonElement>(".library-open") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const inSearch = e.target === search.current;
    if (inSearch && e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); rows[0]?.click(); return; }
    if (inSearch && e.key === "Escape" && query) { e.preventDefault(); setQuery(""); return; }
    if (grid && at >= 0 && !e.metaKey && !e.altKey && !e.ctrlKey && e.key.startsWith("Arrow")) {
      // Cards walk the grid as the Library's do; up off the first row is the search, as it is from the
      // first row of the list.
      const to = tileToward(e.key, rows[at]!, rows);
      if (!to && e.key !== "ArrowUp") return;
      e.preventDefault();
      if (!to) { search.current?.focus(); return; }
      to.focus();
      to.scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if (inSearch) { if (e.key === "ArrowDown" && rows[0]) { e.preventDefault(); rows[0].focus(); } return; }
    if (at < 0) return;
    e.preventDefault();
    if (e.key === "ArrowDown") rows[Math.min(at + 1, rows.length - 1)]!.focus();
    else if (at === 0) search.current?.focus();
    else rows[at - 1]!.focus();
  };

  /* A file the person added goes back out of the Library from here too — its menu, or Delete on the
     row — and the keyboard moves on to the row after it once the lists without it are back. */
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const key = focusNext.current;
    if (key === null || !scroller.current) return;
    const row = scroller.current.querySelector<HTMLElement>(`[data-entry="${CSS.escape(key)}"] > .library-open`);
    if (!row) return;
    focusNext.current = null;
    row.focus();
  }, [sections]);
  const remove = (f: HomeFile) => (f.from?.kind === "added" && f.abs && profileId ? () => run(async () => {
    const rows = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-entry]") ?? [])];
    const at = rows.findIndex((r) => r.dataset["entry"] === f.key);
    const held = at >= 0 && rows[at]!.contains(document.activeElement);
    const next = rows[at + 1] ?? rows[at - 1];
    const r = await removeLibraryFiles(profileId, [f.abs!]);
    if (held && next && r?.removal) focusNext.current = next.dataset["entry"] ?? null;
  }) : null);

  const toggle = (id: string) => setExpanded((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  /* Folded, a grid keeps whole rows: as many cards as fill the rows the list's eight would, so a
     section never ends on one card alone (design.md, "A picture ends where its subject does"). */
  const folded = grid ? columns * Math.ceil(SECTION_ROWS / columns) : SECTION_ROWS;
  const more = (id: string, files: HomeFile[]) => files.length > folded && (
    <button type="button" className="btn-quiet docs-home-more" onClick={() => toggle(id)}>
      {expanded.has(id) ? "Show fewer" : `Show all ${files.length}`}
    </button>
  );
  const rowsOf = (id: string, files: HomeFile[]) => {
    const visible = expanded.has(id) ? files : files.slice(0, folded);
    const items = visible.map((f) => (
      <LibraryItem key={f.key} view={grid ? "grid" : "list"} entry={browseEntryOf(f)} onOpen={() => open(f)}
        onAttach={attach(f) ?? undefined} onRemove={remove(f) ?? undefined} />
    ));
    return (
      <>
        <div className={grid ? "lib-grid" : "lib-rows"} role="list">{items}</div>
        {more(id, files)}
      </>
    );
  };

  /* Each list is a group under a head, as the Library's days are; the first head of a list also names
     the columns, laid on the rows' own grid. */
  let firstHead = true;
  const head = (title: string, count: number, action?: ReactNode) => {
    const cols = !grid && firstHead;
    firstHead = false;
    return (
      <div className={cols ? "lib-h cols" : "lib-h"}>
        {cols ? <span className="lbl">{title}<span className="n">{count}</span></span> : <>{title}<span className="n">{count}</span></>}
        {cols && <>
          <span className="c">Made by</span>
          <span className={`c r${browse.sort === "modified" ? " on" : ""}`}>Modified{browse.sort === "modified" && <Icon name="chevronDown" size={12} />}</span>
        </>}
        {action}
      </div>
    );
  };
  const count = [...(shown?.session ?? []), ...(shown?.meetings ?? []), ...(shown?.library ?? []), ...(shown?.checkout ?? [])].length;
  const filtered = browse.kind !== "all";

  return (
    <div className="docs-home docs-lib library-items" onKeyDown={onKeyDown}>
      <div className="lib-bar">
        <span className="name">Library</span>
        <span className="meta">{nothing ? "Empty" : `${count} ${count === 1 ? "item" : "items"}`}</span>
        <div className="end">
          {!nothing && <div className="library-view" role="group" aria-label="Show files as">
            {(["list", "grid"] as const).map((v) => (
              <button key={v} type="button" className={`v-${v}${view === v ? " on" : ""}`}
                aria-label={v === "grid" ? "Grid" : "List"} title={v === "grid" ? "Grid" : "List"}
                aria-pressed={view === v} onClick={() => run(() => setDocumentsView(v))}>
                <Icon name={v === "list" ? "listView" : "grid"} size={16} />
              </button>
            ))}
          </div>}
          <NewMenu variant="bar" folder={root ? folderName(root) : null}
            onNewKind={onNewKind} onNewFile={onNewFile} onOpenExisting={onBrowse} taken={taken} />
          {/* With no file open, the thing to show is the folder the pane writes into. */}
          {root && canReveal() && (
            <button type="button" className="icon-btn" aria-label={`Show ${folderName(root)} in ${capabilities().fileManager}`}
              title={showInLabel()} onClick={() => revealPath(root)}>
              <Icon name="folder" size={16} />
            </button>
          )}
        </div>
      </div>

      <div className="lib-tools">
        <div className="desktop-search">
          <label className="search-glass"><Icon name="search" size={16} />
            <input ref={search} type="search" aria-label="Search files" placeholder="Search this space’s library"
              value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
            {chord && !query && <kbd className="library-kbd" aria-hidden="true">{displayKeyChord(chord)}</kbd>}
          </label>
          <button ref={filterButton} type="button" className={`search-action${filtered ? " on" : ""}`}
            aria-label="Filter" title="Filter" aria-haspopup="menu" aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}>
            <Icon name="filter" size={16} />
          </button>
          <button ref={sortButton} type="button" className="search-action" aria-label="Sort" title="Sort"
            aria-haspopup="menu" aria-expanded={sortOpen} onClick={() => setSortOpen(!sortOpen)}>
            <Icon name="librarySort" size={16} />
          </button>
        </div>
      </div>
      {filterOpen && <Menu inApp className="library-search-menu" align="right" anchorRef={filterButton} label="File kind" onClose={() => setFilterOpen(false)}
        items={[
          { kind: "header", label: "File kind" },
          { label: "All kinds", checked: browse.kind === "all", onSelect: () => choose({ ...browse, kind: "all" }) },
          ...LIBRARY_FILE_KINDS.filter((k) => k !== "other" && k !== "folder").map((kind) => ({
            label: LIBRARY_KINDS[kind].label, checked: browse.kind === kind, onSelect: () => choose({ ...browse, kind }),
          })),
        ]} />}
      {sortOpen && <Menu inApp className="library-search-menu" align="right" anchorRef={sortButton} label="Sort by" onClose={() => setSortOpen(false)}
        items={[{ kind: "header", label: "Sort by" }, ...HOME_SORTS.map(([sort, label]) => ({ label, checked: browse.sort === sort, onSelect: () => choose({ ...browse, sort }) }))]} />}

      <div className="lib-scroll docs-home-scroll" ref={scroller} style={grid ? { "--cols": columns } as CSSProperties : undefined}>
        {nothing ? (
          <EmptyState icon="documents" title="No files yet" actions={<>
            <button type="button" className="btn primary" onClick={() => { const d = NEW_KINDS[0]!; onNewKind(d.kind, d.ext, d.stem); }}>
              <Icon name="documents" size={14} />New document
            </button>
            <button ref={codeButton} type="button" className="btn" onClick={() => { void taken().catch(() => new Set<string>()).then(setCodePrompt); }}>
              <Icon name="code" size={14} />Code file…
            </button>
          </>}>
            {sessionId
              ? "Files the agent writes or edits in this session, and files you attach to a message, appear here — with everything in your Library."
              : "Every file a session writes, and every file you attach to a message, appears here."}
          </EmptyState>
        ) : shown && (
          <>
            {shown.session && (!searching || shown.session.length > 0) && (
              <section aria-label="This session">
                {head("This session", shown.session.length)}
                {shown.session.length > 0 ? rowsOf("session", shown.session) : (
                  <p className="docs-home-note">
                    {filtered ? "No file of this kind yet." : "Nothing yet. Files the agent writes or edits in this session, and files you attach to a message, appear here."}
                  </p>
                )}
              </section>
            )}
            {shown.meetings.length > 0 && (
              <section aria-label="Meetings">{head("Meetings", shown.meetings.length)}{rowsOf("meetings", shown.meetings)}</section>
            )}
            {(!searching || shown.library.length > 0) && (
              <section aria-label="Library">
                {head("Library", shown.library.length, <button type="button" className="btn-quiet end" onClick={() => openDestinationPage("library-page")}>Open the Library</button>)}
                {shown.library.length > 0 ? rowsOf("library", shown.library) : (
                  <p className="docs-home-note">
                    {filtered ? "No file of this kind yet." : sessionId ? "Files from your other sessions appear here." : "Every file a session writes, and every file you attach, is kept here."}
                  </p>
                )}
              </section>
            )}
            {shown.checkout && shown.checkout.length > 0 && root && (
              <section aria-label={`In ${folderName(root)}`}>{head(`In ${folderName(root)}`, shown.checkout.length)}{rowsOf("checkout", shown.checkout)}</section>
            )}
            {searching && (creatable?.ok ? (
              <div className="lib-rows" role="list">
                <div className="li" role="listitem">
                  <button type="button" className="library-open" aria-label={`Create ${creatable.name}`} onClick={() => onNewFile(creatable.name)} />
                  <span className="ft"><Icon name="add" size={20} /></span>
                  <span className="txt"><span className="nm">Create {creatable.name}</span><span className="meta">{creatable.says}</span></span>
                </div>
              </div>
            ) : shown.library.length === 0 && (shown.session ?? []).length === 0 && shown.meetings.length === 0 && (shown.checkout ?? []).length === 0 && (
              <p className="docs-home-note docs-home-none">No file matches “{lists!.forQuery}”.</p>
            ))}
          </>
        )}
      </div>

      {codePrompt && (
        <CodeFilePrompt anchorRef={codeButton} taken={codePrompt}
          onCreate={(name) => { setCodePrompt(null); onNewFile(name); }} onClose={() => setCodePrompt(null)} />
      )}
    </div>
  );
}

/** How many columns the grid lays out at the scroller's width, kept as the pane is resized. */
function useColumns(scroller: RefObject<HTMLElement | null>, on: boolean): number {
  const [columns, setColumns] = useState(1);
  useEffect(() => {
    const el = scroller.current;
    if (!on || !el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const width = el.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0");
      setColumns(Math.max(1, Math.floor((width + CARD_GAP) / (CARD_MIN + CARD_GAP))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scroller, on]);
  return columns;
}
