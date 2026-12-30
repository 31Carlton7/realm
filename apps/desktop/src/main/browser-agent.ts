import { BrowserInspectionSchema, type BrowserInspection, type DesignEdit, type DesignReread, type DesignPending, type DesignTheme, type DesignCompare } from "@realm/contracts";
/**
 * The browser agent's CDP logic (Plan 11 W3), Electron-free and pure over a `CdpSend` function so the
 * mutants that must die here — occlusion dropped, password value leaked, stale-coordinate acts,
 * a credential filled on the wrong origin — die in unit tests against fake CDP payloads, not only in
 * live runs. Executed in Electron MAIN (the process that owns `webContents.debugger`); realm-server
 * reaches it over the browserHost bridge.
 */
import {
  acceptsUpload, AGENT_FRAME, isSecretField, PLAIN_INPUT_TYPES, SECRET_FIELD_WORDS, type PageField, AGENT_MARK_ATTR, AGENT_MARK_FRAME, chordKeyEvents, mimeForPath, NAMED_KEYS, normalizeOrigin, resolveKeyChord,
  PICK_DETAIL_JS, PICK_HTML_MAX, PICK_NAME_MAX, PICK_SELECTOR_MAX, PICK_TEXT_MAX,
  UPLOAD_CHOOSER_TIMEOUT_MS, UPLOAD_DROP_MAX_BYTES, UPLOAD_MAX_FILES,
  type BrowserAction, type BrowserActResult, type BrowserPickedElement, type BrowserRefusal,
  type BrowserSnapshotElement, type BrowserSnapshotResult, type BrowserSnapshotScope, type BrowserUploadFile, type BrowserUploadMethod, type BrowserUploadResult,
} from "@realm/contracts";
export { AXIS_SIZE_JS } from "@realm/contracts";
import { posix } from "node:path";
import { markLineScript } from "./mark-contrast";
import { credentialSiteMatch } from "./password-match";
import { AGENT_CURSOR, AGENT_CURSOR_FORMS, AGENT_CURSOR_PILL, AGENT_MOTION, CURSOR_FORM_FOR_CSS, FRAME_LABEL_JS, cursorIdentity, pillOffset, type CursorForm, type CursorFormName, type CursorIdentity } from "./agent-cursor";

export type CdpSend = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

/* ------------------------------------ snapshot ------------------------------------ */

/** Each element's line from the previous snapshot, by ref, kept per browser by the host. `[new]` and
 *  `diff` compare against it: an element is new when its ref was absent or its line reads differently.
 *  Where it sits is not part of the line, so an element that only moved is not new. */
export type SnapshotIndex = Map<number, string>;

/** How many elements one snapshot lists — beyond this a page is better served by a narrower read
 *  than by a five-thousand-line tree. What does not fit is reachable, never dropped: the list is
 *  ranked (`rankForBudget`) and the note says how to ask for the rest. */
export const MAX_ELEMENTS = 400;
/** How many regions the cut-off note names for `within`. */
const REGIONS_LISTED = 12;
const NAME_MAX = 80;
const VALUE_MAX = 120;
/** How much of a row or card's text `in:` quotes. */
const CONTEXT_MAX = 40;
const ICON_NAME_MAX = 24;
/** getEventListeners sweep budget: candidates beyond this are included on the cursor:pointer signal
 *  alone (honest over-inclusion beats a silent cap). Batched per `SWEEP_BATCH` — Browser-Use ships the
 *  same batching for the same reason (capability research §5: describeNode calls in twenties). */
const SWEEP_MAX = 100;
const SWEEP_BATCH = 20;

/** Chrome AX roles that make an element interactive on their own. Mixed casing on purpose: the AX
 *  tree reports Chrome-internal names (`textField`, `checkBox`); compared case-insensitively. */
const INTERACTIVE_AX_ROLES = new Set([
  "button", "link", "textfield", "textbox", "searchbox", "checkbox", "radio", "radiobutton",
  "combobox", "comboboxmenubutton", "textfieldwithcombobox", "listbox", "option", "menulistoption",
  "menuitem", "menuitemcheckbox", "menuitemradio", "popupbutton", "slider", "spinbutton", "switch",
  "tab", "togglebutton", "disclosuretriangle",
]);
const INTERACTIVE_TAGS = new Set(["BUTTON", "SELECT", "TEXTAREA", "SUMMARY"]);
const INTERACTIVE_ARIA_ROLES = new Set([
  "button", "link", "textbox", "searchbox", "checkbox", "radio", "combobox", "listbox", "option",
  "menuitem", "menuitemcheckbox", "menuitemradio", "slider", "spinbutton", "switch", "tab",
]);
/** Controls a person fills in — ranked ahead of offscreen links and buttons, because a long feed
 *  above a form is exactly what used to spend the whole budget before the form's first field. */
const FIELD_AX_ROLES = new Set([
  "textfield", "textbox", "searchbox", "combobox", "textfieldwithcombobox", "checkbox", "radio", "radiobutton",
  "listbox", "slider", "spinbutton", "switch",
]);
/** Regions a snapshot can be narrowed to with `within`, by AX/ARIA role or by tag. */
const LANDMARK_ROLES = new Set(["banner", "complementary", "contentinfo", "dialog", "alertdialog", "form", "main", "navigation", "region", "search"]);
const LANDMARK_TAGS: Record<string, string> = { NAV: "navigation", MAIN: "main", ASIDE: "complementary", FORM: "form", DIALOG: "dialog" };
const CLICK_LISTENER_TYPES = new Set(["click", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "keydown"]);

/** The computed styles `captureSnapshot` is asked for — order matters, layout.styles indexes into it. */
export const SNAPSHOT_STYLES = ["cursor", "visibility", "opacity", "pointer-events", "background-color"] as const;

type Rect = { x: number; y: number; w: number; h: number };
type Candidate = {
  backendNodeId: number;
  nodeIndex: number;
  docIndex: number;
  tag: string;
  attrs: Record<string, string>;
  rect: Rect;
  paintOrder: number;
  styles: Record<string, string>;
  role: string;
  name: string;
  value: string | null;
  checked: boolean | null;
  disabled: boolean;
  password: boolean;
  focused: boolean;
  interactive: boolean;
  sweepCandidate: boolean;
  offscreen: boolean;
  field: boolean;
  /** What an unnamed control shows instead of a name: its icon's name, or its image's. */
  icon: string;
  img: string;
};
type Landmark = { backendNodeId: number; nodeIndex: number; docIndex: number; role: string; name: string };

/* Minimal shapes of the CDP payloads this module reads — not the full protocol. */
type RareBool = { index: number[] };
type RareString = { index: number[]; value: number[] };
type SnapshotDoc = {
  documentURL: number; title: number; scrollOffsetX?: number; scrollOffsetY?: number;
  nodes: {
    parentIndex?: number[]; nodeType?: number[]; nodeName?: number[]; nodeValue?: number[];
    backendNodeId?: number[]; attributes?: number[][];
    inputValue?: RareString; inputChecked?: RareBool; isClickable?: RareBool;
  };
  layout: { nodeIndex: number[]; styles?: number[][]; bounds: number[][]; paintOrders?: number[] };
};
type CaptureSnapshot = { documents: SnapshotDoc[]; strings: string[] };
type AxNode = { backendDOMNodeId?: number; ignored?: boolean; role?: { value?: unknown }; name?: { value?: unknown }; value?: { value?: unknown }; properties?: { name: string; value?: { value?: unknown } }[] };
type LayoutMetrics = {
  cssVisualViewport?: { clientWidth?: number; clientHeight?: number; pageLeft?: number; pageTop?: number };
  visualViewport?: { clientWidth?: number };
};

const s = (strings: string[], i: number | undefined): string => (i !== undefined && i >= 0 && i < strings.length ? strings[i]! : "");
const clip = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/**
 * The fused pass: `DOMSnapshot.captureSnapshot` + `DOM.getDocument({pierce:true})` +
 * `Accessibility.getFullAXTree` + `Page.getLayoutMetrics`, fired in PARALLEL (the plan's shape), then
 * one bounded `getEventListeners` sweep for div-soup candidates. Returns the formatted element list
 * plus the fingerprint index the next snapshot diffs against. `filled` is the refs Realm typed a
 * password into: a page can make such a field `type=text` ("Show password"), and then only this says
 * what it holds.
 */
export async function buildSnapshot(send: CdpSend, previous: SnapshotIndex | null, scope: BrowserSnapshotScope = {}, filled: ReadonlySet<number> = new Set()): Promise<BrowserSnapshotResult & { index: SnapshotIndex }> {
  // Any lingering action RING is removed BEFORE the capture (belt to the filter's braces): the ring
  // is the watcher's, and an agent that sees it — even as a phantom layout box — is an agent chasing
  // its own tail. Rings only, deliberately: the cursor and the frame last the whole drive, and a
  // sweep that took them would blink them on every snapshot of a `browser_batch`. They are invisible
  // to the capture anyway, by the attribute filter below. Best-effort: a page that refuses the
  // evaluate still snapshots.
  await send("Runtime.evaluate", { expression: REMOVE_RINGS_JS }).catch(() => {});
  const [snapRaw, axRaw, metricsRaw] = await Promise.all([
    send("DOMSnapshot.captureSnapshot", { computedStyles: [...SNAPSHOT_STYLES], includePaintOrder: true }),
    send("Accessibility.getFullAXTree").catch(() => ({ nodes: [] })),
    send("Page.getLayoutMetrics").catch(() => ({})),
    // Primes the DOM agent so later backendNodeId-addressed commands (focus, quads) resolve; the
    // document tree itself is not read — the DOMSnapshot is the read.
    send("DOM.getDocument", { depth: -1, pierce: true }).catch(() => null),
  ]);
  const snap = snapRaw as CaptureSnapshot;
  const codes = await codeFieldNodes(send);
  const ax = (axRaw as { nodes?: AxNode[] }).nodes ?? [];
  const metrics = metricsRaw as LayoutMetrics;

  const axByBackendId = new Map<number, AxNode>();
  for (const node of ax) {
    if (node.backendDOMNodeId !== undefined && !node.ignored && !axByBackendId.has(node.backendDOMNodeId)) axByBackendId.set(node.backendDOMNodeId, node);
  }

  const viewport = {
    w: metrics.cssVisualViewport?.clientWidth ?? 100000,
    h: metrics.cssVisualViewport?.clientHeight ?? 100000,
  };
  // The snapshot's bounds and scroll offsets are in device pixels (CSS pixels × the display's scale ×
  // page zoom); the viewport above, and every rect this returns, are CSS pixels. The ratio is
  // `visualViewport` (device pixels) over `cssVisualViewport`, which is `devicePixelRatio`.
  const deviceWidth = metrics.visualViewport?.clientWidth;
  const cssWidth = metrics.cssVisualViewport?.clientWidth;
  const scale = deviceWidth && cssWidth ? deviceWidth / cssWidth : 1;

  const all: Candidate[] = [];
  const landmarks: Landmark[] = [];
  const layoutByDoc: LayoutInfo[] = [];
  const contextByDoc: ((nodeIndex: number) => string)[] = [];
  for (const [docIndex, doc] of (snap.documents ?? []).entries()) {
    const collected = collectDoc(snap.strings, doc, docIndex, axByBackendId, viewport, scale, filled, codes);
    all.push(...collected.candidates);
    landmarks.push(...collected.landmarks);
    layoutByDoc.push(collected.layoutInfo);
    contextByDoc.push(collected.contextOf);
  }

  // The getEventListeners sweep: cursor:pointer nodes that nothing else marked interactive. Batched.
  // `cursor` is inherited, so every span, icon and pseudo-element inside a button or link is a
  // pointer node of its own — that control's content, and clicking the control is the click. They
  // are swept last and never included on the style signal alone: a long chat's worth of them is what
  // used to fill the whole budget before a control past the sidebar was listed.
  const controls = new Set(all.filter((c) => c.interactive).map((c) => nodeKey(c.docIndex, c.nodeIndex)));
  const sweepAll = all.filter((c) => c.sweepCandidate && !c.interactive);
  const nested = new Set(sweepAll.filter((c) => ancestorsOf(c, layoutByDoc).some((ni) => controls.has(nodeKey(c.docIndex, ni)))));
  const sweepList = [...sweepAll].sort((a, b) => Number(nested.has(a)) - Number(nested.has(b)) || Number(a.offscreen) - Number(b.offscreen));
  for (let i = 0; i < sweepList.length && i < SWEEP_MAX; i += SWEEP_BATCH) {
    const batch = sweepList.slice(i, i + SWEEP_BATCH);
    await Promise.all(batch.map(async (c) => {
      c.interactive = await hasClickListeners(send, c.backendNodeId);
    }));
  }
  // Over budget: include on the style signal alone rather than silently dropping.
  for (const c of sweepList.slice(SWEEP_MAX)) if (!nested.has(c)) c.interactive = true;

  const interactive = all.filter((c) => c.interactive);

  // Paint-order occlusion — the check naive implementations miss. An element whose center is under a
  // later-painted, opaque, non-related box is NOT actionable and must not be listed as if it were.
  const uncovered = interactive.filter((c) => c.offscreen || !isCovered(c, layoutByDoc[c.docIndex]!));
  const coveredCount = interactive.length - uncovered.length;
  // One node, one line: a pseudo-element comes back carrying its host's backendNodeId.
  const seen = new Set<number>();
  const deduped = uncovered.filter((c) => !seen.has(c.backendNodeId) && Boolean(seen.add(c.backendNodeId)));
  const ancestry = new Map(deduped.map((c) => [c, ancestorsOf(c, layoutByDoc)]));
  const visible = withoutLabelsOfListedFields(deduped, ancestry);
  const { matched, withinFound } = applyScope(visible, scope, ancestry, layoutByDoc);
  const ranked = rankForBudget(matched, ancestry, landmarks);
  const offset = scope.offset ?? 0;
  const page = new Set(ranked.slice(offset, offset + MAX_ELEMENTS));
  // Listed in page order, whatever order they were chosen in: a list that read top-down is still
  // the easiest one to find a field in.
  const listed = matched.filter((c) => page.has(c));

  // A file input's `value` is not in the DOMSnapshot: `inputValue` carries the value ATTRIBUTE, which
  // for `type=file` is the empty string however many files are attached — the names live on
  // `input.files`, a property only script can read. So they are fetched here, bounded, for the
  // listed file inputs only. It is what makes "did the upload land" answerable from the tree, the
  // way a textbox's `value=` answers "did the typing land".
  await fillFileInputValues(send, listed.filter(isFileInput).slice(0, FILE_INPUT_READ_MAX));

  // A fingerprint leaves out what only says where an element is (the box, `{offscreen}`, `in:`), so a
  // row that moved up is not new. The index keeps every element still on the page, listed or not —
  // a narrowed or cut-off snapshot saw only part of it, and one under an overlay is not removed. A
  // page none of whose refs survive is a new document, and nothing on it is "new" to mark.
  const present = new Set(interactive.map((c) => c.backendNodeId));
  const prior = previous && [...previous.keys()].some((ref) => present.has(ref)) ? previous : null;
  const index: SnapshotIndex = new Map([...(prior ?? [])].filter(([ref]) => present.has(ref)));
  const diff = scope.diff === true && prior !== null;
  const rows: Row[] = [];
  const added: Row[] = [];
  const changed: Row[] = [];
  const elements: BrowserSnapshotElement[] = [];
  const sameAs = new Map<string, number>();
  for (const c of listed) sameAs.set(lineKey(c), (sameAs.get(lineKey(c)) ?? 0) + 1);
  for (const c of listed) {
    const fingerprint = formatLine({ ...c, offscreen: false }, { isNew: false, context: "", geometry: false });
    index.set(c.backendNodeId, fingerprint);
    const before = prior?.get(c.backendNodeId);
    const isNew = prior !== null && before !== fingerprint;
    const ambiguous = sameAs.get(lineKey(c))! > 1 || !c.name && !c.icon && !c.img;
    const context = ambiguous ? contextByDoc[c.docIndex]!(c.nodeIndex) : "";
    const how = { isNew: isNew && !diff, context, geometry: scope.detail === "geometry" };
    const row = { line: formatLine(c, how), inRun: c.offscreen ? formatLine({ ...c, offscreen: false }, how) : null };
    rows.push(row);
    if (isNew) (before === undefined ? added : changed).push(row);
    elements.push({
      ref: c.backendNodeId, role: c.role, name: c.name, value: c.value, rect: { ...c.rect },
      checked: c.checked, disabled: c.disabled, password: c.password, focused: c.focused, offscreen: c.offscreen,
    });
  }
  let lines: string[];
  if (diff) {
    const removed = [...prior].filter(([ref]) => !present.has(ref)).map(([, line]) => line);
    const unchanged = rows.length - added.length - changed.length;
    lines = added.length + changed.length + removed.length === 0
      ? [`(nothing changed since your previous snapshot of this page: its ${unchanged} element(s) read as they did then)`]
      : [
        `(changes since your previous snapshot of this page: ${added.length} added, ${changed.length} changed, ${removed.length} removed; ${unchanged} unchanged, not repeated)`,
        ...(added.length ? ["added:", ...collapseOffscreen(added)] : []),
        ...(changed.length ? ["changed:", ...collapseOffscreen(changed)] : []),
        ...(removed.length ? ["removed:", ...removed] : []),
      ];
  } else {
    lines = collapseOffscreen(rows);
    if (scope.diff === true) lines.unshift("(no earlier snapshot of this page to compare with, so this is the whole list)");
  }
  const notes = budgetNotes({ scope, withinFound, ranked, listed: listed.length, ancestry, landmarks });
  if (coveredCount > 0) notes.push(`(${coveredCount} interactive element(s) hidden behind overlays — not actionable, not listed)`);

  const doc0 = snap.documents?.[0];
  const measured = metrics.cssVisualViewport?.clientWidth !== undefined && metrics.cssVisualViewport.clientHeight !== undefined;
  return {
    url: doc0 ? s(snap.strings, doc0.documentURL) : "",
    title: doc0 ? s(snap.strings, doc0.title) : "",
    text: [...lines, ...notes].join("\n"),
    elementCount: listed.length,
    elements,
    ...(measured ? { viewport: { width: viewport.w, height: viewport.h } } : {}),
    index,
  };
}

const nodeKey = (docIndex: number, nodeIndex: number): string => `${docIndex}:${nodeIndex}`;

/** A listed element's line, and for an offscreen one the same line without the flag. */
type Row = { line: string; inRun: string | null };

/** Consecutive offscreen rows share one line, flagged once: `{offscreen} [ref=1] … · [ref=2] …`. */
function collapseOffscreen(rows: Row[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < rows.length;) {
    let j = i + 1;
    if (rows[i]!.inRun !== null) while (j < rows.length && rows[j]!.inRun !== null) j++;
    out.push(j - i > 1 ? `{offscreen} ${rows.slice(i, j).map((r) => r.inRun).join(" · ")}` : rows[i]!.line);
    i = j;
  }
  return out;
}

/** What a line says about its control, before any `in:` — two controls with the same key read alike. */
const lineKey = (c: Candidate): string => `${c.role}|${c.name}|${c.icon}|${c.img}`;

/** A `<label>` around a listed field, or pointing at one with `for`, is the field's name and not a
 *  control of its own: the field's line already carries it, and clicking either one is the same. A
 *  label whose input is hidden (a styled checkbox) is the only thing to click, so it stays. */
function withoutLabelsOfListedFields(visible: Candidate[], ancestry: Map<Candidate, number[]>): Candidate[] {
  const ids = new Set(visible.filter((c) => c.field).map((c) => c.attrs.id).filter(Boolean));
  const holders = new Set(visible.filter((c) => c.field).flatMap((c) => ancestry.get(c)!.map((ni) => nodeKey(c.docIndex, ni))));
  return visible.filter((c) => c.tag !== "LABEL" || !(holders.has(nodeKey(c.docIndex, c.nodeIndex)) || c.attrs.for !== undefined && ids.has(c.attrs.for)));
}

/** A candidate's ancestors' node indexes, nearest first, within its own document. */
function ancestorsOf(c: Candidate, layoutByDoc: LayoutInfo[]): number[] {
  const parents = layoutByDoc[c.docIndex]?.parentIndex ?? [];
  const out: number[] = [];
  for (let cur = parents[c.nodeIndex] ?? -1; cur >= 0 && out.length < 500; cur = parents[cur] ?? -1) out.push(cur);
  return out;
}

/** `query` keeps elements whose role, name or value holds every word; `within` keeps the element with
 *  that ref and its descendants. `withinFound` is false when no node on the page has the ref. */
function applyScope(visible: Candidate[], scope: BrowserSnapshotScope, ancestry: Map<Candidate, number[]>, layoutByDoc: LayoutInfo[]): { matched: Candidate[]; withinFound: boolean } {
  let matched = visible;
  let withinFound = true;
  if (scope.within !== undefined) {
    const roots = new Set<string>();
    layoutByDoc.forEach((info, docIndex) => info.backendIds.forEach((id, ni) => { if (id === scope.within) roots.add(nodeKey(docIndex, ni)); }));
    withinFound = roots.size > 0;
    matched = matched.filter((c) => roots.has(nodeKey(c.docIndex, c.nodeIndex)) || ancestry.get(c)!.some((ni) => roots.has(nodeKey(c.docIndex, ni))));
  }
  if (scope.query !== undefined) {
    const words = scope.query.toLowerCase().split(/\s+/).filter(Boolean);
    matched = matched.filter((c) => {
      const hay = `${c.role} ${c.name} ${c.icon} ${c.img} ${c.value ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  return { matched, withinFound };
}

/**
 * The order the budget is spent in: what is on screen, then offscreen form fields and anything inside
 * a form or dialog, then everything else — each tier in page order. Page order alone is the failure
 * this replaces: a long chat transcript sits between a sidebar and the panes after it, and it filled
 * every slot before one control past the sidebar was reached.
 */
function rankForBudget(matched: Candidate[], ancestry: Map<Candidate, number[]>, landmarks: Landmark[]): Candidate[] {
  const formish = new Set(landmarks.filter((l) => ["form", "dialog", "alertdialog", "search"].includes(l.role)).map((l) => nodeKey(l.docIndex, l.nodeIndex)));
  const tier = (c: Candidate): number => {
    if (!c.offscreen) return 0;
    if (c.field || ancestry.get(c)!.some((ni) => formish.has(nodeKey(c.docIndex, ni)))) return 1;
    return 2;
  };
  return matched.map((c, i) => ({ c, i, t: tier(c) })).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.c);
}

/** The notes that say what a snapshot left out and the exact arguments that get it. */
function budgetNotes(o: { scope: BrowserSnapshotScope; withinFound: boolean; ranked: Candidate[]; listed: number; ancestry: Map<Candidate, number[]>; landmarks: Landmark[] }): string[] {
  const { scope, ranked } = o;
  const offset = scope.offset ?? 0;
  const narrowedBy = [
    scope.query !== undefined ? `query "${scope.query}"` : null,
    scope.within !== undefined ? `within ref ${scope.within}` : null,
  ].filter(Boolean).join(", ");
  const of = narrowedBy ? ` matching ${narrowedBy}` : "";
  const notes: string[] = [];
  if (!o.withinFound) notes.push(`(no element with ref ${scope.within} is on the page now — snapshot without within and pick a region from that snapshot's note)`);
  else if (ranked.length === 0 && narrowedBy) notes.push(`(no interactive element${of} — loosen the query, or snapshot without it)`);
  if (offset > 0 && ranked.length > 0) {
    notes.push(offset >= ranked.length
      ? `(offset ${offset} is past the end: there are ${ranked.length} element(s)${of})`
      : `(elements ${offset + 1}–${offset + o.listed} of ${ranked.length}${of}, ranked on screen first, then form fields, then the rest)`);
  }
  const rest = ranked.length - offset - o.listed;
  if (rest <= 0) return notes;
  notes.push(
    `(${rest} more element(s)${of} not listed — this list puts what is on screen first, then form fields, then the rest in page order. ` +
    `Snapshot again with offset: ${offset + MAX_ELEMENTS} for the next ${Math.min(rest, MAX_ELEMENTS)}, or narrow it: ` +
    `query: "<words>" lists only elements whose role, name or value contains them; within: <ref> lists only what is inside that element.)`,
  );
  const counts = new Map<string, number>();
  for (const c of ranked) for (const ni of o.ancestry.get(c)!) { const k = nodeKey(c.docIndex, ni); counts.set(k, (counts.get(k) ?? 0) + 1); }
  const regions = o.landmarks
    .filter((l) => l.backendNodeId !== scope.within && (counts.get(nodeKey(l.docIndex, l.nodeIndex)) ?? 0) > 0)
    .slice(0, REGIONS_LISTED)
    .map((l) => `[ref=${l.backendNodeId}] ${l.role}${l.name ? ` "${l.name}"` : ""} (${counts.get(nodeKey(l.docIndex, l.nodeIndex))})`);
  if (regions.length > 0) notes.push(`(regions to pass as within — element counts in brackets: ${regions.join(", ")})`);
  return notes;
}

/** A visible `<input type="file">` among the snapshot's candidates. */
const isFileInput = (c: Candidate): boolean => c.tag === "INPUT" && (c.attrs.type ?? "").toLowerCase() === "file";

/** How many file inputs one snapshot reads `files` off. A page with more than this many VISIBLE file
 *  inputs is not a page; the cap is here so a pathological one cannot turn a snapshot into a
 *  round-trip storm. Note the limit this leaves standing: an input the page hides behind a styled
 *  label is not in the layout tree at all, so it is not listed and its names are not read — what the
 *  agent reads there is `browser_upload`'s own returned post-state. */
const FILE_INPUT_READ_MAX = 12;

/** Read each file input's attached names onto its candidate `value`, so `formatLine` prints them the
 *  way it prints a textbox's. Best-effort per input: one that will not answer keeps an empty value
 *  rather than failing the snapshot. */
async function fillFileInputValues(send: CdpSend, candidates: Candidate[]): Promise<void> {
  await Promise.all(candidates.map(async (c) => {
    const state = await readFileInputState(send, c.backendNodeId).catch(() => null);
    if (state) c.value = clip(fileInputValue(state.names), VALUE_MAX);
  }));
}

/** What occlusion needs about every layout box in a document — rects, paint order, the tree shape
 *  for the ancestor exemption, and the two styles that decide whether a box actually hides things. */
type LayoutInfo = { rects: Rect[]; paint: number[]; nodeIndexes: number[]; parentIndex: number[]; nodeType: number[]; backendIds: number[]; bg: string[]; boxOpacity: string[] };

function collectDoc(strings: string[], doc: SnapshotDoc, docIndex: number, axByBackendId: Map<number, AxNode>, viewport: { w: number; h: number }, scale: number, filled: ReadonlySet<number>, codes: ReadonlySet<number>) {
  const nodes = doc.nodes;
  const layout = doc.layout;
  const nodeType = nodes.nodeType ?? [];
  const nodeName = nodes.nodeName ?? [];
  const nodeValue = nodes.nodeValue ?? [];
  const parentIndex = nodes.parentIndex ?? [];
  const backendIds = nodes.backendNodeId ?? [];
  const attrsRaw = nodes.attributes ?? [];
  const clickable = new Set(nodes.isClickable?.index ?? []);
  const inputValues = new Map<number, string>();
  nodes.inputValue?.index.forEach((ni, k) => inputValues.set(ni, s(strings, nodes.inputValue!.value[k])));
  const checkedSet = new Set(nodes.inputChecked?.index ?? []);
  const scrollX = (doc.scrollOffsetX ?? 0) / scale;
  const scrollY = (doc.scrollOffsetY ?? 0) / scale;
  const rects: Rect[] = layout.nodeIndex.map((_, li) => {
    const [x = 0, y = 0, w = 0, h = 0] = layout.bounds[li] ?? [];
    return { x: x / scale, y: y / scale, w: w / scale, h: h / scale };
  });

  // Children lists for the text-content name fallback.
  const children = new Map<number, number[]>();
  parentIndex.forEach((p, ni) => {
    if (p >= 0) { const list = children.get(p); if (list) list.push(ni); else children.set(p, [ni]); }
  });
  const textOf = (ni: number, depth = 0): string => {
    if (depth > 3) return "";
    const parts: string[] = [];
    for (const child of children.get(ni) ?? []) {
      if (nodeType[child] === 3) parts.push(s(strings, nodeValue[child]).trim());
      else parts.push(textOf(child, depth + 1));
      if (parts.join(" ").length > NAME_MAX) break;
    }
    return parts.filter(Boolean).join(" ").trim();
  };

  const tagOf = (ni: number): string => s(strings, nodeName[ni]).toUpperCase();
  const attrsOf = (ni: number): Record<string, string> => {
    const out: Record<string, string> = {};
    const flat = attrsRaw[ni] ?? [];
    for (let k = 0; k + 1 < flat.length; k += 2) out[s(strings, flat[k]).toLowerCase()] = s(strings, flat[k + 1]);
    return out;
  };

  /** The icon or image inside an unnamed control, searched a few levels down. */
  const pictureOf = (ni: number, attrs: Record<string, string>): { icon: string; img: string } => {
    let icon = attrs["data-icon"] ?? "";
    let img = "";
    let holdsSvg = false;
    const queue = [...(children.get(ni) ?? []).map((child) => ({ child, depth: 1 }))];
    for (let seen = 0; queue.length > 0 && seen < 40 && !(icon && img); seen++) {
      const { child, depth } = queue.shift()!;
      if (nodeType[child] !== 1) continue;
      const tag = tagOf(child);
      const a = attrsOf(child);
      if (tag === "IMG" && !img) img = a.alt || imageName(a.src ?? "");
      if (tag === "SVG") holdsSvg = true;
      if (!icon && (tag === "SVG" || tag === "USE" || tag === "I" || a["aria-hidden"] === "true")) {
        icon = a["aria-label"] || a["data-icon"] || iconFromClass(a.class ?? "")
          || (tag === "USE" ? (a.href ?? a["xlink:href"] ?? "").replace(/^.*#/, "").replace(ICON_CLASS_PREFIX, "") : "");
      }
      if (depth < 4) for (const g of children.get(child) ?? []) queue.push({ child: g, depth: depth + 1 });
    }
    // A bare svg says nothing about itself, and then the control's own class is all that names it.
    if (!icon && holdsSvg) icon = iconFromClass(attrs.class ?? "");
    return { icon: clip(icon.trim(), ICON_NAME_MAX), img: clip(img.trim(), ICON_NAME_MAX) };
  };

  /** The text of the nearest container that holds more than the control itself: the row or card it
   *  sits in, which is what tells two of the same control apart. */
  const contextOf = (ni: number): string => {
    let inside = ni;
    for (let up = parentIndex[ni] ?? -1, hops = 0; up >= 0 && hops < 8; inside = up, up = parentIndex[up] ?? -1, hops++) {
      const tag = tagOf(up);
      if (tag === "BODY" || tag === "HTML") return "";
      const text = textOutside(up, inside).replace(/\s+/g, " ").trim();
      if (text) return clip(text, CONTEXT_MAX);
    }
    return "";
  };
  /** `textOf(container)` without the text of `skip`'s subtree. */
  const textOutside = (container: number, skip: number, depth = 0): string => {
    if (depth > 3) return "";
    const parts: string[] = [];
    for (const child of children.get(container) ?? []) {
      if (child === skip) continue;
      if (nodeType[child] === 3) parts.push(s(strings, nodeValue[child]).trim());
      else if (!["SCRIPT", "STYLE", "TEMPLATE"].includes(tagOf(child))) parts.push(textOutside(child, skip, depth + 1));
      if (parts.join(" ").length > CONTEXT_MAX) break;
    }
    return parts.filter(Boolean).join(" ");
  };

  const candidates: Candidate[] = [];
  const landmarks: Landmark[] = [];
  layout.nodeIndex.forEach((ni, li) => {
    if (nodeType[ni] !== 1) return; // elements only
    const rect = rects[li]!;
    if (rect.w <= 0 || rect.h <= 0) return;
    const styles: Record<string, string> = {};
    SNAPSHOT_STYLES.forEach((styleName, k) => { styles[styleName] = s(strings, layout.styles?.[li]?.[k]); });
    if (styles.visibility === "hidden" || styles["pointer-events"] === "none") return;
    if (styles.opacity !== "" && Number(styles.opacity) === 0) return;

    const tag = tagOf(ni);
    if (tag === "HTML" || tag === "BODY") return;
    const attrs = attrsOf(ni);
    // Every mark Realm draws in the page — ring, cursor, frame, stylesheet — is Realm's own
    // furniture, never page content: a snapshot that lists one hands the agent a `[new]` element
    // that is its OWN last click, and it chases it. Presence, not a value: a filter written as
    // `[attr=""]` would start listing the cursor the moment the attribute took a value.
    if (attrs[HIGHLIGHT_ATTR] !== undefined) return;

    const backendNodeId = backendIds[ni] ?? -1;
    if (backendNodeId < 0) return;
    const axNode = axByBackendId.get(backendNodeId);
    const axRole = String(axNode?.role?.value ?? "").toLowerCase();
    const ariaRole = (attrs.role ?? "").toLowerCase();
    const password = filled.has(backendNodeId)
      || tag === "INPUT" && (attrs.type ?? "").toLowerCase() === "password"
      || axNode?.properties?.some((p) => p.name === "protected" && p.value?.value === true) === true;
    const secret = password || codes.has(backendNodeId) || (tag === "INPUT" || tag === "TEXTAREA") && isSecretField(attrs);
    const axName = String(axNode?.name?.value ?? "").trim();

    const landmarkRole = LANDMARK_ROLES.has(axRole) ? axRole : LANDMARK_ROLES.has(ariaRole) ? ariaRole : LANDMARK_TAGS[tag];
    if (landmarkRole) landmarks.push({ backendNodeId, nodeIndex: ni, docIndex, role: landmarkRole, name: clip(axName || attrs["aria-label"] || "", NAME_MAX) });

    const interactive =
      INTERACTIVE_TAGS.has(tag)
      || (tag === "A" && attrs.href !== undefined)
      || (tag === "INPUT" && (attrs.type ?? "").toLowerCase() !== "hidden")
      || attrs.contenteditable === "" || attrs.contenteditable === "true"
      || INTERACTIVE_ARIA_ROLES.has(ariaRole)
      || INTERACTIVE_AX_ROLES.has(axRole)
      || clickable.has(ni);
    const sweepCandidate = !interactive && styles.cursor === "pointer";
    if (!interactive && !sweepCandidate) return;

    const name = clip(axName || attrs["aria-label"] || attrs.placeholder || attrs.alt || attrs.title || textOf(ni) || attrs.name || "", NAME_MAX);
    // The password hard line: a password field's value NEVER enters a snapshot, from any source.
    const rawValue = secret ? null : inputValues.get(ni) ?? (axNode?.value?.value !== undefined && axNode.value.value !== null ? String(axNode.value.value) : null);
    const offscreen = rect.x + rect.w < scrollX || rect.y + rect.h < scrollY || rect.x > scrollX + viewport.w || rect.y > scrollY + viewport.h;

    candidates.push({
      backendNodeId, nodeIndex: ni, docIndex, tag, attrs, rect,
      paintOrder: layout.paintOrders?.[li] ?? 0, styles,
      role: axRole || ariaRole || tagRole(tag, attrs),
      name,
      value: rawValue === null ? null : clip(rawValue, VALUE_MAX),
      checked: tag === "INPUT" && ["checkbox", "radio"].includes((attrs.type ?? "").toLowerCase()) ? checkedSet.has(ni) : null,
      disabled: attrs.disabled !== undefined || axNode?.properties?.some((p) => p.name === "disabled" && p.value?.value === true) === true,
      focused: axNode?.properties?.some((p) => p.name === "focused" && p.value?.value === true) === true,
      password, interactive, sweepCandidate, offscreen,
      field: ["INPUT", "TEXTAREA", "SELECT"].includes(tag) || attrs.contenteditable === "" || attrs.contenteditable === "true"
        || FIELD_AX_ROLES.has(axRole) || FIELD_AX_ROLES.has(ariaRole),
      ...(name ? { icon: "", img: "" } : pictureOf(ni, attrs)),
    });
  });

  const bgIdx = SNAPSHOT_STYLES.indexOf("background-color");
  const opIdx = SNAPSHOT_STYLES.indexOf("opacity");
  const layoutInfo: LayoutInfo = {
    rects,
    paint: layout.nodeIndex.map((_, li) => layout.paintOrders?.[li] ?? 0),
    nodeIndexes: [...layout.nodeIndex],
    parentIndex: [...parentIndex],
    nodeType: [...nodeType],
    backendIds: [...backendIds],
    bg: layout.nodeIndex.map((_, li) => s(strings, layout.styles?.[li]?.[bgIdx])),
    boxOpacity: layout.nodeIndex.map((_, li) => s(strings, layout.styles?.[li]?.[opIdx])),
  };
  return { candidates, landmarks, layoutInfo, contextOf };
}

/** The role a page's own markup implies, for an element the AX tree has no node for — as behind a
 *  modal dialog, whose page Chrome makes inert. */
function tagRole(tag: string, attrs: Record<string, string>): string {
  if (tag === "INPUT") return INPUT_ROLES[(attrs.type ?? "").toLowerCase()] ?? "textbox";
  if (tag === "A" && attrs.href !== undefined) return "link";
  return TAG_ROLES[tag] ?? tag.toLowerCase();
}
const TAG_ROLES: Record<string, string> = { BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox", SUMMARY: "button" };
const INPUT_ROLES: Record<string, string> = {
  checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button", image: "button",
  file: "button", range: "slider", number: "spinbutton", search: "searchbox",
};

/** Words in an icon's class list that say nothing about which icon it is. */
const ICON_CLASS_NOISE = new Set([
  "icon", "icons", "svg", "fa", "fas", "far", "fab", "fal", "fat", "fad", "fa-solid", "fa-regular", "fa-light", "fa-brands", "fa-fw",
  "lucide", "bi", "mdi", "ti", "ri", "ph", "glyphicon", "octicon", "material-icons", "material-symbols-outlined", "material-symbols-rounded",
  "btn", "button", "small", "large", "sm", "md", "lg", "active", "selected",
]);
const ICON_CLASS_PREFIX = /^(fa|icon|icons|bi|lucide|mdi|ti|ri|ph|glyphicon|octicon|i)-/;

/** The icon's name in a class list (`fa-solid fa-trash` → trash, `lucide lucide-heart` → heart):
 *  a prefixed word first, then any plain word. Hashed names (`css-1x2y`, `sc-abc12`) are skipped. */
function iconFromClass(classList: string): string {
  const words = classList.toLowerCase().split(/\s+/).filter((w) => w && !ICON_CLASS_NOISE.has(w) && /^[a-z][a-z-]*$/.test(w) && !/^(css|sc|jsx|svelte)-/.test(w));
  const prefixed = words.find((w) => ICON_CLASS_PREFIX.test(w));
  return (prefixed ?? words[0] ?? "").replace(ICON_CLASS_PREFIX, "");
}

/** `/img/heart-outline.svg?v=2` → `heart-outline`. A data: or blob: URL has no name. */
function imageName(src: string): string {
  if (/^(data|blob):/i.test(src)) return "";
  const file = posix.basename(src.split(/[?#]/)[0] ?? "");
  return file.slice(0, file.length - posix.extname(file).length);
}

/**
 * Paint-order occlusion for one candidate: covered when some OTHER element box, painted later, whose
 * rect contains the candidate's center, is opaque enough to actually hide it, and is neither an
 * ancestor nor a descendant (a button's own later-painted label must not "cover" the button).
 */
function isCovered(c: Candidate, layoutInfo: LayoutInfo): boolean {
  const cx = c.rect.x + c.rect.w / 2;
  const cy = c.rect.y + c.rect.h / 2;
  const isAncestorOf = (a: number, b: number): boolean => {
    // Is node index `a` an ancestor of node index `b` (walking parentIndex up from b)?
    let cur = b;
    for (let hops = 0; hops < 500 && cur >= 0; hops++) {
      if (cur === a) return true;
      cur = layoutInfo.parentIndex[cur] ?? -1;
    }
    return false;
  };
  for (let li = 0; li < layoutInfo.nodeIndexes.length; li++) {
    if (layoutInfo.paint[li]! <= c.paintOrder) continue;
    const ni = layoutInfo.nodeIndexes[li]!;
    if (ni === c.nodeIndex || layoutInfo.nodeType[ni] !== 1) continue;
    const r = layoutInfo.rects[li]!;
    if (cx < r.x || cx > r.x + r.w || cy < r.y || cy > r.y + r.h) continue;
    // Opaque enough to hide? A translucent scrim (opacity ≥ .5 over an opaque color) counts — that is
    // exactly the modal-backdrop case where the element underneath must not be listed as actionable.
    const opacity = layoutInfo.boxOpacity[li]!;
    if (!isOpaqueColor(layoutInfo.bg[li]!) || (opacity !== "" && Number(opacity) < 0.5)) continue;
    if (isAncestorOf(ni, c.nodeIndex) || isAncestorOf(c.nodeIndex, ni)) continue;
    return true;
  }
  return false;
}

/**
 * Does this background actually hide what is under it? The threshold is 0.5, not ~1: a modal scrim at
 * `rgba(0,0,0,.5)` dims AND intercepts clicks — exactly the "covered element listed as actionable"
 * mutant — while a faint tint under that is treated as see-through. Pure hit-testing (any covering
 * box counts) was rejected: structural wrapper divs painted after their siblings would swallow whole
 * pages of real elements.
 */
export function isOpaqueColor(cssColor: string): boolean {
  if (!cssColor) return false;
  const m = cssColor.match(/rgba?\(([^)]+)\)/);
  if (!m) return cssColor !== "transparent"; // named colors are opaque
  const parts = m[1]!.split(",").map((p) => p.trim());
  if (parts.length < 4) return true; // rgb() — opaque
  return Number(parts[3]) >= 0.5;
}

/** One snapshot line. A named control prints its name; an unnamed one prints what it shows instead
 *  (`icon:`, `img:`); `context` is the `in:"…"` text, given where the line would otherwise read the
 *  same as another or say nothing. The rect is only on a `geometry` snapshot: an agent acts by ref,
 *  and coordinates are resolved at act time. */
function formatLine(c: Candidate, o: { isNew: boolean; context: string; geometry: boolean }): string {
  const flags = [
    c.password ? "password field — typing is blocked, use browser_fill_credential" : null,
    // Named explicitly because the AX tree reports a file input as a plain `button`, so nothing else
    // on the line says what it takes. The agent needs to see that `browser_upload` is the tool here:
    // clicking it opens a picker, and typing a path into it does nothing at all.
    isFileInput(c) ? `file input — use browser_upload${c.attrs.multiple !== undefined ? ", takes several files" : ""}` : null,
    c.disabled ? "disabled" : null,
    c.checked === true ? "checked" : c.checked === false ? "unchecked" : null,
    c.offscreen ? "offscreen" : null,
  ].filter(Boolean);
  const hints = [
    c.icon ? `icon:${c.icon}` : null,
    c.img ? `img:${c.img}` : null,
    o.context ? `in:"${o.context}"` : null,
  ].filter(Boolean);
  const name = c.name || hints.length === 0 ? ` "${c.name}"` : "";
  const value = c.value !== null && c.value !== "" ? ` value="${c.value}"` : "";
  const pos = o.geometry ? ` (${Math.round(c.rect.x)},${Math.round(c.rect.y)} ${Math.round(c.rect.w)}×${Math.round(c.rect.h)})` : "";
  return `[ref=${c.backendNodeId}] ${c.role}${name}${hints.length ? ` ${hints.join(" ")}` : ""}${value}${pos}${flags.length ? ` {${flags.join(", ")}}` : ""}${o.isNew ? " [new]" : ""}`;
}

async function hasClickListeners(send: CdpSend, backendNodeId: number): Promise<boolean> {
  try {
    const resolved = (await send("DOM.resolveNode", { backendNodeId })) as { object?: { objectId?: string } };
    const objectId = resolved.object?.objectId;
    if (!objectId) return false;
    const result = (await send("DOMDebugger.getEventListeners", { objectId, depth: 0 })) as { listeners?: { type: string }[] };
    void send("Runtime.releaseObject", { objectId }).catch(() => {});
    return (result.listeners ?? []).some((l) => CLICK_LISTENER_TYPES.has(l.type));
  } catch {
    return false;
  }
}

/* ------------------------------------ act ------------------------------------ */

const MODIFIER_BITS = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;
const BUTTON_BITS = { left: 1, right: 2, middle: 4 } as const;

/**
 * Execute one action. The two invariants the mutants target:
 *
 *   1. **Coordinates are resolved AT ACT TIME** — `DOM.getContentQuads` on the ref, after a
 *      scrollIntoView, every single act. Nothing here accepts or caches coordinates from a snapshot;
 *      a layout that shifted since the snapshot moves the click WITH the element or fails honestly
 *      ("no visible geometry"), never clicks where the element used to be.
 *   2. **Password fields refuse `type` in every mode.** The check runs here, against the LIVE node
 *      (`DOM.describeNode` + the AX protected bit at act time — not the snapshot, which can be stale),
 *      and no permission mode is consulted: `bypassPermissions` bypasses prompts, not this.
 */
export async function performAct(send: CdpSend, action: BrowserAction): Promise<BrowserActResult> {
  try {
    switch (action.kind) {
      case "click": {
        const point = await resolvePoint(send, action.ref);
        if (!point) return noGeometry(action.ref);
        const modifiers = (action.modifiers ?? []).reduce((acc, m) => acc | MODIFIER_BITS[m], 0);
        const button = action.button ?? "left";
        const clickCount = action.clickCount ?? 1;
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y, buttons: 0, modifiers });
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button, buttons: BUTTON_BITS[button], clickCount, modifiers });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button, buttons: 0, clickCount, modifiers });
        return { ok: true, detail: `clicked ref=${action.ref} at (${Math.round(point.x)},${Math.round(point.y)})${clickCount > 1 ? ` ×${clickCount}` : ""}` };
      }
      case "type": {
        if (await isPasswordField(send, action.ref)) return { ok: false, error: "target is a password field", refused: "password" };
        const focused = await focusRef(send, action.ref);
        if (!focused) return { ok: false, error: `could not focus ref=${action.ref} — it may be gone; take a fresh browser_snapshot` };
        if ((action.method ?? "keys") === "insertText") {
          await send("Input.insertText", { text: action.text });
        } else {
          await typeCharacters(send, action.text);
        }
        if (action.submit) await pressNamedKey(send, "Enter");
        return { ok: true, detail: `typed ${action.text.length} character(s) into ref=${action.ref}${action.submit ? " and pressed Enter" : ""}` };
      }
      case "key": {
        const resolved = resolveKeyChord(action.key, action.modifiers);
        if (!resolved.ok) return { ok: false, error: resolved.error };
        // A pane the user is not typing in does not have the page focus a keyboard would give it, and
        // without that Chrome drops what a key does beyond its events — moving the focus on Tab, the
        // editing command of ⌘A. Focus is emulated for the press alone, so the page goes back to
        // knowing it is not the one the user is typing in.
        await send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
        try {
          if (action.ref !== undefined) await focusRef(send, action.ref);
          for (const ev of chordKeyEvents(resolved.chord)) await send("Input.dispatchKeyEvent", ev);
        } finally {
          await send("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
        }
        return { ok: true, detail: `pressed ${resolved.chord.label}` };
      }
      case "scroll": {
        let point = action.ref !== undefined ? await resolvePoint(send, action.ref) : null;
        if (!point) {
          point = viewportCentre((await send("Page.getLayoutMetrics")) as LayoutMetrics);
        }
        await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: point.x, y: point.y, deltaX: action.deltaX ?? 0, deltaY: action.deltaY ?? 0 });
        return { ok: true, detail: `scrolled by (${action.deltaX ?? 0}, ${action.deltaY ?? 0})` };
      }
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * What the fill executor is handed instead of a password.
 *
 * `reveal` is inversion of control used as a security boundary: the store runs the OS presence check,
 * unseals, and calls `type` with the plaintext. There is no path by which the value becomes a return
 * value, a local `const` in this file, or a field on anything this module can serialize — the only
 * thing this file ever sees is the `type` closure it wrote itself.
 */
export type CredentialFill = {
  /** The origin the live page must EXACTLY equal: the one an enrolled credential is pinned to, or —
   *  for a generated fill — the one the approval card named and the store is about to pin a new row
   *  to. Either way it is Realm's own normalized string, never the agent's and never the page's. */
  origin: string;
  /** Which kind of sign-in this is, and the ONLY thing it decides: the nouns in the result strings.
   *  Every gate below is identical for the two, which is the property the feature rests on. */
  kind: "saved" | "generated";
  reveal(type: (value: string) => Promise<void>): Promise<{ ok: true } | { ok: false; refused: BrowserRefusal }>;
};

/**
 * `fill_credential` — the ONLY route by which a real secret reaches a page, and the only thing that
 * may type into a password field. It is not a relaxation of `performAct`'s password block: that block
 * is unconditional and stays unconditional, because it governs a `type` action carrying agent-authored
 * text. This op carries no text at all.
 *
 * It serves both halves of the tool: filling a credential the user enrolled, and filling one the store
 * mints during this call. The difference lives entirely behind `reveal`; every gate below runs
 * identically for the two, and that is deliberate rather than convenient. A generated password is
 * still a secret going into a page, so it is worth the same origin check, the same presence check and
 * the same approval — and a second executor for the new case is how one of the three quietly goes
 * missing from one of them.
 *
 * The order of the three gates is load-bearing:
 *
 *   1. **Origin, from CDP, before anything else.** `Page.getNavigationHistory`'s current entry is the
 *      browser's own record of what it loaded — the same class of trustworthy identity the bridge's
 *      `describe` op reports, and specifically NOT page text, a snapshot, a title, or anything a
 *      page can author. It must normalize to exactly the origin the fill names: no subdomain match, no
 *      registrable-domain fallback (see `normalizeOrigin`). A lookalike host gets `origin_mismatch`.
 *      So does a ref in an iframe from another origin: the frame the ref sits in must be on it too.
 *   2. **Presence, only after the origin matched.** Deliberately second. Prompting for Touch ID on a
 *      phishing page and then refusing would teach the user that the fingerprint prompt is noise to
 *      swat away; by the time a prompt appears, Realm has already established the page is the right
 *      one and the only question left is whether the human is there.
 *   3. **Type, into the ref, character by character** — the same key events `performAct`'s `type`
 *      dispatches, because a password field behind React ignores value writes. For a generated fill
 *      the store has written the row by then, so a failure here leaves a password the user can find
 *      in Settings rather than one only the page ever saw.
 *
 * FAIL CLOSED everywhere: an unreadable navigation history, a ref that will not focus, or a thrown
 * CDP call all refuse. No branch here falls through to typing.
 *
 * The success `detail` names the origin and nothing else. Not the username, not the field, and above
 * all not a character count — "filled 14 characters" is a fact about a password, and this string goes
 * into a tool result, which goes into the model's context.
 */
export async function performFillCredential(send: CdpSend, ref: number, fill: CredentialFill): Promise<BrowserActResult> {
  const generated = fill.kind === "generated";
  const noun = generated ? "new sign-in" : "saved sign-in";
  let pageOrigin: string | null;
  try {
    pageOrigin = await currentOrigin(send);
  } catch {
    pageOrigin = null;
  }
  if (pageOrigin === null) {
    return { ok: false, refused: "origin_mismatch", error: "could not establish the page's current origin from the browser, so nothing was filled" };
  }
  if (pageOrigin !== fill.origin) {
    // Both origins are named because both are Realm's own normalized strings — neither is page-authored
    // text, and the user (who sees this through the tool error) needs to know which page they are on.
    // For a generated fill this is the navigation that happened between the approval and the typing:
    // the card named an origin, the pane is somewhere else now, and nothing is minted or typed.
    return { ok: false, refused: "origin_mismatch", error: `this pane is on ${pageOrigin}, but that ${noun} is for ${fill.origin} — nothing was filled` };
  }
  const fieldOrigin = await frameOriginOf(send, [ref]);
  if (fieldOrigin !== fill.origin) {
    return { ok: false, refused: "origin_mismatch", error: `ref=${ref} is in a frame from ${fieldOrigin ?? "an origin Realm could not establish"}, but that ${noun} is for ${fill.origin} — nothing was filled` };
  }

  // Focus BEFORE presence: a ref that is already gone should fail as a stale ref, not burn a Touch ID
  // prompt on an act that cannot land — and, for a generated fill, not mint a password for a field
  // that was never going to receive it.
  if (!(await focusRef(send, ref))) {
    return { ok: false, error: `could not focus ref=${ref} — it may be gone; take a fresh browser_snapshot` };
  }

  try {
    const outcome = await fill.reveal(async (value) => { await typeCharacters(send, value); });
    if (!outcome.ok) {
      return { ok: false, refused: outcome.refused, error: REVEAL_REFUSALS[outcome.refused] ?? `the ${noun} was not available` };
    }
  } catch {
    // The catch is bare ON PURPOSE. A CDP failure mid-typing can carry the characters it was
    // dispatching in its message, and that message would otherwise reach a tool result. Nothing about
    // the caught error is inspected, formatted, or forwarded.
    return { ok: false, error: `the ${noun} could not be typed into that field` };
  }
  return {
    ok: true,
    detail: generated
      ? `generated a password for ${fill.origin}, saved it to Realm's sign-ins, and filled it`
      : `filled saved credential for ${fill.origin}`,
  };
}

/**
 * The PERSON's fill from a pane's password menu (`password-autofill.ts`): the username into its field
 * and the password into its own, both found by the menu's script in Realm's isolated world and handed
 * here as remote objects in that world — never refs from a snapshot, and never anything the page
 * named.
 *
 * The same typist and the same order as `performFillCredential`, for the same reasons, with one gate
 * widened and one added. The origin check accepts the rest of the SITE (`credentialSiteMatch`), not
 * only the exact origin: the person chose this password from a menu that named its site, which no
 * agent call does. And the username, which is not a secret, is typed with no unlock — a menu pick
 * that only fills a username asks nothing.
 */
export async function performAutofill(
  send: CdpSend,
  targets: { user: string | null; pass: string | null },
  fill: { origin: string; username: string; reveal: CredentialFill["reveal"] },
): Promise<BrowserActResult> {
  let pageOrigin: string | null;
  try { pageOrigin = await currentOrigin(send); } catch { pageOrigin = null; }
  if (pageOrigin === null || credentialSiteMatch(fill.origin, pageOrigin) === null) {
    return { ok: false, refused: "origin_mismatch", error: "the page is no longer on the site this password is for — nothing was filled" };
  }
  const fields = [targets.user, targets.pass].filter((t): t is string => t !== null);
  if (await frameOriginOf(send, await backendNodeIds(send, fields)) !== pageOrigin) {
    return { ok: false, refused: "origin_mismatch", error: "that field is in a frame from another origin than the page — nothing was filled" };
  }
  const select = async (objectId: string) => {
    await send("Runtime.callFunctionOn", { objectId, functionDeclaration: "function () { this.focus(); if (this.select) this.select(); }", silent: true });
  };
  try {
    if (targets.user && fill.username) {
      await select(targets.user);
      await typeCharacters(send, fill.username);
    }
    if (targets.pass) {
      const pass = targets.pass;
      await select(pass);
      const outcome = await fill.reveal(async (value) => {
        // Again after the unlock: macOS's sheet can take the keyboard from the page on its way past.
        await select(pass);
        await typeCharacters(send, value);
      });
      if (!outcome.ok) return { ok: false, refused: outcome.refused, error: REVEAL_REFUSALS[outcome.refused] ?? "the password was not available" };
    }
  } catch {
    // Bare, as in `performFillCredential`: a CDP error mid-typing can carry the characters.
    return { ok: false, error: "the password could not be typed into that field" };
  }
  return { ok: true, detail: `filled the password for ${fill.origin}` };
}

/**
 * The page script that says whether an input takes a one-time code, defining `codeGroupOf(el)`: the
 * inputs a code goes into — the field alone, or the row of single-character boxes it is one of — or
 * null. Run in Realm's isolated world for the person's menu (`password-autofill.ts`) and on the ref's
 * node for an agent's fill, so both agree on what a code field is. A field that names a promo, a gift
 * card, a postcode or a phone number's area is not one, whatever else it says.
 */
export const CODE_FIELD_JS = `
const codeGroupOf = (() => {
  const WORDS = /one.?time|otp|2fa|mfa|two.?factor|verif|passcode|security.?code|auth.?code|sms.?code|\\bcode\\b|\\bpin\\b|token/i;
  const NOT = /promo|coupon|discount|gift|voucher|zip|postal|post.?code|country|area.?code|referral|invite|captcha|search/i;
  const TEXTISH = ["text", "tel", "number", ""];
  const isInput = (el) => el instanceof HTMLInputElement && !el.disabled && !el.readOnly;
  const auto = (el) => (el.getAttribute("autocomplete") || "").toLowerCase();
  const words = (el) => [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.labels && el.labels[0] ? el.labels[0].textContent : ""].join(" ");
  const single = (el) => {
    if (!isInput(el)) return false;
    if (auto(el).includes("one-time-code")) return true;
    if (!TEXTISH.includes(el.type)) return false;
    const w = words(el);
    if (NOT.test(w)) return false;
    if (WORDS.test(w)) return true;
    const numeric = el.inputMode === "numeric" || el.type === "tel" || el.type === "number" || /\\[0-9\\]|\\\\d/.test(el.pattern || "");
    return numeric && el.maxLength >= 4 && el.maxLength <= 8;
  };
  const boxes = (el) => {
    if (!isInput(el) || el.maxLength !== 1 || !TEXTISH.includes(el.type)) return null;
    let node = el.parentElement;
    for (let depth = 0; node && depth < 3; depth++, node = node.parentElement) {
      const all = Array.from(node.querySelectorAll("input")).filter((x) => x.type !== "hidden");
      const ones = all.filter((x) => isInput(x) && x.maxLength === 1 && TEXTISH.includes(x.type));
      if (ones.length >= 4 && ones.length <= 8 && ones.length === all.length) return ones;
    }
    return null;
  };
  return (el) => boxes(el) || (single(el) ? [el] : null);
})();
`;

/** Every input of the page's top document that `CODE_FIELD_JS` puts in a code field. */
export const CODE_FIELDS = `(() => { ${CODE_FIELD_JS}; return [...document.querySelectorAll("input")].filter((el) => codeGroupOf(el)); })()`;

/**
 * The nodes of the page's code fields, whoever typed into them. A box past the first in a row of them
 * says nothing about itself that `isSecretField` would read, so a snapshot asks the page which inputs
 * `CODE_FIELD_JS` counts. Empty when the page will not say.
 */
async function codeFieldNodes(send: CdpSend): Promise<Set<number>> {
  const ids = new Set<number>();
  try {
    const found = (await send("Runtime.evaluate", { expression: CODE_FIELDS, silent: true })) as { result?: { objectId?: string } };
    const listId = found.result?.objectId;
    if (!listId) return ids;
    const props = (await send("Runtime.getProperties", { objectId: listId, ownProperties: true })) as { result?: { name: string; value?: { objectId?: string } }[] };
    await Promise.all((props.result ?? []).map(async ({ name, value }) => {
      if (!/^\d+$/.test(name) || !value?.objectId) return;
      const node = (await send("DOM.describeNode", { objectId: value.objectId }).catch(() => null)) as { node?: { backendNodeId?: number } } | null;
      if (typeof node?.node?.backendNodeId === "number") ids.add(node.node.backendNodeId);
    }));
    void send("Runtime.releaseObject", { objectId: listId }).catch(() => {});
  } catch {
    // A page that refuses the evaluate keeps the attribute rule alone.
  }
  return ids;
}

/** What stands in for a security code Realm typed, wherever it shows up in what an agent reads. */
export const CODE_HIDDEN = "(security code hidden by Realm)";

/**
 * `value` with every appearance of one of `codes` replaced by `CODE_HIDDEN`: in a string, and in the
 * strings of an array or object, all the way down. A code is matched with any whitespace between its
 * characters (a page that draws one digit per box reads as "4\n8\n2…") and never as part of a longer
 * run of letters and digits. So is each start of it at least half its length and three long: a code
 * goes in a key at a time, and a page that logs every input logs "4829" and "48291" on the way.
 */
export function hideCodes<T>(value: T, codes: readonly string[]): T {
  if (codes.length === 0) return value;
  const starts = codes.flatMap((code) => {
    const chars = [...code];
    const shortest = Math.min(chars.length, Math.max(3, Math.ceil(chars.length / 2)));
    return Array.from({ length: chars.length - shortest + 1 }, (_, i) => chars.slice(0, chars.length - i));
  });
  const alternatives = starts.map((chars) => chars.map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*"));
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}])`, "gu");
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(pattern, CODE_HIDDEN);
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/**
 * Type a one-time code into the inputs `CODE_FIELD_JS` found — the field, or one character into each
 * box — as remote objects, never anything the page named. The page must still be on `origin`, the one
 * the menu opened on or the card named; a page that moved since gets nothing.
 *
 * The same typist as every other fill, and the same bare catch: an error from typing can carry the
 * characters. The result names neither the code nor its length.
 */
export async function performCodeFill(send: CdpSend, targets: readonly string[], fill: { origin: string; code: string }): Promise<BrowserActResult> {
  let pageOrigin: string | null;
  try { pageOrigin = await currentOrigin(send); } catch { pageOrigin = null; }
  if (pageOrigin === null || pageOrigin !== fill.origin) {
    return { ok: false, refused: "origin_mismatch", error: "the page is no longer on the site the code was offered for, so nothing was filled" };
  }
  if (targets.length === 0 || (targets.length > 1 && targets.length !== fill.code.length)) {
    return { ok: false, error: "the code does not fit that field's boxes, so nothing was filled" };
  }
  if (await frameOriginOf(send, await backendNodeIds(send, targets)) !== fill.origin) {
    return { ok: false, refused: "origin_mismatch", error: "that field is in a frame from another origin than the page, so nothing was filled" };
  }
  const select = (objectId: string) =>
    send("Runtime.callFunctionOn", { objectId, functionDeclaration: "function () { this.focus(); if (this.select) this.select(); }", silent: true });
  try {
    if (targets.length === 1) {
      await select(targets[0]!);
      await typeCharacters(send, fill.code);
    } else {
      for (const [i, target] of targets.entries()) {
        await select(target);
        await typeCharacters(send, fill.code[i]!);
      }
    }
  } catch {
    return { ok: false, error: "the code could not be typed into that field" };
  }
  return { ok: true, detail: "filled the security code" };
}

/** Refusal wording for the reasons the STORE decides (this module never learns more than the code). */
const REVEAL_REFUSALS: Partial<Record<BrowserRefusal, string>> = {
  no_credential: "no saved sign-in is enrolled under that id — the user adds them in Realm's Settings, under Passwords",
  no_store: "macOS is not offering Realm an encryption key right now, so Realm will not generate a password it cannot store — nothing was filled",
  no_presence: "the Touch ID / login check was cancelled or failed, so nothing was filled",
};

/**
 * The page's origin according to the BROWSER, not the page. `Page.getNavigationHistory` reports what
 * the navigation stack actually committed; a page can change what it *renders*, and with the History
 * API it can change the path, but it cannot make this report an origin it is not served from.
 *
 * Returns null (→ refusal) for a history CDP will not give up, an out-of-range current index, and any
 * URL without a real http(s) origin (`about:blank`, `data:` — see `normalizeOrigin`).
 */
async function currentOrigin(send: CdpSend): Promise<string | null> {
  const history = (await send("Page.getNavigationHistory")) as { currentIndex?: number; entries?: { url?: string }[] } | null;
  const entries = history?.entries;
  const index = history?.currentIndex;
  if (!Array.isArray(entries) || typeof index !== "number") return null;
  const url = entries[index]?.url;
  return typeof url === "string" ? normalizeOrigin(url) : null;
}

type DomNode = { backendNodeId?: number; frameId?: string; children?: DomNode[]; shadowRoots?: DomNode[]; contentDocument?: DomNode };
type FrameTree = { frame?: { id?: string; securityOrigin?: string }; childFrames?: FrameTree[] };

/**
 * The origin of the one frame that holds all of `nodes`, according to the BROWSER; null when they are
 * in different frames, or one is not in the tree at all. `currentOrigin` names only the top frame, but
 * a same-site iframe from another origin runs in the page's process: its fields are in a snapshot, and
 * `DOM.focus` reaches them. So the frame comes from where the node sits in the pierced DOM tree, and
 * its origin from `Page.getFrameTree`.
 */
async function frameOriginOf(send: CdpSend, nodes: readonly number[]): Promise<string | null> {
  try {
    const [doc, tree] = (await Promise.all([send("DOM.getDocument", { depth: -1, pierce: true }), send("Page.getFrameTree")])) as [{ root?: DomNode }, { frameTree?: FrameTree }];
    const origins = new Map<string, string>();
    const addFrames = (t: FrameTree) => {
      if (t.frame?.id && t.frame.securityOrigin) origins.set(t.frame.id, t.frame.securityOrigin);
      t.childFrames?.forEach(addFrames);
    };
    const frameOf = new Map<number, string>();
    const walk = (node: DomNode, frameId: string) => {
      if (node.backendNodeId !== undefined) frameOf.set(node.backendNodeId, frameId);
      for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) walk(child, frameId);
      if (node.contentDocument) walk(node.contentDocument, node.frameId ?? "");
    };
    if (!doc.root || !tree.frameTree?.frame?.id) return null;
    addFrames(tree.frameTree);
    walk(doc.root, tree.frameTree.frame.id);
    const frames = new Set(nodes.map((n) => frameOf.get(n)));
    const [frameId] = frames;
    if (frames.size !== 1 || frameId === undefined) return null;
    return normalizeOrigin(origins.get(frameId) ?? "");
  } catch {
    return null;
  }
}

/** The backendNodeIds of remote objects, for `frameOriginOf`. One that will not describe becomes -1,
 *  which is in no frame, so the check fails on it rather than passing without it. */
async function backendNodeIds(send: CdpSend, objectIds: readonly string[]): Promise<number[]> {
  return Promise.all(objectIds.map(async (objectId) => {
    const described = (await send("DOM.describeNode", { objectId }).catch(() => null)) as { node?: { backendNodeId?: number } } | null;
    return described?.node?.backendNodeId ?? -1;
  }));
}

/** Per-character key events — what React-style inputs need, and what a password field needs most of
 *  all. Shared by `type` and by the credential fill so there is ONE typist: a fill that took a
 *  different path could drift into `Input.insertText`, which some login forms ignore entirely. */
async function typeCharacters(send: CdpSend, text: string): Promise<void> {
  for (const ch of text) {
    if (ch === "\n") { await pressNamedKey(send, "Enter"); continue; }
    await send("Input.dispatchKeyEvent", { type: "keyDown", text: ch, unmodifiedText: ch, key: ch });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: ch });
  }
}

const noGeometry = (ref: number): BrowserActResult =>
  ({ ok: false, error: `ref=${ref} has no visible geometry — it may be hidden, detached, or from a stale snapshot; take a fresh browser_snapshot` });

/** Scroll the node into view, then read its quads NOW. Center of the first quad. */
async function resolvePoint(send: CdpSend, backendNodeId: number): Promise<{ x: number; y: number } | null> {
  await send("DOM.scrollIntoViewIfNeeded", { backendNodeId }).catch(() => {});
  try {
    const { quads } = (await send("DOM.getContentQuads", { backendNodeId })) as { quads?: number[][] };
    const quad = quads?.[0];
    if (!quad || quad.length < 8) return null;
    const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!];
    const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!];
    const x = xs.reduce((a, b) => a + b, 0) / 4;
    const y = ys.reduce((a, b) => a + b, 0) / 4;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  } catch {
    return null;
  }
}

/** The act-time password check: the LIVE node's input type, plus the AX `protected` bit where the
 *  tree offers one — `-webkit-text-security`-style disguises fall to the latter when Chrome exposes
 *  them, and a describeNode failure counts as REFUSAL (fail closed: no proof it's safe, no typing). */
async function isPasswordField(send: CdpSend, backendNodeId: number): Promise<boolean> {
  try {
    const { node } = (await send("DOM.describeNode", { backendNodeId })) as { node?: { nodeName?: string; attributes?: string[] } };
    if (!node) return true;
    const attrs = node.attributes ?? [];
    for (let i = 0; i + 1 < attrs.length; i += 2) {
      if (attrs[i]!.toLowerCase() === "type" && attrs[i + 1]!.toLowerCase() === "password") return true;
    }
    const ax = (await send("Accessibility.getPartialAXTree", { backendNodeId, fetchRelatives: false }).catch(() => null)) as { nodes?: AxNode[] } | null;
    if (ax?.nodes?.some((n) => n.properties?.some((p) => p.name === "protected" && p.value?.value === true))) return true;
    return false;
  } catch {
    return true;
  }
}

async function focusRef(send: CdpSend, backendNodeId: number): Promise<boolean> {
  try { await send("DOM.focus", { backendNodeId }); return true; } catch { return false; }
}

async function pressNamedKey(send: CdpSend, name: "Enter"): Promise<void> {
  const k = NAMED_KEYS[name]!;
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk });
}

/* ------------------------------------ upload ------------------------------------ */

/**
 * Putting a file INTO a page, without ever opening the OS file panel.
 *
 * The panel is the thing this whole section exists to avoid: on macOS it is a modal NSOpenPanel, and
 * once one is up the pane is wedged — CDP cannot type into it, cannot cancel it, and cannot even see
 * it, so an agent that opens one has taken the user's pane away until the user comes back. Driving it
 * would need Accessibility/UI scripting, which is a machine-wide grant to automate a file picker.
 *
 * So there are three routes and the panel is none of them, in the order `performUpload` tries them:
 *
 *   1. **Set the input's files directly** (`DOM.setFileInputFiles`). Works whether the ref IS the
 *      `<input type="file">` or merely the visible label/button a hidden one hangs off — which is
 *      how nearly every styled uploader is built. No chooser, no click, no side effects.
 *   2. **Intercept the chooser, then click.** For a button that opens a picker from script, where
 *      there is no input to find until the page names one. `Page.setInterceptFileChooserDialog` is
 *      armed FIRST — the ordering is the whole safety property, because a click that lands before
 *      interception is armed produces the native panel — and `Page.fileChooserOpened` then hands
 *      back the very node the page meant to fill.
 *   3. **Synthesize a drop.** For a "drag and drop" zone with no input behind it at all: a real
 *      `DataTransfer` carrying real `File`s, and `dragenter`/`dragover`/`drop` dispatched on the
 *      element. Last, and size-capped (`UPLOAD_DROP_MAX_BYTES`), because it is the only route where
 *      the bytes have to travel through the page.
 */

/** Everything `performUpload` needs that is not a CDP call on a node: the chooser's event plumbing
 *  (owned by the host, which is where CDP events arrive) and the disk. Injected so this module stays
 *  a pure function of `CdpSend` and can be tested without either. */
export type UploadSeams = {
  /** A chooser the host is ALREADY holding for this pane — an earlier `browser_act` click opened one
   *  and it was intercepted rather than shown. Fulfilling it is better than clicking again: the
   *  second click would open a second chooser and leave the first still pending. */
  pending(): InterceptedChooser | null;
  /** Turn interception on. Must complete before any click that could open a chooser. */
  arm(): Promise<void>;
  /** Turn it back off, so the USER's own clicks still get a real panel. */
  disarm(): Promise<void>;
  /** The next `Page.fileChooserOpened`, or null if none arrives within `timeoutMs`. */
  awaitChooser(timeoutMs: number): Promise<InterceptedChooser | null>;
  /** Hand a chooser BACK unanswered — the page is still waiting on it, so it has to stay findable by
   *  `browser_dismiss_dialog` and by the next `browser_upload`. Called when the files were refused
   *  after the chooser had already opened, which is the only way to learn a page's `accept=`. */
  retain(chooser: InterceptedChooser): void;
  /** File bytes — only the drop route reads any. */
  readFile(path: string): Promise<Uint8Array>;
};

/** A file chooser the page opened and Realm caught instead of macOS. `backendNodeId` is the input
 *  element the page wants filled; `multiple` is that input's own `multiple` flag as Chromium reports
 *  the chooser's mode, which is the page's statement of how many files it will take. */
export type InterceptedChooser = { backendNodeId: number; multiple: boolean };

/** What the input looks like after (or before) an attach — read off the live node rather than echoed
 *  from the request, so "did the upload land" is answered by the page and not by Realm's optimism. */
export type FileInputState = { accept: string | null; multiple: boolean; names: string[] };

export async function performUpload(send: CdpSend, ref: number, files: BrowserUploadFile[], seams: UploadSeams): Promise<BrowserUploadResult> {
  try {
    // Route 2a, checked FIRST: a chooser this pane already has open. An earlier click (an ordinary
    // `browser_act`, or a `browser_upload` whose files were refused) left one intercepted, and the
    // page is waiting on exactly that node. Clicking again would strand it.
    const held = seams.pending();
    if (held) {
      const result = await fulfil(send, held.backendNodeId, files, "chooser", held.multiple);
      if (!result.ok) seams.retain(held);
      return result;
    }

    // Route 1: the input itself, or the hidden one this element stands for.
    const direct = await resolveFileInput(send, ref);
    if (direct !== null) return await fulfil(send, direct, files, "input", null);

    // Route 2b: arm, click, and take whatever node the page names. Armed before the click, always.
    await seams.arm();
    let opened: InterceptedChooser | null = null;
    try {
      const clicked = await performAct(send, { kind: "click", ref, button: "left", clickCount: 1, modifiers: [] });
      if (!clicked.ok) return { ok: false, error: clicked.error };
      opened = await seams.awaitChooser(UPLOAD_CHOOSER_TIMEOUT_MS);
    } finally {
      // Disarmed whether or not a chooser arrived. Leaving a pane armed is how the USER's own
      // "Choose files" button silently stops working — interception belongs to the page, not to the
      // caller who turned it on.
      if (opened === null) await seams.disarm();
    }
    if (opened) {
      const result = await fulfil(send, opened.backendNodeId, files, "chooser", opened.multiple);
      // A refusal here leaves the page mid-pick. Handing the chooser back is what keeps it
      // recoverable: without this the node is known to nobody, `browser_dismiss_dialog` finds
      // nothing, and the page waits for a file that can never arrive.
      if (!result.ok) seams.retain(opened);
      return result;
    }

    // Route 3: no input, no chooser — is it a dropzone? Asked of the element's own listeners rather
    // than of its class names, and only now, because a dropzone that is ALSO a picker button has
    // already been served better by the click above.
    if (await hasDropListeners(send, ref)) return await performDrop(send, ref, files, seams);

    return {
      ok: false,
      refused: (await hasClickListeners(send, ref)) ? "no_chooser" : "not_a_file_target",
      error:
        `ref=${ref} did not take files: it is not a file input, no file input is associated with it, clicking it opened no file chooser, and it accepts no drops. ` +
        "Take a fresh browser_snapshot and look for an element whose role is a file input or whose name mentions choosing/uploading a file.",
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Attach `files` to a known input node, then read the input back.
 *
 * The two page-stated constraints are checked HERE rather than at the tool surface, because this is
 * the first point at which the actual target node is known — for the chooser route the page does not
 * name it until after the click. A refusal leaves the input untouched; for a chooser it leaves the
 * chooser pending, which `browser_dismiss_dialog` can then clear.
 */
async function fulfil(send: CdpSend, backendNodeId: number, files: BrowserUploadFile[], method: BrowserUploadMethod, chooserMultiple: boolean | null): Promise<BrowserUploadResult> {
  const before = await readFileInputState(send, backendNodeId);
  const multiple = before?.multiple ?? chooserMultiple ?? false;
  const accept = before?.accept ?? null;

  if (files.length > 1 && !multiple) {
    return {
      ok: false, refused: "too_many",
      error: `that input takes one file (it has no "multiple" attribute) and ${files.length} were offered — nothing was attached. Upload them one call at a time, or find the input that takes several.`,
    };
  }
  const rejected = files.filter((f) => !acceptsUpload(accept, f.name, mimeForPath(f.name)));
  if (rejected.length > 0) {
    return {
      ok: false, refused: "accept_mismatch",
      error: `the page's own accept="${clip(accept ?? "", 120)}" excludes ${rejected.map((f) => `"${f.name}"`).join(", ")} — nothing was attached. Convert the file or pick an input that accepts this type.`,
    };
  }

  await send("DOM.setFileInputFiles", { backendNodeId, files: files.map((f) => f.path) });
  const after = await readFileInputState(send, backendNodeId);
  // The names come from `input.files` AFTER the set — the page's own record of what it holds. If the
  // node will not answer (it was replaced by a re-render between the set and the read), fall back to
  // what was asked for and leave `value` null, which is the result's way of saying "not read back"
  // rather than claiming a readback that did not happen.
  return {
    ok: true, method,
    names: after?.names ?? files.map((f) => f.name),
    value: after ? fileInputValue(after.names) : null,
    accept: after?.accept ?? accept,
    multiple: after?.multiple ?? multiple,
  };
}

/**
 * The file input this ref stands for, or null when there is none to find WITHOUT clicking.
 *
 * Three shapes, in the order a page is likely to use them: the ref is the input; the ref is (or sits
 * inside) a `<label>` bound to one; the ref CONTAINS exactly one. The "exactly one" is the whole
 * safety of the third case — a page whose button wraps two file inputs has not said which it means,
 * and guessing there would attach a gallery's photos to the avatar field. Ambiguity falls through to
 * the click route, where the page itself names the node.
 */
export async function resolveFileInput(send: CdpSend, ref: number): Promise<number | null> {
  const objectId = await resolveObject(send, ref);
  if (!objectId) return null;
  try {
    const result = (await send("Runtime.callFunctionOn", {
      objectId, functionDeclaration: FIND_FILE_INPUT_JS, returnByValue: false,
    })) as { result?: { objectId?: string; subtype?: string } };
    const found = result.result?.objectId;
    if (!found) return null;
    try {
      const described = (await send("DOM.describeNode", { objectId: found })) as { node?: { backendNodeId?: number } };
      return described.node?.backendNodeId ?? null;
    } finally {
      void send("Runtime.releaseObject", { objectId: found }).catch(() => {});
    }
  } catch {
    return null;
  } finally {
    void send("Runtime.releaseObject", { objectId }).catch(() => {});
  }
}

const FIND_FILE_INPUT_JS = `function () {
  const isFile = (n) => !!n && n.tagName === "INPUT" && (n.getAttribute("type") || "").toLowerCase() === "file";
  const el = this;
  if (isFile(el)) return el;
  const doc = el.ownerDocument;
  const forTarget = (n) => {
    const id = n.getAttribute && n.getAttribute("for");
    return id && doc ? doc.getElementById(id) : null;
  };
  const only = (n) => {
    const all = n.querySelectorAll ? n.querySelectorAll("input[type=file]") : [];
    return all.length === 1 ? all[0] : null;
  };
  const fromLabel = (n) => {
    const t = forTarget(n);
    if (isFile(t)) return t;
    const c = n.control;
    if (isFile(c)) return c;
    return only(n);
  };
  if (el.tagName === "LABEL") {
    const hit = fromLabel(el);
    if (hit) return hit;
  }
  const inside = only(el);
  if (inside) return inside;
  let cur = el.parentElement, hops = 0;
  while (cur && hops++ < 4) {
    if (cur.tagName === "LABEL") {
      const hit = fromLabel(cur);
      if (hit) return hit;
    }
    cur = cur.parentElement;
  }
  return null;
}`;

/** The live input's `accept`, `multiple` and attached file NAMES. Null when the node is gone or will
 *  not answer — the caller treats that as "I could not read it back", never as "it is empty". */
export async function readFileInputState(send: CdpSend, backendNodeId: number): Promise<FileInputState | null> {
  const objectId = await resolveObject(send, backendNodeId);
  if (!objectId) return null;
  try {
    const result = (await send("Runtime.callFunctionOn", {
      objectId, functionDeclaration: READ_FILE_INPUT_JS, returnByValue: true,
    })) as { result?: { value?: { accept?: unknown; multiple?: unknown; names?: unknown } } };
    const v = result.result?.value;
    if (!v || typeof v !== "object") return null;
    const names = Array.isArray(v.names) ? v.names.filter((n): n is string => typeof n === "string") : [];
    return {
      accept: typeof v.accept === "string" && v.accept !== "" ? v.accept : null,
      multiple: v.multiple === true,
      // Page-authored (the site chose nothing here — the FILENAME is the user's, but it reaches the
      // agent through the page's `File` object), so bounded like every other page string in a
      // snapshot line rather than trusted to be short.
      names: names.slice(0, UPLOAD_MAX_FILES).map((n) => clip(n, NAME_MAX)),
    };
  } catch {
    return null;
  } finally {
    void send("Runtime.releaseObject", { objectId }).catch(() => {});
  }
}

const READ_FILE_INPUT_JS = `function () {
  if (!this || this.tagName !== "INPUT") return null;
  const files = this.files ? Array.prototype.slice.call(this.files) : [];
  return { accept: this.getAttribute("accept") || "", multiple: this.multiple === true, names: files.map((f) => f.name) };
}`;

/** How an attached file input reads in a snapshot line and in an upload result — the same string in
 *  both places, so "did it land" has one answer however the agent looks. */
export function fileInputValue(names: readonly string[]): string {
  return names.length === 0 ? "" : names.join(", ");
}

/**
 * Does this element (or a close ancestor) actually handle drops?
 *
 * Asked of `DOMDebugger.getEventListeners`, the same instrument the snapshot's div-soup sweep uses,
 * rather than of class names or the words "drag and drop" in the page's text — those are what the
 * page says about itself, and a drop dispatched at something that does not listen fails silently,
 * which is the one failure mode an upload may not have. The ancestor walk is short and bounded: a
 * dropzone commonly listens on the wrapper and paints the inner box.
 */
async function hasDropListeners(send: CdpSend, ref: number): Promise<boolean> {
  const objectId = await resolveObject(send, ref);
  if (!objectId) return false;
  try {
    const result = (await send("DOMDebugger.getEventListeners", { objectId, depth: 0, pierce: false })) as { listeners?: { type: string }[] };
    if ((result.listeners ?? []).some((l) => DROP_LISTENER_TYPES.has(l.type))) return true;
  } catch {
    return false;
  } finally {
    void send("Runtime.releaseObject", { objectId }).catch(() => {});
  }
  // `depth: -1` on the ancestors is not available, so walk them explicitly — bounded, and each hop
  // is one getEventListeners on one node.
  const ancestors = await ancestorObjects(send, ref, 3);
  for (const id of ancestors) {
    try {
      const result = (await send("DOMDebugger.getEventListeners", { objectId: id, depth: 0 })) as { listeners?: { type: string }[] };
      if ((result.listeners ?? []).some((l) => DROP_LISTENER_TYPES.has(l.type))) return true;
    } catch { /* an ancestor that will not answer is not a dropzone */ }
    finally { void send("Runtime.releaseObject", { objectId: id }).catch(() => {}); }
  }
  return false;
}

const DROP_LISTENER_TYPES = new Set(["drop", "dragover", "dragenter"]);

/** Up to `limit` ancestor element objects, nearest first. */
async function ancestorObjects(send: CdpSend, ref: number, limit: number): Promise<string[]> {
  const objectId = await resolveObject(send, ref);
  if (!objectId) return [];
  try {
    const out: string[] = [];
    let current = objectId;
    for (let i = 0; i < limit; i++) {
      const result = (await send("Runtime.callFunctionOn", {
        objectId: current, functionDeclaration: "function () { return this.parentElement; }", returnByValue: false,
      })) as { result?: { objectId?: string } };
      const parent = result.result?.objectId;
      if (!parent) break;
      out.push(parent);
      current = parent;
    }
    return out;
  } catch {
    return [];
  } finally {
    void send("Runtime.releaseObject", { objectId }).catch(() => {});
  }
}

/**
 * The dropzone route: build a real `DataTransfer` of real `File`s inside the page and dispatch the
 * three events a dropzone listens for.
 *
 * The bytes go base64 through one CDP argument, which is why `UPLOAD_DROP_MAX_BYTES` is small and
 * why this route is last. It is also the only route where Realm reads the file itself — the other
 * two hand Chromium a path and let the browser process open it.
 */
async function performDrop(send: CdpSend, ref: number, files: BrowserUploadFile[], seams: UploadSeams): Promise<BrowserUploadResult> {
  const oversized = files.filter((f) => f.bytes > UPLOAD_DROP_MAX_BYTES);
  if (oversized.length > 0) {
    return {
      ok: false, refused: "too_large",
      error:
        `${oversized.map((f) => `"${f.name}"`).join(", ")} exceeds ${Math.round(UPLOAD_DROP_MAX_BYTES / 1024 / 1024)} MB, and this element is a drop target rather than a file input — a synthesized drop has to carry the bytes through the page, so that is the cap for this route. ` +
        "Find the page's own file input (or the button that opens its picker) and upload to that instead; those have no such limit.",
    };
  }
  const objectId = await resolveObject(send, ref);
  if (!objectId) return { ok: false, error: `ref=${ref} could not be resolved — take a fresh browser_snapshot` };
  try {
    const payload = {
      files: await Promise.all(files.map(async (f) => ({
        name: f.name,
        mime: mimeForPath(f.name),
        b64: bytesToBase64(await seams.readFile(f.path)),
      }))),
    };
    const result = (await send("Runtime.callFunctionOn", {
      objectId, functionDeclaration: DROP_JS, arguments: [{ value: payload }], returnByValue: true,
    })) as { result?: { value?: unknown }; exceptionDetails?: unknown };
    if (result.exceptionDetails) return { ok: false, error: "the page rejected the synthesized drop" };
    const dropped = Number(result.result?.value ?? 0);
    if (dropped !== files.length) return { ok: false, error: "the synthesized drop did not carry every file — the page may have replaced the element mid-drop" };
    // A dropzone has no input to read back, so the confirmation is what the DROP carried — `value`
    // is null rather than a restatement of it, and `method: "drop"` is what tells the agent the
    // difference. Whether the page KEPT them is a question only the page can answer: take a snapshot.
    return { ok: true, method: "drop", names: files.map((f) => f.name), value: null, accept: null, multiple: files.length > 1 };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    void send("Runtime.releaseObject", { objectId }).catch(() => {});
  }
}

const DROP_JS = `function (payload) {
  const dt = new DataTransfer();
  for (const f of payload.files) {
    const bin = atob(f.b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    dt.items.add(new File([arr], f.name, { type: f.mime }));
  }
  const r = this.getBoundingClientRect();
  const init = {
    bubbles: true, cancelable: true, composed: true,
    clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
    dataTransfer: dt,
  };
  this.dispatchEvent(new DragEvent("dragenter", init));
  this.dispatchEvent(new DragEvent("dragover", init));
  this.dispatchEvent(new DragEvent("drop", init));
  return dt.files.length;
}`;

/** Base64 without `Buffer`: this module has no node imports and does not start now. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000; // String.fromCharCode's argument list has a limit; chunk under it.
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** A backendNodeId as a Runtime object, or null. Every caller releases what it gets. */
export async function resolveObject(send: CdpSend, backendNodeId: number): Promise<string | null> {
  try {
    const resolved = (await send("DOM.resolveNode", { backendNodeId })) as { object?: { objectId?: string } };
    return resolved.object?.objectId ?? null;
  } catch {
    return null;
  }
}

/**
 * Cancel an intercepted file chooser: tell the page the user picked nothing.
 *
 * An empty `setFileInputFiles` is what "cancelled" looks like from inside the page — the chooser
 * closes, `change` does not fire with new files, and the site's own handler takes its no-op path.
 * There is nothing on screen to close, which is the point: interception meant the native panel was
 * never shown, so this is tidying Realm's own pending state rather than reaching into macOS.
 */
export async function cancelFileChooser(send: CdpSend, backendNodeId: number): Promise<void> {
  await send("DOM.setFileInputFiles", { backendNodeId, files: [] }).catch(() => {});
}

/** Arm/disarm the interception. Separate exports rather than a flag, because the two are used at
 *  different times by different callers and the ORDER (arm strictly before the click) is the
 *  property that keeps a native panel off the screen. */
export async function setFileChooserInterception(send: CdpSend, enabled: boolean): Promise<void> {
  await send("Page.setInterceptFileChooserDialog", { enabled });
}

/* ------------------------------------ read ------------------------------------ */

/** Article-first page text, all of it: the reader's priority order, falling back to body. The agent
 *  tool pages it (`browser_read`'s `offset`), and a message's tab context caps its own. */
export async function readPageText(send: CdpSend): Promise<string> {
  const expression = `(() => {
    const pick = document.querySelector("article") ?? document.querySelector("main") ?? document.querySelector("[role=main]") ?? document.body;
    return pick ? pick.innerText : "";
  })()`;
  const result = (await send("Runtime.evaluate", { expression, returnByValue: true })) as { result?: { value?: unknown } };
  return typeof result.result?.value === "string" ? result.result.value : "";
}

/** How many of a page's fields a read lists, and how much of each value. A form is a few dozen at
 *  most; a page with hundreds of inputs is a grid, and its text already says what is in it. */
const PAGE_FIELDS_MAX = 60;
const PAGE_FIELD_VALUE_MAX = 300;

/**
 * Every filled-in field of the page's top frame (open shadow roots too), labelled as a person reads
 * it, in the page's own world. A field `isSecretField` would name, or a code field by
 * `CODE_FIELD_JS`, is reported as `hidden` and its
 * value is never read into the answer: the rule runs inside the page, so a password leaves it as a
 * word saying it was there and nothing more. Kept in step with `isSecretField` by being built from
 * the same two constants.
 */
const PAGE_FIELDS_FN = `(filled) => {
  ${CODE_FIELD_JS}
  const words = ${SECRET_FIELD_WORDS.toString()};
  const plain = ${JSON.stringify(PLAIN_INPUT_TYPES)};
  const out = [];
  const labelOf = (el) => {
    const byFor = el.id ? [...el.getRootNode().querySelectorAll("label")].find((l) => l.htmlFor === el.id) : null;
    const text = (byFor ?? el.closest("label"))?.textContent || el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("name") || el.id || "";
    return String(text).replace(/\\s+/g, " ").trim().slice(0, 80);
  };
  const visit = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (out.length >= ${PAGE_FIELDS_MAX}) return;
      if (el.shadowRoot) visit(el.shadowRoot);
      const tag = el.tagName;
      if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") continue;
      const type = tag === "INPUT" ? (el.getAttribute("type") || "text").toLowerCase() : tag.toLowerCase();
      if (plain.includes(type)) continue;
      const said = [type, el.getAttribute("name"), el.id, el.getAttribute("autocomplete")].filter(Boolean).join(" ");
      if (filled.includes(el) || type === "password" || words.test(said) || codeGroupOf(el)) { out.push({ label: labelOf(el), value: null, hidden: true }); continue; }
      const value = tag === "SELECT" ? (el.selectedOptions?.[0]?.text ?? "") : String(el.value ?? "");
      if (value.trim() === "") continue;
      out.push({ label: labelOf(el), value: value.slice(0, ${PAGE_FIELD_VALUE_MAX}), hidden: false });
    }
  };
  visit(document);
  return out;
}`;
export const PAGE_FIELDS = `(${PAGE_FIELDS_FN})([])`;

/** Whether `PAGE_FIELDS`' answer is one, rather than whatever a page that replaced its globals said.
 *  A field claiming a value AND hidden is not one: the page script never says both. */
function isPageFields(v: unknown): v is PageField[] {
  return Array.isArray(v) && v.every((f) => !!f && typeof f.label === "string" && typeof f.hidden === "boolean"
    && (f.hidden ? f.value === null : typeof f.value === "string"));
}

/** The page's filled-in fields, secret ones hidden (`PAGE_FIELDS`), and with them every one of
 *  `filled` (refs Realm typed a password into) whatever it now says about itself. Empty for a page
 *  that answered anything else. */
export async function readPageFields(send: CdpSend, filled: readonly number[] = []): Promise<PageField[]> {
  const objectIds = (await Promise.all(filled.map((ref) => resolveObject(send, ref)))).filter((id): id is string => id !== null);
  const result = (objectIds.length === 0
    ? await send("Runtime.evaluate", { expression: PAGE_FIELDS, returnByValue: true })
    : await send("Runtime.callFunctionOn", {
      objectId: objectIds[0], returnByValue: true,
      functionDeclaration: `function (...filled) { return (${PAGE_FIELDS_FN})(filled); }`,
      arguments: objectIds.map((objectId) => ({ objectId })),
    })) as { result?: { value?: unknown } };
  for (const objectId of objectIds) void send("Runtime.releaseObject", { objectId }).catch(() => {});
  return isPageFields(result.result?.value) ? result.result.value : [];
}

/* --------------------------- the marks an act leaves in the page --------------------------- */

/**
 * The attribute that marks everything Realm draws INSIDE an agent-driven page as Realm's furniture,
 * never page content. Everything that touches a mark keys off this one name: the injector sets it,
 * `buildSnapshot` filters it out of the element list, and the sweeps below remove by it.
 *
 * It carries a VALUE (Plan 25 W2), and the value is load-bearing. The ring and the cursor have
 * different lifetimes — the ring is one act's 900ms flash, the cursor and the frame last the whole
 * drive — so a sweep that removed "every mark" would delete the cursor every time a ring was drawn,
 * and `buildSnapshot`'s pre-capture sweep would blink it mid-`browser_batch`. The snapshot FILTER
 * stays presence-based (`attrs[HIGHLIGHT_ATTR] !== undefined`), which covers every value for free;
 * only the removals narrow.
 */
export const HIGHLIGHT_ATTR = AGENT_MARK_ATTR;

/** The attribute's values. `css` is the injected stylesheet, tagged so the snapshot filter excludes
 *  it for free and so neither sweep takes it — it is shared by every mark and outlives all of them. */
export const MARK_RING = "ring";
export const MARK_CURSOR = "cursor";
export const MARK_FRAME = AGENT_MARK_FRAME;
const MARK_CSS = "css";

/** How long the ring stays before fading itself out. Long enough for the eye to land where the click
 *  did, short enough that it is gone before the page's own reaction finishes drawing. */
const HIGHLIGHT_TTL_MS = 900;

const removeJs = (...values: string[]): string =>
  `(() => { try { for (const n of document.querySelectorAll(${JSON.stringify(values.map((v) => `[${HIGHLIGHT_ATTR}="${v}"]`).join(","))})) n.remove(); } catch (e) {} })()`;

/** Rings only — this is what `buildSnapshot` sweeps before every capture, and what one act's ring
 *  clears before drawing the next. Widening it to the whole attribute is the named mutant: it would
 *  delete the cursor the very act that placed it. */
export const REMOVE_RINGS_JS = removeJs(MARK_RING);

/** The drive's own marks: every cursor and the controlled-screen frame. Used by `armElementPick`,
 *  because two accent overlays chasing one pointer is the failure the picker would otherwise have.
 *  The page's record of who is driving goes too, or the next act's frame would still name them. */
export const REMOVE_AGENT_MARKS_JS = `${removeJs(MARK_CURSOR, MARK_FRAME)};(() => { try {
  var AG = window.__realmAgents; if (!AG) return;
  for (var k in AG) clearTimeout(AG[k].timer);
  window.__realmAgents = {};
} catch (e) {} })()`;

/** The element ref the RING should trace for this action, or null when there is nothing to outline.
 *  The ring says "this element": it is quad-shaped, it outlives the act, and it is the only honest
 *  mark for `type` and `key`, which dispatch no mouse event at all. */
export function highlightTargetRef(action: BrowserAction): number | null {
  switch (action.kind) {
    case "click": case "type": return action.ref;
    case "key": return action.ref ?? null;
    case "scroll": return null;
  }
}

/** How the mark answers the act at the moment it lands. `count` repeats the contraction once per
 *  click; `sign` is the DELTA'S sign and nothing else — magnitude is not depicted, because the page
 *  is not told how far it scrolled either. */
export type CursorPress =
  | { kind: "click"; count: number }
  | { kind: "scroll"; axis: "x" | "y"; sign: -1 | 0 | 1 };

/** Where the cursor goes. `ref: null` means "the viewport centre `performAct` computes", which is
 *  the only fallback there is — see `viewportCentre`. */
export type CursorTarget = { ref: number | null; press: CursorPress };

/**
 * The point the CURSOR marks for this action, or null when a pointer there would be a lie.
 *
 * `type` and `key` dispatch no mouse event whatsoever, so a pointer at that field is the one outright
 * false thing this feature could draw — they get the ring and nothing else. `scroll` is the inverse:
 * it has no ring today and a wheel event really is dispatched at a point, so it is the one act whose
 * ONLY honest mark is the cursor.
 *
 * A `download` reaches this through the ordinary click it performs (`browser-agent-host.ts`), which
 * is why there is no case for it here. `fillCredential` deliberately reaches nothing at all.
 */
export function cursorTargetFor(action: BrowserAction): CursorTarget | null {
  switch (action.kind) {
    case "click":
      return { ref: action.ref, press: { kind: "click", count: action.clickCount ?? 1 } };
    case "type": case "key":
      return null;
    case "scroll": {
      const dx = action.deltaX ?? 0;
      const dy = action.deltaY ?? 0;
      // The dominant axis, so a sideways scroll is not drawn as a vertical one. Ties go to y, which
      // is what a wheel means when nothing distinguishes the two.
      const axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      const sign = Math.sign(axis === "x" ? dx : dy) as -1 | 0 | 1;
      return { ref: action.ref ?? null, press: { kind: "scroll", axis, sign } };
    }
  }
}

/** The centre of the visual viewport, in the exact form `performAct`'s scroll fallback uses. Shared
 *  rather than repeated: a mark at a point the wheel event did not go to is the whole failure. */
export function viewportCentre(metrics: LayoutMetrics): { x: number; y: number } {
  return {
    x: (metrics.cssVisualViewport?.clientWidth ?? 800) / 2,
    y: (metrics.cssVisualViewport?.clientHeight ?? 600) / 2,
  };
}

/** The accent used when the renderer has not told main the theme's — Realm's default blue. Shared by
 *  the ring, the cursor, the frame and the picker, so all four are one colour or none of them are. */
export const DEFAULT_AGENT_ACCENT = "rgb(76, 141, 255)";

/** The picker's own name for it, kept because that is what its parameter has always been called. */
export const DEFAULT_PICK_ACCENT = DEFAULT_AGENT_ACCENT;

/**
 * The injected stylesheet: every transition, animation and reduced-motion rule the marks use.
 *
 * A stylesheet rather than inline `style.transition` strings, and a CSS media query rather than a
 * `matchMedia` read in JS, for one reason each. The sheet is where a keyframe can live at all, and
 * the pulse needs one. And a media query is re-evaluated by the page the moment the preference
 * changes, where a boolean sampled at injection time would keep a user who turned motion off
 * mid-drive in full motion — and could be inverted by a single edit with nothing to catch it.
 *
 * Geometry and colour stay INLINE on each node, where they beat any rule the page itself might
 * carry; only motion is declared here, which no page has a reason to target.
 */
function markStylesheet(): string {
  const { pressScale } = AGENT_CURSOR;
  const { pressMs, fastMs, swapMs, enterMs, easeOutStrong, framePulseMs } = AGENT_MOTION;
  const cursor = `[${HIGHLIGHT_ATTR}="${MARK_CURSOR}"]`;
  const glyph = `[${HIGHLIGHT_ATTR}="${MARK_CURSOR}"] svg`;
  const glow = `[${HIGHLIGHT_ATTR}="${MARK_FRAME}"] > u`;
  return [
    // The mark SWAPS position. Only `translate` and `opacity` are named — there is no path, no
    // intermediate point drawn, no trail and no afterimage, because the page received one
    // instantaneous arrival and a drawn traversal would depict a journey that never happened.
    `${cursor}{transition:translate ${swapMs}ms ${easeOutStrong},opacity ${enterMs}ms ${easeOutStrong}}`,
    // The press scales the GLYPH about the HOTSPOT (`transform-origin` is set inline, per form): a
    // pointer that contracts toward its own middle walks its tip off the pixel the input went to,
    // which is the one thing the mark exists to be right about. The name pill beside it stays put.
    `${cursor}[data-press] > svg{animation:rl-agent-press ${pressMs}ms ${easeOutStrong} both}`,
    `@keyframes rl-agent-press{50%{scale:${pressScale}}}`,
    // A white pointer has to survive a white page. `overflow:visible` so the accent outline, which
    // is drawn outside the fill, is never clipped by the glyph's own box.
    `${glyph}{overflow:visible;display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.32))}`,
    `${cursor} i{transition:opacity ${fastMs}ms linear}`,
    `${glow}{animation:rl-agent-pulse ${framePulseMs}ms ease-in-out infinite}`,
    `@keyframes rl-agent-pulse{0%,100%{opacity:1}50%{opacity:.3}}`,
    // Under the preference the mark JUMPS to the point — which is literally the event stream, so it
    // is the MORE honest rendering — and the press becomes an opacity flash rather than a
    // contraction nobody would see without motion. The frame's ring stays painted and only its glow
    // stops moving: the rule `styles.css` already writes down for the in-flight ping, that what
    // carries the state has to survive when the motion carrying it is taken away.
    `@media (prefers-reduced-motion:reduce){`,
    `${cursor}{transition:opacity ${enterMs}ms ${easeOutStrong}}`,
    `${cursor}[data-press] > svg{animation-name:rl-agent-press-flat}`,
    `@keyframes rl-agent-press-flat{50%{opacity:.35}}`,
    `${glow}{animation:none}`,
    `}`,
  ].join("");
}

/**
 * The two ticks beside the mark on a scroll, on the side matching the delta's SIGN — one entry per
 * form, because the mark is a directional glyph now and each one occupies its box differently.
 *
 * Anchored to the HOTSPOT's row or column and pushed clear of the glyph's own box, so a downward
 * tick beside an arrow sits below the arrow rather than on top of its tail. Precomputed per form
 * here rather than worked out inside the page, so the arithmetic is something a test can read.
 *
 * A sign of 0 — a wheel event with no delta at all — draws none, because there is no side to put
 * them on and the magnitude is not depicted either way.
 */
export function tickStylesFor(press: CursorPress, accent: string): Record<string, string> | null {
  if (press.kind !== "scroll" || press.sign === 0) return null;
  const line = `1px solid ${accent}`;
  const common = "position:absolute;pointer-events:none;";
  const gap = 5;
  const out: Record<string, string> = {};
  for (const [name, form] of Object.entries(AGENT_CURSOR_FORMS)) {
    const [w, h] = form.box;
    const [hx, hy] = form.hot;
    if (press.axis === "y") {
      const top = press.sign < 0 ? -gap - 3 : h + gap;
      out[name] = `${common}left:${hx - 3}px;top:${top}px;width:6px;height:3px;border-top:${line};border-bottom:${line}`;
    } else {
      const left = press.sign < 0 ? -gap - 3 : w + gap;
      out[name] = `${common}top:${hy - 3}px;left:${left}px;width:3px;height:6px;border-left:${line};border-right:${line}`;
    }
  }
  return out;
}

/**
 * One form's node, ready for the page to build: the element styles that place it by its hotspot, and
 * the SVG the glyph is drawn from.
 *
 * `paint-order: stroke fill` is what makes the outline sit OUTSIDE the white rather than eating half
 * of it, and it is what tells a reader at a glance whose pointer this is: theirs is white with a
 * black edge, this one is white with an edge in their own accent.
 */
function formNode(name: CursorFormName): {
  css: string;
  svg: { box: readonly [number, number]; paths: readonly { d: string; evenOdd?: true }[]; stroke: number; origin: string };
  pill: readonly [number, number];
} {
  // Widened deliberately: the table is `as const` so each entry keeps its own literal shape, and
  // only the barred circle declares a `stroke`. Read through the interface and the optional is back.
  const form: CursorForm = AGENT_CURSOR_FORMS[name];
  const [w, h] = form.box;
  const [hx, hy] = form.hot;
  return {
    // `left:0;top:0` with a negative margin, so `translate` stays the act's own point and the swap
    // transition interpolates that point directly rather than some offset derived from it.
    css: `position:fixed;left:0;top:0;width:${w}px;height:${h}px;margin:${-hy}px 0 0 ${-hx}px;`
      + "pointer-events:none;z-index:2147483647;opacity:0;",
    svg: { box: form.box, paths: form.paths, stroke: (form.stroke ?? AGENT_CURSOR.stroke) * 2, origin: `${hx}px ${hy}px` },
    pill: pillOffset(form),
  };
}

/**
 * Draw everything one permitted act leaves in the page — the ring, the cursor and the
 * controlled-screen frame — in ONE `Runtime.evaluate` over ONE geometry read.
 *
 * Injected into the page over CDP rather than drawn by the renderer, because a `WebContentsView`
 * composites above all DOM unconditionally: nothing Realm paints beside one can reach it. DOM
 * injection rides the debugger, so a CSP that blocks page scripts does not block this.
 *
 * The constraints, each load-bearing:
 *   - geometry comes from `DOM.getContentQuads` on the ref NOW, after the same `scrollIntoViewIfNeeded`
 *     the act itself is about to perform — so the ring's rect and the cursor's point are resolved
 *     under the act's own precondition and cannot diverge from where the input lands. Nothing here
 *     accepts a rect from a snapshot;
 *   - a page that navigated between permission and execution has no quads for the ref, so the ring is
 *     silently skipped and the act fails honestly on its own;
 *   - every node carries `HIGHLIGHT_ATTR` and `pointer-events:none` over a transparent background —
 *     invisible to snapshots (filtered by the attribute), inert to the click about to land, and
 *     see-through to the occlusion check (a transparent background never "covers" anything);
 *   - the caller does NOT await the settle. The mark is placed before the dispatch and the press
 *     flash is what marks the moment, so there is no added latency per act;
 *   - EVERY failure path is swallowed. A failed mark must never fail — or even delay-fail — the act
 *     it decorates.
 */
export async function markAct(send: CdpSend, action: BrowserAction, accent = DEFAULT_AGENT_ACCENT, who: CursorIdentity = cursorIdentity(null, { slot: 0, nth: 1 }, accent)): Promise<void> {
  try {
    const ringRef = highlightTargetRef(action);
    const cursor = cursorTargetFor(action);
    // At most one quads read: the ring and the cursor address the same ref whenever both exist.
    const geomRef = ringRef ?? cursor?.ref ?? null;
    let quad: number[] | null = null;
    if (geomRef !== null) {
      await send("DOM.scrollIntoViewIfNeeded", { backendNodeId: geomRef }).catch(() => {});
      const { quads } = (await send("DOM.getContentQuads", { backendNodeId: geomRef })) as { quads?: number[][] };
      const first = quads?.[0];
      quad = first && first.length >= 8 ? first : null;
      if (!quad) return; // no live geometry — likely navigated away; draw nothing
    }
    let ring = "";
    let point: { x: number; y: number } | null = null;
    if (quad) {
      const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!];
      const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!];
      const left = Math.min(...xs), top = Math.min(...ys);
      const w = Math.max(...xs) - left, h = Math.max(...ys) - top;
      if (!Number.isFinite(left + top + w + h)) return;
      if (ringRef !== null) {
        ring = `position:fixed;left:${left - 3}px;top:${top - 3}px;width:${w + 6}px;height:${h + 6}px;`
          + `border:2px solid ${who.colour};border-radius:6px;box-shadow:0 0 0 3px color-mix(in srgb, ${who.colour} 28%, transparent);`
          + "background:transparent;pointer-events:none;z-index:2147483647;transition:opacity 220ms ease;";
      }
      if (cursor) point = { x: xs.reduce((a, b) => a + b, 0) / 4, y: ys.reduce((a, b) => a + b, 0) / 4 };
    }
    if (cursor && cursor.ref === null) {
      point = viewportCentre((await send("Page.getLayoutMetrics")) as LayoutMetrics);
    }
    await send("Runtime.evaluate", { expression: markScript({ accent, who, ring, point, press: cursor?.press ?? null }) });
  } catch { /* the marks are decoration; the act must proceed untouched */ }
}

/** The shadow a label on the page casts: the frame's line and each cursor's name pill. */
const LABEL_LIFT = "0 2px 10px rgba(0,0,0,0.25)";

/** The page-side half, written as a string because it runs in the PAGE, whose globals are not ours.
 *  Every value it needs is `JSON.stringify`d in, so nothing here has to quote anything by hand.
 *
 *  Each session draws its own cursor, found by `data-actor`, and the page keeps one record per
 *  session in `window.__realmAgents`: who it is and its own idle timer. A session's cursor idles out
 *  on its own clock; the frame goes with the last of them, and until then its line is rewritten from
 *  whoever is left. */
function markScript(o: { accent: string; who: CursorIdentity; ring: string; point: { x: number; y: number } | null; press: CursorPress | null }): string {
  const forms = Object.fromEntries(
    (Object.keys(AGENT_CURSOR_FORMS) as CursorFormName[]).map((name) => [name, formNode(name)]),
  );
  const ticks = tickStylesFor(o.press ?? { kind: "click", count: 1 }, o.who.colour);
  // The ring and the glow read their numbers from `AGENT_FRAME` rather than spelling them, because
  // Realm's own panes draw the same mark from the same table (`styles.css`, `DriveFrame.tsx`) and a
  // literal here is how the two faces of one signal drift apart. The frame is the page's, not one
  // session's, so it stays in the user's accent whoever is driving.
  const frameShadow = `inset 0 0 0 ${AGENT_FRAME.ringPx}px ${o.accent}`;
  const glowShadow = `inset 0 0 ${AGENT_FRAME.glowBlurPx}px ${AGENT_FRAME.glowSpreadPx}px ${o.accent}`;
  const frameCss = `position:fixed;inset:0;pointer-events:none;z-index:2147483646;opacity:1;box-shadow:${frameShadow};`;
  const glowCss = `position:absolute;inset:0;pointer-events:none;box-shadow:${glowShadow};`;
  const labelCss = "position:absolute;left:50%;bottom:12px;translate:-50% 0;padding:4px 10px;border-radius:8px;"
    + `background:${o.accent};color:#fff;font:500 12px/1.4 ui-sans-serif,system-ui,sans-serif;white-space:nowrap;`
    + `box-shadow:${LABEL_LIFT};pointer-events:none;`;
  const P = AGENT_CURSOR_PILL;
  const pillCss = `position:absolute;display:flex;align-items:center;gap:${P.gap}px;padding:${P.padY}px ${P.padX}px;`
    + `border-radius:${P.radius}px;background:${o.who.colour};color:#fff;font:${P.font};white-space:nowrap;`
    + `max-width:${P.maxWidth}px;box-shadow:${LABEL_LIFT};pointer-events:none;`;
  const j = JSON.stringify;
  return `(() => { try {
    var A = ${j(HIGHLIGHT_ATTR)}, D = document, R = D.body || D.documentElement;
    if (!R) return;
    var KEY = ${j(o.who.key)};
    var sel = function (v) { return D.querySelector("[" + A + "=\\"" + v + "\\"]"); };
    var make = function (v, css, tag) { var n = D.createElement(tag || "div"); n.setAttribute(A, v); n.style.cssText = css; return n; };
    var cursorOf = function (k) {
      var all = D.querySelectorAll("[" + A + "=\\"${MARK_CURSOR}\\"]");
      for (var i = 0; i < all.length; i++) if (all[i].getAttribute("data-actor") === k) return all[i];
      return null;
    };
    /* A node on its way out is renamed first, so an act landing inside the fade draws a new one
       rather than reusing a node about to be removed. */
    var fadeOut = function (n) {
      if (!n) return;
      n.setAttribute(A, n.getAttribute(A) + "-gone");
      n.style.transition = "opacity ${AGENT_MOTION.fastMs}ms linear"; n.style.opacity = "0";
      setTimeout(function () { try { n.remove(); } catch (e) {} }, ${AGENT_MOTION.fastMs});
    };
    if (!sel(${j(MARK_CSS)})) { var st = make(${j(MARK_CSS)}, "", "style"); st.textContent = ${j(markStylesheet())}; (D.head || R).appendChild(st); }
    ${REMOVE_RINGS_JS};
    var ringCss = ${j(o.ring)};
    if (ringCss) {
      var ring = make(${j(MARK_RING)}, ringCss);
      R.appendChild(ring);
      setTimeout(function () { try { ring.style.opacity = "0"; setTimeout(function () { try { ring.remove(); } catch (e) {} }, 260); } catch (e) {} }, ${HIGHLIGHT_TTL_MS});
    }
    var pt = ${j(o.point)};
    if (pt) {
      var FORMS = ${j(forms)}, TICKS = ${j(ticks)}, MAP = ${j(CURSOR_FORM_FOR_CSS)};
      var LABEL = ${j(o.who.label)}, BRAND = ${j(o.who.mark)};
      /* WHICH pointer to draw, asked of the page rather than guessed from the element.
         The page's computed \`cursor\` at this point is its own statement about what a real pointer
         here would look like — a hand over something it means to be clicked, an I-beam over a field,
         a barred circle over a control it has disabled. Drawing that is reporting; drawing an arrow
         over all of them and calling it a cursor would be decoration.
         The mark itself is \`pointer-events:none\`, so elementFromPoint never finds Realm's own
         furniture and the answer is always about the page. */
      var form = "default";
      try {
        var under = D.elementFromPoint(pt.x, pt.y);
        if (under) {
          /* \`url(a.png) 4 12, pointer\` is a legal computed value; the keyword is the last fallback
             in the list, which is also the one Chromium lands on for any image it cannot fetch. */
          var css = (getComputedStyle(under).cursor || "auto").split(",").pop().trim().split(/\\s+/).pop();
          if (css === "auto") {
            /* \`auto\` means the browser decides, and only the page knows what it decided. Resolved
               the way Chromium renders it: an I-beam over something a caret can go in, an arrow
               everywhere else. */
            var tag = under.tagName;
            css = (tag === "TEXTAREA" || under.isContentEditable
              || (tag === "INPUT" && !/^(button|submit|reset|checkbox|radio|range|color|file|image)$/i.test(under.type || "text")))
              ? "text" : "default";
          }
          form = MAP[css] || "default";
        }
      } catch (e) { /* a cross-origin or detached point: the arrow is the honest fallback */ }

      var mark = cursorOf(KEY);
      /* Rebuilt whenever the FORM changes — the box, the hotspot and the transform origin all move
         with it, so morphing one glyph into another would leave the tip off the point. Position and
         the swap transition survive the rebuild because they are re-applied below either way. */
      var fresh = !mark || mark.getAttribute("data-form") !== form;
      if (mark && fresh) { var was = mark.style.translate; mark.remove(); mark = null; }
      if (!mark) {
        var spec = FORMS[form];
        mark = make(${j(MARK_CURSOR)}, spec.css);
        mark.setAttribute("data-form", form);
        mark.setAttribute("data-actor", KEY);
        var NS = "http://www.w3.org/2000/svg";
        var svg = D.createElementNS(NS, "svg");
        svg.setAttribute(A, ${j(MARK_CURSOR)} + "-glyph");
        svg.setAttribute("viewBox", "0 0 " + spec.svg.box[0] + " " + spec.svg.box[1]);
        svg.setAttribute("width", String(spec.svg.box[0]));
        svg.setAttribute("height", String(spec.svg.box[1]));
        svg.setAttribute("fill", "#fff");
        svg.setAttribute("stroke-width", String(spec.svg.stroke));
        svg.setAttribute("stroke-linejoin", "round");
        svg.style.transformOrigin = spec.svg.origin;
        /* The outline is drawn UNDER the fill, so it sits outside the white instead of eating half
           of it — the difference between a pointer with an accent edge and a pointer that has gone
           thin. Built node by node rather than through innerHTML, which is a Trusted Types sink and
           throws outright on the pages that enforce it. */
        svg.setAttribute("paint-order", "stroke fill");
        for (var pi = 0; pi < spec.svg.paths.length; pi++) {
          var pth = D.createElementNS(NS, "path");
          pth.setAttribute("d", spec.svg.paths[pi].d);
          if (spec.svg.paths[pi].evenOdd) pth.setAttribute("fill-rule", "evenodd");
          svg.appendChild(pth);
        }
        mark.appendChild(svg);
        if (LABEL) {
          var pill = make(${j(MARK_CURSOR)} + "-label", ${j(pillCss)} + "left:" + spec.pill[0] + "px;top:" + spec.pill[1] + "px;");
          if (BRAND) {
            var logo = D.createElementNS(NS, "svg");
            logo.setAttribute(A, ${j(MARK_CURSOR)} + "-mark");
            logo.setAttribute("viewBox", BRAND.viewBox);
            logo.setAttribute("width", "${P.markSize}");
            logo.setAttribute("height", "${P.markSize}");
            logo.setAttribute("fill", "currentColor");
            logo.style.flex = "none";
            for (var bi = 0; bi < BRAND.paths.length; bi++) {
              var bp = D.createElementNS(NS, "path");
              bp.setAttribute("d", BRAND.paths[bi].d);
              if (BRAND.paths[bi].evenOdd) bp.setAttribute("fill-rule", "evenodd");
              logo.appendChild(bp);
            }
            pill.appendChild(logo);
          }
          var name = make(${j(MARK_CURSOR)} + "-name", "overflow:hidden;text-overflow:ellipsis;", "span");
          name.textContent = LABEL;
          pill.appendChild(name);
          mark.appendChild(pill);
        }
        R.appendChild(mark);
      }
      var tick = mark.querySelector("i");
      if (tick) tick.remove();
      if (TICKS) mark.appendChild(make(${j(MARK_CURSOR)} + "-tick", TICKS[form], "i"));
      /* A fresh mark is positioned with the transition OFF and one forced reflow, then faded in at
         the point. Transitioning from the (0,0) it was created at would fabricate a sweep in from the
         corner of the page — motion depicting a journey nothing made. A form swap carries the last
         position across for the same reason: the pointer changed shape, it did not go anywhere. */
      var here = pt.x + "px " + pt.y + "px";
      if (fresh) {
        mark.style.transition = "none";
        mark.style.translate = was || here;
        void mark.offsetWidth;
        mark.style.transition = "";
      }
      mark.style.translate = here;
      mark.style.opacity = "1";
      /* Removed and re-added around a reflow so a second click in the same burst replays the press
         rather than sitting on a finished animation. */
      var glyph = mark.querySelector("svg");
      mark.removeAttribute("data-press");
      void mark.offsetWidth;
      glyph.style.animationIterationCount = String(${o.press?.kind === "click" ? Math.max(1, o.press.count) : 1});
      mark.setAttribute("data-press", ${j(o.press?.kind ?? "click")});
    }
    /* The cursor's colours are set on every act, with or without a point: type and key acts have
       none but keep the cursor alive, and a cursor that outlives a theme switch takes the new accent
       on its next act. Only the colours, so its position carries on. */
    var live = cursorOf(KEY);
    if (live) {
      var liveGlyph = live.querySelector("svg");
      if (liveGlyph) liveGlyph.setAttribute("stroke", ${j(o.who.colour)});
      var livePill = live.querySelector("[" + A + "=\\"${MARK_CURSOR}-label\\"]");
      if (livePill) livePill.style.background = ${j(o.who.colour)};
    }
    var frame = sel(${j(MARK_FRAME)});
    if (!frame) {
      frame = make(${j(MARK_FRAME)}, ${j(frameCss)});
      frame.appendChild(make(${j(MARK_FRAME)} + "-glow", ${j(glowCss)}, "u"));
      frame.appendChild(make(${j(MARK_FRAME)} + "-label", ${j(labelCss)}));
      R.appendChild(frame);
    }
    /* Recoloured on every act for the same reason as the cursor, and the same way: single
       properties, because the frame's other inline styles (its geometry, from the act that made it)
       are not this act's to rewrite. */
    frame.style.boxShadow = ${j(frameShadow)};
    var glow = frame.querySelector("u"), frameLabel = frame.querySelector("[" + A + "=\\"${MARK_FRAME}-label\\"]");
    if (glow) glow.style.boxShadow = ${j(glowShadow)};
    if (frameLabel) frameLabel.style.background = ${j(o.accent)};
    /* Who is driving, one record per session, each with its own dwell watchdog. Owned by the PAGE
       and reset on every act of that session: a dead bridge, a crashed host or a lost driving:false
       must not be able to leave a pointer stuck on someone's page. */
    var AG = window.__realmAgents || (window.__realmAgents = {});
    var relabel = function () {
      var f = sel(${j(MARK_FRAME)}), line = f && f.querySelector("[" + A + "=\\"${MARK_FRAME}-label\\"]");
      if (!line) return;
      var names = [];
      for (var k in AG) names.push(AG[k].agent);
      line.textContent = (${FRAME_LABEL_JS})(names);
    };
    if (AG[KEY]) clearTimeout(AG[KEY].timer);
    AG[KEY] = { agent: ${j(o.who.agent)}, timer: setTimeout(function () {
      try {
        delete AG[KEY];
        fadeOut(cursorOf(KEY));
        if (Object.keys(AG).length === 0) fadeOut(sel(${j(MARK_FRAME)}));
        else relabel();
      } catch (e) {}
    }, ${AGENT_CURSOR.idleMs}) };
    relabel();
  } catch (e) {} })()`;
}

/* ------------------------------------ describe ------------------------------------ */

/**
 * An element's identity as Realm names it everywhere a human reads one: the permission cards, the
 * action ticker, and a picked element's chip. AX role and name come first because they are what the
 * page MEANS rather than how it is built (`<div role=button>` is a button here); the tag and the
 * label-ish attributes are the fallback for nodes the AX tree ignores.
 */
export type ElementIdentity = { role: string; name: string; tag: string; inputType: string | null };

export async function describeElement(send: CdpSend, backendNodeId: number): Promise<ElementIdentity> {
  const { node } = (await send("DOM.describeNode", { backendNodeId })) as { node?: { nodeName?: string; attributes?: string[] } };
  const attrs: Record<string, string> = {};
  const flat = node?.attributes ?? [];
  for (let i = 0; i + 1 < flat.length; i += 2) attrs[flat[i]!.toLowerCase()] = flat[i + 1]!;
  let role = "";
  let name = "";
  const ax = (await send("Accessibility.getPartialAXTree", { backendNodeId, fetchRelatives: false }).catch(() => null)) as { nodes?: AxNode[] } | null;
  const axNode = ax?.nodes?.[0];
  if (axNode) { role = String(axNode.role?.value ?? ""); name = String(axNode.name?.value ?? ""); }
  return {
    role: role || (node?.nodeName ?? "").toLowerCase(),
    name: name || attrs["aria-label"] || attrs.placeholder || attrs.title || "",
    tag: (node?.nodeName ?? "").toLowerCase(),
    inputType: attrs.type ?? null,
  };
}

/* ------------------------------------ element picking ------------------------------------ */

/**
 * The USER's element picker: Realm's own overlay, injected into the page.
 *
 * It was `Overlay.setInspectMode` once — the DevTools inspector, a flat blue box with a node-info
 * tooltip, which looks exactly like what it is. This app is not DevTools, and a person pointing at an
 * element to talk to an agent about is doing a Realm thing; and nothing Realm draws in the window can
 * be laid over the page (the view composites above it), so the page draws it.
 *
 * It follows the pointer over `elementFromPoint` and outlines what is under it: a soft accent fill
 * inside a fine accent line, standing a few pixels off the element and rounded concentric with the
 * element's own corners — a pill outlines as a pill, a square card as a softly rounded one — with a
 * small dark label above it naming the element and its size. The outline glides between elements
 * rather than jumping, and keeps to the element while the page scrolls under it. Every press is taken
 * in the CAPTURE phase and cancelled, so picking a link does not navigate and pressing a menu button
 * opens nothing — the failure the whole feature would otherwise have on any real page.
 *
 * Drawn in a shadow root on a host element of its own name, so the page's stylesheet cannot reach it
 * (`div { … !important }` restyles a div, not a `realm-picker`), and hidden from the accessibility tree,
 * so an agent's snapshot taken mid-pick reads the page and not the label.
 *
 * The element is handed back by stamping a one-shot attribute on it and calling a CDP binding; main
 * turns that attribute into a `backendNodeId` (`resolvePickedNode`) and clears it. That is the whole
 * bridge: everything downstream — `describePick`, `describeElement` — still speaks in backendNodeIds.
 *
 * Nothing of it outlives the pick: the click, Escape, a cancel from the pane, and the page going away
 * (`pagehide`) all take it down. A pick lets the outline answer — a beat of deeper fill and a fade —
 * on a timer of its own, marked as leaving so a disarm arriving meanwhile lets it finish; anything
 * else removes it at once, and every arm and disarm sweeps up a host that something left behind.
 *
 * Written as a string rather than a real module because it runs in the PAGE, whose globals are not
 * ours and whose bundler is not ours either. No backticks inside: this is embedded in a template
 * literal, and one would end it — and a regex escape has to be written `\\s`, or the template cooks it
 * to a bare letter.
 */
export const PICK_BINDING = "__realmPickDone";
export const PICK_ATTR = "data-realm-picked";
/** The overlay's host element — its own name, which page rules aimed at a `div` do not match. */
export const PICKER_HOST = "realm-picker";

/** How far the outline stands off the element, and the least it rounds a corner by, in CSS px. */
const PICK_OUTLINE_GAP = 3;
const PICK_OUTLINE_MIN_RADIUS = 8;
/** How long the outline takes to answer a pick before it goes. */
const PICK_CONFIRM_MS = 260;

const PICKER_SCRIPT = `(() => {
  if (window.__realmPicker) window.__realmPicker.stop();
  for (const n of document.querySelectorAll(HOST_NAME)) n.remove();
  const ACCENT = ACCENT_RGB;
  const DESIGN = DESIGN_THEME;
  const GAP = GAP_PX, MIN_R = MIN_RADIUS_PX;
  /* Design mode is drawn in the theme's accent: a hover outline 6 px wide and 4 px tall off the
     element, a 4 px corner, and a tag that carries the size on the accent's fill. */
  const GX = DESIGN ? 6 : GAP, GY = DESIGN ? 4 : GAP;
  const host = document.createElement(HOST_NAME);
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none";
  const root = host.attachShadow({ mode: "open" });
  const ease = "cubic-bezier(.23,1,.32,1)";
  const glide = (p) => p + " 110ms " + ease;
  const style = document.createElement("style");
  style.textContent = [
    ".box{position:absolute;left:0;top:0;box-sizing:border-box;border:1.5px solid " + ACCENT + ";"
      + "background:color-mix(in srgb," + ACCENT + " 12%,transparent);opacity:0;"
      + "transition:" + ["transform", "width", "height", "border-radius"].map(glide).join(",") + ",opacity 120ms ease,background-color 120ms ease}",
    ".label{position:absolute;left:0;top:0;display:flex;gap:6px;height:20px;padding:0 7px;border-radius:6px;"
      + "background:rgba(24,25,27,.94);color:#f5f5f6;font:600 11px/20px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;"
      + "white-space:nowrap;box-shadow:0 0 0 .5px rgba(255,255,255,.1),0 2px 8px rgba(0,0,0,.22);opacity:0;"
      + "transition:" + glide("transform") + ",opacity 120ms ease}",
    ".size{font-weight:450;color:rgba(245,245,246,.62);font-variant-numeric:tabular-nums}",
    "[data-on]{opacity:1}",
    "[data-instant]{transition:none}",
    DESIGN ? ".box{border-color:" + ACCENT + ";background:color-mix(in srgb," + ACCENT + " 6%,transparent)}"
      + ".label{align-items:center;height:22px;padding:0 8px;border-radius:6px;background:" + DESIGN.fill + ";color:" + DESIGN.ink + ";box-shadow:none;font:500 12px/16px Inter,ui-sans-serif,system-ui,sans-serif}"
      + ".size{font:400 11px/14px 'JetBrains Mono',ui-monospace,'SF Mono',monospace;color:" + DESIGN.ink + ";opacity:.8}" : "",
    ".box[data-picked]{background:color-mix(in srgb," + ACCENT + " 26%,transparent);opacity:0;transition:background-color 80ms ease,opacity 160ms ease 80ms}",
    "@media (prefers-reduced-motion:reduce){.box,.label{transition:none!important}}",
  ].join("");
  const box = document.createElement("div");
  box.className = "box";
  const label = document.createElement("div");
  label.className = "label";
  const nameEl = document.createElement("span");
  const sizeEl = document.createElement("span");
  sizeEl.className = "size";
  label.append(nameEl, sizeEl);
  root.append(style, box, label);
  document.documentElement.appendChild(host);
  /* The line holds 3:1 against what is under it (mark-contrast.ts); the wash stays the accent's. */
  const MARK = MARK_LINE((n) => n === host);
  const WASH = DESIGN ? 0.06 : 0.12;

  let current = null;
  let shown = false;
  let placed = null;
  const tint = () => { if (placed) box.style.borderColor = MARK.line(MARK.stroke(placed[0], placed[1], placed[2], placed[3], 1.5), WASH); };
  let queued = 0;
  const tintSoon = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; tint(); }); };
  /* The tag, then its id or its first class: enough to tell two neighbours apart, short enough to
     read at a glance. The selector the agent is handed is worked out properly, after the pick. */
  const name = (el) => {
    const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/)[0] : "";
    const full = el.tagName.toLowerCase() + (el.id ? "#" + el.id : cls ? "." + cls : "");
    return full.length > 32 ? full.slice(0, 31) + "\\u2026" : full;
  };
  const length = (v, basis) => {
    const n = parseFloat(v);
    return !isFinite(n) ? 0 : /%$/.test(v) ? (n * basis) / 100 : n;
  };
  const CORNERS = ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"];
  const place = (el, instant, lazy) => {
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    /* Off the element by GAP, and inside the viewport: an outline round the whole page would
       otherwise be drawn where nobody can see it. */
    const left = Math.max(1, r.left - GX), top = Math.max(1, r.top - GY);
    const right = Math.min(vw - 1, r.right + GX), bottom = Math.min(vh - 1, r.bottom + GY);
    const w = Math.max(0, right - left), h = Math.max(0, bottom - top);
    /* Concentric: the element's own corner plus the gap, and never squarer than MIN_R — or rounder
       than half the outline's short side, past which a corner stops being one. */
    const cs = getComputedStyle(el);
    const short = Math.min(r.width, r.height);
    const radii = DESIGN ? CORNERS.map(() => "4px") : CORNERS.map((p) => Math.min(Math.min(w, h) / 2, Math.max(MIN_R, length(cs.getPropertyValue(p).split(" ")[0], short) + GAP)) + "px");
    if (instant) { box.setAttribute("data-instant", ""); label.setAttribute("data-instant", ""); }
    box.style.transform = "translate(" + left + "px," + top + "px)";
    box.style.width = w + "px";
    box.style.height = h + "px";
    box.style.borderRadius = radii.join(" ");
    placed = [left, top, w, h];
    if (lazy) tintSoon(); else tint();
    nameEl.textContent = name(el);
    sizeEl.textContent = Math.round(r.width) + " \\u00d7 " + Math.round(r.height);
    /* Above the outline; below it when there is no room above; inside its top edge when there is
       room for neither. A label that runs off the viewport is a label nobody can read. */
    const lw = label.offsetWidth, LH = DESIGN ? 22 : 20, LGAP = 4;
    let ly = top - LH - LGAP;
    if (ly < 2) ly = bottom + LGAP + LH <= vh - 2 ? bottom + LGAP : top + LGAP;
    const lx = Math.max(2, Math.min(left, vw - lw - 2));
    label.style.transform = "translate(" + lx + "px," + ly + "px)";
    box.setAttribute("data-on", "");
    label.setAttribute("data-on", "");
    if (instant) { void box.offsetWidth; box.removeAttribute("data-instant"); label.removeAttribute("data-instant"); }
  };
  /* The first element after the outline was hidden is placed where it is, not slid to from wherever
     the last one was. */
  const show = (el) => { current = el; place(el, !shown); shown = true; seen.soon(); };
  const hide = () => { current = null; shown = false; box.removeAttribute("data-on"); label.removeAttribute("data-on"); };
  const onMove = (e) => {
    if (passes(e)) { hide(); return; }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el) hide();
    else if (el !== current) show(el);
  };
  const onLeave = (e) => { if (!e.relatedTarget) hide(); };
  const follow = () => { if (current) place(current, true); };
  const scrolled = () => { if (current) place(current, true, true); };
  const seen = MARK.watch(follow);
  /* Design mode leaves the page usable: a press inside its own Ask box, or one made holding Option,
     reaches the page (or the box) untouched and picks nothing. */
  const passes = (e) => DESIGN && (e.altKey || e.composedPath().some((n) => n.localName === DESIGN_HOST_NAME || n.localName === COMPARE_HOST_NAME));
  const swallow = (e) => { if (passes(e)) return; e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
  const onClick = (e) => {
    if (passes(e)) return;
    swallow(e);
    const el = current || document.elementFromPoint(e.clientX, e.clientY);
    if (!el) return;
    /* WHERE the click landed, and whether it landed on a STREAMED SURFACE.
       Ordinarily the picked element is the whole answer and this is redundant. It stops being
       redundant over a mirrored device: the entire screen is drawn into one <canvas>, so the element
       says only "the simulator" and the point is the whole content of the pick.
       The surface is looked up through elementsFromPoint rather than taken from the picked element,
       because a page may lay its own transparent divs over the canvas — serve-sim does — and the
       topmost node at the point is then a div while the geometry that matters is still the canvas's.
       Its box travels too: it is what a device point is scaled by, and only the page can measure it. */
    const stack = typeof document.elementsFromPoint === "function" ? document.elementsFromPoint(e.clientX, e.clientY) : [];
    const surfaceEl = stack.find((n) => n.tagName === "CANVAS" || n.tagName === "IMG") || null;
    const frame = (surfaceEl || el).getBoundingClientRect();
    const nx = frame.width > 0 ? (e.clientX - frame.left) / frame.width : 0;
    const ny = frame.height > 0 ? (e.clientY - frame.top) / frame.height : 0;
    const surface = surfaceEl ? { x: frame.left, y: frame.top, w: frame.width, h: frame.height } : null;
    if (el !== current) show(el);
    stop(true);
    el.setAttribute(PICK_ATTR_NAME, "1");
    /* Shift adds the element to design mode's selection instead of replacing it. */
    window[BINDING_NAME](JSON.stringify(DESIGN && e.shiftKey ? { x: nx, y: ny, surface, adds: true } : { x: nx, y: ny, surface }));
  };
  // While a frame is compared over the page, Escape is Compare's to take away first.
  const onKey = (e) => { if (e.key === "Escape" && !passes(e) && !document.querySelector(COMPARE_HOST_NAME)) { swallow(e); stop(false); window[BINDING_NAME](""); } };
  const onPageHide = () => stop(false);
  const PRESSES = ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick", "auxclick", "contextmenu"];
  function stop(picked) {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("mouseout", onLeave, true);
    window.removeEventListener("click", onClick, true);
    for (const t of PRESSES) window.removeEventListener(t, swallow, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", scrolled, true);
    window.removeEventListener("resize", follow);
    window.removeEventListener("pagehide", onPageHide);
    seen.stop();
    window.__realmPicker = null;
    if (!picked) { host.remove(); return; }
    host.setAttribute("data-leaving", "");
    label.removeAttribute("data-on");
    box.setAttribute("data-picked", "");
    setTimeout(() => host.remove(), CONFIRM_MS);
  }
  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("mouseout", onLeave, true);
  window.addEventListener("click", onClick, true);
  for (const t of PRESSES) window.addEventListener(t, swallow, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("scroll", scrolled, true);
  window.addEventListener("resize", follow);
  window.addEventListener("pagehide", onPageHide);
  window.__realmPicker = { stop: () => stop(false) };
})()`;

/** The picker script with its page-side constants substituted in. `accent` is the user's own theme
 *  colour, so the overlay is the colour of the app it belongs to rather than a fixed blue. */
export function pickerScript(accent: string, design?: Pick<DesignTheme, "accent" | "onAccent">): string {
  return PICKER_SCRIPT
    .replace("DESIGN_THEME", JSON.stringify(design ? { fill: design.accent, ink: design.onAccent } : null))
    .replace("ACCENT_RGB", JSON.stringify(accent))
    .replace("GAP_PX", String(PICK_OUTLINE_GAP))
    .replace("MIN_RADIUS_PX", String(PICK_OUTLINE_MIN_RADIUS))
    .replace("CONFIRM_MS", String(PICK_CONFIRM_MS))
    .replace(/DESIGN_HOST_NAME/g, JSON.stringify(DESIGN_SELECTION_HOST))
    .replace(/COMPARE_HOST_NAME/g, JSON.stringify(DESIGN_COMPARE_HOST))
    .replace(/HOST_NAME/g, JSON.stringify(PICKER_HOST))
    .replace(/PICK_ATTR_NAME/g, JSON.stringify(PICK_ATTR))
    .replace(/BINDING_NAME/g, JSON.stringify(PICK_BINDING))
    .replace("MARK_LINE", () => markLineScript(accent));
}

/**
 * Take the picker down: its own `stop()`, and then any host something left behind — but not one that
 * is LEAVING, whose fade is the answer to the pick that just resolved and which removes itself.
 */
export const STOP_PICKER_JS = `(() => { try { if (window.__realmPicker) window.__realmPicker.stop(); for (const n of document.querySelectorAll(${JSON.stringify(`${PICKER_HOST}:not([data-leaving])`)})) n.remove(); } catch (e) {} })()`;

export const DESIGN_SELECTION_HOST = "realm-design-selection";

/** The binding the page's design Ask calls: `{ action: "apply" | "prompter", prompt }`, or `{ action: "stop" }`. */
export const DESIGN_ASK_BINDING = "__realmDesignAsk";

const DESIGN_ICONS = {
  pick: '<path d="M6 4.93 3.68 4.03c-.4-.15-.8.24-.64.64l6.54 17.01c.17.43.79.42.93-.02l2.46-7.38a.6.6 0 0 1 .31-.31l7.38-2.46c.44-.15.45-.77.02-.93L17.5 9.35"/><path d="M11.5 4a6 6 0 0 0 3.5 3.5A6 6 0 0 0 11.5 11 6 6 0 0 0 8 7.5 6 6 0 0 0 11.5 4Z"/>',
  up: '<path d="M18 11 12 5l-6 6M12 5.5V19"/>',
  comment: '<path d="M8 13.5H16M8 8.5H12"/><path d="M6.09881 19C4.7987 18.8721 3.82475 18.4816 3.17157 17.8284C2 16.6569 2 14.7712 2 11V10.5C2 6.72876 2 4.84315 3.17157 3.67157C4.34315 2.5 6.22876 2.5 10 2.5H14C17.7712 2.5 19.6569 2.5 20.8284 3.67157C22 4.84315 22 6.72876 22 10.5V11C22 14.7712 22 16.6569 20.8284 17.8284C19.6569 19 17.7712 19 14 19C13.4395 19.0125 12.9931 19.0551 12.5546 19.155C11.3562 19.4309 10.2465 20.0441 9.14987 20.5789C7.58729 21.3408 6.806 21.7218 6.31569 21.3651C5.37769 20.6665 6.29454 18.5019 6.5 17.5"/>',
  prompter: '<path d="M12.5 3a40 40 0 0 0-2.67.07C5.65 3.35 2.31 6.73 2.04 10.97a20 20 0 0 0 0 2.52c.1 1.55.78 2.98 1.59 4.18.47.85.16 1.9-.33 2.83-.35.66-.53 1-.39 1.24.14.24.46.25 1.09.26 1.24.03 2.08-.32 2.75-.81.38-.28.57-.42.7-.43.13-.02.39.09.9.3.46.19.99.3 1.48.34 1.42.09 2.91.09 4.34 0 4.18-.28 7.52-3.66 7.79-7.9.04-.65.05-1.33.03-1.99"/><path d="M8.5 15h7m-7-5H12m3-4.5h7M18.5 2v7"/>',
};

/**
 * Design mode's selection, drawn in the page and left there after the pick: a 1.5 px outline in the theme's accent
 * with four handles, the name tag with its size, an opaque bar at the foot with the parent path, and
 * the Ask box anchored under the element (50 Design mode). The box is in the page because the native
 * view composites over anything Realm draws beside it; what is typed there reaches main through
 * `DESIGN_ASK_BINDING`. Its own host element, so `STOP_PICKER_JS` (the hover picker's) never takes it
 * down by accident; `CLEAR_DESIGN_SELECTION_JS` does. It finds the element again by its selector so it
 * follows a scroll, and re-measures it when a live edit resizes it. `others` are the elements shift-click
 * added before this one: each keeps its own outline, and the Ask box's chip counts them all.
 */
export function designSelectionScript(spec: { selector: string; name: string; parents: string[]; accent: string; theme: DesignTheme; model?: string; others?: string[] }): string {
  return `(() => {
  const spec = ${JSON.stringify(spec)};
  const ICONS = ${JSON.stringify(DESIGN_ICONS)};
  for (const n of document.querySelectorAll(${JSON.stringify(DESIGN_SELECTION_HOST)})) n.remove();
  let el = null;
  try { el = document.querySelector(spec.selector); } catch (e) {}
  if (!el) return;
  const host = document.createElement(${JSON.stringify(DESIGN_SELECTION_HOST)});
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none";
  const root = host.attachShadow({ mode: "open" });
  const T = spec.theme, MARK = spec.accent, UI = "Inter,ui-sans-serif,system-ui,sans-serif", MONO = '"JetBrains Mono",ui-monospace,"SF Mono",monospace';
  const SQ = "corner-shape:superellipse(1.6)";
  const style = document.createElement("style");
  style.textContent = [
    ".sel{position:absolute;left:0;top:0;box-sizing:border-box;border:1.5px solid " + MARK + "}",
    ".sel[data-pending]{border-style:dashed}",
    ".also{position:absolute;left:0;top:0;box-sizing:border-box;border:1.5px solid " + MARK + ";border-radius:4px}",
    ".sweep{display:none;position:absolute;inset:2.5px;overflow:hidden;pointer-events:none}",
    ".sel[data-pending] .sweep{display:block}",
    ".sweep::after{content:'';position:absolute;inset:0;background:linear-gradient(100deg,transparent 20%,rgb(255 255 255/.55) 45%,transparent 70%);animation:sweep 1.4s cubic-bezier(.4,0,.2,1) infinite}",
    "@keyframes sweep{from{transform:translateX(-100%)}to{transform:translateX(100%)}}",
    "@keyframes spin{to{transform:rotate(360deg)}}",
    "@media (prefers-reduced-motion:reduce){.sweep::after{animation:none;transform:translateX(10%)}.spin{animation:none}}",
    ".h{position:absolute;width:7px;height:7px;box-sizing:border-box;background:#fff;border:1.5px solid " + MARK + ";border-radius:2px}",
    ".tl{left:-4.5px;top:-4.5px}.tr{right:-4.5px;top:-4.5px}.bl{left:-4.5px;bottom:-4.5px}.br{right:-4.5px;bottom:-4.5px}",
    ".tag{position:absolute;left:-1.5px;bottom:calc(100% + 4px);display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:6px;white-space:nowrap;font:500 12px/16px " + UI + ";color:" + T.onAccent + ";background:" + T.accent + "}",
    ".d{font:400 11px/14px " + MONO + ";opacity:.8}",
    ".bar{position:absolute;left:12px;bottom:12px;display:inline-flex;align-items:center;gap:2px;height:28px;padding:0 6px;box-sizing:border-box;font:400 12px/16px " + MONO + ";color:" + T.ink2 + ";"
      + "background:" + T.bar + ";border-radius:22.4px;box-shadow:inset 0 0 0 .5px " + T.line + "}",
    ".c{display:inline-flex;align-items:center;height:22px;padding:0 6px;border-radius:6px}",
    ".c.on{color:" + T.ink + ";background:" + T.fill2 + ";font-weight:500}",
    ".sep{opacity:.6}",
    "svg{width:var(--s,16px);height:var(--s,16px);flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}",
    ".ask{position:absolute;left:0;top:0;width:360px;max-width:calc(100vw - 24px);box-sizing:border-box;pointer-events:auto;font:400 14px/20px " + UI + ";color:" + T.ink + ";"
      + "background:" + T.askFill + ";box-shadow:" + T.raised + ";border-radius:" + T.radius + ";" + SQ + "}",
    ".in{display:block;width:100%;box-sizing:border-box;margin:0;padding:12px 14px 2px;border:0;outline:0;resize:none;background:transparent;font:inherit;color:inherit;field-sizing:content;min-height:34px;max-height:120px;caret-color:" + T.accent + "}",
    ".in::placeholder{color:" + T.ink3 + "}",
    ".ctl{display:flex;align-items:center;gap:2px;padding:4px 6px 6px}",
    ".sp{flex:1}",
    ".target{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px 0 10px;margin-left:2px;font:500 13px/18px " + UI + ";color:" + T.accentInk + ";background:" + T.accentTint + ";border-radius:9.6px;" + SQ + "}",
    "button{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;cursor:default}",
    ".ghost{height:28px;padding:0 8px;gap:6px;color:" + T.ink2 + ";font:400 13px/18px " + UI + ";border-radius:9.6px;" + SQ + "}",
    ".ghost.icon{width:28px;padding:0}",
    ".ghost:hover{color:" + T.ink + ";background:" + T.fill2 + "}",
    ".ghost[aria-pressed=true]{color:" + T.accentInk + ";background:" + T.accentTint + "}",
    ".model{display:inline-flex;align-items:center;height:28px;padding:0 8px;color:" + T.ink2 + ";font:400 13px/18px " + UI + "}",
    ".send{width:28px;height:28px;border-radius:999px;color:" + T.onAccent + ";background:" + T.accent + "}",
    ".send:disabled{opacity:.4}",
    ".send.stop{background:" + T.ink + ";color:" + T.canvas + "}",
    ".stopmark{width:10px;height:10px;border-radius:2px;background:currentColor}",
    ".working{display:flex;align-items:center;gap:8px;padding:12px 14px 4px;font:400 13px/18px " + UI + ";color:" + T.ink2 + "}",
    ".spin{width:14px;height:14px;box-sizing:border-box;border-radius:999px;border:1.5px solid color-mix(in srgb," + T.accent + " 25%,transparent);border-top-color:" + T.accent + ";animation:spin .8s linear infinite}",
    ".m{color:" + T.ink3 + ";font-variant-numeric:tabular-nums}",
    ".chip{display:inline-flex;align-items:center;height:22px;padding:0 8px;margin-left:4px;font:400 12px/16px " + UI + ";color:" + T.ink2 + ";background:" + T.fill2 + ";border-radius:9.6px;" + SQ + "}",
    ".said{padding:2px 14px 12px;font:400 13px/18px " + UI + ";color:" + T.ink + "}",
    ".ask[data-pending] .compose,.ask:not([data-pending]) .run{display:none}",
    ".dot{position:absolute;left:0;top:0;width:8px;height:8px;border-radius:999px;background:" + T.accent + ";box-shadow:0 0 0 2px #fff}",
  ].join("");
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
  const icon = (name, size) => { const t = document.createElement("template"); t.innerHTML = '<svg viewBox="0 0 24 24" style="--s:' + size + 'px">' + ICONS[name] + "</svg>"; return t.content.firstChild; };
  const sel = make("div", "sel");
  sel.setAttribute("aria-hidden", "true");
  const sweep = make("span", "sweep");
  sel.append(sweep);
  const handles = ["tl", "tr", "bl", "br"].map((k) => make("span", "h " + k));
  sel.append(...handles);
  const tag = make("span", "tag");
  const d = make("span", "d");
  tag.append(spec.name, d);
  sel.append(tag);
  const bar = make("div", "bar");
  bar.setAttribute("aria-hidden", "true");
  const last = (p) => p.split(" > ").pop();
  const trail = spec.parents.length > 1 ? [["…"]] : [];
  const near = spec.parents[spec.parents.length - 1];
  if (near) trail.push([last(near)]);
  trail.push([spec.name, true]);
  trail.forEach(([text, on], i) => {
    if (i) bar.append(make("span", "sep", "›"));
    bar.append(make("span", on ? "c on" : "c", text));
  });

  const ask = make("form", "ask");
  ask.setAttribute("aria-label", "Ask about this element");
  const compose = make("div", "compose");
  const input = make("textarea", "in");
  input.rows = 1;
  input.placeholder = "Ask about this element";
  input.setAttribute("aria-label", "Design prompt");
  const ctl = make("div", "ctl");
  const target = make("span", "target");
  target.title = spec.parents.concat(spec.selector).join(" › ");
  const others = (spec.others || []).filter((s) => s !== spec.selector);
  target.append(icon("pick", 12), others.length ? others.length + 1 + " elements" : spec.name);
  /* Comment on: what is typed is kept in the change list, pinned to the element, and goes with the next send. */
  const comment = make("button", "ghost icon");
  comment.type = "button";
  comment.title = "Keep it as a comment";
  comment.setAttribute("aria-label", "Keep it as a comment");
  comment.setAttribute("aria-pressed", "false");
  comment.append(icon("comment", 16));
  const toPrompter = make("button", "ghost icon");
  toPrompter.type = "button";
  toPrompter.title = "Send to the main prompter";
  toPrompter.setAttribute("aria-label", "Send to the main prompter");
  toPrompter.append(icon("prompter", 16));
  const send = make("button", "send");
  send.type = "submit";
  send.setAttribute("aria-label", "Apply design edit");
  send.append(icon("up", 14));
  ctl.append(target, make("span", "sp"));
  ctl.append(comment, toPrompter);
  if (spec.model) ctl.append(make("span", "model", spec.model));
  ctl.append(send);
  compose.append(input, ctl);
  const run = make("div", "run");
  const working = make("div", "working");
  const what = make("span", "", ""), took = make("span", "m"), chip = make("span", "chip");
  const stop = make("button", "send stop");
  stop.type = "button";
  stop.setAttribute("aria-label", "Stop the design edit");
  stop.append(make("span", "stopmark"));
  working.append(make("span", "spin"), what, took, chip, make("span", "sp"), stop);
  const said = make("div", "said");
  run.append(working, said);
  ask.append(compose, run);

  const commenting = () => comment.getAttribute("aria-pressed") === "true";
  const call = (payload) => { try { window[${JSON.stringify(DESIGN_ASK_BINDING)}](JSON.stringify(payload)); } catch (e) {} };
  const sync = () => { send.disabled = !input.value.trim(); };
  sync();
  const submit = (action) => {
    const prompt = input.value.trim();
    if (!prompt) return;
    call({ action, prompt });
    input.value = "";
    sync();
  };
  input.addEventListener("input", sync);
  /* The page's own shortcuts do not see what is typed here. */
  for (const t of ["keydown", "keyup", "keypress"]) ask.addEventListener(t, (e) => e.stopPropagation());
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(commenting() ? "comment" : "apply"); }
    if (e.key === "Escape") input.blur();
  });
  ask.addEventListener("submit", (e) => { e.preventDefault(); submit(commenting() ? "comment" : "apply"); });
  comment.addEventListener("click", () => {
    comment.setAttribute("aria-pressed", String(!commenting()));
    input.placeholder = commenting() ? "Comment on this element" : "Ask about this element";
    input.focus();
  });
  toPrompter.addEventListener("click", () => submit("prompter"));
  stop.addEventListener("click", () => call({ action: "stop" }));

  /* Elements with pending edits, other than this one, keep a dot at their top right (host.__realmDots). */
  const dots = make("div", "dots");
  dots.setAttribute("aria-hidden", "true");
  let dotted = [];
  const placeDots = () => {
    for (const [n, s] of dotted) {
      let t = null;
      try { t = document.querySelector(s); } catch (e) {}
      const r = t && t.getBoundingClientRect();
      n.style.display = r && r.width + r.height > 0 ? "" : "none";
      if (r) n.style.transform = "translate(" + (r.right - 2) + "px," + (r.top - 6) + "px)";
    }
  };
  const also = others.map((s) => { let t = null; try { t = document.querySelector(s); } catch (e) {} return t && [make("div", "also"), t]; }).filter(Boolean);
  for (const [n] of also) n.setAttribute("aria-hidden", "true");
  root.append(style, ...also.map(([n]) => n), sel, bar, dots, ask);
  document.documentElement.appendChild(host);
  /* The outline and its handles hold 3:1 against what is under them (mark-contrast.ts). */
  const mark = ${markLineScript(spec.accent)}((n) => n === host);
  let queued = 0;
  const tint = (r) => {
    const line = mark.line(mark.stroke(r.left - 4, r.top - 4, r.width + 8, r.height + 8, 1.5), 0);
    for (const n of [sel, ...handles]) n.style.borderColor = line;
  };
  const place = (lazy) => {
    placeDots();
    for (const [n, t] of also) {
      const r = t.getBoundingClientRect();
      n.style.transform = "translate(" + (r.left - 4) + "px," + (r.top - 4) + "px)";
      n.style.width = r.width + 8 + "px";
      n.style.height = r.height + 8 + "px";
    }
    if (!el.isConnected) { try { el = document.querySelector(spec.selector) || el; } catch (e) {} }
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const rad = Math.min(Math.min(r.width, r.height) / 2, parseFloat(cs.borderTopLeftRadius) || 0) + 4;
    sel.style.transform = "translate(" + (r.left - 4) + "px," + (r.top - 4) + "px)";
    sel.style.width = r.width + 8 + "px";
    sel.style.height = r.height + 8 + "px";
    sel.style.borderRadius = Math.max(4, rad) + "px";
    sweep.style.borderRadius = Math.max(0, rad - 4) + "px";
    if (lazy !== true) tint(r);
    else if (!queued) queued = requestAnimationFrame(() => { queued = 0; tint(el.getBoundingClientRect()); });
    d.textContent = Math.round(r.width) + " × " + Math.round(r.height);
    /* Under the element, its left edge on the outline's; above the tag when the foot has no room. */
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const aw = ask.offsetWidth || 360, ah = ask.offsetHeight || 84;
    const x = Math.max(12, Math.min(r.left - 4, vw - aw - 12));
    let y = r.bottom + 22;
    if (y + ah > vh - 52) y = Math.max(12, r.top - 34 - ah);
    ask.style.transform = "translate(" + x + "px," + y + "px)";
  };
  place();
  window.addEventListener("scroll", () => place(true), true);
  window.addEventListener("resize", place);
  window.addEventListener("pagehide", () => host.remove());
  const seen = mark.watch(() => { if (host.isConnected) place(); else seen.stop(); });
  seen.soon();
  if (typeof ResizeObserver === "function") { const ro = new ResizeObserver(place); ro.observe(el); for (const [, t] of also) ro.observe(t); }
  host.__realmPending = (state) => {
    sel.toggleAttribute("data-pending", !!state);
    ask.toggleAttribute("data-pending", !!state);
    if (state) { what.textContent = "Editing " + state.file; took.textContent = state.elapsed; chip.textContent = state.model; said.textContent = state.said; }
    place();
  };
  host.__realmDots = (selectors) => {
    dotted = selectors.filter((s) => s !== spec.selector && !others.includes(s)).map((s) => [make("span", "dot"), s]);
    dots.replaceChildren(...dotted.map(([n]) => n));
    placeDots();
  };
})()`;
}

/** The selection's pending look while an agent applies an edit to it: dashed outline, a light sweep,
 *  and the Ask box saying what is being edited and for how long. Null puts the box back to asking. */
export const designPendingScript = (pending: DesignPending | null): string => `(() => { const h = document.querySelector(${JSON.stringify(DESIGN_SELECTION_HOST)}); if (h && h.__realmPending) h.__realmPending(${JSON.stringify(pending)}); })()`;

/** The pending dots: one at the top right of each element (by selector) whose edits wait in the change list. */
export const designDotsScript = (selectors: string[]): string => `(() => { const h = document.querySelector(${JSON.stringify(DESIGN_SELECTION_HOST)}); if (h && h.__realmDots) h.__realmDots(${JSON.stringify(selectors)}); })()`;

/** An inspector edit, applied to the live page: inline on the element, so it shows at once and goes with a reload.
 *  An empty value puts back the inline style the element had before its first edit (a dropped edit). */
export function designEditScript(selector: string, edits: DesignEdit[]): string {
  return `(() => {
  let el = null;
  try { el = document.querySelector(${JSON.stringify(selector)}); } catch (e) {}
  if (!el) return false;
  const was = el.__realmDesignWas || (el.__realmDesignWas = {});
  for (const { prop, value } of ${JSON.stringify(edits)}) {
    if (prop === "text") { if (el.children.length === 0) el.textContent = value; continue; }
    if (!(prop in was)) was[prop] = [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)];
    if (value) el.style.setProperty(prop, value, "important");
    else if (was[prop][0]) el.style.setProperty(prop, was[prop][0], was[prop][1]);
    else el.style.removeProperty(prop);
  }
  return true;
})()`;
}

export const CLEAR_DESIGN_SELECTION_JS = `(() => { for (const n of document.querySelectorAll(${JSON.stringify(DESIGN_SELECTION_HOST)})) n.remove(); })()`;

export const DESIGN_COMPARE_HOST = "realm-design-compare";

/** The binding Compare calls when Escape takes it away in the page: `"off"`. */
export const DESIGN_COMPARE_BINDING = "__realmDesignCompare";

/**
 * Design mode's Compare, drawn in the page: the frame's picture laid over it, because nothing Realm
 * draws beside the native view can be seen over it. The frame stands on the selected element at its
 * width, or at the page's top left at the frame's own width, in the document, so it scrolls and zooms
 * with the page and changes nothing on it. Overlay shows it whole at `opacity` and lets every press
 * through to the page. Swipe shows the frame left of a line and the page right of it; the line is
 * dragged, or moved with the arrow keys once it has the keyboard. Escape takes Compare away and says
 * so through `DESIGN_COMPARE_BINDING`. Run again, it redraws in place; with no `image` it keeps the
 * picture it has.
 */
export function designCompareScript(spec: DesignCompare): string {
  return `(() => {
  const spec = ${JSON.stringify(spec)};
  const NAME = ${JSON.stringify(DESIGN_COMPARE_HOST)}, BINDING = ${JSON.stringify(DESIGN_COMPARE_BINDING)};
  let host = document.querySelector(NAME);
  if (!host) {
    if (!spec.image) return;
    host = document.createElement(NAME);
    host.style.cssText = "all:initial;position:absolute;left:0;top:0;z-index:2147483646;pointer-events:none";
    const root = host.attachShadow({ mode: "open" });
    const T = spec.theme, UI = "Inter,ui-sans-serif,system-ui,sans-serif";
    const style = document.createElement("style");
    style.textContent = [
      ".frame{position:absolute;inset:0;pointer-events:none}",
      ".frame img{display:block;width:100%;height:auto;user-select:none}",
      ".line{position:absolute;top:0;bottom:0;width:1.5px;margin-left:-.75px;background:" + T.accent + ";pointer-events:auto;cursor:ew-resize}",
      ".line::before{content:'';position:absolute;inset:0 -8px}",
      ".knob{all:unset;position:absolute;top:50%;left:50%;width:28px;height:28px;margin:-14px 0 0 -14px;box-sizing:border-box;display:grid;place-items:center;border-radius:999px;cursor:ew-resize;"
        + "color:" + T.onAccent + ";background:" + T.accent + ";box-shadow:" + T.raised + "}",
      ".knob:focus-visible{outline:2px solid " + T.accent + ";outline-offset:2px}",
      ".knob svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}",
      ".label{position:absolute;top:8px;display:inline-flex;align-items:center;height:22px;padding:0 8px;max-width:40%;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
        + "font:500 12px/16px " + UI + ";color:" + T.ink + ";background:" + T.bar + ";border-radius:6px;box-shadow:inset 0 0 0 .5px " + T.line + ";pointer-events:none}",
      ".label.l{left:8px}.label.r{right:8px}",
      ":host([data-mode=overlay]) :is(.line,.label){display:none}",
    ].join("");
    const frame = document.createElement("div"); frame.className = "frame";
    const img = document.createElement("img"); img.alt = ""; img.draggable = false; frame.append(img);
    const line = document.createElement("div"); line.className = "line";
    const knob = document.createElement("button"); knob.className = "knob"; knob.type = "button"; knob.setAttribute("role", "slider");
    knob.setAttribute("aria-label", "Compare line"); knob.setAttribute("aria-valuemin", "0"); knob.setAttribute("aria-valuemax", "100");
    knob.innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 7 4 12l5 5M15 7l5 5-5 5"/></svg>';
    line.append(knob);
    const left = document.createElement("span"); left.className = "label l";
    const right = document.createElement("span"); right.className = "label r"; right.textContent = "Page";
    root.append(style, frame, line, left, right);
    const state = { spec, at: spec.at };
    let target = null;
    const place = () => {
      const s = state.spec;
      let x = 0, y = 0, w = s.width || img.naturalWidth || 0;
      if (target && target.isConnected) { const r = target.getBoundingClientRect(); x = r.left + scrollX; y = r.top + scrollY; w = r.width; }
      host.style.left = x + "px"; host.style.top = y + "px"; host.style.width = w + "px";
      host.style.height = (img.naturalWidth ? w * img.naturalHeight / img.naturalWidth : 0) + "px";
    };
    const show = () => {
      const s = state.spec, at = Math.min(1, Math.max(0, state.at));
      host.dataset.mode = s.mode;
      frame.style.opacity = s.mode === "overlay" ? String(s.opacity) : "1";
      frame.style.clipPath = s.mode === "swipe" ? "inset(0 " + (100 - at * 100) + "% 0 0)" : "none";
      line.style.left = at * 100 + "%";
      knob.setAttribute("aria-valuenow", String(Math.round(at * 100)));
      left.textContent = s.label;
    };
    const watch = new ResizeObserver(place);
    const drag = (e) => { const r = host.getBoundingClientRect(); if (r.width) { state.at = (e.clientX - r.left) / r.width; show(); } };
    line.addEventListener("pointerdown", (e) => { e.preventDefault(); line.setPointerCapture(e.pointerId); knob.focus(); drag(e); line.addEventListener("pointermove", drag); });
    line.addEventListener("pointerup", () => line.removeEventListener("pointermove", drag));
    knob.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 0.1 : 0.01;
      const next = e.key === "ArrowLeft" ? state.at - step : e.key === "ArrowRight" ? state.at + step : e.key === "Home" ? 0 : e.key === "End" ? 1 : null;
      if (next === null) return;
      e.preventDefault(); e.stopPropagation(); state.at = Math.min(1, Math.max(0, next)); show();
    });
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); e.stopImmediatePropagation(); host.__realmCompare.remove();
      try { window[BINDING]("off"); } catch (err) {}
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", place);
    img.addEventListener("load", place);
    host.__realmCompare = {
      update(next) {
        if (next.image) img.src = next.image;
        if (next.mode !== state.spec.mode || next.at !== state.spec.at) state.at = next.at;
        state.spec = next;
        let el = null;
        try { el = next.selector ? document.querySelector(next.selector) : null; } catch (err) {}
        if (el !== target) { if (target) watch.unobserve(target); target = el; if (el) watch.observe(el); }
        place(); show();
      },
      remove() { watch.disconnect(); window.removeEventListener("keydown", onKey, true); window.removeEventListener("resize", place); host.remove(); },
    };
    document.documentElement.append(host);
  }
  host.__realmCompare.update(spec);
})()`;
}

/** Takes Compare off the page. */
export const CLEAR_DESIGN_COMPARE_JS = `(() => { for (const n of document.querySelectorAll(${JSON.stringify(DESIGN_COMPARE_HOST)})) { if (n.__realmCompare) n.__realmCompare.remove(); else n.remove(); } })()`;

/**
 * Arm the picker. The caller listens for `Runtime.bindingCalled` on `PICK_BINDING`; a non-empty
 * payload means the page has stamped `PICK_ATTR` on the chosen element, and an empty one means the
 * user pressed Escape.
 */
export async function armElementPick(send: CdpSend, accent?: string, design?: DesignTheme): Promise<void> {
  await send("Runtime.enable").catch(() => {});
  await send("Runtime.addBinding", { name: PICK_BINDING });
  // Two accent overlays chasing one pointer is the failure this removal exists to prevent: the
  // agent's cursor and the picker's box are the same colour and follow the same hand.
  await send("Runtime.evaluate", { expression: REMOVE_AGENT_MARKS_JS }).catch(() => {});
  await send("Runtime.evaluate", { expression: pickerScript(accent ?? DEFAULT_PICK_ACCENT, design), returnByValue: true });
}

/**
 * Turn the stamped attribute into the `backendNodeId` everything downstream speaks in, and clear it.
 *
 * The attribute is removed whatever happens: a page left carrying `data-realm-picked` would match
 * the NEXT pick's query and hand back the wrong element — the kind of bug that only appears on the
 * second use and is then very hard to see.
 */
export async function resolvePickedNode(send: CdpSend): Promise<number | null> {
  try {
    const { root } = await send("DOM.getDocument", { depth: 0 }) as { root: { nodeId: number } };
    const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: `[${PICK_ATTR}]` }) as { nodeId: number };
    if (!nodeId) return null;
    const { node } = await send("DOM.describeNode", { nodeId }) as { node: { backendNodeId: number } };
    await send("DOM.removeAttribute", { nodeId, name: PICK_ATTR }).catch(() => {});
    return node.backendNodeId > 0 ? node.backendNodeId : null;
  } catch { return null; }
}

export async function disarmElementPick(send: CdpSend): Promise<void> {
  // Idempotent on the page side (`stop()` removes its own listeners and its own overlay), so calling
  // this on a page that was never armed, or twice, costs nothing.
  await send("Runtime.evaluate", { expression: STOP_PICKER_JS }).catch(() => {});
  await send("Runtime.removeBinding", { name: PICK_BINDING }).catch(() => {});
}

type PickDetail = { debugStack?: string; inspection?: BrowserInspection; selector: string; text: string; html: string; rect: { x: number; y: number; w: number; h: number } };

const NO_DETAIL: PickDetail = { selector: "", text: "", html: "", rect: { x: 0, y: 0, w: 0, h: 0 } };

async function pickDetail(send: CdpSend, backendNodeId: number): Promise<PickDetail> {
  const resolved = (await send("DOM.resolveNode", { backendNodeId })) as { object?: { objectId?: string } };
  const objectId = resolved.object?.objectId;
  return objectId ? detailOf(send, objectId) : NO_DETAIL;
}

/** The element `selector` finds, read again the way a pick reads it: design mode's Element fields
 *  after a dropped edit has put the page's own values back. Null when the selector finds nothing. */
export async function inspectSelector(send: CdpSend, selector: string): Promise<DesignReread | null> {
  const found = (await send("Runtime.evaluate", { expression: `(() => { try { return document.querySelector(${JSON.stringify(selector)}); } catch (e) { return null; } })()` })) as { result?: { objectId?: string } };
  const objectId = found.result?.objectId;
  if (!objectId) return null;
  const { inspection, text, rect } = await detailOf(send, objectId);
  return inspection ? { inspection, text, rect } : null;
}

async function detailOf(send: CdpSend, objectId: string): Promise<PickDetail> {
  try {
    const result = (await send("Runtime.callFunctionOn", {
      objectId, functionDeclaration: PICK_DETAIL_JS, returnByValue: true,
    })) as { result?: { value?: Partial<PickDetail> } };
    const value = result.result?.value;
    if (!value || typeof value !== "object") return NO_DETAIL;
    const inspection = BrowserInspectionSchema.safeParse(value.inspection);
    return {
      ...(typeof value.debugStack === "string" ? { debugStack: value.debugStack.slice(0, 4096) } : {}),
      ...(inspection.success && typeof value.selector === "string" && value.selector.length <= PICK_SELECTOR_MAX ? { inspection: inspection.data } : {}),
      selector: clip(String(value.selector ?? ""), PICK_SELECTOR_MAX),
      text: clip(String(value.text ?? ""), PICK_TEXT_MAX),
      html: clip(String(value.html ?? ""), PICK_HTML_MAX),
      rect: value.rect ?? NO_DETAIL.rect,
    };
  } finally {
    void send("Runtime.releaseObject", { objectId }).catch(() => {});
  }
}

/** A picked ref → everything the prompt carries about it, minus the url/title only main can vouch
 *  for. AX identity comes from `describeElement` — the same read the permission cards use, so a
 *  picked element and an acted-on element are named the same way. */
export async function describePick(send: CdpSend, backendNodeId: number, resolveSource?: (stack: string) => Promise<BrowserInspection["source"]>): Promise<Omit<BrowserPickedElement, "url" | "title">> {
  const [identity, detail] = await Promise.all([
    describeElement(send, backendNodeId),
    pickDetail(send, backendNodeId).catch(() => NO_DETAIL),
  ]);
  const { debugStack, ...picked } = detail;
  if (debugStack && picked.inspection && !picked.inspection.source && resolveSource) {
    picked.inspection.source = await resolveSource(debugStack).catch(() => null);
  }
  return {
    ref: backendNodeId,
    tag: clip(identity.tag, PICK_NAME_MAX),
    role: clip(identity.role, PICK_NAME_MAX),
    name: clip(identity.name, PICK_NAME_MAX),
    ...picked,
  };
}

/* ------------------------- refs drawn into an agent's screenshot ------------------------- */

/** The mark value of the numbered boxes `browser_screenshot { annotate }` draws for one capture. */
export const MARK_REFS = "refs";
export const REMOVE_REF_BOXES_JS = removeJs(MARK_REFS);

/** One numbered box: where the element with `ref` is now, in the viewport's CSS pixels. */
export type RefBox = { n: number; ref: number; role: string; name: string; left: number; top: number; width: number; height: number };

/**
 * The boxes for a snapshot's listed elements that are on screen, numbered from 1 in list order. Each
 * is placed by `DOM.getContentQuads` at this moment, as the act ring is, and never by the snapshot's
 * own rect or `offscreen` flag, so a box lands where the element is when the picture is taken. An
 * element with no quads, or none inside the viewport, gets no box and no number.
 */
export async function refBoxes(send: CdpSend, elements: readonly BrowserSnapshotElement[], viewport: { width: number; height: number }): Promise<RefBox[]> {
  const quads = await Promise.all(elements.map((e) =>
    (send("DOM.getContentQuads", { backendNodeId: e.ref }) as Promise<{ quads?: number[][] }>).then((r) => r.quads?.[0] ?? null, () => null)));
  const boxes: RefBox[] = [];
  elements.forEach((e, i) => {
    const quad = quads[i];
    if (!quad || quad.length < 8) return;
    const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!];
    const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!];
    const left = Math.min(...xs), top = Math.min(...ys);
    const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
    if (!Number.isFinite(left + top + width + height) || width <= 0 || height <= 0) return;
    if (left + width <= 0 || top + height <= 0 || left >= viewport.width || top >= viewport.height) return;
    boxes.push({ n: boxes.length + 1, ref: e.ref, role: e.role, name: e.name, left, top, width, height });
  });
  return boxes;
}

/** The legend that goes beside an annotated picture: one `[N] ref=… role "name"` line a box. */
export function refLegend(boxes: readonly RefBox[]): string {
  return boxes.map((b) => `[${b.n}] ref=${b.ref} ${b.role}${b.name ? ` "${b.name}"` : ""}`).join("\n");
}

/**
 * The page-side script that draws `boxes`, and resolves once the page has painted them. One host
 * element carries the mark attribute (so a snapshot never lists it, and `REMOVE_REF_BOXES_JS` takes it
 * away); the boxes are inside a closed shadow root, so the page's own scripts cannot read them. A
 * box's number sits above it, or left of it when it is at the top of the viewport, so it does not hide
 * the element's own text; only a box in the top-left corner has its number inside. The host is
 * shown as a manual popover, which puts it in the top layer above a modal dialog — a fixed element
 * with the highest z-index still paints under one.
 */
export function refBoxesScript(boxes: readonly RefBox[], accent: string): string {
  const j = JSON.stringify;
  const hostCss = "position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;"
    + "background:transparent;overflow:visible;pointer-events:none;z-index:2147483647;";
  const boxCss = `position:absolute;box-sizing:border-box;border:2px solid ${accent};border-radius:4px;`;
  const badgeCss = "position:absolute;min-width:16px;height:16px;padding:0 4px;box-sizing:border-box;border-radius:8px;"
    + `background:${accent};color:#fff;font:600 11px/16px -apple-system,system-ui,sans-serif;text-align:center;white-space:nowrap;`
    + "box-shadow:0 1px 2px rgba(0,0,0,0.4);";
  return `(() => { try {
    ${REMOVE_REF_BOXES_JS};
    var D = document, host = D.createElement("div");
    host.setAttribute(${j(HIGHLIGHT_ATTR)}, ${j(MARK_REFS)});
    host.style.cssText = ${j(hostCss)};
    var root = host.attachShadow({ mode: "closed" });
    for (var b of ${j(boxes.map(({ n, left, top, width, height }) => ({ n, left, top, width, height })))}) {
      var box = D.createElement("div");
      box.style.cssText = ${j(boxCss)} + "left:" + b.left + "px;top:" + b.top + "px;width:" + b.width + "px;height:" + b.height + "px";
      var badge = D.createElement("div");
      badge.textContent = String(b.n);
      badge.style.cssText = ${j(badgeCss)} + (b.top >= 16 ? "left:-2px;top:-16px" : b.left >= 20 ? "right:100%;top:-2px;margin-right:2px" : "left:-2px;top:-2px");
      box.appendChild(badge);
      root.appendChild(box);
    }
    D.documentElement.appendChild(host);
    try { host.setAttribute("popover", "manual"); host.showPopover(); } catch (e) {}
    return new Promise(function (done) {
      setTimeout(done, 200);
      requestAnimationFrame(function () { requestAnimationFrame(done); });
    }).then(function () { return true; });
  } catch (e) { return false; } })()`;
}

/* ---------------------------------- annotate (Plan 26 W7d) ---------------------------------- */

/**
 * Annotate: the picker kept armed. Every click pins a numbered outline that STAYS on the page, and a
 * toolbar drawn in the page counts them and offers Hide pins, Clear, Send and close. Send hands main
 * every pinned element at once; main takes a screenshot with the pins drawn, and the pane turns the lot
 * into ONE chip in a session's prompter.
 *
 * Page-side for the picker's reason: the native view composites over everything the renderer draws in
 * its rectangle, so marks that have to sit ON the page — and a toolbar that has to stay with them —
 * can only be drawn by the page itself. Everything it reports goes through its own binding, and
 * everything downstream of a pin is the picker's: the stamped attribute becomes a backendNodeId, and
 * that becomes the same `BrowserPickedElement` a single pick does.
 *
 * Clicks, and the presses before them, are taken in the CAPTURE phase and cancelled, so pinning a link
 * or a button changes nothing about the page under it. The toolbar's own buttons are the one exception.
 * No backticks inside: this is embedded in a template literal.
 */
export const ANNOTATE_BINDING = "__realmAnnotate";
export const ANNOTATE_ATTR = "data-realm-annotated";

const ANNOTATOR_SCRIPT = `(() => {
  if (window.__realmAnnotator) window.__realmAnnotator.stop();
  const ACCENT = ACCENT_RGB;
  const MAX = MAX_PINS;
  const report = (msg) => window[BINDING_NAME](JSON.stringify(msg));
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none";
  const hover = document.createElement("div");
  /* The picker's outline, in the picker's terms: a fine line over a soft fill on a rounded corner, so
     pointing reads the same in both modes. The pins below keep their heavier line — they stay on the
     page and go into the screenshot Send takes. */
  hover.style.cssText = "position:absolute;box-sizing:border-box;border:1.5px solid " + ACCENT
    + ";border-radius:8px;background:color-mix(in srgb," + ACCENT + " 12%,transparent);opacity:0;transition:opacity 90ms";
  const layer = document.createElement("div");
  layer.style.cssText = "position:absolute;inset:0";
  const bar = document.createElement("div");
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Annotate");
  bar.style.cssText = "position:absolute;left:50%;bottom:18px;transform:translateX(-50%);display:flex;align-items:center;gap:2px;"
    + "padding:5px;border-radius:14px;background:rgba(30,30,33,0.96);color:#f4f4f5;font:500 12px/1 -apple-system,system-ui,sans-serif;"
    + "box-shadow:0 0 0 1px rgba(255,255,255,0.08),0 2px 6px rgba(0,0,0,0.25),0 12px 32px rgba(0,0,0,0.3);pointer-events:auto;user-select:none";
  const count = document.createElement("span");
  count.style.cssText = "padding:0 10px 0 8px;white-space:nowrap;font-variant-numeric:tabular-nums";
  const button = (text, title, primary) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = text; b.title = title;
    const rest = primary ? "background:" + ACCENT + ";color:#fff" : "background:transparent;color:#d4d4d8";
    b.style.cssText = "all:unset;box-sizing:border-box;height:28px;padding:0 11px;border-radius:9px;white-space:nowrap;cursor:default;" + rest;
    b.addEventListener("mouseenter", () => { if (!primary && !b.disabled) b.style.background = "rgba(255,255,255,0.1)"; });
    b.addEventListener("mouseleave", () => { if (!primary) b.style.background = "transparent"; });
    return b;
  };
  const toggle = button("Hide pins", "Hide the pins to see the page under them", false);
  const clear = button("Clear", "Take every pin off", false);
  const send = button("Send", "Send these to the session", true);
  const close = button("\\u00d7", "Stop annotating (Esc)", false);
  close.setAttribute("aria-label", "Stop annotating");
  close.style.fontSize = "16px";
  bar.append(count, toggle, clear, send, close);
  host.append(hover, layer, bar);
  document.documentElement.appendChild(host);
  /* The hover's and each pin's line hold 3:1 against both sides of it (mark-contrast.ts). The badges
     and Send are text on the accent, and keep it. */
  const MARK = MARK_LINE((n) => host.contains(n));

  const pins = [];
  let hidden = false;
  let current = null;
  let full = false;
  let queued = 0;
  const say = () => {
    count.textContent = full ? "That is as many as one message carries"
      : pins.length === 0 ? "Annotating \\u00b7 click to pin" : "Annotating \\u00b7 " + pins.length;
    const none = pins.length === 0;
    send.disabled = none; clear.disabled = none; toggle.disabled = none;
    send.style.opacity = none ? "0.45" : "1"; clear.style.opacity = none ? "0.45" : "1"; toggle.style.opacity = none ? "0.45" : "1";
  };
  const place = (box, el, lazy) => {
    const r = el.getBoundingClientRect();
    box.style.left = r.left + "px"; box.style.top = r.top + "px";
    box.style.width = r.width + "px"; box.style.height = r.height + "px";
    if (!lazy) box.style.borderColor = MARK.line(MARK.aside(r), 0);
  };
  const layout = (lazy) => {
    for (const p of pins) place(p.box, p.el, lazy === true);
    if (lazy === true && !queued) queued = requestAnimationFrame(() => { queued = 0; layout(); });
  };
  const tintHover = () => { if (current && !hidden) hover.style.borderColor = MARK.line(MARK.aside(current.getBoundingClientRect()), 0.12); };
  const pin = (el) => {
    const n = pins.length + 1;
    const box = document.createElement("div");
    box.style.cssText = "position:absolute;box-sizing:border-box;border:2px solid " + ACCENT + ";border-radius:8px";
    const badge = document.createElement("div");
    badge.textContent = String(n);
    badge.style.cssText = "position:absolute;left:-10px;top:-10px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;"
      + "background:" + ACCENT + ";color:#fff;font:600 11px/20px -apple-system,system-ui,sans-serif;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,0.35)";
    box.appendChild(badge);
    layer.appendChild(box);
    pins.push({ el, box });
    place(box, el);
    return n;
  };
  const inBar = (t) => t instanceof Node && bar.contains(t);
  const aim = (e) => {
    if (inBar(e.target)) { current = null; hover.style.opacity = "0"; return; }
    host.style.display = "none";
    const el = document.elementFromPoint(e.clientX, e.clientY);
    host.style.display = "";
    const moved = el !== current;
    current = el;
    if (!el || hidden) { hover.style.opacity = "0"; return; }
    const r = el.getBoundingClientRect();
    hover.style.opacity = "1";
    hover.style.left = r.left + "px"; hover.style.top = r.top + "px";
    hover.style.width = r.width + "px"; hover.style.height = r.height + "px";
    if (moved) { tintHover(); seen.soon(); }
  };
  const swallow = (e) => { if (inBar(e.target)) return; e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
  const onClick = (e) => {
    if (inBar(e.target)) return;
    swallow(e);
    const el = current;
    if (!el || pins.some((p) => p.el === el)) return;
    if (pins.length >= MAX) { full = true; say(); return; }
    const stack = typeof document.elementsFromPoint === "function" ? document.elementsFromPoint(e.clientX, e.clientY) : [];
    const surfaceEl = stack.find((n) => n.tagName === "CANVAS" || n.tagName === "IMG") || null;
    const box = (surfaceEl || el).getBoundingClientRect();
    const nx = box.width > 0 ? (e.clientX - box.left) / box.width : 0;
    const ny = box.height > 0 ? (e.clientY - box.top) / box.height : 0;
    const surface = surfaceEl ? { x: box.left, y: box.top, w: box.width, h: box.height } : null;
    const n = pin(el);
    el.setAttribute(ATTR_NAME, String(n));
    if (hidden) { hidden = false; layer.style.display = ""; toggle.textContent = "Hide pins"; }
    say();
    report({ type: "pin", n, x: nx, y: ny, surface });
  };
  const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); report({ type: "close" }); } };
  toggle.addEventListener("click", () => {
    hidden = !hidden;
    layer.style.display = hidden ? "none" : "";
    hover.style.opacity = "0";
    toggle.textContent = hidden ? "Show pins" : "Hide pins";
  });
  clear.addEventListener("click", () => {
    for (const p of pins) { p.box.remove(); p.el.removeAttribute(ATTR_NAME); }
    pins.length = 0; full = false; say();
    report({ type: "clear" });
  });
  send.addEventListener("click", () => { if (pins.length > 0) report({ type: "send" }); });
  close.addEventListener("click", () => report({ type: "close" }));
  const PRESSES = ["pointerdown", "mousedown", "pointerup", "mouseup", "dblclick", "contextmenu"];
  window.addEventListener("mousemove", aim, true);
  window.addEventListener("click", onClick, true);
  for (const t of PRESSES) window.addEventListener(t, swallow, true);
  window.addEventListener("keydown", onKey, true);
  const scrolled = () => layout(true);
  window.addEventListener("scroll", scrolled, true);
  window.addEventListener("resize", layout);
  const seen = MARK.watch(() => { layout(); tintHover(); });
  function stop() {
    window.removeEventListener("mousemove", aim, true);
    window.removeEventListener("click", onClick, true);
    for (const t of PRESSES) window.removeEventListener(t, swallow, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", scrolled, true);
    window.removeEventListener("resize", layout);
    seen.stop();
    for (const p of pins) p.el.removeAttribute(ATTR_NAME);
    host.remove();
    window.__realmAnnotator = null;
  }
  /* The picture Send takes: every pin drawn where it is, and nothing else of Realm's — no toolbar, no
     hover box. Resolves after two frames, so the capture that follows sees what this changed. */
  function prepareShot() {
    bar.style.display = "none"; hover.style.opacity = "0"; layer.style.display = "";
    layout();
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))));
  }
  say();
  window.__realmAnnotator = { stop, prepareShot, count: () => pins.length };
})()`;

/** The annotator with its page-side constants substituted in. */
export function annotatorScript(accent: string, maxPins: number): string {
  return ANNOTATOR_SCRIPT
    .replace("ACCENT_RGB", JSON.stringify(accent))
    .replace("MAX_PINS", String(Math.max(1, Math.floor(maxPins))))
    .replace(/ATTR_NAME/g, JSON.stringify(ANNOTATE_ATTR))
    .replace(/BINDING_NAME/g, JSON.stringify(ANNOTATE_BINDING))
    .replace("MARK_LINE", () => markLineScript(accent));
}

/** Arm annotate mode. The caller listens for `Runtime.bindingCalled` on `ANNOTATE_BINDING`. */
export async function armAnnotate(send: CdpSend, accent: string, maxPins: number): Promise<void> {
  await send("Runtime.enable").catch(() => {});
  await send("Runtime.addBinding", { name: ANNOTATE_BINDING });
  // The picker and the agent's own marks would be two more accent overlays chasing the same hand.
  await send("Runtime.evaluate", { expression: STOP_PICKER_JS }).catch(() => {});
  await send("Runtime.evaluate", { expression: REMOVE_AGENT_MARKS_JS }).catch(() => {});
  await send("Runtime.evaluate", { expression: annotatorScript(accent, maxPins), returnByValue: true });
}

/**
 * Pin `n`'s stamped element → its `backendNodeId`, clearing the stamp — `resolvePickedNode`, for one
 * numbered pin. The pin's outline stays: the page holds the element itself, not the attribute.
 */
export async function resolveAnnotatedNode(send: CdpSend, n: number): Promise<number | null> {
  if (!Number.isInteger(n) || n < 1) return null;
  try {
    const { root } = await send("DOM.getDocument", { depth: 0 }) as { root: { nodeId: number } };
    const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: `[${ANNOTATE_ATTR}="${n}"]` }) as { nodeId: number };
    if (!nodeId) return null;
    const { node } = await send("DOM.describeNode", { nodeId }) as { node: { backendNodeId: number } };
    await send("DOM.removeAttribute", { nodeId, name: ANNOTATE_ATTR }).catch(() => {});
    return node.backendNodeId > 0 ? node.backendNodeId : null;
  } catch { return null; }
}

/** Draw every pin and nothing else of Realm's, then capture the viewport as a PNG. Null if the page
 *  would not draw or the capture came back empty — Send still goes, without a picture. */
export async function captureAnnotated(send: CdpSend): Promise<Uint8Array | null> {
  await send("Runtime.evaluate", { expression: "window.__realmAnnotator ? window.__realmAnnotator.prepareShot() : true", awaitPromise: true }).catch(() => {});
  try {
    const shot = await send("Page.captureScreenshot", { format: "png" }) as { data?: string };
    return shot.data ? Uint8Array.from(Buffer.from(shot.data, "base64")) : null;
  } catch { return null; }
}

export async function disarmAnnotate(send: CdpSend): Promise<void> {
  await send("Runtime.evaluate", { expression: "window.__realmAnnotator && window.__realmAnnotator.stop()" }).catch(() => {});
  await send("Runtime.removeBinding", { name: ANNOTATE_BINDING }).catch(() => {});
}
