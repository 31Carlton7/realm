import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PaneLoader } from "../../components/PaneLoader";
import { createPortal } from "react-dom";
import { Icon } from "@realm/ui";
import { basenameOf } from "@realm/contracts";
import { useApp } from "../../state/store";
import { useDissolve } from "../../components/ScrollFades";
import { Menu, type MenuItem } from "../../components/Menu";
import { MAX_ZOOM, MIN_ZOOM, clampZoom, stepZoom, zoomLabel } from "../../components/viewer/zoom";
import { typingIn } from "../../components/viewer/ViewerStage";
import {
  PAD_Y, PT_TO_PX, anchorZoom, clampPlace, currentPage, layoutPages, pagesInReach, placeOf, recallPdfPlace, rememberPdfPlace,
  scaleFor, scrollTopFor, stripShown, type PageSize, type PdfLayout, type PdfPlace, type PdfZoom,
} from "./pdf-layout";
import { findInPage, findLabel, type PdfHit } from "./pdf-find";
import {
  MAP_COLUMN, MARK_INSET, contentYAt, frameOf, layoutMap, markRows, pageAtMap, rowsPath, shapesPath, type PdfMapMark,
} from "./pdf-map";
import { usePdfMapOn } from "./pdf-map-choice";
import { canOpenInPreview, openInPreview } from "./shown-file";
import { PdfOpenError, openPdf, type PdfDocument, type PdfLink, type PdfSource, type PdfTextLayer, type TexBox } from "./pdf-source";
import { isOutsideTab } from "./home-model";
import { clearPdfMarks, landPdfGoto, markTop, pendingPdfGoto, usePdfAgent } from "./pdf-agent";
import type { PdfAgentMark } from "@realm/contracts";
import { prefersReducedMotion } from "../../reduced-motion";
import { marginWidth, placeNote, type Box } from "./pdf-notes";

/** How long a zoom has to hold still before the pages are drawn again at the new scale. Until then
 *  the bitmaps already drawn are stretched, so a pinch never waits on paint. */
const REPAINT_MS = 120;

/** The keys that scroll a focused scroller by themselves. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/** Under this, the page strip would take the pages' room: it is put away, and its toggle shows it over
 *  the pages as a side sheet instead. */
const STRIP_MIN_PANE = 560;

/**
 * A PDF, drawn by Realm rather than by Chromium's viewer (pdf.js through `pdf-source.ts`).
 *
 * Chromium's viewer brought its own grey toolbar, its own slate ground and its own type into the
 * pane, and lost the reader's page every time an agent rewrote the file. Here the pages are white
 * paper on the pane's own ground — the object shadow and the picture outline every file in the app
 * wears — and the controls live in the document's head row beside the name, which `head` is the slot
 * for. Nothing is drawn over the pages.
 *
 * The reader's place is a page and a fraction of it, not pixels: it survives every zoom, a space
 * switch (kept under `scrollKey`), and a rewrite of the file (`version` changes, the file is read
 * again, and the reader lands on the same page — the last one, if the new file is shorter).
 */
export function PdfView({ documentsId, path, version, scrollKey, head, filePath, onPages, jumps }: {
  documentsId: string; path: string; version: string | null; scrollKey: string;
  /** The head row's slot for the viewer's controls; null until the head has mounted. */
  head: HTMLElement | null;
  /** The file on disk, for Open in Preview; null where the pane does not know its folder. */
  filePath: string | null;
  /** Told the page count once the document has opened, for the head's meta line. */
  onPages?: (pages: number) => void;
  /** A PDF made from LaTeX source (latex/LatexPdf.tsx): a double-click asks for the line under it rather
   *  than selecting a word, and `ring` is a place to take the reader to and ring. Absent for any other
   *  PDF, whose double-click selects a word as it always did. */
  jumps?: PdfJumps;
}) {
  const previewInfo = useApp((s) => s.previewInfo);
  const name = basenameOf(path);
  const [info, setInfo] = useState<{ port: number; token: string } | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    previewInfo().then((i) => { if (live) setInfo(i); }).catch((e) => { if (live) setInfoError(String(e)); });
    return () => { live = false; };
  }, [previewInfo]);
  const url = useMemo(() => {
    if (!info) return null;
    const rel = path.split("/").map(encodeURIComponent).join("/");
    return `http://127.0.0.1:${info.port}/p/${info.token}/${documentsId}/${rel}?v=${encodeURIComponent(version ?? "")}`;
  }, [info, documentsId, path, version]);

  /* The document, and the sizes of its pages at 100%. A rewrite keeps the old document on screen
     until the new one has opened, so the reader never sees the column empty out and refill. */
  const onPagesRef = useRef(onPages);
  onPagesRef.current = onPages;
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [error, setError] = useState<PdfOpenError | null>(null);
  /* A file outside the space's folder is read off disk: the preview server serves only that folder. */
  const [outside, setOutside] = useState<PdfSource | null>(null);
  useEffect(() => {
    if (!isOutsideTab(path)) return;
    const files = window.realm?.files;
    const readRange = files?.readRange;
    if (!files || !readRange) return;
    let live = true;
    void files.stat(path).catch(() => null).then((st) => {
      if (!live) return;
      if (st) setOutside({ length: st.size, read: (start, length) => readRange(path, start, length) });
      else setError(new PdfOpenError("missing", "the file is not on disk"));
    });
    return () => { live = false; };
  }, [path, version]);
  const source = isOutsideTab(path) ? outside : url;
  useEffect(() => {
    if (!source) return;
    const job = openPdf(source);
    let live = true;
    let opened: PdfDocument | null = null;
    job.promise.then(async (d) => {
      if (!live) { d.destroy(); return; }
      opened = d;
      const first = await d.size(0).catch(() => ({ w: 816, h: 1056 }));
      if (!live) return;
      // Every page assumed the first one's size until it is measured: the column is laid out at once,
      // and the measuring below corrects any page that differs.
      setDoc((prev) => { prev?.destroy(); return d; });
      onPagesRef.current?.(d.pages);
      setSizes(Array.from({ length: d.pages }, () => first));
      setError(null);
      const all: PageSize[] = [first];
      for (let i = 1; i < d.pages && live; i++) all.push(await d.size(i).catch(() => first));
      if (live && all.some((s) => s.w !== first.w || s.h !== first.h)) setSizes(all);
    }, (e: unknown) => {
      if (!live) return;
      setError(e instanceof PdfOpenError ? e : new PdfOpenError("corrupt", String(e)));
      setDoc((prev) => { prev?.destroy(); return null; });
    });
    return () => { live = false; if (!opened) job.cancel(); };
  }, [source]);
  // The last document goes with the pane.
  const docRef = useRef(doc);
  docRef.current = doc;
  useEffect(() => () => docRef.current?.destroy(), []);

  // ---- zoom and layout ---------------------------------------------------------------------------
  const recalled = useMemo(() => recallPdfPlace(scrollKey), [scrollKey]);
  /* An agent's docs_open with a page, or its docs_mark, asked before this view mounted: the page field
     says it at once, and the landing below takes the pages there once they are laid out. */
  const [asked] = useState(() => pendingPdfGoto(documentsId, path));
  const [zoom, setZoom] = useState<PdfZoom>(recalled?.zoom ?? "width");
  /* No dissolve on this scroller (styles.css, `.pdf-view`): over white paper the mask is a grey band. */
  const scroller = useRef<HTMLDivElement>(null);
  const scrollerId = useId();
  const [box, setBox] = useState<PageSize>({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = scroller.current; if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);
  const scale = sizes.length > 0 ? scaleFor(zoom, sizes, box) : 1;
  const layout = useMemo(() => layoutPages(sizes, scale), [sizes, scale]);

  /* The place, kept as the reader scrolls and put back whenever the layout under it changes — a
     zoom, a page measured, the pane resized, a rewrite. `pending` is a zoom round a point. */
  /** Null until the reader moves: a file opened fresh starts at the top of the column, ground and all. */
  const place = useRef<PdfPlace | null>(asked ? null : recalled?.place ?? null);
  const pending = useRef<{ from: PdfLayout; at: { x: number; y: number }; scroll: { left: number; top: number } } | null>(null);
  /* What the render reads off the scroll: the page under the reading line and the pages in reach,
     read once a frame. A scroll that moves neither renders nothing; the column holds a box for every
     page, and a long file re-rendered all of them on every scroll event (#1130). */
  const [view, setView] = useState({ page: 0, first: 0, last: -1 });
  const see = useCallback((top: number) => {
    const page = currentPage(layout, top, box.h);
    const { first, last } = pagesInReach(layout, top, box.h);
    setView((v) => (v.page === page && v.first === first && v.last === last ? v : { page, first, last }));
  }, [layout, box.h]);
  const seeLatest = useRef(see);
  seeLatest.current = see;
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  /** The offset a restore just wrote: the scroll event it causes is not the reader moving. */
  const restored = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || layout.tops.length === 0) return;
    const p = pending.current;
    pending.current = null;
    if (p) {
      const next = anchorZoom({ from: p.from, to: layout, at: p.at, scroll: p.scroll, box });
      el.scrollTop = next.top; el.scrollLeft = next.left;
    } else {
      el.scrollTop = place.current ? scrollTopFor(layout, place.current) : 0;
    }
    restored.current = el.scrollTop;
    see(el.scrollTop);
    // A zoom round a point moved the place; a restore put it back where it was, and keeps it exact.
    if (p) place.current = placeOf(layout, el.scrollTop);
  }, [layout, box, see]);
  useEffect(() => { if (place.current) rememberPdfPlace(scrollKey, place.current, zoom); }, [scrollKey, zoom]);

  const onScroll = () => {
    const el = scroller.current; if (!el) return;
    frame.current ||= requestAnimationFrame(() => {
      frame.current = 0;
      if (scroller.current) seeLatest.current(scroller.current.scrollTop);
    });
    const own = restored.current !== null && Math.abs(el.scrollTop - restored.current) < 1;
    restored.current = null;
    if (own) return;
    place.current = placeOf(layout, el.scrollTop);
    rememberPdfPlace(scrollKey, place.current, zoom);
  };

  /* The page a jump — ‹ ›, the page field, a thumbnail, a link, a find — last sent the reader to. It is
     the page they are on until they move the pages themselves (a wheel, a key that scrolls, a press on
     the scroll bar), because where the pages are cannot always say it: while a jump is still scrolling
     they are on the page being left, so three quick presses of › moved one page; and the last pages of
     a file never reach the top of the view, so › stopped short of the end and stayed lit. */
  const [jumped, setJumped] = useState<number | null>(asked?.page ?? null);
  /** When the reader last moved the pages themselves: an agent's ask from before then is not followed. */
  const moved = useRef(-Infinity);
  const endJump = useCallback(() => { moved.current = performance.now(); setJumped(null); }, []);

  const zoomTo = useCallback((to: PdfZoom, at?: { x: number; y: number }) => {
    const el = scroller.current;
    if (el && layout.tops.length > 0) {
      pending.current = { from: layout, at: at ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 }, scroll: { left: el.scrollLeft, top: el.scrollTop } };
    }
    // A zoom keeps the point it is made round, not the top of the view: the page there may change.
    setJumped(null);
    setZoom(typeof to === "number" ? clampZoom(to) : to);
  }, [layout]);

  /* The bitmaps are drawn at the scale the zoom SETTLES on. */
  const [paintScale, setPaintScale] = useState(scale);
  useEffect(() => {
    const t = setTimeout(() => setPaintScale(scale), REPAINT_MS);
    return () => clearTimeout(t);
  }, [scale]);

  // A pinch arrives as a wheel with ctrlKey, and ⌘-scroll is a mouse's way to say the same. Native and
  // non-passive, as the media viewer's is: React's wheel listener cannot prevent the window's zoom.
  const latest = useRef({ zoomTo, scale });
  latest.current = { zoomTo, scale };
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      latest.current.zoomTo(latest.current.scale * Math.exp(-e.deltaY * 0.01), { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [doc]);

  // ---- pages -------------------------------------------------------------------------------------
  // A rewrite can leave a jump past the new file's end; the reader's place has already been clamped.
  const page = jumped !== null && jumped < layout.tops.length ? jumped : view.page;
  useEffect(() => { doc?.drawFrom(page); }, [doc, page]);
  const goTo = useCallback((to: PdfPlace, smooth = true) => {
    const el = scroller.current; if (!el || layout.tops.length === 0) return;
    // A page jump lands with a little of the ground above the page, as the column starts.
    const top = Math.max(0, scrollTopFor(layout, to) - (to.fraction === 0 ? PAD_Y : 0));
    setJumped(clampPlace(to, layout.tops.length).page);
    el.scrollTo({ top, behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto" });
  }, [layout]);
  // ---- jumps from and to a LaTeX source ----------------------------------------------------------
  /* The place asked for, turned with its page and taken to a third of the way down the view, then
     ringed for a moment; and the spot a double-click asked about, marked for a moment. */
  const [sync, setSync] = useState<{ page: number; ring: (TexBox & { seq: number; tone?: "added" }) | null; spot: { x: number; y: number; seq: number } | null } | null>(null);
  const jumpsRef = useRef(jumps);
  jumpsRef.current = jumps;
  const ring = jumps?.ring ?? null;
  const laidOut = layout.tops.length > 0;
  /* Each ring moves the view once. A recompile reads the file again into a new `doc`, and that must
     leave the reader where they scrolled since. */
  const ringDone = useRef<number | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!doc || !ring || !laidOut || !el || ring.page >= doc.pages || ringDone.current === ring.seq) return;
    let live = true;
    void doc.fromTexBox(ring.page, ring.box).then((b) => {
      if (!live || ringDone.current === ring.seq) return;
      ringDone.current = ring.seq;
      jumpsRef.current?.onRinged(ring.seq);
      setSync({ page: ring.page, ring: { ...b, seq: ring.seq, tone: ring.tone }, spot: null });
      const page = layout.sizes[ring.page]!;
      const top = Math.max(0, layout.tops[ring.page]! + b.y * page.h - el.clientHeight / 3);
      const left = layout.width > el.clientWidth ? Math.max(0, Math.round((Math.max(layout.width, el.clientWidth) - page.w) / 2) + b.x * page.w - el.clientWidth / 3) : el.scrollLeft;
      setJumped(ring.page);
      place.current = placeOf(layout, top);
      // A far place in one step, so a long paper mounts none of the pages in between.
      const smooth = Math.abs(top - el.scrollTop) < el.clientHeight * 2 && !prefersReducedMotion();
      el.scrollTo({ top, left, behavior: smooth ? "smooth" : "auto" });
    }, () => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new ring moves the view, a new layout does not
  }, [doc, ring?.seq, laidOut]);
  // An agent's added passage stays ringed until the source takes its marks away.
  useEffect(() => {
    if (!ring && sync?.ring?.tone) setSync(null);
  }, [ring, sync]);
  useEffect(() => {
    if (!sync || sync.ring?.tone) return;
    const t = setTimeout(() => setSync(null), SYNC_SHOWN_MS);
    return () => clearTimeout(t);
  }, [sync]);
  const spotSeq = useRef(0);
  const onDoubleClick = useCallback((e: React.MouseEvent) => {
    const sheet = e.target instanceof Element ? e.target.closest<HTMLElement>(".pdf-page[data-page]") : null;
    const ask = jumpsRef.current?.onDoubleClick;
    if (!sheet || !doc || !ask) return;
    const r = sheet.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    const index = Number(sheet.dataset.page);
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    setSync({ page: index, ring: null, spot: { x: fx, y: fy, seq: ++spotSeq.current } });
    void doc.toTexPoint(index, fx, fy).then((at) => ask({ page: index, ...at }), () => {});
  }, [doc]);

  const follow = useCallback(async (link: PdfLink) => {
    if (!doc || link.dest == null) return;
    const to = await doc.resolve(link.dest).catch(() => null);
    if (to) goTo(to);
  }, [doc, goTo]);

  // ---- an agent's page and marks ------------------------------------------------------------------
  /* Held in memory by pdf-agent.ts, never in the file. A page asked for while the view is open moves it
     there: in one step when it is far, so a long file mounts none of the pages in between. */
  const agent = usePdfAgent(documentsId, path);
  /* Each quote, found on its page by find's own rules, kept by mark id for this document; null where
     the page's text does not have it. Only marks not yet looked up are looked up. */
  const found = useRef<{ doc: PdfDocument | null; hits: Map<string, PdfHit | null> }>({ doc: null, hits: new Map() });
  const [quoted, setQuoted] = useState<ReadonlyMap<string, PdfHit | null>>(found.current.hits);
  useEffect(() => {
    if (!doc) return;
    if (found.current.doc !== doc) found.current = { doc, hits: new Map() };
    const hits = found.current.hits;
    const ids = new Set(agent.marks.map((m) => m.id));
    let changed = false;
    for (const id of hits.keys()) if (!ids.has(id)) { hits.delete(id); changed = true; }
    const todo = agent.marks.filter((m) => m.quote && !hits.has(m.id));
    if (changed || todo.length === 0) setQuoted(new Map(hits));
    if (todo.length === 0) return;
    let live = true;
    void Promise.all(todo.map(async (m) => {
      const runs = m.page < doc.pages ? await doc.text(m.page).catch(() => []) : [];
      return [m.id, findInPage(m.page, runs, m.quote!)[0] ?? null] as const;
    })).then((results) => {
      if (!live || found.current.doc !== doc) return;
      for (const [id, hit] of results) hits.set(id, hit);
      setQuoted(new Map(hits));
    });
    return () => { live = false; };
  }, [doc, agent.marks]);
  /* A page's list stays the same array while its marks and their hits do, so other pages do not render. */
  const lastByPage = useRef(new Map<number, AgentMarkView[]>());
  const marksByPage = useMemo(() => {
    const m = new Map<number, AgentMarkView[]>();
    for (const mark of agent.marks) {
      const view = { mark, hit: quoted.get(mark.id) ?? null };
      const l = m.get(mark.page); if (l) l.push(view); else m.set(mark.page, [view]);
    }
    for (const [page, views] of m) {
      const was = lastByPage.current.get(page);
      if (was && was.length === views.length && was.every((v, i) => v.mark === views[i]!.mark && v.hit === views[i]!.hit)) m.set(page, was);
    }
    lastByPage.current = m;
    return m;
  }, [agent.marks, quoted]);
  /* The landing: once the pages are laid out and a quote asked for has been looked up, one move to it,
     and the ask counts as done only then. An ask from before the reader last moved is dropped. */
  const goto = pendingPdfGoto(documentsId, path);
  const ready = goto !== null && laidOut && (!goto.quoteOf || quoted.has(goto.quoteOf));
  useEffect(() => {
    const el = scroller.current;
    const g = pendingPdfGoto(documentsId, path);
    if (!ready || !el || !g) return;
    landPdfGoto(documentsId, path, g.seq);
    if (moved.current > g.asked) return;
    const hit = g.quoteOf ? quoted.get(g.quoteOf) : null;
    const to = agentPlace({ page: g.page, at: hit?.at ?? g.at });
    // Kept as the place too: a restore while the file is still being measured lands here, not where it was.
    place.current = to;
    goTo(to, Math.abs(scrollTopFor(layout, to) - el.scrollTop) < el.clientHeight * 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new ask moves the view, a new layout does not
  }, [ready, goto?.seq]);
  const clearMarks = useCallback(() => clearPdfMarks(documentsId, path), [documentsId, path]);

  // ---- find --------------------------------------------------------------------------------------
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PdfHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [hit, setHit] = useState(0);
  const reveal = useRef(false);
  const findField = useRef<HTMLInputElement>(null);
  /* The search a new PDF repeats keeps its marks until the new ones are found and does not move the
     reader to a hit; the query is the same, so the reader is where they chose to be. */
  const searched = useRef<string | null>(null);
  useEffect(() => {
    const again = finding && searched.current === query;
    searched.current = finding ? query : null;
    if (!again) { setHits([]); setHit(0); }
    if (!finding || !doc || !query.trim()) { setSearching(false); return; }
    let live = true;
    setSearching(true);
    const from = page;
    const t = setTimeout(async () => {
      const found: PdfHit[] = [];
      let first = -1;
      for (let i = 0; i < doc.pages && live; i++) {
        const runs = await doc.text(i).catch(() => []);
        if (!live) return;
        const onPage = findInPage(i, runs, query);
        // The first hit at or after the page being read is where find starts, as it does in Preview.
        if (first < 0 && i >= from && onPage.length > 0) first = found.length;
        found.push(...onPage);
        // Every few pages, so a long document shows its count climbing rather than nothing.
        if (!again && (i % 8 === 7 || i === doc.pages - 1)) setHits([...found]);
      }
      if (!live) return;
      setSearching(false);
      if (again) { setHits(found); setHit((h) => Math.min(h, Math.max(0, found.length - 1))); }
      else if (found.length > 0) { reveal.current = true; setHit(first < 0 ? 0 : first); }
    }, 150);
    return () => { live = false; clearTimeout(t); };
    // `page` is read once, at the start of a search, on purpose: scrolling to a hit must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finding, doc, query]);
  const step = useCallback((dir: 1 | -1) => {
    if (hits.length === 0) return;
    reveal.current = true;
    setHit((h) => (h + dir + hits.length) % hits.length);
  }, [hits.length]);
  // The page the current hit is on is brought into reach first; once its text is laid out, the hit
  // itself is centred (`onRevealed`).
  const current = hits[hit] ?? null;
  useEffect(() => {
    if (!current || !reveal.current) return;
    setJumped(current.page);
    const el = scroller.current; if (!el) return;
    const top = layout.tops[current.page];
    if (top === undefined) return;
    if (top + (layout.sizes[current.page]?.h ?? 0) < el.scrollTop || top > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, top - PAD_Y);
  }, [current, layout]);
  const onRevealed = useCallback((span: HTMLElement) => {
    if (!reveal.current) return;
    reveal.current = false;
    const el = scroller.current; if (!el) return;
    const s = span.getBoundingClientRect(), r = el.getBoundingClientRect();
    const y = s.top - r.top;
    if (y < el.clientHeight * 0.15 || y > el.clientHeight * 0.75) el.scrollTop += y - el.clientHeight / 3;
    const x = s.left - r.left;
    if (x < 0 || x > el.clientWidth - s.width) el.scrollLeft += x - el.clientWidth / 3;
  }, []);
  const closeFind = useCallback(() => { setFinding(false); setQuery(""); scroller.current?.focus({ preventScroll: true }); }, []);

  // ---- keys: only while the keyboard is in this pane ----------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = scroller.current;
      const pane = el?.closest(".documents-pane");
      if (!el || !pane || !pane.contains(document.activeElement)) return;
      const k = e.key.toLowerCase();
      if (k === "f" && e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey) {
        e.preventDefault();
        setFinding(true);
        requestAnimationFrame(() => { findField.current?.focus(); findField.current?.select(); });
        return;
      }
      if (k === "g" && e.metaKey && !e.altKey && !e.ctrlKey) { e.preventDefault(); step(e.shiftKey ? -1 : 1); return; }
      if (typingIn(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const { zoomTo: to, scale: s } = latest.current;
      if (e.key === "+" || e.key === "=") { e.preventDefault(); to(stepZoom(s, 1)); }
      else if (e.key === "-" || e.key === "_") { e.preventDefault(); to(stepZoom(s, -1)); }
      else if (e.key === "0") { e.preventDefault(); to("width"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  // ---- render ------------------------------------------------------------------------------------
  /* Each page's own hits, as arrays that keep their identity while the search holds still: a page's
     marks are cut into its text again only when ITS hits change, not on every scroll. */
  const hitsByPage = useMemo(() => {
    const m = new Map<number, PdfHit[]>();
    if (finding) for (const h of hits) { const l = m.get(h.page); if (l) l.push(h); else m.set(h.page, [h]); }
    return m;
  }, [finding, hits]);
  // ---- the page strip ----------------------------------------------------------------------------
  const body = useRef<HTMLDivElement>(null);
  const [bodyW, setBodyW] = useState(0);
  useLayoutEffect(() => {
    const el = body.current; if (!el) return;
    const measure = () => setBodyW(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);
  const narrow = bodyW > 0 && bodyW < STRIP_MIN_PANE;
  const [stripOn, setStripOn] = useState(() => stripShown.get(documentsId) ?? false);
  /* Narrow, the strip is a sheet over the pages, opened for a pick and gone after it; the pane's own
     preference is for when it is wide again, and the sheet never changes it. */
  const [sheet, setSheet] = useState(false);
  const canStrip = (doc?.pages ?? 0) > 4;
  const toggleStrip = useCallback(() => {
    if (narrow) { setSheet((v) => !v); return; }
    setStripOn((v) => { stripShown.set(documentsId, !v); return !v; });
  }, [narrow, documentsId]);
  const strip = canStrip && (narrow ? sheet : stripOn) ? (narrow ? "sheet" : "column") : null;
  const latestStrip = useRef(toggleStrip);
  latestStrip.current = toggleStrip;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const pane = scroller.current?.closest(".documents-pane");
      if (!pane || !pane.contains(document.activeElement)) return;
      // By the key's place, not its character: ⌥S types ß.
      if (e.code === "KeyS" && e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); latestStrip.current(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- the page map -----------------------------------------------------------------------------
  /* Out by default, on any file of more than one page, beside the pages in a pane wide enough for
     them; narrow, it gives way, as the strip's column does. */
  const mapOn = usePdfMapOn();
  const showMap = mapOn && !narrow && (doc?.pages ?? 0) > 1;
  const added = sync?.ring?.tone === "added" ? sync : null;
  const marks = useMemo<PdfMapMark[]>(() => {
    const all: PdfMapMark[] = agent.marks.map((m) => ({ page: m.page, at: quoted.get(m.id)?.at ?? markTop(m), kind: "agent" }));
    if (finding) for (const hit of hits) all.push({ page: hit.page, at: hit.at, kind: "hit" });
    if (finding && current) all.push({ page: current.page, at: current.at, kind: "current" });
    if (added?.ring) all.push({ page: added.page, at: added.ring.y + added.ring.h / 2, kind: "added" });
    return all.length > 0 ? all : NO_MARKS;
  }, [finding, hits, current, added, agent.marks, quoted]);
  const mapToPage = useCallback((i: number, smooth: boolean) => goTo({ page: i, fraction: 0 }, smooth), [goTo]);

  const startFind = useCallback(() => {
    setFinding(true);
    requestAnimationFrame(() => { findField.current?.focus(); findField.current?.select(); });
  }, []);
  const controls = head && doc && !error ? (
    <PdfControls pages={doc.pages} page={page} onPage={(i) => goTo({ page: i, fraction: 0 })}
      strip={canStrip ? { on: strip !== null, toggle: toggleStrip } : null}
      zoom={zoom} scale={scale} onZoom={zoomTo} head={head} onFind={startFind}
      onClearMarks={agent.marks.length > 0 ? clearMarks : null}
      find={finding ? { query, setQuery, label: findLabel(hit, hits.length, searching), step, close: closeFind, field: findField } : null} />
  ) : null;

  if (infoError) return <div className="documents-error">Preview unavailable: {infoError}</div>;
  if (error) {
    return (
      <div className="pdf-message" role="status">
        {error.kind === "password"
          ? <p>{name} is password-protected. Realm can't open it.</p>
          : <p>Realm couldn't read this PDF: {error.message}.</p>}
        {error.kind === "password" && filePath && canOpenInPreview() && (
          <button type="button" className="btn-quiet" onClick={() => openInPreview(filePath)}>Open in Preview</button>
        )}
      </div>
    );
  }
  return (
    <div ref={body} className="pdf-body">
      {controls}
      {doc && strip && (
        <PdfStrip doc={doc} sizes={sizes} page={page} floating={strip === "sheet"}
          onPage={(i) => { goTo({ page: i, fraction: 0 }, strip === "column"); if (strip === "sheet") setSheet(false); }} />
      )}
      {/* The scroller is focusable so a click on a page puts the keyboard in it — which is what ⌘F,
          the zoom keys and the arrow keys ask about. */}
      <div ref={scroller} id={scrollerId} className="pdf-view" role="region" aria-label={`PDF ${name}`} tabIndex={0} onScroll={onScroll}
        onWheel={endJump} onKeyDown={(e) => { if (SCROLL_KEYS.has(e.key)) endJump(); }}
        onPointerDown={(e) => { if (e.target === e.currentTarget) endJump(); }}
        // A LaTeX PDF's double-click goes to the source; its second press would select a word.
        onMouseDown={jumps ? (e) => { if (e.detail === 2) e.preventDefault(); } : undefined}
        onDoubleClick={jumps ? onDoubleClick : undefined}>
        {!doc ? <PaneLoader label="Loading preview" /> : (
          <div className="pdf-pages" style={{ height: layout.height, width: Math.max(layout.width, box.w) }}>
            {layout.sizes.map((size, i) => (
              // Centred by a whole-pixel offset rather than a transform, which would put the bitmap
              // between device pixels and soften every glyph on the page.
              <PdfPage key={i} doc={doc} index={i} top={layout.tops[i]!} left={Math.round((Math.max(layout.width, box.w) - size.w) / 2)}
                size={size} scale={paintScale}
                live={i >= view.first && i <= view.last}
                hits={hitsByPage.get(i) ?? NO_HITS} current={current?.page === i ? current : null}
                sync={sync?.page === i ? sync : null}
                agentMarks={marksByPage.get(i) ?? NO_AGENT_MARKS}
                onLink={follow} onRevealed={onRevealed} />
            ))}
          </div>
        )}
      </div>
      {doc && showMap && (
        <PdfPageMap scroller={scroller} scrollerId={scrollerId} sizes={sizes} layout={layout} viewport={box.h}
          page={page} marks={marks} onPage={mapToPage} onDrag={endJump} />
      )}
    </div>
  );
}

const NO_MARKS: PdfMapMark[] = [];
const NO_AGENT_MARKS: AgentMarkView[] = [];

type AgentMarkView = { mark: PdfAgentMark; hit: PdfHit | null };

/** Where an agent's ask lands: a little above its mark, so the mark is not at the very top edge. */
const agentPlace = (g: { page: number; at: number }): PdfPlace => ({ page: g.page, fraction: Math.max(0, g.at - 0.08) });

/** A LaTeX PDF's half of the jumps: what a double-click at a point (PDF points from the page's top
 *  left, unrotated) asks, and the place to ring, a new `seq` for each jump. */
export type PdfJumps = {
  onDoubleClick: (at: { page: number; x: number; y: number }) => void;
  /** `tone: "added"` rings what an agent added, and stays, with a tick on the page map, until the ring goes. */
  ring: { page: number; box: TexBox; seq: number; tone?: "added" } | null;
  /** The ring with this `seq` has moved the view: it is not to be used again, even by a viewer mounted later. */
  onRinged: (seq: number) => void;
};

/** How long a jump's ring and a double-click's spot stay on the page. */
const SYNC_SHOWN_MS = 2400;


/** The kinds of mark the map draws, in the order they are laid on it: find's current hit over the rest. */
const MARK_ORDER = ["agent", "hit", "current"];

/**
 * The page map: the whole document down a slim column at the pages' trailing edge, each page a shape
 * at its own proportion, the part on screen in a frame, find's hits as lines across it. A press goes
 * to the page under it and a drag scrolls, as a scroll bar's thumb does; the keyboard steps a page at a
 * time. One tab stop, a slider of pages to a screen reader, whatever the length of the file.
 *
 * Built so scrolling costs it nothing it can avoid: the pages are one SVG path drawn when the file or
 * the column changes, and the frame is one element moved by a transform from the scroller's own scroll
 * events, a frame at a time — no React render, and no layout read after a write.
 */
const PdfPageMap = memo(function PdfPageMap({ scroller, scrollerId, sizes, layout, viewport, page, marks, onPage, onDrag }: {
  scroller: React.RefObject<HTMLDivElement | null>; scrollerId: string;
  sizes: PageSize[]; layout: PdfLayout; viewport: number; page: number; marks: PdfMapMark[];
  onPage: (i: number, smooth: boolean) => void;
  /** The reader took the pages with the map: a jump's hold on the page indicator ends. */
  onDrag: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const frameEl = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = root.current; if (!el) return;
    const measure = () => setRoom(el.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const map = useMemo(() => layoutMap(sizes, room), [sizes, room]);
  const pages = useMemo(() => shapesPath(map.shapes), [map]);
  const rows = useMemo(() => markRows(map, marks), [map, marks]);

  /* The frame follows the scroller. What it last drew is kept, so a press can tell a grab of the frame
     from a press beside it without reading the element back. */
  const live = useRef({ map, layout, viewport });
  live.current = { map, layout, viewport };
  const drawn = useRef({ y: 0, h: 0 });
  const place = useCallback((top: number) => {
    const el = frameEl.current; if (!el) return;
    const { map: m, layout: l, viewport: v } = live.current;
    const f = frameOf(m, l, top, v);
    if (Math.abs(f.h - drawn.current.h) >= 0.5) el.style.height = `${f.h}px`;
    if (Math.abs(f.y - drawn.current.y) >= 0.25 || f.h !== drawn.current.h) el.style.transform = `translateY(${f.y}px)`;
    drawn.current = f;
  }, []);
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    let frame = 0;
    const onScroll = () => {
      frame ||= requestAnimationFrame(() => { frame = 0; if (scroller.current) place(scroller.current.scrollTop); });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    // The layout under it changed (a zoom, a page measured, the pane resized): drawn again next frame,
    // after the viewer has put the reader's place back.
    onScroll();
    return () => { el.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, [scroller, place, map, layout, viewport]);

  /* A press on the frame grabs it; a press beside it goes to the page there, and keeps hold of the frame
     where it lands. A press on the frame that never moves goes to the page under it too, so a page
     inside the frame is as much a target as one outside it. */
  const drag = useRef<{ grab: number; top: number; moved: boolean; page: number | null } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = root.current;
    if (e.button !== 0 || !box || !scroller.current) return;
    // Left to the browser, a press focuses the map as a pointer focuses anything: the arrows step pages
    // from there, and no focus ring is drawn. Focus put on the pages by script after the find field had
    // it drew the keyboard's ring round the whole page area.
    // Read before anything is written, so the press costs no layout of its own.
    const top = box.getBoundingClientRect().top;
    const my = e.clientY - top;
    const f = drawn.current;
    const i = pageAtMap(map, my);
    let grab = my - f.y, page: number | null = i;
    if (my < f.y || my > f.y + f.h) {
      onPage(i, false);
      const landed = Math.min(Math.max(0, layout.tops[i]! - PAD_Y), Math.max(0, layout.height - viewport));
      grab = my - frameOf(map, layout, landed, viewport).y;
      page = null;
    }
    drag.current = { grab, top, moved: false, page };
    box.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current, el = scroller.current;
    if (!d || !el) return;
    if (!d.moved) { d.moved = true; onDrag(); }
    el.scrollTop = Math.max(0, contentYAt(live.current.map, live.current.layout, e.clientY - d.top - d.grab));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    root.current?.releasePointerCapture?.(e.pointerId);
    if (d && !d.moved && d.page !== null && e.type === "pointerup") onPage(d.page, true);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const last = sizes.length - 1;
    const to = e.key === "ArrowDown" || e.key === "PageDown" ? page + 1 : e.key === "ArrowUp" || e.key === "PageUp" ? page - 1
      : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to === null) return;
    e.preventDefault();
    onPage(Math.max(0, Math.min(last, to)), true);
  };

  const shown = map.shapes.length > 0;
  return (
    <div ref={root} className="pdf-map" role="slider" aria-label="Page map" aria-controls={scrollerId} aria-orientation="vertical"
      aria-valuemin={1} aria-valuemax={sizes.length} aria-valuenow={page + 1} aria-valuetext={`Page ${page + 1} of ${sizes.length}`}
      tabIndex={0} data-merged={map.merged || undefined}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onKeyDown={onKeyDown}>
      {shown && (
        <svg className="pdf-map-art" width={MAP_COLUMN} height={room} aria-hidden="true">
          <path className="pdf-map-pages" d={pages} />
          {[...rows.keys()].sort((a, b) => markRank(a) - markRank(b)).map((kind) => (
            <path key={kind} className="pdf-map-mark" data-kind={kind} d={kind === "current" ? rowsPath(rows.get(kind)!, 2, MAP_COLUMN - 4, 3) : rowsPath(rows.get(kind)!, MARK_INSET, MAP_COLUMN - 2 * MARK_INSET, 2)} />
          ))}
        </svg>
      )}
      <div ref={frameEl} className="pdf-map-frame" hidden={!shown} />
    </div>
  );
});

/** A kind the map does not know yet is drawn under find's marks. */
const markRank = (kind: string): number => MARK_ORDER.indexOf(kind);

/**
 * The page strip: every page small, the one being read wearing the accent ring, a click going there.
 * Its own scroller, on the pane's ground beside the pages, with no rule between them; narrow, a sheet
 * over the pages. A thumbnail is drawn only while it is near the strip's view, and let go after.
 */
function PdfStrip({ doc, sizes, page, floating, onPage }: {
  doc: PdfDocument; sizes: PageSize[]; page: number; floating: boolean; onPage: (i: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useDissolve(list);
  const [near, setNear] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    const root = list.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      setNear((prev) => {
        const moved = entries.filter((e) => e.isIntersecting !== prev.has(Number((e.target as HTMLElement).dataset.index)));
        if (moved.length === 0) return prev;
        const next = new Set(prev);
        for (const e of moved) {
          const i = Number((e.target as HTMLElement).dataset.index);
          if (e.isIntersecting) next.add(i); else next.delete(i);
        }
        return next;
      });
    }, { root, rootMargin: "400px 0px" });
    for (const el of root.querySelectorAll(".pdf-thumb")) io.observe(el);
    return () => io.disconnect();
  }, [sizes.length]);
  // The current page's thumbnail stays in the strip's view as the reader moves through the file.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${page}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [page]);
  return (
    <div ref={list} className="pdf-strip" data-floating={floating || undefined} role="navigation" aria-label="Pages">
      {sizes.map((s, i) => (
        <button key={i} type="button" className="pdf-thumb" data-index={i} aria-label={`Page ${i + 1}`}
          aria-current={i === page ? "page" : undefined} onClick={() => onPage(i)}>
          <PdfThumb doc={doc} index={i} size={s} live={near.has(i)} />
          <span className="pdf-thumb-number">{i + 1}</span>
        </button>
      ))}
    </div>
  );
}

const THUMB_W = 100;

const PdfThumb = memo(function PdfThumb({ doc, index, size, live }: { doc: PdfDocument; index: number; size: PageSize; live: boolean }) {
  const sheet = useRef<HTMLSpanElement>(null);
  const [painted, setPainted] = useState(false);
  const scale = THUMB_W / size.w;
  useEffect(() => {
    const host = sheet.current;
    if (!live || !host) return;
    const ctl = new AbortController();
    const canvas = document.createElement("canvas");
    canvas.className = "pdf-canvas";
    doc.render(index, canvas, scale, ctl.signal).then(() => {
      if (ctl.signal.aborted) return;
      host.replaceChildren(canvas);
      setPainted(true);
    }, () => {});
    return () => { ctl.abort(); host.replaceChildren(); setPainted(false); };
  }, [doc, index, scale, live]);
  return <span ref={sheet} className="pdf-thumb-page" data-painted={painted || undefined}
    style={{ width: THUMB_W, height: Math.round(size.h * scale) }} />;
});

const NO_HITS: PdfHit[] = [];

/**
 * One sheet of the column. Out of reach it is a sized placeholder holding nothing; in reach it draws
 * its bitmap, its text (selectable, and what find marks) and its links. The bitmap is redrawn when the
 * settled scale changes, and until then the one already drawn is stretched to the page's new box.
 */
const PdfPage = memo(function PdfPage({ doc, index, top, left, size, scale, live, hits, current, sync, agentMarks, onLink, onRevealed }: {
  doc: PdfDocument; index: number; top: number; left: number; size: PageSize; scale: number; live: boolean;
  hits: PdfHit[]; current: PdfHit | null; agentMarks: AgentMarkView[];
  /** A jump's ring and a double-click's spot on this page, in fractions of it. */
  sync: { ring: (TexBox & { seq: number; tone?: "added" }) | null; spot: { x: number; y: number; seq: number } | null } | null;
  onLink: (l: PdfLink) => void; onRevealed: (span: HTMLElement) => void;
}) {
  const sheet = useRef<HTMLDivElement>(null);
  const textBox = useRef<HTMLDivElement>(null);
  const [painted, setPainted] = useState(false);
  const [text, setText] = useState<PdfTextLayer | null>(null);
  const [links, setLinks] = useState<PdfLink[]>([]);

  // The bitmap: drawn into a fresh canvas and swapped in once complete, so a redraw never blanks the page.
  useEffect(() => {
    const host = sheet.current;
    if (!live || !host) return;
    const ctl = new AbortController();
    const canvas = document.createElement("canvas");
    canvas.className = "pdf-canvas";
    doc.render(index, canvas, scale, ctl.signal).then(() => {
      if (ctl.signal.aborted) return;
      host.querySelector(".pdf-canvas")?.remove();
      host.prepend(canvas);
      setPainted(true);
    }, () => {});
    return () => ctl.abort();
  }, [doc, index, scale, live]);
  // Out of reach, the bitmap and the text go and pdf.js lets go of what it decoded for the page.
  const shownText = useRef<{ key: string; layer: PdfTextLayer } | null>(null);
  useEffect(() => {
    if (live) return;
    sheet.current?.querySelector(".pdf-canvas")?.remove();
    setPainted(false);
    shownText.current?.layer.cancel();
    shownText.current = null;
    textBox.current?.replaceChildren();
    setText(null);
    setLinks([]);
    doc.release(index);
  }, [doc, index, live]);

  // The text, laid out once while in reach; a zoom re-measures it rather than laying it out again. A
  // new PDF lays it out again only if the page's text changed, and the old text stays until it is in.
  useEffect(() => {
    const box = textBox.current;
    if (!live || !box) return;
    const ctl = new AbortController();
    void doc.textKey(index).then(async (key) => {
      if (ctl.signal.aborted || shownText.current?.key === key) return;
      const layer = await doc.textLayer(index, box, scale, ctl.signal);
      if (!layer) return;
      shownText.current?.layer.cancel();
      shownText.current = { key, layer };
      setText(layer);
    }).catch(() => {});
    void doc.links(index).then((l) => { if (!ctl.signal.aborted) setLinks(l); }, () => {});
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- laid out at the scale it arrived at; `rescale` follows
  }, [doc, index, live]);
  useEffect(() => { text?.rescale(scale); }, [text, scale]);

  // Find's marks, cut into the text's own spans; the original text goes back when they change.
  useEffect(() => {
    if (!text || hits.length === 0) return;
    const touched = new Map<number, string>();
    let currentSpan: HTMLElement | null = null;
    // Pieces of one span are applied from its end backwards, so earlier offsets stay true.
    const byRun = new Map<number, { start: number; end: number; current: boolean }[]>();
    for (const h of hits) for (const p of h.pieces) {
      const list = byRun.get(p.run) ?? [];
      list.push({ start: p.start, end: p.end, current: h === current });
      byRun.set(p.run, list);
    }
    for (const [run, pieces] of byRun) {
      const span = text.spans[run];
      if (!span) continue;
      const str = span.textContent ?? "";
      touched.set(run, str);
      span.replaceChildren();
      let at = 0;
      for (const p of pieces.sort((a, b) => a.start - b.start)) {
        if (p.start > at) span.append(str.slice(at, p.start));
        const mark = document.createElement("span");
        mark.className = "pdf-hit";
        if (p.current) { mark.dataset.current = ""; currentSpan ??= mark; }
        mark.textContent = str.slice(p.start, p.end);
        span.append(mark);
        at = p.end;
      }
      if (at < str.length) span.append(str.slice(at));
    }
    if (currentSpan) onRevealed(currentSpan);
    return () => { for (const [run, str] of touched) { const s = text.spans[run]; if (s) s.textContent = str; } };
  }, [text, hits, current, onRevealed]);

  /* An agent's quotes, as boxes in fractions of the page, and the page's own words where a note is to
     be placed, measured off the text layer once it is laid out, and again at each settled scale (read
     before the text layer took the new one, a stroke lands off its words). */
  const [measured, setMeasured] = useState<{ quotes: ReadonlyMap<string, Box[]>; words: Box[] }>(NO_MEASURE);
  useEffect(() => {
    const host = sheet.current;
    if (!text || !host || agentMarks.length === 0) { setMeasured(NO_MEASURE); return; }
    const page = host.getBoundingClientRect();
    if (page.width === 0 || page.height === 0) return;
    const box = (r: DOMRect): Box => ({ x: (r.left - page.left) / page.width, y: (r.top - page.top) / page.height, w: r.width / page.width, h: r.height / page.height });
    const quotes = new Map<string, Box[]>();
    for (const { mark, hit } of agentMarks) {
      if (!hit) continue;
      const boxes: Box[] = [];
      for (const p of hit.pieces) {
        const span = text.spans[p.run];
        if (span) for (const r of rangeRects(span, p.start, p.end)) boxes.push(box(r));
      }
      quotes.set(mark.id, boxes);
    }
    const words = agentMarks.some((v) => v.mark.note)
      ? text.spans.flatMap((s) => (s.textContent?.trim() ? [box(s.getBoundingClientRect())] : []))
      : [];
    setMeasured({ quotes, words });
  }, [text, agentMarks, scale]);

  return (
    <div ref={sheet} className="pdf-page" data-page={index} data-painted={painted || undefined}
      style={{ top, left, width: size.w, height: size.h, ["--total-scale-factor" as string]: scale * PT_TO_PX } as React.CSSProperties}>
      <div ref={textBox} className="textLayer pdf-text" />
      {sync && (
        // The same layer and box as an agent's marks (#1613), so the two can share it.
        <div className="pdf-sync-marks" aria-hidden="true">
          {sync.ring && <span key={`ring-${sync.ring.seq}`} className="pdf-sync-ring" data-sync="ring" data-tone={sync.ring.tone}
            style={{ left: pct(sync.ring.x), top: pct(sync.ring.y), width: pct(sync.ring.w), height: pct(sync.ring.h) }} />}
          {sync.spot && <span key={`spot-${sync.spot.seq}`} className="pdf-sync-spot" data-sync="spot" style={{ left: pct(sync.spot.x), top: pct(sync.spot.y) }} />}
        </div>
      )}
      {agentMarks.length > 0 && <AgentMarks marks={agentMarks} quoteBoxes={measured.quotes} words={measured.words} />}
      {links.length > 0 && (
        <div className="pdf-links">
          {links.map((l, i) => {
            const style = { left: `${l.box.left * 100}%`, top: `${l.box.top * 100}%`, width: `${l.box.width * 100}%`, height: `${l.box.height * 100}%` };
            return l.url
              ? <a key={i} className="pdf-link" href={l.url} target="_blank" rel="noopener noreferrer" title={l.url} style={style} />
              : <a key={i} className="pdf-link" href="#" aria-label="Go to the linked page" style={style}
                  onClick={(e) => { e.preventDefault(); onLink(l); }} />;
          })}
        </div>
      )}
    </div>
  );
});

const pct = (f: number) => `${f * 100}%`;

/** The rectangles a span's characters `start` to `end` take on screen, across any pieces find cut it into. */
function rangeRects(span: HTMLElement, start: number, end: number): DOMRect[] {
  const range = document.createRange();
  const walk = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
  let at = 0, begun = false;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const len = n.textContent?.length ?? 0;
    if (!begun && start < at + len) { range.setStart(n, start - at); begun = true; }
    if (begun && end <= at + len) { range.setEnd(n, end - at); return [...range.getClientRects()]; }
    at += len;
  }
  return [];
}

/** The smallest box round some boxes. */
function around(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

const NO_MEASURE = { quotes: new Map<string, Box[]>(), words: [] as Box[] };

/**
 * An agent's marks on one page: a quote as a highlighter's stroke over its words, an area as a ring,
 * and a note placed where it covers the fewest of the page's words (`placeNote`), placed again only
 * when the marks or the settled scale change. A press folds a note to a small marker and a press on
 * the marker opens it. Only the notes take the pointer, so the page's words still select elsewhere.
 */
function AgentMarks({ marks, quoteBoxes, words }: { marks: AgentMarkView[]; quoteBoxes: ReadonlyMap<string, Box[]>; words: Box[] }) {
  const host = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<ReadonlyMap<string, Box & { narrowed: boolean }>>(new Map());
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return;
    const cover: Box[] = [...words];
    for (const { mark } of marks) { cover.push(...(quoteBoxes.get(mark.id) ?? [])); if (mark.box) cover.push(mark.box); }
    const W = el.clientWidth, H = el.clientHeight;
    // At least a short word's width, or the note is a column of letters.
    const margin = marginWidth(words, 72 / W);
    setSpots((prev) => {
      const next = new Map<string, Box & { narrowed: boolean }>();
      for (const { mark } of marks) {
        if (!mark.note) continue;
        const note = el.querySelector<HTMLElement>(`[data-note="${CSS.escape(mark.id)}"]`);
        if (!note) { const was = prev.get(mark.id); if (was) next.set(mark.id, was); continue; }
        // Measured at its natural width and, where a margin is free, at the margin's width.
        const width = note.style.width;
        note.style.width = "";
        const sizes = [{ w: note.offsetWidth / W, h: note.offsetHeight / H }];
        if (margin !== null && margin < sizes[0]!.w) {
          note.style.width = `${margin * W}px`;
          sizes.push({ w: note.offsetWidth / W, h: note.offsetHeight / H });
        }
        note.style.width = width;
        const strokes = quoteBoxes.get(mark.id) ?? [];
        const spot = placeNote(sizes, mark.box ?? around(strokes), mark.box ?? strokes.at(-1) ?? null, cover);
        next.set(mark.id, { ...spot, narrowed: spot.w !== sizes[0]!.w });
        cover.push(spot);
      }
      return next;
    });
  }, [marks, quoteBoxes, words]);
  const toggle = (id: string) => setFolded((f) => { const n = new Set(f); if (!n.delete(id)) n.add(id); return n; });
  return (
    <div ref={host} className="pdf-agent-marks">
      {marks.map(({ mark }) => {
        const spot = spots.get(mark.id);
        const at = spot ? { left: pct(spot.x), top: pct(spot.y) } : { left: 0, top: 0, visibility: "hidden" as const };
        return (
          <div key={mark.id} className="pdf-agent-mark" data-mark={mark.id}>
            {(quoteBoxes.get(mark.id) ?? []).map((b, i) => <span key={i} aria-hidden="true" className="pdf-agent-highlight" style={{ left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) }} />)}
            {mark.box && <span aria-hidden="true" className="pdf-agent-box" style={{ left: pct(mark.box.x), top: pct(mark.box.y), width: pct(mark.box.w), height: pct(mark.box.h) }} />}
            {mark.note && (folded.has(mark.id)
              ? <button type="button" className="pdf-agent-note-folded" style={at} aria-label={`Show the agent's note: ${mark.note}`} title={mark.note} onClick={() => toggle(mark.id)} />
              : <button type="button" className="pdf-agent-note" data-note={mark.id} style={spot?.narrowed ? { ...at, width: pct(spot.w) } : at} aria-label={`Fold the agent's note: ${mark.note}`} onClick={() => toggle(mark.id)}>{mark.note}</button>)}
          </div>
        );
      })}
    </div>
  );
}

type FindProps = {
  query: string; setQuery: (q: string) => void; label: string;
  step: (dir: 1 | -1) => void; close: () => void; field: React.RefObject<HTMLInputElement | null>;
};

/** How much of the head the controls may take, measured, in the order they give it up. The name is
 *  the head's unbounded item and keeps the slack: the fit menu goes first (its choices move into the
 *  readout's menu), then ‹ ›, then "of 42". The page field and the zoom readout always stay. */
/**
 * The viewer's controls. In the document's head row: the pages toggle and search (⌘F swaps the search
 * button for the find field). Floating over the pages: the page ("3 of 42", a number you can type
 * over) and the zoom (−, the readout, +); the readout toggles fit width and 100%, and a right-click opens the fit menu.
 */
function PdfControls({ pages, page, onPage, strip, zoom, scale, onZoom, head, find, onFind, onClearMarks }: {
  pages: number; page: number; onPage: (i: number) => void;
  /** The page strip's toggle — only for a file long enough to need one. */
  strip: { on: boolean; toggle: () => void } | null;
  zoom: PdfZoom; scale: number; onZoom: (z: PdfZoom) => void;
  head: HTMLElement; find: FindProps | null; onFind: () => void;
  /** Clears an agent's marks off the file; null while it has none. */
  onClearMarks: (() => void) | null;
}) {
  const readout = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const fitItems: MenuItem[] = [
    { label: "Fit width", checked: zoom === "width", onSelect: () => onZoom("width") },
    { label: "Fit page", checked: zoom === "page", onSelect: () => onZoom("page") },
    { label: "Actual size", checked: zoom === 1, onSelect: () => onZoom(1) },
  ];
  return (
    <>
      {createPortal(
        <span className="pdf-tools">
          {onClearMarks && (
            <button type="button" className="btn-quiet pdf-clear-marks" title="Clear the agent's marks on this file" onClick={onClearMarks}>Clear marks</button>
          )}
          {strip && (
            <button type="button" className="icon-btn" aria-label="Show pages" aria-pressed={strip.on} title="Show pages (⌘⌥S)"
              onClick={strip.toggle}><Icon name="panelLeft" size={16} /></button>
          )}
          {find ? <FindField {...find} /> : (
            <button type="button" className="icon-btn" aria-label="Search in the PDF" title="Search in the PDF (⌘F)"
              onClick={onFind}><Icon name="search" size={16} /></button>
          )}
        </span>, head)}
      <div className="pdf-glassbar" role="toolbar" aria-label="Page and zoom">
        <button type="button" className="icon-btn" aria-label="Previous page" title="Previous page"
          disabled={page <= 0} onClick={() => onPage(page - 1)}><Icon name="chevronLeft" size={16} /></button>
        <span className="pdf-tools-page">
          <PageField page={page} pages={pages} onPage={onPage} />
          <span className="pdf-tools-of" aria-hidden="true">of {pages}</span>
        </span>
        <button type="button" className="icon-btn" aria-label="Next page" title="Next page"
          disabled={page >= pages - 1} onClick={() => onPage(page + 1)}><Icon name="chevronRight" size={16} /></button>
        <span className="pdf-glass-vr" />
        <span className="pdf-tools-zoom" role="group" aria-label="Zoom">
          <button type="button" className="icon-btn" aria-label="Zoom out" title="Zoom out (−)"
            disabled={scale <= MIN_ZOOM + 0.001} onClick={() => onZoom(stepZoom(scale, -1))}><Icon name="minus" size={16} /></button>
          <button ref={readout} type="button" className="media-viewer-zoom pdf-glass-val" aria-expanded={menu}
            title={zoom === "width" ? "Show at actual size (right-click for fit)" : "Fit to the pane's width (0; right-click for more)"}
            onClick={() => onZoom(zoom === "width" ? 1 : "width")}
            onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}>{zoomLabel(scale)}</button>
          <button type="button" className="icon-btn" aria-label="Zoom in" title="Zoom in (+)"
            disabled={scale >= MAX_ZOOM - 0.001} onClick={() => onZoom(stepZoom(scale, 1))}><Icon name="plus" size={16} /></button>
        </span>
        {menu && <Menu anchorRef={readout} align="right" label="Fit" items={fitItems} onClose={() => setMenu(false)} />}
      </div>
    </>
  );
}

/** The page being read, as a number you can type over: Return goes there, Escape puts it back. */
function PageField({ page, pages, onPage }: { page: number; pages: number; onPage: (i: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const n = Number.parseInt(draft ?? "", 10);
    setDraft(null);
    if (Number.isFinite(n)) onPage(Math.min(pages, Math.max(1, n)) - 1);
  };
  return (
    <input className="pdf-page-field" aria-label={`Page, of ${pages}`} inputMode="numeric" size={3}
      style={{ width: `${String(pages).length}ch` }}
      value={draft ?? String(page + 1)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 5))}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); commit(); e.currentTarget.blur(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDraft(null); e.currentTarget.blur(); }
      }} />
  );
}

function FindField({ query, setQuery, label, step, close, field }: FindProps): ReactNode {
  return (
    <span className="pdf-find" role="search">
      <Icon name="search" size={14} className="pdf-find-glyph" />
      <input ref={field} className="pdf-find-field" aria-label="Find in PDF" placeholder="Find" value={query} spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
          // Escape is this field's own: it closes find, and nothing behind it hears the key.
          else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
        }} />
      {query.trim() && <span className="pdf-find-count" role="status">{label}</span>}
      <button type="button" className="icon-btn" aria-label="Previous match" title="Previous match (⇧⌘G)" onClick={() => step(-1)}><Icon name="chevronUp" size={14} /></button>
      <button type="button" className="icon-btn" aria-label="Next match" title="Next match (⌘G)" onClick={() => step(1)}><Icon name="chevronDown" size={14} /></button>
      <button type="button" className="icon-btn" aria-label="Close find" title="Close find (Escape)" onClick={close}><Icon name="close" size={14} /></button>
    </span>
  );
}
