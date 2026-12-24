import { Icon } from "@realm/ui";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { LIBRARY_FILE_KINDS, LIBRARY_QUERY_MAX, chordsForCommand, displayKeyChord, type DocumentEntry, type DocumentKind, type LibraryEntry, type MeetingNotesList } from "@realm/contracts";
import { useApp } from "../../state/store";
import { rpc } from "../../rpc/client";
import { tileToward } from "../../components/walk-grid";
import { LIBRARY_KINDS, LibraryItem } from "../../components/library-item/LibraryItem";
import { Menu, type MenuItem } from "../../components/Menu";
import { useDissolve } from "../../components/ScrollFades";
import { SEARCH_DEBOUNCE_MS } from "../../components/CommandPalette";
import { CodeFilePrompt, NEW_KINDS, NewMenu } from "./NewMenu";
import { folderOffer, nameList } from "../../state/library-add";
import { canReveal, revealPath, showInLabel } from "./shown-file";
import { capabilities } from "../../platform";
import { DEFAULT_BROWSE, HOME_DATES, readHomeBrowse, recallHomeBrowse, rememberHomeBrowse, type HomeBrowse, type HomeDate, type HomeSort } from "./view-memory";
import {
  askOnce, browseEntryOf, checkoutFileOf, filesTouched, folderName, homeFilesOf, identityOf, libraryDetail, matchRun, meetingFileOf, paneTabOf, planNewFile, sessionDetail, shapeFiles, withoutShown, type Asking, type FileFacts, type HomeFile,
} from "./home-model";
import { FileManagerMark } from "../../components/FileManagerMark";
import { FileMark } from "../../components/file-icon";
import { LoadingMark } from "../../components/LoadingMark";

/** Rows a section shows before folding the rest: enough to read the shape of a session's work in a
 *  side pane at a glance, few enough that the Library under it is still on the first screen. */
const SECTION_ROWS = 8;
/** The card's narrowest column and the gap between columns, as the stylesheet lays the grid out
 *  (`.docs-cards`): what a folded section reads its column count from. */
const CARD_MIN = 160;
const CARD_GAP = 8;
/** One page of the index for each list. The session's own is every file it has touched, near enough;
 *  the Library's is the newest of the profile's, and its page is where the rest are browsed. */
const SESSION_LIMIT = 100;
const LIBRARY_LIMIT = 60;
const HOME_SORTS: readonly (readonly [HomeSort, string])[] = [["name", "Name"], ["modified", "Modified"], ["created", "Created"], ["kind", "Kind"], ["size", "Size"]];
/** The words for each sort's two orders: its own first, then the reverse. */
const SORT_ORDERS: Record<HomeSort, readonly [string, string]> = {
  name: ["A to Z", "Z to A"], kind: ["A to Z", "Z to A"], modified: ["Newest first", "Oldest first"], created: ["Newest first", "Oldest first"], size: ["Largest first", "Smallest first"],
};
const DATE_LABELS: Record<Exclude<HomeDate, "any">, string> = { today: "Today", week: "Last 7 days", month: "Last 30 days" };
/** Which list the home shows beside a session: one at a time, under one switch. */
type HomeSection = "session" | "library";
/** The side each pane was last switched to, by its workspace and session, for as long as the window is up. */
const sectionPicks = new Map<string, HomeSection>();
export const forgetHomeSections = (): void => sectionPicks.clear();
/** A folder of the space's checkout, by its path from the root, and how much is in it. */
type Folder = { name: string; path: string; items: number | null };
/** What one open folder holds: its folders, then its files. */
type Inside = { folder: string; forQuery: string; folders: Folder[]; files: HomeFile[] };
/** Every folder the home has shown, in order, and which one is shown: what Back and Forward walk. */
type Trail = { stops: string[]; at: number };

type Lists = {
  forQuery: string; forSession: string | null;
  /** The profile, session and search the two index lists were asked under: a refresh under the same
   *  scope keeps what they have paged in, and a page lands only on lists of its own scope. */
  scope: string;
  session: LibraryEntry[] | null; meetings: MeetingNotesList | null; library: LibraryEntry[]; checkout: string[] | null;
  /** How many files each list holds under the search, as the index counts them: a list is one page of its total. */
  sessionTotal: number; libraryTotal: number;
  /** What the Library's own browse says about each file, by path: new, starred, first recorded, size. */
  facts: Map<string, FileFacts>;
  folders: Folder[];
  /** Which page brought each file of the two index lists, by path: 0 for the first, and for a file
   *  that has come since. A sort the index does not page in keeps each page in its own place. */
  sessionPages: Map<string, number>; libraryPages: Map<string, number>;
};
/** A row's place in the index, newest first: what `before` pages past. */
type Cursor = { ts: number; id: string };
type Page = { entries: LibraryEntry[]; total: number };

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
export function DocumentsHome({ spaceId, documentsId, root, sessionId, searchAsk, onOpen, onNewKind, onNewFile, onBrowse, taken }: {
  spaceId: string;
  /** The pane's workspace: where a new folder is made and the folders are listed from. */
  documentsId: string;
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
  // Re-reading when the session touches a file is what makes a file the agent just wrote appear without a watcher.
  const beat = useApp((s) => {
    const t = sessionId ? s.transcripts[sessionId]?.t : undefined;
    return t ? filesTouched(t) : 0;
  });
  const pending = useApp((s) => (sessionId ? s.pendingAttachments[sessionId] : undefined));
  // Files added to the Library from this window — the page over this pane, say — are asked for again.
  const libraryRevision = useApp((s) => s.libraryRevision);
  const attachPaths = useApp((s) => s.attachPaths);
  const removeAttachment = useApp((s) => s.removeAttachment);
  const removeLibraryFiles = useApp((s) => s.removeLibraryFiles);
  const openLibrary = useApp((s) => s.openLibrary);
  const browseLibrary = useApp((s) => s.browseLibrary);
  const addLibraryFiles = useApp((s) => s.addLibraryFiles);
  const pickFiles = useApp((s) => s.pickFiles);
  const pathForFile = useApp((s) => s.pathForFile);
  const toast = useApp((s) => s.toast);
  const listDocumentEntries = useApp((s) => s.listDocumentEntries);
  const createDocumentFolder = useApp((s) => s.createDocumentFolder);
  const loadDocumentsBrowse = useApp((s) => s.loadDocumentsBrowse);
  const saveDocumentsBrowse = useApp((s) => s.saveDocumentsBrowse);
  const spaceName = useApp((s) => s.spaces.find((x) => x.id === spaceId)?.name ?? "this space");
  const openDestinationPage = useApp((s) => s.openDestinationPage);
  const openViewer = useApp((s) => s.openViewer);
  const keybindings = useApp((s) => s.keybindings);
  const run = useApp((s) => s.run);
  const view = useApp((s) => s.documentsView);
  const setDocumentsView = useApp((s) => s.setDocumentsView);
  const grid = view === "grid";

  const [query, setQuery] = useState("");
  const [browse, setBrowse] = useState<HomeBrowse>(() => recallHomeBrowse(spaceId) ?? DEFAULT_BROWSE);
  const paneKey = `${documentsId}\n${sessionId ?? ""}`;
  // Read each render, so a tab moved into another session's run shows that session's pick, not this one's.
  const homeSection = sectionPicks.get(paneKey) ?? null;
  const [, setPicks] = useState(0);
  const switchName = useId();
  const pickSection = (side: HomeSection) => { sectionPicks.set(paneKey, side); setPicks((n) => n + 1); };
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [naming, setNaming] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const sortButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  /* A choice is a change to the latest browse, not to the one the menu was drawn with: a menu that stays
     open takes the next pick on top of the last. */
  const latest = useRef(browse);
  latest.current = browse;
  const choose = (change: Partial<HomeBrowse>) => {
    const next = { ...latest.current, ...change };
    latest.current = next;
    setBrowse(next);
    rememberHomeBrowse(spaceId, next);
    run(() => saveDocumentsBrowse(spaceId, next));
  };
  /* A space's filter and sort outlive the run: a space not chosen for yet this run reads them from
     the settings, unless the person has already chosen while they loaded. */
  useEffect(() => {
    if (recallHomeBrowse(spaceId)) return;
    let live = true;
    void loadDocumentsBrowse(spaceId).then((raw) => {
      if (!live || raw === null || recallHomeBrowse(spaceId)) return;
      const stored = readHomeBrowse(raw);
      rememberHomeBrowse(spaceId, stored);
      setBrowse(stored);
    }).catch(() => { /* the defaults stand */ });
    return () => { live = false; };
  }, [spaceId, loadDocumentsBrowse]);
  /* The Library is looked at when its home is: what was made since the last look is new, as the
     Library page counts it, and this look is the next one's "since". */
  const visit = useRef<{ profileId: string; opened: ReturnType<typeof openLibrary> } | null>(null);
  const [loaded, setLists] = useState<Lists | null>(null);
  // Lists asked for another session (the tab moved into another session's run) are not this one's yet.
  const lists = loaded?.forSession === sessionId ? loaded : null;
  const listsNow = useRef(lists);
  listsNow.current = lists;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [codePrompt, setCodePrompt] = useState<ReadonlySet<string> | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const codeButton = useRef<HTMLButtonElement>(null);
  useDissolve(scroller);
  /* Every fetch carries the generation it was started under, so an answer for a query already retyped
     can never land on top of the answer for the one on screen. */
  const generation = useRef(0);
  const q = query.trim();
  // A meeting that ends while the home is up is listed when its file is written, and again when final.
  const [meetingsSaved, setMeetingsSaved] = useState(0);
  useEffect(() => rpc().on("meetings.notesProgress", (p) => { if (p.spaceId === spaceId) setMeetingsSaved((n) => n + 1); }), [spaceId]);

  const [foldersMade, setFoldersMade] = useState(0);
  const asking = useRef<Asking>({ ask: async () => {}, running: false, again: false });
  /** Asks for the next page of one list, after the last row it holds, under the search it was listed for. */
  const pageIn = useRef<(side: HomeSection) => void>(() => {});
  const paging = useRef(false);
  useEffect(() => {
    const gen = ++generation.current;
    // Asked only about the files listed: a browse of the whole Library holds the server for seconds on a big one (#1214).
    const factsOf = async (listed: readonly LibraryEntry[]): Promise<Map<string, FileFacts>> => {
      if (!profileId || visit.current?.profileId !== profileId) return new Map();
      try {
        const { seenSince } = await visit.current.opened;
        const paths = [...new Set(listed.map((e) => e.path))];
        // A list paged past its first page can hold more files than one browse takes.
        const pages = await Promise.all(chunks(paths, LIBRARY_QUERY_MAX).map((part) =>
          browseLibrary({ profileId, filter: { by: "recents" }, sort: "modified", query: q, seenSince, paths: part, limit: LIBRARY_QUERY_MAX })));
        return new Map(pages.flatMap((page) => page.entries).map((e) => [e.path, { isNew: e.isNew, starred: e.starred, created: e.created, details: e.details }]));
      } catch { return new Map(); }
    };
    /* The space's own folders, at the top of its documents folder, each with how many things are in it. */
    const foldersOf = async (): Promise<Folder[]> => {
      try {
        const top = await listDocumentEntries(documentsId, "");
        return await foldersWithCounts(listDocumentEntries, documentsId, top.filter((e) => e.isDir && (!q || matchRun(e.name, q))));
      } catch { return []; }
    };
    const scope = `${profileId ?? ""}\n${sessionId ?? ""}\n${q}`;
    asking.current.ask = () => {
      // Opened beside the lists, so once they are back they wait on the browse alone, not on the visit too.
      if (profileId && visit.current?.profileId !== profileId) {
        visit.current = { profileId, opened: openLibrary(profileId) };
        visit.current.opened.catch(() => { /* factsOf answers no facts for a visit that failed */ });
      }
      /* A list paged past its first page is asked again down to the last row it holds, so a beat
         neither folds it back to one page nor drops its oldest rows when a file comes in at the top. */
      const held = listsNow.current?.scope === scope ? listsNow.current : null;
      const through = (rows: LibraryEntry[] | null | undefined, size: number): Cursor | null => {
        const last = rows && rows.length > size ? rows.at(-1)! : null;
        return last && { ts: last.ts, id: last.id };
      };
      return Promise.all([
        sessionId ? rowsDownTo((limit, before) => libraryArtifacts({ sessionId, perFile: true, query: q, limit, before }), SESSION_LIMIT, through(held?.session, SESSION_LIMIT)) : null,
        listMeetingNotes(spaceId).catch(() => null),
        rowsDownTo((limit, before) => libraryArtifacts({ profileId, perFile: true, query: q, limit, before }), LIBRARY_LIMIT, through(held?.library, LIBRARY_LIMIT)),
        q && root ? searchProjectFiles(q, root).catch(() => null) : null,
        foldersOf(),
      ]).then(async ([session, meetings, library, checkout, folders]) => {
        const facts = await factsOf([...session?.entries ?? [], ...library.entries]);
        if (generation.current !== gen) return;
        setLists((cur) => {
          // A page that landed while this was out stays below the rows this answer vouches for.
          const kept = cur?.scope === scope ? cur : null;
          const sessionRows = session && withHeld(session, kept?.session);
          const libraryRows = withHeld(library, kept?.library);
          return {
            forQuery: q, forSession: sessionId, scope, session: sessionRows, meetings, library: libraryRows, checkout: checkout?.hits.map((h) => h.path) ?? null,
            facts: new Map([...kept?.facts ?? [], ...facts]), folders,
            sessionTotal: session?.total ?? 0, libraryTotal: library.total,
            sessionPages: pagesOf(sessionRows ?? [], kept?.sessionPages), libraryPages: pagesOf(libraryRows, kept?.libraryPages),
          };
        });
      }).catch(() => { /* the lists keep what they last showed; the next beat asks again */ });
    };
    pageIn.current = (side) => {
      const held = listsNow.current;
      const last = (side === "session" ? held?.session : held?.library)?.at(-1);
      if (!held || !last || paging.current || (side === "session" && !sessionId)) return;
      paging.current = true;
      const asked = side === "session" ? { sessionId } : { profileId };
      libraryArtifacts({ ...asked, perFile: true, query: held.forQuery, limit: side === "session" ? SESSION_LIMIT : LIBRARY_LIMIT, before: { ts: last.ts, id: last.id } })
        .then(async (page) => {
          const facts = await factsOf(page.entries);
          /* A refresh of the same lists may have landed meanwhile: the page still follows its cursor's
             row wherever that row now is, so nothing at the boundary is lost or listed twice. */
          setLists((cur) => {
            const rows = side === "session" ? cur?.session : cur?.library;
            const at = rows?.findIndex((e) => e.id === last.id) ?? -1;
            if (!cur || cur.scope !== held.scope || !rows || at < 0) return cur;
            const before = rows.slice(0, at + 1);
            const known = new Set(before.map((e) => e.path));
            const next = [...before, ...page.entries.filter((e) => !known.has(e.path))];
            const placed = side === "session" ? cur.sessionPages : cur.libraryPages;
            const n = Math.max(0, ...placed.values()) + 1;
            const pages = new Map([...placed, ...page.entries.filter((e) => !placed.has(e.path)).map((e) => [e.path, n] as const)]);
            return {
              ...cur, facts: new Map([...cur.facts, ...facts]),
              ...(side === "session" ? { session: next, sessionTotal: page.total, sessionPages: pages } : { library: next, libraryTotal: page.total, libraryPages: pages }),
            };
          });
        })
        .catch(() => { /* the list keeps what it holds; the end coming into view again asks again */ })
        .finally(() => { paging.current = false; });
    };
    // Rested, so a word typed or a burst of tool calls in one turn is one round of asking, and never two at once.
    const t = setTimeout(() => askOnce(asking.current), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [sessionId, spaceId, profileId, documentsId, root, q, beat, libraryRevision, meetingsSaved, foldersMade, libraryArtifacts, searchProjectFiles, listMeetingNotes, openLibrary, browseLibrary, listDocumentEntries]);

  /* A folder opens here, as the Finder opens one in its window: its folders and files in place of the
     home's lists, with Back and Forward through the folders shown and a crumb up to the Library. */
  const [trail, setTrail] = useState<Trail>({ stops: [""], at: 0 });
  const folder = trail.stops[trail.at]!;
  const goTo = (path: string) => {
    setQuery("");
    setNaming(null);
    setTrail((t) => (t.stops[t.at] === path ? t : { stops: [...t.stops.slice(0, t.at + 1), path], at: t.at + 1 }));
  };
  const step = (by: -1 | 1) => {
    setQuery("");
    setNaming(null);
    setTrail((t) => ({ ...t, at: Math.min(t.stops.length - 1, Math.max(0, t.at + by)) }));
  };
  const [inside, setInside] = useState<Inside | null>(null);
  useEffect(() => {
    if (folder === "" || !root) return;
    let live = true;
    const t = setTimeout(() => {
      void listDocumentEntries(documentsId, folder).then(async (entries) => {
        const found = entries.filter((e) => !q || matchRun(e.name, q));
        const folders = await foldersWithCounts(listDocumentEntries, documentsId, found.filter((e) => e.isDir));
        const files = found.filter((e) => !e.isDir).map((e) => checkoutFileOf(e.path, root));
        if (live) setInside({ folder, forQuery: q, folders, files });
      }).catch(() => { if (live) setInside({ folder, forQuery: q, folders: [], files: [] }); });
    }, SEARCH_DEBOUNCE_MS);
    return () => { live = false; clearTimeout(t); };
  }, [folder, documentsId, root, q, beat, foldersMade, listDocumentEntries]);
  const inFolder = folder !== "";
  const insideShown = inFolder && inside?.folder === folder ? inside : null;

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
    const known = (files: HomeFile[]): HomeFile[] => files.map((f) => { const facts = lists.facts.get(f.path); return facts ? { ...f, facts } : f; });
    const session = lists.session ? known(homeFilesOf(lists.session, root, (e, place) => sessionDetail(e, place, e.path))) : null;
    /* The switch shows one list at a time, so the Library lists every file it holds, the session's
       too, and its count is the index's own. */
    const shown = new Set<string>();
    const { root: folder, notes } = lists.meetings ?? { root: "", notes: [] };
    const named = notes.map((note) => meetingFileOf(note, folder, root)).filter((f) => !lists.forQuery || matchRun(f.name, lists.forQuery));
    const meetings = withoutShown(named, shown);
    for (const f of meetings) shown.add(identityOf(f));
    const library = withoutShown(known(homeFilesOf(lists.library, root, libraryDetail)), shown);
    for (const f of library) shown.add(identityOf(f));
    const checkout = lists.checkout && root ? withoutShown(lists.checkout.map((rel) => checkoutFileOf(rel, root)), shown) : null;
    return { session, meetings, library, checkout };
  }, [lists, root]);

  /* The Filter and Sort choices, applied to each list in turn: a file is still listed once, under the
     head that says the most about it. */
  const shown = useMemo(() => sections && lists && {
    session: sections.session && shapeInPages(sections.session, browse, lists.sessionPages), meetings: shapeFiles(sections.meetings, browse),
    library: shapeInPages(sections.library, browse, lists.libraryPages), checkout: sections.checkout && shapeFiles(sections.checkout, browse),
  }, [sections, lists, browse]);
  /* A folder is listed only while no filter is on, since no filter says anything about one. */
  const unnarrowed = browse.kind === "all" && browse.origin === "all" && !browse.starred && browse.date === "any";
  const folders = useMemo(() => (unnarrowed ? lists?.folders ?? [] : []), [lists, unnarrowed]);
  const folderFiles = useMemo(() => insideShown && shapeFiles(insideShown.files, browse), [insideShown, browse]);
  const folderFolders = insideShown && unnarrowed ? insideShown.folders : [];

  /* Beside a session, one switch picks the list: This session when it has files, the Library when it
     has none yet, and whichever was last picked in this pane after that. */
  const [opensOn, setOpensOn] = useState<{ key: string; side: HomeSection } | null>(null);
  if (lists?.session && lists.forQuery === "" && opensOn?.key !== paneKey) setOpensOn({ key: paneKey, side: lists.sessionTotal > 0 ? "session" : "library" });
  const switched = !inFolder && lists !== null && lists.session !== null;
  // A folder being named is drawn with the folders, on the Library side.
  const side: HomeSection = switched && naming === null ? homeSection ?? (opensOn?.key === paneKey ? opensOn.side : "session") : "library";
  const libraryFiles = [...(shown?.meetings ?? []), ...(shown?.library ?? []), ...(shown?.checkout ?? [])];
  const everyFile = inFolder ? folderFiles ?? [] : side === "session" ? shown?.session ?? [] : libraryFiles;
  const attached = useMemo(() => new Set((pending ?? []).map((a) => a.path)), [pending]);
  const attach = (f: HomeFile) => (sessionId && f.abs ? {
    on: attached.has(f.abs),
    toggle: () => {
      if (attached.has(f.abs!)) removeAttachment(sessionId, f.abs!);
      else run(() => attachPaths(sessionId, [f.abs!]));
    },
  } : null);
  /* A file the pane has an editor or a page for opens HERE, as a tab — inside the checkout, or outside
     it read-only when the pane draws it itself (`paneTabOf`): a REPORT.md in another worktree is
     markdown, never Quick Look's grey picture of its source, and a PDF added to the Library from
     anywhere is the PDF reader, never a still of its first page (#1182). A picture opens here too, on
     the window viewer's own stage, so it is the same picture from this list as from a session's (the
     owner, 12-05). A video or a sound opens in the media viewer, and so does anything else, a guide
     elsewhere, a download the user attached, an archive: the viewer every other list of files opens,
     which says what Realm can do with it. Beside it, the home's other files the viewer would show, so ← and →
     walk the list as it reads. */
  const inPane = (f: HomeFile) => paneTabOf(f) !== null;
  const opensHere = (f: HomeFile) => inPane(f) && f.type !== "video" && f.type !== "audio";
  const open = (f: HomeFile) => {
    if (opensHere(f)) { onOpen(paneTabOf(f)!); return; }
    if (!f.abs) return;
    const beside = everyFile.filter((x) => x.abs && !opensHere(x));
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
  const nothing = !inFolder && sections !== null && !searching && (sections.session ?? []).length === 0 && sections.meetings.length === 0 && sections.library.length === 0
    && (lists?.folders ?? []).length === 0;
  /* The scroller is drawn only once the lists have loaded, so the columns are measured when it is,
     not on mount, when there is none yet. */
  const drawn = !(nothing && naming === null) && !(inFolder ? !folderFiles : !shown);
  const columns = useColumns(scroller, grid && drawn);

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
  /* A list shorter than its total ends in Show all, which opens every one of them here: the rows loaded
     unfold, and while the index holds more, its next page is asked for as the list's end comes into view. */
  const more = (id: string, files: HomeFile[], limit: number, total: number) => {
    const side = id === "session" || id === "library" ? id : null;
    const unloaded = side !== null && total > files.length;
    if (!unloaded && files.length <= limit) return null;
    const open = expanded.has(id);
    return (
      <>
        {open && unloaded && <PageEnd key={files.length} onSeen={() => pageIn.current(side)} />}
        <button type="button" className="btn-quiet docs-home-more" onClick={() => { toggle(id); if (!open && unloaded) pageIn.current(side); }}>
          {open ? "Show fewer" : `Show all ${total.toLocaleString()}`}
        </button>
      </>
    );
  };
  const rowsOf = (id: string, files: HomeFile[], limit = folded, total = files.length) => {
    const visible = expanded.has(id) ? files : files.slice(0, limit);
    const items = visible.map((f) => (
      <LibraryItem key={f.key} view={grid ? "grid" : "list"} entry={browseEntryOf(f)} onOpen={() => open(f)}
        onAttach={attach(f) ?? undefined} onRemove={remove(f) ?? undefined} />
    ));
    return (
      <>
        <div className={grid ? "lib-grid" : "lib-rows"} role="list">{items}</div>
        {more(id, files, limit, total)}
      </>
    );
  };

  /* Each list is a group under a head, as the Library's days are; the first head over files also names
     the columns, laid on the rows' own grid. Folders have no maker or date, so their head never does. */
  let firstHead = true;
  const head = (title: string, count: number | null, action?: ReactNode, files = true) => {
    const cols = files && !grid && firstHead;
    if (files) firstHead = false;
    const n = count === null ? null : <span className="n">{count.toLocaleString()}</span>;
    return (
      <div className={cols ? "lib-h cols" : "lib-h"}>
        {cols ? <span className="lbl">{title}{n}{action}</span> : <>{title}{n}{action}</>}
        {cols && <>
          <span className="c">Made by</span>
          <span className={`c r${browse.sort === "modified" ? " on" : ""}`}>Modified{browse.sort === "modified" && <Icon name={browse.reversed ? "chevronUp" : "chevronDown"} size={12} />}</span>
        </>}
      </div>
    );
  };
  /* What each list holds, as the index counts it, never the page loaded of it. A filter is applied to
     the page here, so a filtered list counts what it shows. */
  const sessionTotal = !unnarrowed || !shown?.session ? shown?.session?.length ?? 0 : lists!.sessionTotal;
  const libraryTotal = !unnarrowed || !shown ? shown?.library.length ?? 0 : lists!.libraryTotal;
  /* Everything the Library side lists, folders included: one number for its switch label, the head's
     count and the link a search shows from the other side. */
  const libraryCount = libraryTotal + (shown?.meetings.length ?? 0) + (shown?.checkout?.length ?? 0) + folders.length;
  const count = inFolder ? everyFile.length + folderFolders.length : side === "session" ? sessionTotal : libraryCount;
  const fresh = everyFile.filter((f) => f.facts?.isNew).length;
  const unfiltered = inFolder ? insideShown?.files ?? [] : [...(sections?.session ?? []), ...(sections?.meetings ?? []), ...(sections?.library ?? []), ...(sections?.checkout ?? [])];
  const unfilteredFolders = inFolder ? insideShown?.folders.length ?? 0 : lists?.folders.length ?? 0;
  const kindCount = (kind: string) => unfiltered.filter((f) => browseEntryOf(f).fileKind === kind).length;
  /* One chip for each filter that is on, in the order the menu lists them. */
  const chips: { key: string; icon: string; text: string; clear: Partial<HomeBrowse> }[] = [
    ...(browse.kind !== "all" ? [{ key: "kind", icon: LIBRARY_KINDS[browse.kind].icon, text: LIBRARY_KINDS[browse.kind].label, clear: { kind: "all" as const } }] : []),
    ...(browse.origin !== "all" ? [{ key: "origin", icon: browse.origin === "session" ? "chat" : "userCircle", text: browse.origin === "session" ? "Made in a session" : "Added by you", clear: { origin: "all" as const } }] : []),
    ...(browse.starred ? [{ key: "starred", icon: "star", text: "Starred", clear: { starred: false } }] : []),
    ...(browse.date !== "any" ? [{ key: "date", icon: "calendarDay", text: DATE_LABELS[browse.date], clear: { date: "any" as const } }] : []),
  ];
  const filtered = chips.length > 0;
  const clearFilters: Partial<HomeBrowse> = { kind: "all", origin: "all", starred: false, date: "any" };

  const filterItems: MenuItem[] = [
    { kind: "header", label: "Kind" },
    ...LIBRARY_FILE_KINDS.filter((k) => k !== "other" && k !== "folder").map((kind): MenuItem => ({
      label: <>{LIBRARY_KINDS[kind].label}<span className="n">{kindCount(kind)}</span></>, icon: <Icon name={LIBRARY_KINDS[kind].icon} size={16} />,
      checked: browse.kind === kind, keepOpen: true, onSelect: () => choose({ kind: browse.kind === kind ? "all" : kind }),
    })),
    { kind: "separator" }, { kind: "header", label: "Where it came from" },
    ...([["session", "Made in a session", "chat"], ["you", "Added by you", "userCircle"]] as const).map(([origin, label, icon]): MenuItem => ({
      label, icon: <Icon name={icon} size={16} />, checked: browse.origin === origin, keepOpen: true,
      onSelect: () => choose({ origin: browse.origin === origin ? "all" : origin }),
    })),
    { kind: "separator" },
    { label: "Starred", icon: <Icon name="star" size={16} />, checked: browse.starred, keepOpen: true, onSelect: () => choose({ starred: !browse.starred }) },
    { kind: "separator" }, { kind: "header", label: "Date" },
    ...HOME_DATES.filter((d): d is Exclude<HomeDate, "any"> => d !== "any").map((date): MenuItem => ({
      label: DATE_LABELS[date], icon: <Icon name="calendarDay" size={16} />, checked: browse.date === date, keepOpen: true,
      onSelect: () => choose({ date: browse.date === date ? "any" : date }),
    })),
    { kind: "separator" },
    { label: "Clear filters", disabled: !filtered, keepOpen: true, onSelect: () => choose(clearFilters) },
    { kind: "header", label: `Saved for ${spaceName}` },
  ];
  const sortItems: MenuItem[] = [
    { kind: "header", label: "Sort by" },
    ...HOME_SORTS.map(([sort, label]): MenuItem => ({ label, checked: browse.sort === sort, keepOpen: true, onSelect: () => choose({ sort }) })),
    { kind: "separator" },
    ...([false, true] as const).map((reversed): MenuItem => ({
      label: SORT_ORDERS[browse.sort][reversed ? 1 : 0], icon: <Icon name={reversed ? "chevronUp" : "chevronDown"} size={16} />,
      checked: browse.reversed === reversed, keepOpen: true, onSelect: () => choose({ reversed }),
    })),
    { kind: "separator" },
    { label: "Folders on top", checked: browse.foldersOnTop, keepOpen: true, onSelect: () => choose({ foldersOnTop: !browse.foldersOnTop }) },
    { kind: "header", label: `Saved for ${spaceName}` },
  ];

  const addPaths = (paths: string[]) => run(async () => {
    if (!profileId || paths.length === 0) return;
    const added = await addLibraryFiles(profileId, paths, { folders: true });
    if (added) for (const notice of folderOffer(added.folders).notices) toast(notice);
  });
  const addFromPicker = () => run(async () => { addPaths((await pickFiles()).map((picked) => picked.path)); });
  /* A drop names files by where they are on disk. One with no place on disk — dragged out of a web
     page, say — is not a file Realm can copy, and says so rather than vanishing. */
  const drop = (dropped: File[]) => {
    const paths = dropped.map((f) => pathForFile(f));
    const nowhere = dropped.filter((_, i) => !paths[i]).map((f) => f.name || "a file");
    if (nowhere.length > 0) toast({ tone: "warning", text: `Only files on this Mac can be added: ${nameList(nowhere)}.` });
    addPaths(paths.filter(Boolean));
  };
  const makeFolder = (name: string) => {
    setNaming(null);
    const clean = name.trim();
    if (!clean) return;
    run(async () => { await createDocumentFolder(documentsId, inFolder ? `${folder}/${clean}` : clean); setFoldersMade((n) => n + 1); });
  };
  const foldersGroup = (list: Folder[]) => (naming !== null || list.length > 0) && (
    <section aria-label="Folders">
      {head("Folders", null, undefined, false)}
      <div className={grid ? "lib-folders" : "lib-rows"} role="list">
        {naming !== null && <FolderDraft onName={makeFolder} />}
        {list.map((f) => <FolderItem key={f.path} folder={f} onOpen={() => goTo(f.path)} />)}
      </div>
    </section>
  );
  /* What the Finder is handed: the folder on screen, or the checkout from the Library's own lists. */
  const shownDir = root ? (inFolder ? `${root.replace(/\/+$/, "")}/${folder}` : root) : null;
  const crumbs = inFolder ? folder.split("/").map((name, i, all) => ({ name, path: all.slice(0, i + 1).join("/") })) : [];

  return (
    <div className="docs-home docs-lib library-items" onKeyDown={onKeyDown}
      onMouseUp={(e) => { if (e.button === 3 || e.button === 4) { e.preventDefault(); step(e.button === 3 ? -1 : 1); } }}>
      <div className="lib-bar">
        <div className="lib-nav">
          <button type="button" className="icon-btn" aria-label="Back" title="Back" disabled={trail.at === 0} onClick={() => step(-1)}>
            <Icon name="chevronLeft" size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Forward" title="Forward" disabled={trail.at === trail.stops.length - 1} onClick={() => step(1)}>
            <Icon name="chevronRight" size={16} />
          </button>
        </div>
        <nav className="lib-crumb" aria-label="Folder">
          {inFolder
            ? <button type="button" className="seg" onClick={() => goTo("")}>Library</button>
            : <span className="seg" aria-current="page">Library</span>}
          {crumbs.map((c, i) => (
            <span key={c.path} className="step">
              <Icon name="chevronRight" size={12} />
              {i === crumbs.length - 1
                ? <span className="seg" aria-current="page" title={c.name}>{c.name}</span>
                : <button type="button" className="seg" title={c.name} onClick={() => goTo(c.path)}>{c.name}</button>}
            </span>
          ))}
        </nav>
        <span className="meta">{nothing ? "Empty" : `${count.toLocaleString()} ${count === 1 ? "item" : "items"}${fresh > 0 ? ` · ${fresh} new` : ""}`}</span>
        {!nothing && (
          <div className="desktop-search">
            <label className="search-glass"><Icon name="search" size={16} />
              <input ref={search} type="search" aria-label={inFolder ? `Search ${crumbs[crumbs.length - 1]!.name}` : "Search files"} placeholder="Search"
                value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
              {chord && !query && <kbd className="library-kbd" aria-hidden="true">{displayKeyChord(chord)}</kbd>}
            </label>
            <button ref={filterButton} type="button" className={`search-action${filtered ? " on" : ""}`}
              aria-label={filtered ? `Filter, ${chips.length} active` : "Filter"} title="Filter" aria-haspopup="menu" aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}>
              <Icon name="filter" size={16} />
              {filtered && <span className="cnt" aria-hidden="true">{chips.length}</span>}
            </button>
            <button ref={sortButton} type="button" className="search-action" aria-label="Sort" title="Sort"
              aria-haspopup="menu" aria-expanded={sortOpen} onClick={() => setSortOpen(!sortOpen)}>
              <Icon name="librarySort" size={16} />
            </button>
          </div>
        )}
        <div className="end">
          {!nothing && <>
            <div className="library-view" role="group" aria-label="Show files as">
              {(["list", "grid"] as const).map((v) => (
                <button key={v} type="button" className={`v-${v}${view === v ? " on" : ""}`}
                  aria-label={v === "grid" ? "Grid" : "List"} title={v === "grid" ? "Grid" : "List"}
                  aria-pressed={view === v} onClick={() => run(() => setDocumentsView(v))}>
                  <Icon name={v === "list" ? "listView" : "grid"} size={16} />
                </button>
              ))}
            </div>
            <span className="vr" />
          </>}
          <button type="button" className="icon-btn" aria-label="New folder" title="New folder" onClick={() => setNaming("")}>
            <Icon name="folderAdd" size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Add files" title="Add files" onClick={addFromPicker}>
            <Icon name="add" size={16} />
          </button>
          <NewMenu variant="more" folder={root ? folderName(root) : null}
            onNewKind={onNewKind} onNewFile={onNewFile} onOpenExisting={onBrowse} taken={taken}
            extra={[
              ...(shownDir && canReveal() ? [{ label: showInLabel(), icon: <FileManagerMark />, onSelect: () => revealPath(shownDir) }] : []),
              { label: "Open the Library", icon: <Icon name="libraryBook" size={16} />, onSelect: () => openDestinationPage("library-page") },
            ]} />
        </div>
      </div>

      {!nothing && <>
      {filtered && (
        <div className="lib-active">
          {chips.map((chip) => (
            <span key={chip.key} className="chip"><Icon name={chip.icon} size={14} />{chip.text}
              <button type="button" className="x" aria-label={`Remove ${chip.text}`} onClick={() => choose(chip.clear)}><Icon name="close" size={12} /></button>
            </span>
          ))}
          <span className="count"><b>{count}</b> of {unfiltered.length + unfilteredFolders}</span>
          <button type="button" className="btn sm ghost" onClick={() => choose(clearFilters)}>Clear</button>
        </div>
      )}
      </>}
      {filterOpen && <Menu inApp className="library-search-menu lib-filter" align="right" anchorRef={filterButton} label="Filter" onClose={() => setFilterOpen(false)} items={filterItems} />}
      {sortOpen && <Menu inApp className="library-search-menu lib-sort" align="right" anchorRef={sortButton} label="Sort by" onClose={() => setSortOpen(false)} items={sortItems} />}

      {nothing && naming === null ? (
        <div className="lib-empty">
          <div className="empty">
            {/* off-ladder: the empty state's book is 22px in the approved pane, inside its 52px tile. */}
            <span className="tile"><Icon name="libraryBook" size={22} /></span>
            <span className="title">Nothing in this library yet</span>
            <span className="cap">{sessionId
              ? `What the team writes in ${spaceName} lands here. Drop in files of your own.`
              : `Every file a session writes in ${spaceName} lands here. Drop in files of your own.`}</span>
            <div className="acts">
              <button type="button" className="btn sm secondary" onClick={addFromPicker}><Icon name="add" size={16} />Add files</button>
              <button ref={codeButton} type="button" className="btn sm ghost" onClick={() => { const d = NEW_KINDS[0]!; onNewKind(d.kind, d.ext, d.stem); }}>
                <Icon name="edit" size={16} />New document
              </button>
            </div>
            <div className="drop" data-dragover={dropping || undefined} role="group" aria-label="Drop files to add them to the Library"
              onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
              onDragLeave={() => setDropping(false)}
              onDrop={(e) => { e.preventDefault(); setDropping(false); drop([...e.dataTransfer.files]); }}>
              <Icon name="cloudUpload" size={18} />Drop files or folders
            </div>
          </div>
        </div>
      ) : (inFolder ? !folderFiles : !shown) ? <LoadingMark label="Loading files" /> : (
      <div className="lib-scroll docs-home-scroll" ref={scroller} style={grid ? { "--cols": columns } as CSSProperties : undefined}>
        {inFolder && folderFiles && (
          <>
            {browse.foldersOnTop && foldersGroup(folderFolders)}
            {folderFiles.length > 0 && (
              <section aria-label="Files">{head("Files", folderFiles.length)}{rowsOf(folder, folderFiles, Infinity)}</section>
            )}
            {!browse.foldersOnTop && foldersGroup(folderFolders)}
            {folderFiles.length === 0 && folderFolders.length === 0 && naming === null && (
              <p className="docs-home-note docs-home-none">
                {insideShown!.forQuery ? `No file matches “${insideShown!.forQuery}”.` : filtered ? "No file of this kind here." : "This folder is empty."}
              </p>
            )}
          </>
        )}
        {!inFolder && shown && (
          <>
            {switched && (
              <fieldset className="seg docs-home-switch">
                <legend className="visually-hidden">Show the files of</legend>
                {([["session", "This session", "chat", sessionTotal], ["library", "Library", "libraryBook", libraryCount]] as const).map(([value, label, icon, n]) => (
                  <label key={value} className="seg-opt" data-selected={side === value || undefined}>
                    <input type="radio" name={switchName} value={value} checked={side === value} onChange={() => pickSection(value)} />
                    <Icon name={icon} size={14} />{label}<span className="n">{n.toLocaleString()}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <div key={side} className="docs-home-side">
              {side === "session" ? (
                <section aria-label="This session">
                  {shown.session && shown.session.length > 0 ? rowsOf("session", shown.session, folded, sessionTotal) : !searching && (
                    <p className="docs-home-note">
                      {filtered ? "No file of this kind yet." : "Nothing yet. Files the agent writes or edits in this session, and files you attach to a message, appear here."}
                    </p>
                  )}
                </section>
              ) : <>
                {browse.foldersOnTop && foldersGroup(folders)}
                {(!searching || shown.library.length > 0) && (
                  <section aria-label="Library">
                    {!switched && head("Library", libraryTotal, <button type="button" className="btn-quiet end" onClick={() => openDestinationPage("library-page")}>Open the Library</button>)}
                    {shown.library.length > 0 ? rowsOf("library", shown.library, folded, libraryTotal) : (
                      <p className="docs-home-note">
                        {filtered ? "No file of this kind yet." : sessionId ? "Files from your other sessions appear here." : "Every file a session writes, and every file you attach, is kept here."}
                      </p>
                    )}
                  </section>
                )}
                {shown.meetings.length > 0 && (
                  <section aria-label="Meetings">{head("Meetings", shown.meetings.length)}{rowsOf("meetings", shown.meetings)}</section>
                )}
                {shown.checkout && shown.checkout.length > 0 && root && (
                  <section aria-label={`In ${folderName(root)}`}>{head(`In ${folderName(root)}`, shown.checkout.length)}{rowsOf("checkout", shown.checkout)}</section>
                )}
                {!browse.foldersOnTop && foldersGroup(folders)}
                {switched && (
                  <div className="docs-home-foot">
                    <button type="button" className="btn sm ghost" onClick={() => openDestinationPage("library-page")}>Open the Library<Icon name="chevronRight" size={14} /></button>
                  </div>
                )}
              </>}
              {searching && (creatable?.ok ? (
                <div className="lib-rows" role="list">
                  <div className="li" role="listitem">
                    <button type="button" className="library-open" data-press-row="" aria-label={`Create ${creatable.name}`} onClick={() => onNewFile(creatable.name)} />
                    <span className="ft"><Icon name="add" size={20} /></span>
                    <span className="txt"><span className="nm">Create {creatable.name}</span><span className="meta">{creatable.says}</span></span>
                  </div>
                </div>
              ) : everyFile.length === 0 && (side === "session" || folders.length === 0) && (
                <p className="docs-home-note docs-home-none">No file matches “{lists!.forQuery}”.</p>
              ))}
              {/* A search covers both lists: the one not shown says how much it found, and one click shows it. */}
              {searching && switched && (side === "session" ? libraryCount > 0 : sessionTotal > 0) && (
                <button type="button" className="btn-quiet docs-home-elsewhere" onClick={() => pickSection(side === "session" ? "library" : "session")}>
                  {side === "session"
                    ? `${libraryCount.toLocaleString()} in Library`
                    : `${sessionTotal.toLocaleString()} in this session`}
                </button>
              )}
            </div>
          </>
        )}
      </div>
      )}

      {codePrompt && (
        <CodeFilePrompt anchorRef={codeButton} taken={codePrompt}
          onCreate={(name) => { setCodePrompt(null); onNewFile(name); }} onClose={() => setCodePrompt(null)} />
      )}
    </div>
  );
}

/** Whether a row sits past the cursor in the index's order, newest first: where a page after it starts. */
const below = (row: Cursor, cursor: Cursor): boolean => row.ts < cursor.ts || (row.ts === cursor.ts && row.id < cursor.id);

const chunks = <T,>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** One list from its newest row: its first page, or with `through`, every row down to that one, in reads
 *  as large as the index allows. `covers` is the oldest row the answer speaks for; null when it reached
 *  the end of the index. */
async function rowsDownTo(ask: (limit: number, before: Cursor | null) => Promise<Page>, size: number, through: Cursor | null): Promise<Page & { covers: Cursor | null }> {
  const limit = through ? LIBRARY_QUERY_MAX : size;
  const entries: LibraryEntry[] = [];
  for (;;) {
    const last = entries.at(-1);
    const page = await ask(limit, last ? { ts: last.ts, id: last.id } : null);
    entries.push(...page.entries);
    const bottom = entries.at(-1);
    if (through && bottom && below(bottom, through)) return { entries: entries.filter((e) => !below(e, through)), total: page.total, covers: through };
    if (page.entries.length < limit || !bottom) return { entries, total: page.total, covers: null };
    if (!through) return { entries, total: page.total, covers: bottom };
  }
}

/** A list asked again, and the rows the list held past what the answer covers: a page that came in while it was out. */
function withHeld(answer: Page & { covers: Cursor | null }, held: readonly LibraryEntry[] | null | undefined): LibraryEntry[] {
  const covers = answer.covers;
  if (!held || !covers) return answer.entries;
  const listed = new Set(answer.entries.map((e) => e.path));
  return [...answer.entries, ...held.filter((e) => below(e, covers) && !listed.has(e.path))];
}

/** The page each row came in on, as the list last had it; a row new to the list is on the first. */
function pagesOf(rows: readonly LibraryEntry[], held: ReadonlyMap<string, number> | undefined): Map<string, number> {
  return new Map(rows.map((e) => [e.path, held?.get(e.path) ?? 0]));
}

/** A list in the sort chosen. Newest first is the order the index pages in, so its pages run on as one;
 *  any other sort orders each page within itself, after the pages before it, so a page coming in never
 *  lands a row above one already read. */
function shapeInPages(files: readonly HomeFile[], browse: HomeBrowse, pages: ReadonlyMap<string, number>): HomeFile[] {
  if (browse.sort === "modified" && !browse.reversed) return shapeFiles(files, browse);
  const byPage = new Map<number, HomeFile[]>();
  for (const f of files) {
    const n = pages.get(f.path) ?? 0;
    const page = byPage.get(n);
    if (page) page.push(f);
    else byPage.set(n, [f]);
  }
  return [...byPage.keys()].sort((a, b) => a - b).flatMap((n) => shapeFiles(byPage.get(n)!, browse));
}

/** Each folder with how many things are in it, or null where it could not be read. */
function foldersWithCounts(list: (documentsId: string, dir: string) => Promise<DocumentEntry[]>, documentsId: string, dirs: DocumentEntry[]): Promise<Folder[]> {
  return Promise.all(dirs.map(async (d) => ({ name: d.name, path: d.path, items: await list(documentsId, d.path).then((entries) => entries.length, () => null) })));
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

/** A folder of the space's documents: one line of the list in rows and cards alike, its mark with no
 *  tile, its name and how much is in it, and under the pointer a chevron that says it opens here. */
function FolderItem({ folder, onOpen }: { folder: Folder; onOpen: () => void }) {
  return (
    <div className="li folder" role="listitem">
      <button type="button" className="library-open" data-press-row="" aria-label={folder.name} onClick={onOpen} />
      <FileMark path={folder.path} folder size={18} />
      <span className="nm">{folder.name}</span>
      {folder.items !== null && <span className="n">{folder.items.toLocaleString()}<span className="visually-hidden">{folder.items === 1 ? " item" : " items"}</span></span>}
      <span className="chev"><Icon name="chevronRight" size={14} /></span>
    </div>
  );
}

/** A folder being named: its line, with the name in a field. Return makes it; Escape, or leaving it empty, does not. */
function FolderDraft({ onName }: { onName: (name: string) => void }) {
  const [name, setName] = useState("");
  const done = useRef(false);
  const finish = (keep: boolean) => { if (done.current) return; done.current = true; onName(keep ? name : ""); };
  return (
    <div className="li folder" role="listitem">
      <FileMark path="" folder size={18} />
      <input className="folder-name" autoFocus value={name} aria-label="Folder name" placeholder="Untitled folder" spellCheck={false}
        onChange={(e) => setName(e.target.value)} onBlur={() => finish(name.trim() !== "")}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); finish(true); }
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
        }} />
    </div>
  );
}

/** The end of a list that holds more than it has loaded: coming into view, it asks for the next page. */
function PageEnd({ onSeen }: { onSeen: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  const seen = useRef(onSeen);
  seen.current = onSeen;
  useEffect(() => {
    const observer = new IntersectionObserver((rows) => { if (rows.some((row) => row.isIntersecting)) seen.current(); });
    observer.observe(end.current!);
    return () => observer.disconnect();
  }, []);
  return <div ref={end} aria-hidden="true" />;
}
