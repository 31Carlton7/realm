import { mapDesignSource, reactCreationFrame } from "./browser-design-source";
/**
 * The browser agent op executor (Plan 11 W3), Electron-free: everything Electron lives behind the
 * injected `CdpBinding` factory (browser-pane.ts) and the pane-host callbacks. One instance serves
 * every window; state is per browser id — a live CDP attachment, the console/network ring buffers
 * (filled from CDP events from the moment of first attach), the download-block notes, and the
 * previous snapshot's fingerprint index that `*[new]` markers diff against.
 */
import { ActTurns, DESIGN_EDIT_PROPS, type DesignAsk, type DesignCompare, type DesignEdit, type DesignReread, type DesignPending, type DesignTheme, DOWNLOAD_GRANT_TTL_MS, GENERATED_PASSWORD_LENGTH, INCOGNITO_AGENT_REFUSAL, MAX_ELEMENT_CHIPS, UPLOAD_ARM_WINDOW_MS, normalizeOrigin, paneNotOpenError, paneNotPaintingError, BrowserActorSchema, type BrowserAction, type BrowserActor, type BrowserLoadError, type BrowserActResult, type BrowserCredential, type BrowserFillCredentialResult, type BrowserPageActivity, type BrowserSnapshotResult, type BrowserReadResult, type BrowserScreenshotResult, type BrowserDescribeResult, type BrowserDismissDialogResult, type BrowserDownloadResult, type BrowserUploadFile, type BrowserUploadResult, PICK_DEVICE_ID_MAX, PICK_NAME_MAX, PICK_TEXT_MAX, PICK_TITLE_MAX, PICK_URL_MAX, type BrowserPickedElement, type BrowserReadKind, type PaneHealth, type SiteCredential, type AgentFillKind, untilDeadline } from "@realm/contracts";
import { isAbsolute } from "node:path";
import { missedCodeError, type CodeWait } from "./security-codes";
import { CLEAR_DESIGN_COMPARE_JS, CLEAR_DESIGN_SELECTION_JS, DESIGN_ASK_BINDING, DESIGN_COMPARE_BINDING, designCompareScript, designDotsScript, designEditScript, designPendingScript, designSelectionScript, inspectSelector, ANNOTATE_BINDING, CODE_FIELD_JS, DEFAULT_AGENT_ACCENT, PICK_BINDING, REMOVE_REF_BOXES_JS, armAnnotate, armElementPick, buildSnapshot, cancelFileChooser, captureAnnotated, describeElement, describePick, disarmAnnotate, disarmElementPick, hideCodes, markAct, performAct, performCodeFill, performFillCredential, performUpload, readPageFields, readPageText, refBoxes, refBoxesScript, refLegend, resolveAnnotatedNode, resolvePickedNode, setFileChooserInterception, type CdpSend, type InterceptedChooser, type SnapshotIndex, type CredentialFill } from "./browser-agent";
import type { CredentialAuditEntry } from "./secret-store";
import { credentialSiteMatch } from "./password-match";
import { handoffAllows, isIdentityProvider, sentBy } from "./identity-providers";
import { CursorSlots, cursorIdentity, type CursorIdentity } from "./agent-cursor";
import { bothReads, readSecretRects, type SecretFields } from "./phone-frame";
import { axElementAt, readAxSnapshot } from "./device-ax";

/**
 * The picker's payload: where in the picked element the click landed, normalized to that element's
 * box. Anything unparseable is null rather than a throw — the binding is reachable only from Realm's
 * own injected script, but a pane armed before an update sends the older `"1"`, and that pick should
 * still resolve to its DOM element rather than failing.
 *
 * Out-of-range values are dropped too: a point outside 0..1 did not come from inside the element,
 * and clamping it would resolve a device pick to whatever sits at the edge of the screen.
 */
export type PickPoint = { x: number; y: number; surface: { x: number; y: number; w: number; h: number } | null };

export function parsePickAdds(payload: string): boolean {
  try { return (JSON.parse(payload) as { adds?: unknown })?.adds === true; } catch { return false; }
}

export function parsePickPoint(payload: string): PickPoint | null {
  try {
    const v = JSON.parse(payload) as { x?: unknown; y?: unknown; surface?: unknown };
    const x = v?.x, y = v?.y;
    if (typeof x !== "number" || typeof y !== "number") return null;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y, surface: parseSurface(v?.surface) };
  } catch {
    return null;
  }
}

/** The stream surface's box, or null when the click was not over one. A surface with no area is null
 *  too: it is what a device frame is divided by, and dividing by it would produce Infinity. */
function parseSurface(v: unknown): PickPoint["surface"] {
  const s = v as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | null;
  if (!s || typeof s !== "object") return null;
  const nums = [s.x, s.y, s.w, s.h];
  if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const box = { x: s.x as number, y: s.y as number, w: s.w as number, h: s.h as number };
  return box.w > 0 && box.h > 0 ? box : null;
}

/**
 * How an annotate session ended (Plan 26 W7d). `sent` carries every pin, in the order they were made,
 * and the page as it looked with the pins drawn; `left` is the page navigating out from under them,
 * which takes the pins with it and is worth saying, unlike a close the user chose.
 */
export type AnnotateOutcome =
  | { outcome: "sent"; elements: BrowserPickedElement[]; png: Uint8Array | null }
  | { outcome: "closed" }
  | { outcome: "left" };

/** One annotate session on one view. `queue` orders the page's reports: each pin is resolved before
 *  the next report is read, so a Send that arrives right behind a click still includes that pin. */
type AnnotateSession = {
  browserId: string;
  pins: { n: number; element: BrowserPickedElement }[];
  queue: Promise<void>;
  finish: (o: AnnotateOutcome) => void;
};

/** Device strings are the device's own and travel into a prompt like every other picked field. */
const clipField = (v: string, max = PICK_NAME_MAX): string => (v.length > max ? v.slice(0, max) : v);

/** The thin CDP surface browser-pane.ts implements over `webContents.debugger`. `onEvent`'s
 *  unsubscribe is never needed here — a binding dies with its view, taking the listener with it. */
export type CdpBinding = {
  send: CdpSend;
  onEvent(cb: (method: string, params: unknown) => void): void;
};

export type BrowserAgentHostDeps = {
  /** Attach (or fail with null) to the live view for this browser id. Called once per attachment;
   *  the host caches the binding until an op fails against a dead view. */
  attach(browserId: string): CdpBinding | null;
  /** The view's page, brought back first if it was discarded for memory and loaded far enough to read
   *  (`BrowserPaneHost.revivedPage`). Absent, a step runs on whatever the view has. */
  revived?(browserId: string): Promise<void>;
  /** Settled once a view a window is opening for (`PaneWindows`) is made, or the wait runs out. */
  mounting?(browserId: string): Promise<void>;
  /** An agent typed into this view's page — keys, inserted text, a filled sign-in: what it typed is
   *  the page's state now, and the page is not to be discarded for memory (`TypedSince`). */
  typed?(browserId: string): void;
  /** Is the pane's view currently alive? Gates the cache — a destroyed view's binding is dropped.
   *  True for a RETAINED view too: a browser whose space is off screen is still drivable. */
  hasView(browserId: string): boolean;
  /** Whether the view's page still answers, reloading it when its renderer crashed
   *  (`checkPaneHealth`). Absent, a pane with a view is taken to be `ok`. */
  health?(browserId: string): Promise<PaneHealth>;
  /** End the view's renderer, so the navigation after it loads in a new one rather than queueing
   *  behind a page that is not answering. Asked only by a `navigate` on a pane marked unresponsive. */
  endRenderer?(browserId: string): Promise<void>;
  /** This view is in use right now. `BrowserPaneHost.touch` — it keeps the off-screen budget from
   *  evicting a browser an agent is working in while the user reads something in another space. */
  touch(browserId: string): void;
  /** BrowserPaneHost.navigate — the SAME normalization + allowlist every other navigation obeys. */
  navigate(browserId: string, url: string): string | null;
  /** Trustworthy page identity (webContents.getURL/getTitle — never page-authored text), whether
   *  the page is still loading (`isLoading()`, the pane's own spinner), why it did not load, and the
   *  addresses of the popup windows it has open (a sign-in, mostly), and the origins the page was
   *  reached through (`ArrivalChain`). */
  pageState(browserId: string): { url: string; title: string; loading?: boolean; error?: BrowserLoadError | null; popups?: string[]; arrival?: readonly string[] } | null;
  /** Whether an origin is a known sign-in provider's (`isIdentityProvider`). A test seam, and how a
   *  live check adds its local stand-in; the module's own list otherwise. */
  identityProvider?(origin: string): boolean;
  /** The new tabs the page opened since it was last asked, waiting up to `waitMs` for one still being
   *  made (`BrowserPaneHost.takeOpenedTabs`). Absent, a page is taken to open none. */
  takeOpenedTabs?(browserId: string, waitMs: number): Promise<{ browserId: string; url: string }[]>;
  /** The clock a page's network quiet is measured on. A test seam; `Date.now` otherwise. */
  now?: () => number;
  /** How long a screenshot waits for the page to paint. A test seam; `SCREENSHOT_TIMEOUT_MS` otherwise. */
  screenshotTimeoutMs?: number;
  /**
   * The encrypted secret store (`secret-store.ts`), for the `fillCredential` op alone.
   *
   * OPTIONAL, and its absence is a real state rather than a test convenience: when macOS will not
   * hand Realm an encryption key, `index.ts` builds no store, and every credential op then behaves
   * exactly as it does for a user who has enrolled nothing — an empty list and `no_credential`. What
   * it never does is fall back to some unencrypted path.
   *
   * Note the shape: `withCredentialValue` takes a callback and returns no value. This dependency
   * cannot hand the host a password even if the host asked.
   *
   * Every door names a PROFILE (Plan 27 Phase 2): saved sign-ins are a profile's own, and the op
   * carries the profile of the calling session's space, which realm-server resolved.
   */
  secrets?: {
    /** The sign-ins an agent in `spaceId` is offered: the profile's own and that team's (the team
     *  vault). Null is a caller that cannot say its space, and is offered the profile's own alone. */
    listCredentials(profileId: string, spaceId: string | null): BrowserCredential[];
    getCredential(profileId: string, id: string): BrowserCredential | null;
    withCredentialValue(
      profileId: string,
      id: string,
      use: (value: string) => Promise<void>,
      scope: { spaceId: string | null },
    ): Promise<{ ok: true } | { ok: false; refused: "no_credential" | "no_presence" }>;
    /** Mint a password for an origin, keep it, and type it — the generated half of the fill op. Same
     *  callback shape as `withCredentialValue`, so this dependency cannot hand the host the password
     *  it just created either; what comes back is the metadata row, which is what the agent needs to
     *  fill the same new value again into a confirm field. The row is the named profile's own. */
    withGeneratedCredentialValue(
      profileId: string,
      input: { origin: string; username: string; label: string; length: number; symbols: boolean },
      use: (value: string) => Promise<void>,
    ): Promise<{ ok: true; credential: BrowserCredential } | { ok: false; refused: "no_store" | "no_presence" }>;
    audit(entry: CredentialAuditEntry): void;
    /** The passwords offered on one page — the profile's, its team's, and the login keychain's — exact
     *  origin first, then the rest of the site, each saying whether an agent has "Always allow" there. */
    credentialsForSite?(profileId: string, spaceId: string | null, origin: string): SiteCredential[];
    /** Read the login keychain's list again when it is stale, before a listing. */
    refreshKeychain?(): Promise<void>;
    /** Keep the person's "Always allow" from a fill's card: this password, on this exact origin. */
    setFillAllow?(profileId: string, credentialId: string, origin: string): boolean;
    /** Whether the person said "Always allow" for this password on this exact origin. */
    fillAllowed?(profileId: string, credentialId: string, origin: string): boolean;
  };
  /**
   * Whose pane this is: the profile main gave the view's partition to, or null when there is no
   * view. A fill puts a profile's secret into a page, so the page must be that profile's — the
   * session's space and the pane are checked against each other here rather than trusted to agree.
   */
  profileOf?(browserId: string): string | null;
  /** Is this an incognito tab? Every agent op on one is refused, behind the server's own refusal.
   *  The person's picker and design mode are not agent ops and keep working. */
  incognito?(browserId: string): boolean;
  /**
   * The download governor (`downloads.ts`), for the `download` op alone. Optional for the same reason
   * `secrets` is: absent means every download stays blocked, which is the resting state anyway.
   */
  downloads?: {
    run(
      browserId: string,
      grant: { origin: string; dir: string; expiresAt: number },
      click: () => Promise<{ ok: boolean; error?: string }>,
    ): Promise<BrowserDownloadResult>;
  };
  /**
   * Read a file off disk, for the `upload` op alone — and only for its DROP route, where the bytes
   * have to be materialized inside the page. The other two routes hand Chromium a path and the
   * browser process opens it, which is why this is not on the hot path.
   *
   * Optional for the same reason `secrets` and `downloads` are: a harness without it simply cannot
   * take the drop route, and says so, rather than falling back to something less careful. Every
   * path reaching this has already been resolved, symlink-checked, confined and approved
   * server-side — this dependency is a reader, not a gate, and must never become one, because a
   * second place that decides which files are legal is a second place that can disagree.
   */
  readFile?(path: string): Promise<Uint8Array>;
  /**
   * Security codes (`security-codes.ts`), for the `codesEnabled` and `fillCode` ops alone. Absent is
   * the same answer as the switch being off: nothing is read and nothing is filled.
   */
  codes?: { enabled(): boolean; waitFor(origin: string, o: { signal?: AbortSignal }): Promise<CodeWait> };
  /**
   * Paint `fields` over in a JPEG screenshot (base64), as the phone's picture is covered; null when it
   * cannot. Absent is the same answer: a screenshot with a secret field in it is then not taken.
   */
  coverShot?(jpeg: string, fields: SecretFields): string | null;
  /** Let agents finish sign-ins (`agent-signins.ts`): the switch, and the log of agent fills Settings
   *  lists. Absent is the switch off, with nothing logged. */
  signins?: { enabled(): boolean; record(fill: { site: string; kind: AgentFillKind; sessionId: string | null }): void };
};

/** Who a fill was for, as realm-server named it: the asking session's space. */
type FillWho = { spaceId?: string };
function fillWho(params: Record<string, unknown>): FillWho {
  return typeof params.spaceId === "string" && params.spaceId ? { spaceId: params.spaceId } : {};
}

/** The agent's session a fill was for, as realm-server named it, for the log Settings lists. */
function fillSession(params: Record<string, unknown>): string | null {
  return typeof params.sessionId === "string" && params.sessionId ? params.sessionId : null;
}

/** Executor refusals → audit outcomes. `password` is absent because a fill cannot produce it (that
 *  refusal belongs to `act`), and an unmapped code degrades to `error` rather than inventing a row. */
const FILL_OUTCOMES: Partial<Record<string, CredentialAuditEntry["outcome"]>> = {
  origin_mismatch: "origin_mismatch", no_credential: "no_credential", no_store: "no_store",
  no_presence: "no_presence",
};

const CONSOLE_MAX = 200;
const NETWORK_MAX = 150;
/** A request still open after this long is a stream or a long poll — an EventSource, a chat socket's
 *  fallback — which a page keeps open for as long as it is up. Counting it would call the page busy
 *  forever, so it stops counting as in flight. */
const REQUEST_STALE_MS = 10_000;
/** The requests a page waits on to change what it shows: a document, and data it fetches. An image,
 *  a font or a stylesheet arriving late changes nothing anyone clicks, and a page that never finishes
 *  loading one — a slow tracker's pixel, a broken image — would otherwise never be at rest. */
const WAITED_ON = new Set(["Document", "XHR", "Fetch"]);
/** How many open requests one view keeps track of before forgetting the oldest. */
const REQUESTS_MAX = 500;

/** How long an act waits, after a successful click, to see whether it opened a file chooser. Short
 *  enough to be invisible to a person and to a twenty-step batch; long enough for the renderer to
 *  dispatch the click handler and for the CDP event to cross the debugger. */
const CHOOSER_SETTLE_MS = 150;
/** How long an act waits for a tab its click asked for to be made, so the act's answer can name it. */
const TAB_SETTLE_MS = 2_000;
/** How long a screenshot waits for a frame. A page on screen captures in well under a second; one that
 *  is not on screen never does, and this is how long it takes to say so. */
const SCREENSHOT_TIMEOUT_MS = 5_000;

type Attached = {
  binding: CdpBinding;
  designScripts?: { url: string; maps: Set<string> };
  consoleLines: string[];
  network: Map<string, { method: string; url: string; status?: number; mimeType?: string; failed?: string }>;
  networkOrder: string[];
  /** The requests the page waits on (`WAITED_ON`) that it has open, by id, with when each started —
   *  what `pageActivity` counts. Kept apart from the log above, which keeps a request long after it
   *  finished. */
  open: Map<string, number>;
  /** When one of those last started or finished, or when Realm attached if none has. */
  networkAt: number;
  lastSnapshot: SnapshotIndex | null;
  /** Resolver for the pick currently armed on this view, if any — see `pickElement`. */
  pick: ((ref: number | null) => void) | null;
  /** Where in the picked element the click landed, normalized to that element's own box. Null when
   *  the page reported no point (a pane armed by an older injected script, or a zero-sized element).
   *  Only a streamed device surface needs it — see `device-ax.ts`. */
  pickPoint: PickPoint | null;
  /** The last pick's click held Shift: design mode adds the element to the selection. */
  pickAdds: boolean;
  /** Bumped by every `pickElement`, so a superseded call can tell it no longer owns inspect mode. */
  pickGen: number;
  /** The annotate session armed on this view, if any — see `annotate`. */
  annotate: AnnotateSession | null;
  /** Bumped by every `annotate`, for `pickGen`'s reason. */
  annotateGen: number;
  /** File-chooser interception state for this view — see `FileChooserState`. */
  chooser: FileChooserState;
  /** Resolver for the renderer waiting on the page's design Ask — see `waitDesignAsk`. */
  designAsk?: ((ask: DesignAsk | null) => void) | null;
  /** Resolver for the renderer waiting on Compare to leave the page — see `waitDesignCompare`. */
  designCompare?: ((left: boolean) => void) | null;
  /** The picture Compare last laid over this page, so a redraw sends it only when it changes. */
  compareImage?: string | null;
  /** The session whose agent is putting input into this page, and until when that counts: open-ended
   *  while its act runs, `AGENT_INPUT_GRACE_MS` after. The design Ask box is IN the page, so an agent
   *  act can submit it; an Ask submitted meanwhile is that session's, not the person's. */
  agentInput?: { sessionId: string; until: number } | null;
};

/** How long after an agent's act on a page an Ask submitted there still counts as the agent's. The
 *  binding call an act's Enter sets off arrives on the same CDP connection before the act's answer,
 *  so this only covers a page that defers its submit. */
const AGENT_INPUT_GRACE_MS = 1_000;

/** What a person calls an element on the selection's tag and Ask chip: the mock's "Button", not `#trial`. */
const DESIGN_TAG_NAMES: Record<string, string> = { a: "Link", button: "Button", p: "Text", img: "Image", ul: "List", li: "List item", nav: "Navigation", input: "Input", span: "Text" };

function parseDesignAsk(payload: string): DesignAsk | null {
  try {
    const v = JSON.parse(payload) as { action?: unknown; prompt?: unknown };
    if (v.action === "stop") return { action: "stop" };
    if ((v.action === "apply" || v.action === "prompter" || v.action === "comment") && typeof v.prompt === "string" && v.prompt.trim() && v.prompt.length <= 32_768) return { action: v.action, prompt: v.prompt.trim() };
  } catch { /* not the Ask's */ }
  return null;
}

/**
 * What this pane knows about file choosers.
 *
 * The invariant the whole upload feature rests on: **a file chooser opened by an agent's click is
 * INTERCEPTED, never shown.** macOS's open panel is modal and unreachable from CDP, so a pane that
 * shows one is a pane the agent has taken away from its user until they come back and dismiss it by
 * hand. Interception is armed before any click that could open one and disarmed afterwards, so the
 * USER's own clicks still get a real panel — interception is a property of the page, and a pane left
 * permanently armed is one where the human's own "Choose files" button silently does nothing.
 *
 *   - `armed` — interception is on right now.
 *   - `disarmAt` / `timer` — the deadline the post-click window expires at. Extended rather than
 *     stacked, so twenty clicks in a batch hold one timer, not twenty.
 *   - `pending` — a chooser that WAS intercepted and has not been answered. The page is waiting on
 *     that node; `browser_upload` fills it and `browser_dismiss_dialog` cancels it. Interception
 *     stays armed while one is pending, because disarming would not un-intercept it and the next
 *     click would open a native panel on top of a page already waiting for files.
 *   - `waiters` — everyone waiting on the next `Page.fileChooserOpened`: a `browser_upload` that
 *     clicked, and every act checking whether its click opened one. Several agents can act on one
 *     pane at once, so each wait has its own entry; with one slot, a second wait replaced the first
 *     and the first never settled (#740). Called with `false` when the view is gone.
 */
type FileChooserState = {
  armed: boolean;
  disarmAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  pending: InterceptedChooser | null;
  waiters: Set<(opened: boolean) => void>;
};

const newChooserState = (): FileChooserState => ({ armed: false, disarmAt: 0, timer: null, pending: null, waiters: new Set() });

export class BrowserAgentHost {
  private readonly attached = new Map<string, Attached>();
  /** Per view, the refs a password was typed into, by the agent's fill or the person's menu. Kept
   *  off `Attached`, which is dropped and re-made while the page (and its node ids) lives on. */
  private readonly filledSecrets = new Map<string, Set<number>>();
  /** Per view, the security codes Realm typed into it. Every snapshot and read of the view has them
   *  taken out (`hideCodes`): the page may draw the code as text, submit it in a URL or log it, and an
   *  agent may copy it into a field of its own. */
  private readonly filledCodes = new Map<string, Set<string>>();
  /** Per view, the fill waiting for its code to arrive, so an interrupted turn can stop it. */
  private readonly codeWaits = new Map<string, AbortController>();

  /**
   * The theme accent every mark this host draws inside a page is painted in — the action ring, the
   * agent cursor, the controlled-screen frame and the annotated screenshot's ref boxes. The picker,
   * annotate and design mode are handed the window's accent with each call and use this only when
   * none comes.
   *
   * Held here, once, rather than per browser id: the theme is app-wide (`--accent` on each window's
   * `:root` comes from the same theme) and this one host serves every window, so a per-view cache
   * would be N copies of one value with N chances to drift. Pushed from each window's `ThemeBridge`
   * once its store has booted, because a page carries none of Realm's CSS and cannot be asked; main
   * takes it only from windows with panes (`page-accent.ts`). The default stands in until the first
   * push.
   */
  private accent = DEFAULT_AGENT_ACCENT;

  /** Per view, which colour each session's cursor holds (`CursorSlots`). */
  private readonly cursorSlots = new Map<string, CursorSlots>();

  /**
   * Per view, the act in progress. Acts on one page take turns: each one's marks, its scroll into
   * view and its input events run under this lease, because a second session's scroll landing
   * between another's geometry read and its click would send that click somewhere else. What runs
   * at once is what the page animates on its own clock after the lease is handed on: each cursor's
   * glide, its press, its pill and its idle-out.
   *
   * A turn is bounded by its op's deadline, the moment the server stops waiting and tells the agent
   * the act failed. A click that opens `alert()` is the case: Chromium holds the input event until
   * the dialog is answered, so without the bound every act queued behind it would wait out the
   * server and then all fire together when the dialog closed, each one reported as failed.
   */
  private readonly actTurns = new ActTurns(ACT_QUEUE_EXPIRED);

  constructor(private readonly d: BrowserAgentHostDeps) {}

  private readonly isProvider = (origin: string): boolean => (this.d.identityProvider ?? isIdentityProvider)(origin);

  private arrivalOf(browserId: string): readonly string[] {
    return this.d.pageState(browserId)?.arrival ?? [];
  }

  /** The cursor an act on this view is drawn as: its session's own, or one nobody named. */
  private cursorFor(browserId: string, rawActor: unknown): CursorIdentity {
    const parsed = BrowserActorSchema.safeParse(rawActor);
    const actor: BrowserActor | null = parsed.success ? parsed.data : null;
    let slots = this.cursorSlots.get(browserId);
    if (!slots) { slots = new CursorSlots(this.d.now); this.cursorSlots.set(browserId, slots); }
    return cursorIdentity(actor, slots.take(actor?.sessionId ?? "", actor?.agentKind), this.accent);
  }

  /**
   * Run `fn` in this view's next turn (`ActTurns`). `fn` is handed a `send` that refuses past the
   * deadline, so an act that stalls part-way sends nothing more once the server has stopped waiting.
   * The pane is looked up when the turn comes, so a pane closed while an act waited refuses it.
   */
  private withActLease<T>(browserId: string, deadline: number | undefined, rawActor: unknown, fn: (entry: Attached, send: CdpSend) => Promise<T>): Promise<T> {
    const parsed = BrowserActorSchema.safeParse(rawActor);
    const sessionId = parsed.success ? parsed.data.sessionId : "";
    return this.actTurns.take(browserId, deadline, async () => {
      const entry = this.ensure(browserId);
      const mine = { sessionId, until: Number.POSITIVE_INFINITY };
      entry.agentInput = mine;
      try {
        return await fn(entry, untilDeadline(entry.binding.send, deadline));
      } finally {
        // Only this act's mark is narrowed to the grace: an act a deadline handed the pane to keeps its own.
        if (entry.agentInput === mine) entry.agentInput = { sessionId, until: Date.now() + AGENT_INPUT_GRACE_MS };
      }
    });
  }

  /** The renderer's theme changed. Fire-and-forget from the renderer's side: nothing waits on the
   *  colour, and an act that lands a frame ahead of it is drawn in the previous accent, not wrongly. */
  setAccent(accent: string): void {
    if (accent) this.accent = accent;
  }

  /** A download was blocked on this browser's view (main cancels ALL downloads on the browser
   *  partition — the W3 hard block). Lands in the console buffer so `browser_read console` shows it. */
  noteBlockedDownload(browserId: string, url: string): void {
    const entry = this.attached.get(browserId);
    if (entry) pushRing(entry.consoleLines, `[realm] download blocked (downloads are disabled for agent-driven browsing): ${url}`, CONSOLE_MAX);
  }

  /** A password went into this node: its value stays out of every snapshot and field read of the
   *  view, whatever type the page gives the field afterwards. */
  secretFilled(browserId: string, ref: number): void {
    let refs = this.filledSecrets.get(browserId);
    if (!refs) this.filledSecrets.set(browserId, refs = new Set());
    refs.add(ref);
  }

  /** A security code went into these nodes: they are kept as `secretFilled` keeps a password's, and
   *  the code itself out of everything an agent reads of the view. */
  codeFilled(browserId: string, refs: readonly number[], code: string): void {
    for (const ref of refs) this.secretFilled(browserId, ref);
    let codes = this.filledCodes.get(browserId);
    if (!codes) this.filledCodes.set(browserId, codes = new Set());
    codes.add(code);
  }

  /** `value` with this view's filled codes taken out. */
  private hideFilledCodes<T>(browserId: string, value: T): T {
    return hideCodes(value, [...this.filledCodes.get(browserId) ?? []]);
  }

  /** The pane's view is gone — drop its attachment and buffers. Snapshot indexes die with the view:
   *  a fresh view is a fresh page, and stale [new] markers would lie about it. */
  release(browserId: string): void {
    this.filledSecrets.delete(browserId);
    this.filledCodes.delete(browserId);
    // A pick armed on a view that just died resolves EMPTY rather than hanging: the renderer awaits
    // this promise to un-arm its button, and a pane closed mid-pick would otherwise leave the button
    // lit for a view that no longer exists.
    const entry = this.attached.get(browserId);
    entry?.pick?.(null);
    if (entry?.annotate) this.finishAnnotate(entry, { outcome: "closed" });
    entry?.designCompare?.(false);
    // Chooser waits on a dead view resolve empty rather than hanging out their timeouts, and the
    // disarm timer is cleared — it would otherwise fire against a binding whose view is gone.
    if (entry) {
      this.clearChooserTimer(entry);
      entry.chooser.pending = null;
      for (const wake of [...entry.chooser.waiters]) wake(false);
    }
    this.attached.delete(browserId);
    this.cursorSlots.delete(browserId);
  }

  /**
   * Arm the element picker on this view and resolve with what the USER clicked — or null if they
   * cancelled, the page navigated out from under them, or the pane closed first.
   *
   * Deliberately NOT a `handleOp` case, and so deliberately not on `BROWSER_HOST_OPS`: every op on
   * that bridge is something an agent asked realm-server for, and this is the opposite direction —
   * a human pointing at something on their own screen. Routing it through the agent bridge would
   * have put "take over the user's cursor and consume their next click" one allowlist entry away
   * from a tool call. It reaches main over the pane's plain IPC instead, the same channel (and for
   * the same reason) as `saveDownload`: a call arriving there is consent the page cannot forge.
   *
   * One pick at a time per view — re-arming settles the previous one empty, so a double-press of the
   * toolbar button leaves exactly one live promise rather than two racing for the same click.
   */
  async pickElement(browserId: string, accent?: string, design?: DesignTheme, model?: string, selected: string[] = []): Promise<BrowserPickedElement | null> {
    if (!this.d.hasView(browserId)) return null;
    const entry = this.ensure(browserId);
    const gen = ++entry.pickGen;
    entry.pick?.(null);
    // One mode at a time: a pick over a page with pins on it would be two overlays answering one click.
    if (entry.annotate) { this.finishAnnotate(entry, { outcome: "closed" }); await disarmAnnotate(entry.binding.send); }
    const ref = await new Promise<number | null>((resolve) => {
      entry.pick = resolve;
      void armElementPick(entry.binding.send, accent ?? this.accent, design).catch(() => this.settlePick(entry, null));
    });
    // A later `pickElement` has taken the view over — it owns inspect mode now, and disarming from
    // here would switch off the picker the user has just re-armed.
    if (entry.pickGen !== gen) return null;
    await disarmElementPick(entry.binding.send);
    if (ref === null) return null;
    const adds = entry.pickAdds;
    const found = await this.pickedElement(entry, browserId, ref, entry.pickPoint, true);
    const picked = found && adds ? { ...found, adds } : found;
    // Design mode keeps what was clicked drawn on the page: the hover picker has just taken itself
    // down, and the selection is a separate host that stays until the next pick or `cancelPick`.
    if (design && picked?.inspection && picked.selector) {
      const tag = picked.tag.toLowerCase();
      const name = /^h[1-6]$/.test(tag) ? "Heading" : DESIGN_TAG_NAMES[tag] ?? (tag ? tag[0]!.toUpperCase() + tag.slice(1) : "Element");
      await entry.binding.send("Runtime.addBinding", { name: DESIGN_ASK_BINDING }).catch(() => {});
      await entry.binding.send("Runtime.evaluate", { expression: designSelectionScript({ selector: picked.selector, name, parents: picked.inspection.parents, accent: accent ?? this.accent, theme: design, model, others: adds ? selected : [] }) }).catch(() => {});
    }
    return picked;
  }

  /** A resolved ref → the element a prompt carries. Shared by a pick and by every annotate pin, so the
   *  two are described, clipped and upgraded to a device element in exactly one way. */
  private async pickedElement(entry: Attached, browserId: string, ref: number, point: PickPoint | null, withSource = false): Promise<BrowserPickedElement | null> {
    const state = this.d.pageState(browserId);
    const picked = await describePick(entry.binding.send, ref, withSource ? (stack) => this.pickedSource(entry, stack) : undefined).catch(() => null);
    if (!picked) return null;
    // url/title come from the webContents rather than from the page's own words. That makes the URL's
    // ORIGIN trustworthy and nothing else about either: `pushState` writes the path, `document.title`
    // writes the title. What they are not is unbounded, which is what the clip below is for.
    // Clipped here rather than at the schema, which rejects: this is the last point that knows the
    // difference between "a page made its title enormous" and "this did not come from the picker".
    const url = (state?.url ?? "").slice(0, PICK_URL_MAX);
    const base: BrowserPickedElement = { ...picked, url, title: (state?.title ?? "").slice(0, PICK_TITLE_MAX) };
    return (await this.asDeviceElement(base, url, point)) ?? base;
  }

  private async pickedSource(entry: Attached, stack: string) {
    const frame = reactCreationFrame(stack);
    if (!frame || entry.designScripts) return null;
    const scripts = { url: frame.url, maps: new Set<string>() };
    entry.designScripts = scripts;
    try {
      await entry.binding.send("Debugger.enable");
      if (scripts.maps.size !== 1) return null;
      return await mapDesignSource(entry.binding.send, frame, [...scripts.maps][0]!);
    } finally {
      await entry.binding.send("Debugger.disable").catch(() => {});
      delete entry.designScripts;
    }
  }

  /**
   * Annotate (Plan 26 W7d): the picker kept armed. Resolves when the user presses Send in the page's
   * toolbar — with every pin and a capture of the page showing them — or when the session ends without
   * a send: the toolbar's close or Escape, the pane closing, a pick taking the view, the page navigating.
   *
   * Off the agent bridge for `pickElement`'s reason: this is a person pointing at their own screen, and
   * it reaches main over the pane's own IPC. At most `MAX_ELEMENT_CHIPS` pins, because a message carries
   * no more elements than that however many tokens stand for them; the page says so at the limit.
   */
  async annotate(browserId: string, accent?: string): Promise<AnnotateOutcome> {
    if (!this.d.hasView(browserId)) return { outcome: "closed" };
    const entry = this.ensure(browserId);
    const gen = ++entry.annotateGen;
    if (entry.pick) this.cancelPick(browserId);
    if (entry.annotate) this.finishAnnotate(entry, { outcome: "closed" });
    const outcome = await new Promise<AnnotateOutcome>((resolve) => {
      entry.annotate = { browserId, pins: [], queue: Promise.resolve(), finish: resolve };
      void armAnnotate(entry.binding.send, accent ?? this.accent, MAX_ELEMENT_CHIPS).catch(() => this.finishAnnotate(entry, { outcome: "closed" }));
    });
    // A later `annotate` owns the page now, and taking the overlay down would take ITS down. (A pick
    // that took the page has already taken this one's down itself.)
    if (entry.annotateGen === gen) await disarmAnnotate(entry.binding.send);
    return outcome;
  }

  /** Take annotate mode down without sending. The armed promise resolves `closed`. */
  cancelAnnotate(browserId: string): void {
    const entry = this.attached.get(browserId);
    if (!entry?.annotate) return;
    this.finishAnnotate(entry, { outcome: "closed" });
    void disarmAnnotate(entry.binding.send);
  }

  private finishAnnotate(entry: Attached, outcome: AnnotateOutcome): void {
    const session = entry.annotate;
    entry.annotate = null;
    session?.finish(outcome);
  }

  /** A report from the page's annotator. Read in order, through the session's queue. */
  private onAnnotate(entry: Attached, payload: string): void {
    const session = entry.annotate;
    if (!session) return;
    let msg: { type?: unknown; n?: unknown; x?: unknown; y?: unknown; surface?: unknown };
    try { msg = JSON.parse(payload) as typeof msg; } catch { return; }
    const live = () => entry.annotate === session;
    if (msg.type === "pin" && typeof msg.n === "number") {
      const n = msg.n;
      const point = parsePickPoint(JSON.stringify({ x: msg.x, y: msg.y, surface: msg.surface }));
      session.queue = session.queue.then(async () => {
        if (!live() || session.pins.length >= MAX_ELEMENT_CHIPS) return;
        const ref = await resolveAnnotatedNode(entry.binding.send, n);
        const element = ref === null ? null : await this.pickedElement(entry, session.browserId, ref, point);
        if (element && live()) session.pins.push({ n, element });
      });
    } else if (msg.type === "clear") {
      session.queue = session.queue.then(() => { if (live()) session.pins = []; });
    } else if (msg.type === "send") {
      session.queue = session.queue.then(async () => {
        if (!live() || session.pins.length === 0) return;
        const png = await captureAnnotated(entry.binding.send);
        if (!live()) return;
        const elements = [...session.pins].sort((a, b) => a.n - b.n).map((p) => p.element);
        this.finishAnnotate(entry, { outcome: "sent", elements, png });
      });
    } else if (msg.type === "close") {
      this.finishAnnotate(entry, { outcome: "closed" });
    }
  }

  /**
   * Upgrade a pick on a streamed device surface into the device element actually under the pointer.
   *
   * Gated on the picked node being a `canvas` or `img`, which is what a stream is drawn into — so an
   * ordinary page costs nothing and never probes anything. Only then is `/ax` asked, and only when it
   * answers with a tree containing that point does the pick change shape; every other path returns
   * null and the caller keeps the DOM element the user genuinely clicked.
   *
   * `role`, `name` and `rect` are overwritten because those three are what a chip is read from, and
   * "the canvas" is not what the user pointed at. `selector` and `html` are cleared rather than left
   * describing the surface: they would be true of the wrong thing.
   */
  private async asDeviceElement(el: BrowserPickedElement, url: string, point: PickPoint | null): Promise<BrowserPickedElement | null> {
    // Gated on the click having landed over a stream SURFACE, which is a fact only the page can
    // report: the picked element itself is routinely a transparent div the page lays over its canvas
    // (serve-sim does exactly that), so its tag says nothing about what was under the pointer. No
    // surface, no probe — an ordinary page never asks anything of the network.
    if (!point?.surface) return null;
    const origin = normalizeOrigin(url);
    if (!origin) return null;
    const snap = await readAxSnapshot(origin);
    if (!snap) return null;
    const hit = axElementAt(snap, point.x, point.y);
    if (!hit) return null;
    // The device's frame, put back into the pane's coordinates: `rect` means "where this is on
    // screen" everywhere else, and a chip whose rect was in device points would be the one field
    // measured in a different unit from all its neighbours.
    const scaleX = point.surface.w / snap.screen.width, scaleY = point.surface.h / snap.screen.height;
    return {
      ...el,
      role: clipField(hit.role || hit.type),
      name: clipField(hit.label),
      text: clipField(hit.value, PICK_TEXT_MAX),
      selector: "",
      html: "",
      rect: {
        x: point.surface.x + hit.frame.x * scaleX,
        y: point.surface.y + hit.frame.y * scaleY,
        w: hit.frame.width * scaleX,
        h: hit.frame.height * scaleY,
      },
      device: {
        id: clipField(hit.id, PICK_DEVICE_ID_MAX),
        path: clipField(hit.path, PICK_DEVICE_ID_MAX),
        enabled: hit.enabled !== false,
        frame: hit.frame,
        screen: snap.screen,
      },
    };
  }

  /** Dash the page-side selection, sweep light across it, and turn its Ask box into the running edit. */
  setDesignPending(browserId: string, pending: DesignPending | null): void {
    const entry = this.attached.get(browserId);
    if (entry) void entry.binding.send("Runtime.evaluate", { expression: designPendingScript(pending) }).catch(() => {});
  }

  /** Dot each element whose edits are pending, beside the selection. */
  setDesignDots(browserId: string, selectors: string[]): void {
    const entry = this.attached.get(browserId);
    if (entry) void entry.binding.send("Runtime.evaluate", { expression: designDotsScript(selectors) }).catch(() => {});
  }

  /**
   * The next thing the user does in the page's design Ask box: a prompt to apply or to hand to the
   * main prompter, or a stop. Null when the selection goes (`cancelPick`, a navigation) or another
   * wait takes over. Off the agent bridge for `pickElement`'s reason.
   */
  waitDesignAsk(browserId: string): Promise<DesignAsk | null> {
    const entry = this.attached.get(browserId);
    if (!entry) return Promise.resolve(null);
    entry.designAsk?.(null);
    return new Promise((resolve) => { entry.designAsk = resolve; });
  }

  /** The element `selector` finds, read off the page again; null when it is gone or nothing is attached. */
  async designInspect(browserId: string, selector: string): Promise<DesignReread | null> {
    const entry = this.attached.get(browserId);
    if (!entry) return null;
    return await inspectSelector(entry.binding.send, selector).catch(() => null);
  }

  /** An inspector edit, applied to the live page. False when the element is gone or nothing is attached. */
  async designEdit(browserId: string, selector: string, edits: DesignEdit[]): Promise<boolean> {
    const entry = this.attached.get(browserId);
    const allowed = new Set<string>(DESIGN_EDIT_PROPS);
    const clean = edits.filter((e) => (e.prop === "text" || allowed.has(e.prop)) && typeof e.value === "string" && e.value.length <= 4096);
    if (!entry || clean.length === 0) return false;
    const r = await entry.binding.send("Runtime.evaluate", { expression: designEditScript(selector, clean), returnByValue: true }).catch(() => null) as { result?: { value?: unknown } } | null;
    return r?.result?.value === true;
  }

  /**
   * Lays the design frame over the page (Overlay, Swipe), or takes it off with null. The picture is
   * sent into the page only when it is not the one already there.
   */
  async setDesignCompare(browserId: string, compare: DesignCompare | null): Promise<void> {
    const entry = this.attached.get(browserId) ?? (compare && this.d.hasView(browserId) ? this.ensure(browserId) : undefined);
    if (!entry) return;
    if (!compare) {
      entry.compareImage = null;
      await entry.binding.send("Runtime.evaluate", { expression: CLEAR_DESIGN_COMPARE_JS }).catch(() => {});
      return;
    }
    const { image, ...rest } = compare;
    const fresh = image !== undefined && image !== entry.compareImage;
    await entry.binding.send("Runtime.addBinding", { name: DESIGN_COMPARE_BINDING }).catch(() => {});
    const r = await entry.binding.send("Runtime.evaluate", { expression: designCompareScript(fresh ? compare : rest as DesignCompare) }).catch(() => null);
    if (r && fresh) entry.compareImage = image;
  }

  /** Resolves true when Escape takes Compare off the page, false when the page goes or another wait takes over. */
  waitDesignCompare(browserId: string): Promise<boolean> {
    const entry = this.attached.get(browserId);
    if (!entry) return Promise.resolve(false);
    entry.designCompare?.(false);
    return new Promise((resolve) => { entry.designCompare = resolve; });
  }

  private settleDesignCompare(entry: Attached, left: boolean): void {
    const resolve = entry.designCompare;
    entry.designCompare = null;
    resolve?.(left);
  }

  private settleDesignAsk(entry: Attached, ask: DesignAsk | null): void {
    const resolve = entry.designAsk;
    entry.designAsk = null;
    resolve?.(ask);
  }

  /** Take the picker down without a pick. The armed promise resolves null and the caller un-arms. */
  cancelPick(browserId: string): void {
    const entry = this.attached.get(browserId);
    if (!entry) return;
    const resolve = entry.pick;
    entry.pick = null;
    resolve?.(null);
    this.settleDesignAsk(entry, null);
    void disarmElementPick(entry.binding.send);
    void entry.binding.send("Runtime.evaluate", { expression: CLEAR_DESIGN_SELECTION_JS }).catch(() => {});
  }

  /** One bridge op. Throws with an agent-readable message on failure; the bridge relays it. */
  async handleOp(op: string, params: Record<string, unknown>, deadline?: number): Promise<unknown> {
    const browserId = String(params.browserId ?? "");
    if (browserId && this.d.incognito?.(browserId)) throw new Error(INCOGNITO_AGENT_REFUSAL);
    // A page given up for memory comes back on `about:blank` first; a step that read it then would
    // tell the agent the page is empty. `describe` answers from what was kept, and `navigate` loads a
    // page of its own, so neither waits; `paneHealth` asks about the view as it is.
    // A pane whose space's window is still opening for it is waited for, not refused as not open.
    if (browserId && op !== "describe" && op !== "paneHealth" && !this.d.hasView(browserId)) await this.d.mounting?.(browserId);
    if (browserId && op !== "describe" && op !== "navigate" && op !== "paneHealth" && this.d.hasView(browserId)) await this.d.revived?.(browserId);
    switch (op) {
      case "paneHealth": {
        const state: PaneHealth = this.d.hasView(browserId) ? (await this.d.health?.(browserId)) ?? "ok" : "gone";
        // A reloaded page is a new page: the old attachment's buffers and refs describe one that is gone.
        if (state === "restarted") this.release(browserId);
        return { state };
      }
      case "describe": {
        const state = this.d.pageState(browserId);
        if (!state || !this.d.hasView(browserId)) return { open: false, url: "", title: "", element: null } satisfies BrowserDescribeResult;
        let element: BrowserDescribeResult["element"] = null;
        if (typeof params.ref === "number") element = await this.describeElement(browserId, params.ref).catch(() => null);
        return { open: true, url: state.url, title: state.title, element, ...(state.error ? { loadError: state.error } : {}) } satisfies BrowserDescribeResult;
      }
      case "navigate": {
        if (params.restart === true) {
          await this.d.endRenderer?.(browserId);
          this.release(browserId);
        }
        // Straight to the pane host: normalization and the per-space origin allowlist live there,
        // shared with the address bar and page-initiated navigations. Null = refused/no view.
        return { url: this.d.navigate(browserId, String(params.url ?? "")) };
      }
      case "snapshot": {
        const entry = this.ensure(browserId);
        // Sampled before the capture: it is the state the page was in as the read began.
        const page = this.pageActivity(entry, browserId);
        // A page that did not load is Chromium's empty error document, and what the pane draws in its
        // place is Realm's own page, which is not in that DOM — so a capture would come back as a page
        // with nothing on it. The failure goes in its own field rather than into the page's text: it
        // is Realm's statement, and the text is the site's.
        const failed = this.d.pageState(browserId)?.error ?? null;
        if (failed) return { url: failed.url, title: "", text: "", elementCount: 0, elements: [], page, loadError: failed } satisfies BrowserSnapshotResult;
        const result = await buildSnapshot(entry.binding.send, entry.lastSnapshot, (params.scope ?? {}) as Parameters<typeof buildSnapshot>[2], this.filledSecrets.get(browserId));
        entry.lastSnapshot = result.index;
        const { index: _index, ...rest } = result;
        const wire: BrowserSnapshotResult = { ...rest, page };
        // A pending chooser is page state the tree cannot show — the input it belongs to is usually
        // the hidden one behind a styled button, so it has no box and is in no layout. The note is
        // how "a click of yours is still waiting for files" survives to the next snapshot, which is
        // where an agent that acted and moved on will actually look.
        if (entry.chooser.pending) {
          wire.text = `${wire.text}\n(a file chooser is open on this page and waiting — Realm intercepted it, so no macOS panel is on screen. browser_upload attaches files to it; browser_dismiss_dialog cancels it.)`;
        }
        // A popup is a window of its own, so nothing in this page's tree says it is there — and a page
        // that opened one is usually doing nothing until it answers. Origins only: a path is the page's
        // to write, and this note is Realm's.
        const popups = (this.d.pageState(browserId)?.popups ?? []).map((url) => normalizeOrigin(url) ?? "a blank page");
        if (popups.length > 0) {
          wire.text = `${wire.text}\n(this page has a popup window open over it, on ${popups.join(" and ")} — a sign-in, usually. Browser tools reach this page, not the popup, so what happens in it is for the person to do; when it is done it closes itself and this page carries on.)`;
        }
        const tabs = await this.openedTabsNote(browserId, 0);
        if (tabs) wire.text = `${wire.text}\n(this page opened ${tabs})`;
        return this.hideFilledCodes(browserId, wire);
      }
      case "read":
        return this.hideFilledCodes(browserId, await this.read(browserId, params));
      case "act": {
        this.ensure(browserId);
        // The action was schema-validated server-side; this cast is the two processes' contract.
        const action = params.action as BrowserAction;
        const who = this.cursorFor(browserId, params.actor);
        const acted = await this.withActLease(browserId, deadline, params.actor, async (entry, send) => {
          // Mark the act inside the page before performing it — the ring, the session's cursor and the
          // controlled-screen frame, in one evaluate. Only acts already PERMITTED reach this op (the
          // gate is server-side), so a mark never points at something that was refused; and `markAct`
          // swallows every failure — a page where it cannot draw acts anyway.
          await markAct(send, action, this.accent, who);
          /*
           * Arm file-chooser interception BEFORE a click or a key, and hold it for a short window
           * afterwards.
           *
           * Not an upload feature — a safety one, and the reason there is no `browser_act` that can
           * wedge a pane any more. Any click can be the one that opens a picker: a "Choose files"
           * button, a menu item, an `<input type=file>` reached with Enter. If that picker becomes a
           * native NSOpenPanel it is modal, CDP cannot see or close it, and the pane belongs to nobody
           * until a human dismisses it by hand. Armed, the same click yields `Page.fileChooserOpened`
           * — nothing appears on screen, the agent is told, and `browser_upload` or
           * `browser_dismiss_dialog` can answer it.
           *
           * The window is short (`UPLOAD_ARM_WINDOW_MS`) because interception belongs to the PAGE and
           * not to the caller: while it is on, the user's own click on a file input gets no panel
           * either. That race is real and it is the trade — a couple of seconds after an agent act, in
           * a pane the agent is visibly driving, against a class of unrecoverable wedge. `arm` is
           * awaited and the act is not: the ordering is what the property depends on.
           */
          if (action.kind === "click" || action.kind === "key") await this.armChooser(entry);
          const result = await performAct(send, action);
          // Whatever the method: inserted text sends no key event for the keyboard's own record to hear.
          if (result.ok && (action.kind === "type" || action.kind === "key")) this.d.typed?.(browserId);
          return this.withChooserNote(entry, result);
        });
        if (!acted.ok || (action.kind !== "click" && action.kind !== "key")) return acted;
        const tabs = await this.openedTabsNote(browserId, TAB_SETTLE_MS);
        return tabs ? { ...acted, detail: `${acted.detail} — that opened ${tabs}` } : acted;
      }
      /**
       * Attach files to a page (Plan 26). The gate, the path resolution, the symlink check, the
       * secret-path refusal and the user's approval all happened SERVER-side; what arrives here is a
       * list of absolute paths already vetted, and this op's whole job is to get them onto the right
       * node without the OS panel. `performUpload` picks the route; the seams below are the pieces
       * only this class can supply — the chooser's event plumbing and the disk.
       */
      case "upload": {
        this.ensure(browserId);
        const ref = Number(params.ref);
        const files = (params.files ?? []) as BrowserUploadFile[];
        if (!Array.isArray(files) || files.length === 0) {
          return { ok: false, error: "no files were given to attach" } satisfies BrowserUploadResult;
        }
        // An upload takes a turn like an act. Its click scrolls the target into view, which would
        // move another session's click; and while it waits for the chooser that click opens,
        // interception is held on, so another session's click on a file control would open a
        // chooser this upload took for its own.
        return this.withActLease(browserId, deadline, params.actor, (entry, send) => this.upload(entry, send, ref, files));
      }
      /**
       * Cancel an intercepted file chooser — the recovery valve for a click that turned out to open
       * a picker the agent did not want.
       *
       * Says plainly what it is and is not: it answers a chooser Realm INTERCEPTED, by telling the
       * page nothing was picked. There is no native panel to close, because interception is what
       * kept one from ever appearing; a panel that somehow reached the screen (a click in a window
       * with no interception armed, from before this pane was attached) is outside CDP's reach and
       * outside this op's, and the honest answer there is that the user has to dismiss it.
       */
      /** Whether Settings has security codes on. Asked before the card, so an agent learns the switch
       *  is off without a card being raised for a fill that could not happen. Reads no message. */
      case "codesEnabled":
        return { enabled: this.d.codes?.enabled() ?? false };
      case "signinsEnabled":
        return { enabled: this.d.signins?.enabled() ?? false };
      /**
       * Type the security code that just arrived into the code field at `ref` — after the person
       * approved this fill on its card, which is the only way realm-server sends this op. The code is
       * read HERE, after the approval, and goes from the read to the page's keys; the answer is that
       * it was filled, or why not, and never the code or its length.
       *
       * `ref` must be a code field by `CODE_FIELD_JS`, the same test the person's menu uses: filling
       * a code into some other field — a search box, a comment — is how an agent would read it back.
       * The fields it went into, and the code itself, are then kept out of everything an agent reads
       * of this pane, and the fields are covered in its screenshots.
       */
      case "fillCode": {
        const ref = Number(params.ref);
        const origin = normalizeOrigin(String(params.origin ?? ""));
        const codes = this.d.codes;
        if (!codes?.enabled()) return { ok: false, error: "security codes are off in Realm's Settings ▸ Passwords ▸ Security codes, so nothing was read or filled" } satisfies BrowserActResult;
        if (!origin) return { ok: false, refused: "origin_mismatch", error: "this pane is not on an http(s) page, so nothing was filled" } satisfies BrowserActResult;
        const entry = this.ensure(browserId);
        const send = entry.binding.send;
        const notCodeField = { ok: false, error: `ref=${ref} is not a one-time-code field, and Realm fills a code only into one — take a fresh browser_snapshot` } satisfies BrowserActResult;
        if (!(await codeTargets(send, ref))) return notCodeField;
        this.codeWaits.get(browserId)?.abort();
        const waiting = new AbortController();
        this.codeWaits.set(browserId, waiting);
        const started = Date.now();
        const wait = await codes.waitFor(origin, { signal: waiting.signal }).catch(() => null)
          .finally(() => { if (this.codeWaits.get(browserId) === waiting) this.codeWaits.delete(browserId); });
        if (!wait) return { ok: false, error: "Realm could not read Messages or Mail, so nothing was filled" } satisfies BrowserActResult;
        if (!wait.found) {
          return { ok: false, error: wait.cancelled ? "the wait for a code was cancelled, so nothing was filled" : missedCodeError(wait.miss, Date.now() - started) } satisfies BrowserActResult;
        }
        const found = wait.found;
        // The page had up to a minute and a half to redraw its field: found again, not reused.
        const targets = await codeTargets(send, ref);
        if (!targets) return notCodeField;
        const result = await performCodeFill(send, targets.objectIds, { origin, code: found.code });
        if (result.ok) {
          this.d.signins?.record({ site: origin, kind: "code", sessionId: fillSession(params) });
          this.codeFilled(browserId, targets.backendNodeIds, found.code);
          this.d.typed?.(browserId);
        }
        return result;
      }
      /** The fill's turn was interrupted: stop waiting for its code. Fills nothing, reads nothing. */
      case "fillCodeCancel":
        this.codeWaits.get(browserId)?.abort();
        return { cancelled: true };
      case "dismissDialog": {
        const entry = this.ensure(browserId);
        const pending = this.takePendingChooser(entry);
        await this.disarmChooser(entry);
        if (!pending) return { dismissed: false, detail: "no file chooser was open on this pane" } satisfies BrowserDismissDialogResult;
        await cancelFileChooser(entry.binding.send, pending.backendNodeId);
        return { dismissed: true, detail: "the file chooser was cancelled — the page was told nothing was picked" } satisfies BrowserDismissDialogResult;
      }
      /**
       * Saved sign-ins, METADATA ONLY — the `BrowserCredential` type has no value field, so this op
       * has nothing to redact. It exists because `fill_credential` takes a `credentialId` and the
       * agent needs some way to learn one; origin/username/label are the same facts the permission
       * card shows the user, typed by the user in Settings or, for a generated row, asked for by an
       * earlier approved fill. Neither is page-authored.
       */
      case "credentials": {
        // No profile named, no sign-ins: a call that cannot say whose it is asking for is answered as
        // a profile with nothing saved, never as somebody's.
        const profileId = typeof params.profileId === "string" ? params.profileId : "";
        const spaceId = typeof params.spaceId === "string" && params.spaceId ? params.spaceId : null;
        if (!profileId) return { credentials: [] };
        await this.d.secrets?.refreshKeychain?.().catch(() => {});
        // Named a pane: the passwords for the site that pane is on, by the pane's OWN url — never the
        // agent's say-so — and only if the pane is this profile's.
        if (browserId) {
          const origin = normalizeOrigin(this.d.pageState(browserId)?.url ?? "");
          const paneProfile = this.d.profileOf?.(browserId);
          if (!origin || (paneProfile !== undefined && paneProfile !== profileId)) return { origin, credentials: [] };
          const credentials = this.d.secrets?.credentialsForSite?.(profileId, spaceId, origin) ?? [];
          // On a sign-in provider a site redirected the pane to: that site's passwords too, each saying
          // whether the person let it through on this provider before.
          const sender = sentBy(this.arrivalOf(browserId), this.isProvider);
          if (!sender) return { origin, credentials };
          const sent = (this.d.secrets?.credentialsForSite?.(profileId, spaceId, sender) ?? [])
            .map((c) => ({ ...c, agentAllowed: this.d.secrets?.fillAllowed?.(profileId, c.id, origin) ?? false }));
          return { origin, credentials, handoff: { from: sender, credentials: sent } };
        }
        return { credentials: this.d.secrets?.listCredentials(profileId, spaceId) ?? [] };
      }
      /**
       * The person answered "Always allow" on a fill's card: keep it, for this password on this exact
       * origin. The card is what is skipped from then on; the unlock policy still applies to every
       * fill. realm-server sends this only from that answer, and main checks the password is the
       * profile's before anything is kept.
       */
      case "credentialAllow": {
        const profileId = typeof params.profileId === "string" ? params.profileId : "";
        const origin = normalizeOrigin(String(params.origin ?? ""));
        const id = String(params.credentialId ?? "");
        return { ok: !!profileId && !!origin && (this.d.secrets?.setFillAllow?.(profileId, id, origin) ?? false) };
      }
      /**
       * Fill a sign-in into `ref`: one the user enrolled, named by `credentialId`, or one the store
       * mints now for the origin the permission card named (`generate`). Every outcome writes an audit
       * line — including the refusals, which are the ones worth having a record of.
       *
       * Both routes resolve to a single `CredentialFill` before any CDP call, so the origin gate, the
       * presence check and the typing are literally the same code for the two. What differs is the one
       * closure that may see a value, and — for the generated route — that the credential does not
       * exist until that closure has run, which is why its id is settled afterwards.
       *
       * The enrolled route's lookup happens HERE rather than in the executor so an unknown id never
       * reaches CDP, and so the executor receives only the origin: the piece of the row it needs to
       * decide the gate, and nothing else.
       */
      case "fillCredential": {
        const ref = Number(params.ref);
        const profileId = typeof params.profileId === "string" ? params.profileId : "";
        // The calling session's space, as realm-server resolved it. A team's sign-in fills only in its
        // own space; the audit line names it too.
        const spaceId = typeof params.spaceId === "string" && params.spaceId ? params.spaceId : null;
        const who = fillWho(params);
        const store = this.d.secrets;
        const generate = readGenerate(params.generate);
        let fill: CredentialFill;
        let origin: string;
        /** The row the fill used, for the audit line and the result. Empty until a generated fill has
         *  actually minted one — an audit line for a credential that was never created would name an
         *  id nothing in Settings can be matched against. */
        let credentialId = "";
        // A pane of another profile is refused before anything reaches the page, on both routes: its
        // cookie jar is not the profile's whose secret this is — and a password minted into one
        // profile's store and typed into another's jar would be an account neither of them can find.
        // A call that names no profile is answered the same way: it cannot say whose store it means.
        const paneProfile = this.d.profileOf?.(browserId);
        const notThisProfile = !profileId || (paneProfile !== undefined && paneProfile !== profileId);
        if (generate) {
          // The origin comes from realm-server, which read it off this pane and put it on the card the
          // user approved. Re-normalized here, and checked against the LIVE page by the executor a
          // moment later: the card's origin and the filled origin are the same fact or nothing is
          // filled. A value that will not normalize refuses without reaching the page at all.
          const approved = normalizeOrigin(String(params.origin ?? ""));
          if (notThisProfile) {
            this.auditFill("", approved ?? "", "no_store", who);
            return { ok: false, refused: "no_store", error: "this pane belongs to another profile, so there is no store here to keep a new password in — none was generated or filled" } satisfies BrowserActResult;
          }
          if (!store || approved === null) {
            this.auditFill("", approved ?? "", "no_store", who);
            return { ok: false, refused: "no_store", error: "Realm has nowhere to keep a new password right now (macOS is not offering an encryption key), so none was generated or filled" } satisfies BrowserActResult;
          }
          origin = approved;
          fill = {
            origin,
            kind: "generated",
            reveal: async (type) => {
              const minted = await store.withGeneratedCredentialValue(profileId, { origin, ...generate }, type);
              if (!minted.ok) return minted;
              credentialId = minted.credential.id;
              // Deliberately not `minted`: the executor learns that the value was typed, never which
              // row it came from.
              return { ok: true };
            },
          };
        } else {
          const id = String(params.credentialId ?? "");
          const found = notThisProfile ? null : store?.getCredential(profileId, id) ?? null;
          // Another team's sign-in is answered as one that does not exist, before anything is asked.
          const credential = found && (found.spaceId === undefined || found.spaceId === spaceId) ? found : null;
          if (!store || !credential) {
            this.auditFill(id, "", "no_credential", who);
            return { ok: false, refused: "no_credential", error: "no saved sign-in is enrolled under that id — the user adds them in Realm's Settings, under Passwords" } satisfies BrowserActResult;
          }
          credentialId = credential.id;
          origin = credential.origin;
          // The card may have named another page of the same site (an imported password saved at
          // www.example.com, a sign-in at login.example.com). Then THAT origin is what the live page
          // must equal, exactly — the one the person approved — and the password must belong to its
          // site. A page origin that is not the same site is refused before anything is asked, unless
          // it is a sign-in provider the password's own site redirected this pane to.
          const approvedPage = params.pageOrigin === undefined ? null : normalizeOrigin(String(params.pageOrigin));
          if (approvedPage && approvedPage !== origin) {
            const arrival = this.arrivalOf(browserId);
            const handedOff = arrival.at(-1) === approvedPage && handoffAllows(origin, arrival, this.isProvider);
            if (credentialSiteMatch(origin, approvedPage) === null && !handedOff) {
              this.auditFill(credentialId, origin, "origin_mismatch", who);
              return { ok: false, refused: "origin_mismatch", error: `that saved sign-in is for ${origin}, which is not the same site as ${approvedPage} — nothing was filled` } satisfies BrowserActResult;
            }
            origin = approvedPage;
          }
          fill = { origin, kind: "saved", reveal: (type) => store.withCredentialValue(profileId, credential.id, type, { spaceId }) };
        }
        const entry = this.ensure(browserId);
        // No `markAct` here, unlike `act`. Every mark is drawn by evaluating script in the page, and
        // this is the one op where the page is about to receive a real secret — the moment to do the
        // least in it, not the most. No ring, no cursor, no frame. The permission card already told
        // the user which pane.
        let result: BrowserActResult;
        // Before typing: a fill that fails partway may still have put characters in the field.
        this.secretFilled(browserId, ref);
        try {
          result = await performFillCredential(entry.binding.send, ref, fill);
        } catch {
          // Bare, like the executor's own: a thrown CDP error can carry the characters it was
          // dispatching, and nothing about it may reach a tool result.
          this.auditFill(credentialId, origin, "error", who);
          return { ok: false, error: `the ${generate ? "new" : "saved"} sign-in could not be typed into that field` } satisfies BrowserActResult;
        }
        this.auditFill(credentialId, origin, result.ok ? (generate ? "generated" : "filled") : FILL_OUTCOMES[result.refused ?? "password"] ?? "error", who);
        if (result.ok) {
          this.d.typed?.(browserId);
          this.d.signins?.record({ site: origin, kind: generate ? "generated" : "password", sessionId: fillSession(params) });
        }
        // The id travels back only for a generated fill, and only as metadata: it is how the agent
        // fills this same new password into a confirm field without ever being told what it is.
        return result.ok && generate && credentialId
          ? { ...result, credentialId } satisfies BrowserFillCredentialResult
          : result;
      }
      /**
       * Download the file behind `ref`, into the directory the SERVER resolved from the space's
       * project or folder. The op is gated server-side like any other mutating act; what happens here is the
       * arm → click → await, with the grant's lifetime bounded by this op.
       *
       * `dir` arrives from realm-server rather than being computed here because only the server knows
       * the space's project and folder. It is required to be absolute: this op writes to disk, and a
       * relative path would resolve against whatever cwd Electron happens to have.
       */
      case "download": {
        const governor = this.d.downloads;
        const dir = String(params.dir ?? "");
        if (!governor || !isAbsolute(dir)) {
          return { ok: false, error: "downloads are not available in this build" } satisfies BrowserDownloadResult;
        }
        const state = this.d.pageState(browserId);
        // The pane's live origin, from the same trustworthy source `describe` reports — never page
        // text. This is what the grant pins, so a redirect mid-download is caught as drift.
        const origin = state ? normalizeOrigin(state.url) : null;
        if (!origin) {
          return { ok: false, refused: "origin_mismatch", error: "the pane has no ordinary web page open, so there is nothing to download from" } satisfies BrowserDownloadResult;
        }
        this.ensure(browserId);
        const ref = Number(params.ref);
        const who = this.cursorFor(browserId, params.actor);
        return governor.run(
          browserId,
          { origin, dir, expiresAt: Date.now() + DOWNLOAD_GRANT_TTL_MS },
          // The click goes through the ordinary act path — same ref resolution, same act-time quads,
          // same highlight. A download is a click that happens to produce a file.
          async () => {
            const click: BrowserAction = { kind: "click", ref, button: "left", clickCount: 1, modifiers: [] };
            const result = await this.withActLease(browserId, deadline, params.actor, async (_entry, send) => {
              await markAct(send, click, this.accent, who);
              return performAct(send, click);
            });
            return result.ok ? { ok: true } : { ok: false, error: result.error };
          },
        );
      }
      case "screenshot":
        return this.screenshot(browserId, params.annotate === true);
      default:
        throw new Error(`unknown browser host op "${op}"`);
    }
  }

  private async read(browserId: string, params: Record<string, unknown>): Promise<BrowserReadResult> {
    const kind = String(params.kind ?? "text") as BrowserReadKind;
    const entry = this.ensure(browserId);
    if (kind === "console") return { text: entry.consoleLines.join("\n") };
    if (kind === "network") return { text: this.formatNetwork(entry) };
    // The snapshot's reason: the page's text is the error document's, which is nothing.
    const failed = this.d.pageState(browserId)?.error ?? null;
    if (failed) return { text: "", loadError: failed };
    const text = await readPageText(entry.binding.send);
    // A pane handed over from the prompter also says what its form holds, its secrets hidden.
    if (params.fields === true) return { text, fields: await readPageFields(entry.binding.send, [...this.filledSecrets.get(browserId) ?? []]) };
    return { text };
  }

  /**
   * An agent's screenshot, with every secret field of the page's top frame and every field Realm
   * filled a password or code into painted over (`coverShot`), read where they were just before and
   * just after the capture. A page with such a field that cannot be covered — the page would not say
   * where its fields are while Realm had filled one, or the picture would not repaint — is not
   * pictured. A secret field inside another site's frame is not found, and not covered.
   *
   * `annotate` draws a numbered box over each element a fresh snapshot lists on screen, for this one
   * capture, and answers the legend that goes with them. The boxes are taken off the page before this
   * returns, whether the capture worked or not. The snapshot is not kept as the pane's last one, so
   * the agent's next snapshot still marks `[new]` against its own previous read.
   */
  private async screenshot(browserId: string, annotate = false): Promise<BrowserScreenshotResult> {
    const entry = this.ensure(browserId);
    const send = entry.binding.send;
    const filled = [...this.filledSecrets.get(browserId) ?? []];
    let legend: string | undefined;
    let before: Awaited<ReturnType<typeof readSecretRects>>;
    let shot: { data?: string };
    try {
      if (annotate) {
        const snap = await buildSnapshot(send, entry.lastSnapshot, {}, this.filledSecrets.get(browserId));
        const boxes = await refBoxes(send, snap.elements ?? [], snap.viewport ?? { width: Infinity, height: Infinity });
        legend = this.hideFilledCodes(browserId, refLegend(boxes));
        await send("Runtime.evaluate", { expression: refBoxesScript(boxes, this.accent), awaitPromise: true, silent: true });
      }
      before = await readSecretRects(send, filled);
      // A view that is not on screen never paints, and the capture waits for a frame that never
      // comes; give up while the agent can still do something else (`paneNotPaintingError`).
      let timer: NodeJS.Timeout | undefined;
      const unpainted = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(paneNotPaintingError(browserId))), this.d.screenshotTimeoutMs ?? SCREENSHOT_TIMEOUT_MS);
      });
      shot = (await Promise.race([send("Page.captureScreenshot", { format: "jpeg", quality: 70 }), unpainted])
        .finally(() => clearTimeout(timer))) as { data?: string };
    } finally {
      if (annotate) await send("Runtime.evaluate", { expression: REMOVE_REF_BOXES_JS, silent: true }).catch(() => {});
    }
    if (!shot.data) throw new Error("screenshot produced no data");
    const fields = bothReads(before, await readSecretRects(send, filled));
    let data: string | null = shot.data;
    if (fields === null ? filled.length > 0 : fields.rects.length > 0) {
      data = fields && this.d.coverShot ? this.d.coverShot(shot.data, fields) : null;
      if (!data) throw new Error("Realm could not cover the password or security code fields on this page, so it took no screenshot — use browser_snapshot to see the page");
    }
    const failed = this.d.pageState(browserId)?.error ?? null;
    return { data, mimeType: "image/jpeg", ...(legend !== undefined ? { legend } : {}), ...(failed ? { loadError: failed } : {}) };
  }

  /* ------------------------------ file choosers ------------------------------ */

  /**
   * Turn interception on, and (unless the caller is holding it itself) schedule the disarm.
   *
   * Idempotent and cheap to call repeatedly: a second arm inside the window only pushes the deadline
   * out, so a batch of twenty clicks holds one timer rather than twenty. A CDP failure is swallowed —
   * this is a hardening on top of the act, and an act must not fail because a page's debugger
   * declined one extra command.
   */
  private async armChooser(entry: Attached, opts: { hold?: boolean } = {}): Promise<void> {
    try {
      if (!entry.chooser.armed) await setFileChooserInterception(entry.binding.send, true);
      entry.chooser.armed = true;
    } catch {
      entry.chooser.armed = false;
      return;
    }
    if (opts.hold) { this.clearChooserTimer(entry); return; }
    entry.chooser.disarmAt = Date.now() + UPLOAD_ARM_WINDOW_MS;
    if (entry.chooser.timer) return; // one timer; it re-checks the deadline when it fires
    const tick = () => {
      const remaining = entry.chooser.disarmAt - Date.now();
      if (remaining > 0) { entry.chooser.timer = setTimeout(tick, remaining); entry.chooser.timer.unref?.(); return; }
      entry.chooser.timer = null;
      void this.disarmChooser(entry);
    };
    entry.chooser.timer = setTimeout(tick, UPLOAD_ARM_WINDOW_MS);
    entry.chooser.timer.unref?.();
  }

  /** Turn interception off — unless a chooser is still pending. Disarming would not un-intercept
   *  that one, and the page is already waiting on it; the next click would then put a native panel
   *  on top of a page mid-upload, which is the exact state this whole mechanism exists to prevent.
   *  It is disarmed when the pending chooser is answered (`takePendingChooser`) instead. */
  private async disarmChooser(entry: Attached): Promise<void> {
    this.clearChooserTimer(entry);
    if (entry.chooser.pending) return;
    if (!entry.chooser.armed) return;
    entry.chooser.armed = false;
    await setFileChooserInterception(entry.binding.send, false).catch(() => {});
  }

  private clearChooserTimer(entry: Attached): void {
    if (entry.chooser.timer) clearTimeout(entry.chooser.timer);
    entry.chooser.timer = null;
  }

  /** The pending chooser, removed as it is taken — a chooser is answered once, and two callers must
   *  not both think they own it. */
  private takePendingChooser(entry: Attached): InterceptedChooser | null {
    const pending = entry.chooser.pending;
    entry.chooser.pending = null;
    return pending;
  }

  /** The next intercepted chooser, taken, or null after `timeoutMs`. One already pending satisfies
   *  it immediately — the event can land between the click returning and this being called. One
   *  another upload took first is not this one's, so the wait goes on to the deadline. */
  private async awaitChooser(entry: Attached, timeoutMs: number): Promise<InterceptedChooser | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const chooser = this.takePendingChooser(entry);
      if (chooser) return chooser;
      const left = deadline - Date.now();
      if (left <= 0 || !(await this.chooserOpened(entry, left))) return null;
    }
  }

  /** Resolves true when the page next opens a chooser, false after `timeoutMs` or if the view goes. */
  private chooserOpened(entry: Attached, timeoutMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const wake = (opened: boolean) => { clearTimeout(timer); entry.chooser.waiters.delete(wake); resolve(opened); };
      const timer = setTimeout(() => wake(false), timeoutMs);
      timer.unref?.();
      entry.chooser.waiters.add(wake);
    });
  }

  /**
   * Tell the agent, in the act's own result, that its click opened a file chooser.
   *
   * The wait is what makes this truthful rather than lucky: a chooser opens on the page's side of
   * the click, so at the instant `performAct` returns nothing is pending yet. `CHOOSER_SETTLE_MS` is
   * the cost — paid only on a successful click, only while interception is armed, and small enough
   * to sit under perception even across a full `browser_batch`. Without it the note would appear
   * only on the next snapshot, and an agent that acted twice in a row would have stranded a chooser
   * without ever being told.
   */
  private async withChooserNote(entry: Attached, result: BrowserActResult): Promise<BrowserActResult> {
    if (!result.ok || !entry.chooser.armed) return result;
    if (!entry.chooser.pending) await this.chooserOpened(entry, CHOOSER_SETTLE_MS);
    if (!entry.chooser.pending) return result;
    return {
      ok: true,
      detail:
        `${result.detail} — that opened a file chooser, which Realm intercepted, so no macOS panel appeared. ` +
        "Call browser_upload with this same ref and the paths to attach, or browser_dismiss_dialog to cancel it.",
    };
  }

  /** What to tell an agent about the tabs this page opened since it was last told — a tab is a browser
   *  of its own, so nothing in this page shows it, and the click looks like it did nothing. */
  private async openedTabsNote(browserId: string, waitMs: number): Promise<string | null> {
    const tabs = (await this.d.takeOpenedTabs?.(browserId, waitMs)) ?? [];
    if (tabs.length === 0) return null;
    const named = tabs.map((t) => `browser ${t.browserId}, on ${t.url}`).join("; ");
    return `${tabs.length === 1 ? "a new tab" : `${tabs.length} new tabs`}, ${named}; this page stayed as it was. Pass a tab's browserId to the browser tools to work in it`;
  }

  /** One audit line per fill attempt: timestamp, origin, credentialId, outcome — and never the
   *  value, the page's text, or the length of anything. */
  private auditFill(credentialId: string, origin: string, outcome: CredentialAuditEntry["outcome"], who: FillWho = {}): void {
    this.d.secrets?.audit({ ts: Date.now(), origin, credentialId, outcome, ...who });
  }

  /** Get-or-create the attachment. A cached binding whose view died is dropped and re-attached —
   *  and if no view exists, the op fails with the one message that tells the agent what to do. */
  private async upload(entry: Attached, send: CdpSend, ref: number, files: BrowserUploadFile[]): Promise<BrowserUploadResult> {
    const read = this.d.readFile;
    try {
      return await performUpload(send, ref, files, {
        pending: () => this.takePendingChooser(entry),
        arm: () => this.armChooser(entry, { hold: true }),
        disarm: () => this.disarmChooser(entry),
        awaitChooser: (timeoutMs) => this.awaitChooser(entry, timeoutMs),
        retain: (chooser) => { entry.chooser.pending = chooser; },
        readFile: read
          ? (path) => read(path)
          : () => Promise.reject(new Error("this build cannot read files for a synthesized drop")),
      });
    } finally {
      // `arm` above holds interception open for as long as the upload needs, with no timer behind
      // it, so the disarm has to happen HERE — a pane left armed is one where the USER's own
      // "Choose files" button silently does nothing. `disarmChooser` declines when a chooser is
      // still pending (a refused `accept=`, handed back by `retain`), which is the one case where
      // staying armed is right.
      await this.disarmChooser(entry);
    }
  }

  private ensure(browserId: string): Attached {
    if (!this.d.hasView(browserId)) {
      this.attached.delete(browserId); // a cached binding whose view died
      throw new Error(paneNotOpenError(browserId));
    }
    // Ahead of the cache hit, so EVERY op refreshes the view's recency and not just the one that
    // attached — a long agent task in a background browser is exactly what must not be evicted.
    this.d.touch(browserId);
    const cached = this.attached.get(browserId);
    if (cached) return cached;
    const binding = this.d.attach(browserId);
    if (!binding) throw new Error(`could not attach the debugger to browser ${browserId}`);
    const entry: Attached = { binding, consoleLines: [], network: new Map(), networkOrder: [], open: new Map(), networkAt: this.now(), lastSnapshot: null, pick: null, pickPoint: null, pickAdds: false, pickGen: 0, annotate: null, annotateGen: 0, chooser: newChooserState() };
    binding.onEvent((method, rawParams) => this.onCdpEvent(entry, method, rawParams));
    this.attached.set(browserId, entry);
    // Enable the event domains the buffers feed on. Fire-and-forget: an enable that fails costs a
    // buffer, not the attachment.
    for (const cmd of ["Page.enable", "Runtime.enable", "Log.enable", "Network.enable", "DOM.enable"]) {
      void binding.send(cmd).catch(() => {});
    }
    return entry;
  }

  private onCdpEvent(entry: Attached, method: string, rawParams: unknown): void {
    const p = rawParams as Record<string, unknown>;
    if (method === "Debugger.scriptParsed") {
      const scripts = entry.designScripts;
      if (scripts && scripts.maps.size < 2 && scripts.url === p.url && typeof p.sourceMapURL === "string" && p.sourceMapURL) scripts.maps.add(p.sourceMapURL);
    } else if (method === "Runtime.consoleAPICalled") {
      const type = String(p.type ?? "log");
      const args = (p.args as { value?: unknown; description?: string }[] | undefined) ?? [];
      const text = args.map((a) => (a.value !== undefined ? String(a.value) : a.description ?? "")).join(" ");
      pushRing(entry.consoleLines, `[${type}] ${text}`, CONSOLE_MAX);
    } else if (method === "Log.entryAdded") {
      const e = p.entry as { level?: string; text?: string; url?: string } | undefined;
      if (e) pushRing(entry.consoleLines, `[${e.level ?? "log"}] ${e.text ?? ""}${e.url ? ` (${e.url})` : ""}`, CONSOLE_MAX);
    } else if (method === "Network.requestWillBeSent") {
      const id = String(p.requestId ?? "");
      const req = p.request as { method?: string; url?: string } | undefined;
      if (!id || !req?.url || req.url.startsWith("data:")) return;
      if (WAITED_ON.has(String(p.type ?? ""))) {
        // A redirect arrives as the same id again: still one request, started over.
        entry.open.set(id, this.now());
        while (entry.open.size > REQUESTS_MAX) entry.open.delete(entry.open.keys().next().value!);
        entry.networkAt = this.now();
      }
      if (!entry.network.has(id)) {
        entry.network.set(id, { method: req.method ?? "GET", url: req.url });
        entry.networkOrder.push(id);
        while (entry.networkOrder.length > NETWORK_MAX) entry.network.delete(entry.networkOrder.shift()!);
      }
    } else if (method === "Network.responseReceived") {
      const row = entry.network.get(String(p.requestId ?? ""));
      const res = p.response as { status?: number; mimeType?: string } | undefined;
      if (row && res) { row.status = res.status; row.mimeType = res.mimeType; }
    } else if (method === "Network.loadingFinished") {
      this.closeRequest(entry, String(p.requestId ?? ""));
    } else if (method === "Network.loadingFailed") {
      this.closeRequest(entry, String(p.requestId ?? ""));
      const row = entry.network.get(String(p.requestId ?? ""));
      if (row) row.failed = String(p.errorText ?? "failed");
    } else if (method === "Runtime.bindingCalled" && p.name === PICK_BINDING) {
      /* The user clicked, or pressed Escape. Realm's own overlay does the picking now rather than
         Chrome's inspector, so what arrives is a stamped attribute rather than a backendNodeId —
         `resolvePickedNode` turns one into the other and clears the stamp. An empty payload is the
         Escape, and settles the pick with nothing. */
      // Guarded on a pick actually being armed. `settlePick` on a settled promise is silent, but
      // `resolvePickedNode` is not: it costs three CDP round trips and clears an attribute off a page
      // nobody is picking in. A cancelled pick whose click lands a frame later would do exactly that.
      if (entry.pick === null) { /* nobody is waiting */ }
      else if (String(p.payload ?? "") === "") this.settlePick(entry, null);
      else {
        // The payload carries WHERE in the element the click landed. Parsed leniently: a page that
        // is not the picker cannot call this binding, but a payload from an older injected script
        // (a pane armed before an update) is a string that is not JSON, and it should still pick.
        entry.pickPoint = parsePickPoint(String(p.payload ?? ""));
        entry.pickAdds = parsePickAdds(String(p.payload ?? ""));
        void resolvePickedNode(entry.binding.send).then((ref) => this.settlePick(entry, ref));
      }
    } else if (method === "Runtime.bindingCalled" && p.name === DESIGN_ASK_BINDING) {
      const ask = parseDesignAsk(String(p.payload ?? ""));
      // Who submitted it is decided here, from what main itself is doing to the page, never from the
      // payload: an agent's input in the page makes the Ask that agent's.
      const agent = entry.agentInput && Date.now() <= entry.agentInput.until ? entry.agentInput.sessionId : null;
      if (ask && entry.designAsk) this.settleDesignAsk(entry, ask.action !== "stop" && agent !== null ? { ...ask, drivenBy: agent } : ask);
    } else if (method === "Runtime.bindingCalled" && p.name === DESIGN_COMPARE_BINDING) {
      entry.compareImage = null;
      this.settleDesignCompare(entry, true);
    } else if (method === "Runtime.bindingCalled" && p.name === ANNOTATE_BINDING) {
      this.onAnnotate(entry, String(p.payload ?? ""));
    } else if (method === "Page.fileChooserOpened") {
      /* The page tried to open a file picker and interception caught it — NOTHING is on screen. The
         node travels with the event only because interception is on; without it Chromium would have
         shown macOS's panel and said nothing useful here, which is the whole reason acts arm first.
         `mode` is the page's own statement of how many files that input takes. */
      const backendNodeId = Number(p.backendNodeId ?? 0);
      if (backendNodeId > 0) {
        entry.chooser.pending = { backendNodeId, multiple: p.mode === "selectMultiple" };
        for (const wake of [...entry.chooser.waiters]) wake(true);
        pushRing(entry.consoleLines, "[realm] a file chooser was intercepted (no macOS panel was shown) — browser_upload attaches files to it, browser_dismiss_dialog cancels it", CONSOLE_MAX);
      }
    } else if (method === "Page.frameNavigated" && (p.frame as { parentId?: string } | undefined)?.parentId === undefined) {
      // A main-frame navigation resets the overlay agent, so an armed picker silently stops picking.
      // Settling it empty is what keeps the toolbar button from staying lit over a page it can no
      // longer pick from; the user presses it again on the new page.
      this.settlePick(entry, null);
      this.settleDesignAsk(entry, null);
      // Compare went with the page it was drawn on.
      entry.compareImage = null;
      this.settleDesignCompare(entry, false);
      // The same for annotate, except that it says so: the pins went with the page they were on.
      if (entry.annotate) this.finishAnnotate(entry, { outcome: "left" });
      // The same navigation took any pending file chooser's node with it. Forgotten rather than
      // cancelled: there is nothing left to tell, and holding a dead backendNodeId is what would
      // keep interception armed forever on a page that never asked for it.
      entry.chooser.pending = null;
      void this.disarmChooser(entry);
    }
  }

  private describeElement(browserId: string, ref: number): Promise<BrowserDescribeResult["element"]> {
    return describeElement(this.ensure(browserId).binding.send, ref);
  }

  private settlePick(entry: Attached, ref: number | null): void {
    const resolve = entry.pick;
    entry.pick = null;
    resolve?.(ref);
  }

  private closeRequest(entry: Attached, id: string): void {
    if (entry.open.delete(id)) entry.networkAt = this.now();
  }

  /**
   * What the browser says about the page right now — the `page` a snapshot carries. `loading` is the
   * webContents' own; the requests are the ones the Network domain saw start and not yet finish,
   * less any open past `REQUEST_STALE_MS`.
   */
  private pageActivity(entry: Attached, browserId: string): BrowserPageActivity {
    const now = this.now();
    for (const [id, startedAt] of entry.open) if (now - startedAt >= REQUEST_STALE_MS) entry.open.delete(id);
    return { loading: this.d.pageState(browserId)?.loading === true, requests: entry.open.size, quietMs: Math.max(0, now - entry.networkAt) };
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private formatNetwork(entry: Attached): string {
    return entry.networkOrder
      .map((id) => entry.network.get(id))
      .filter((r): r is NonNullable<typeof r> => !!r)
      .map((r) => (r.failed ? `FAIL ${r.method} ${r.url} — ${r.failed}` : `${r.status ?? "…"} ${r.method} ${r.url}${r.mimeType ? ` (${r.mimeType})` : ""}`))
      .join("\n");
  }
}

const ACT_QUEUE_EXPIRED = "another act on this page has not finished (a dialog the page opened can hold one), and this act's time ran out while it waited its turn, so nothing was done";

function pushRing(list: string[], line: string, max: number): void {
  list.push(line);
  while (list.length > max) list.shift();
}

/** The inputs a code goes into for the field at `ref` — it alone, or its row of boxes — as remote
 *  objects and as nodes; null when `ref` is not a code field or will not resolve. */
async function codeTargets(send: CdpSend, ref: number): Promise<{ objectIds: string[]; backendNodeIds: number[] } | null> {
  try {
    const resolved = (await send("DOM.resolveNode", { backendNodeId: ref })) as { object?: { objectId?: string } };
    const objectId = resolved.object?.objectId;
    if (!objectId) return null;
    const pick = `function (i) { ${CODE_FIELD_JS}; const g = codeGroupOf(this); return !g ? null : i < 0 ? g.length : g[i]; }`;
    const count = (await send("Runtime.callFunctionOn", { objectId, functionDeclaration: pick, arguments: [{ value: -1 }], returnByValue: true, silent: true })) as { result?: { value?: unknown } };
    const n = count.result?.value;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 8) return null;
    const objectIds: string[] = [];
    const backendNodeIds: number[] = [];
    for (let i = 0; i < n; i++) {
      const box = (await send("Runtime.callFunctionOn", { objectId, functionDeclaration: pick, arguments: [{ value: i }], silent: true })) as { result?: { objectId?: string } };
      const id = box.result?.objectId;
      if (!id) return null;
      objectIds.push(id);
      const node = (await send("DOM.describeNode", { objectId: id }).catch(() => null)) as { node?: { backendNodeId?: number } } | null;
      if (typeof node?.node?.backendNodeId === "number") backendNodeIds.push(node.node.backendNodeId);
    }
    return { objectIds, backendNodeIds };
  } catch {
    return null;
  }
}

/** The `generate` half of a `fillCredential` op's params, or null when the op names a credentialId
 *  instead. realm-server has already validated this against `BrowserGeneratedCredentialSchema`; it is
 *  read field by field anyway, because this is the process that makes the password and a length that
 *  arrived as a string must not get that far. */
function readGenerate(raw: unknown): { username: string; label: string; length: number; symbols: boolean } | null {
  if (raw === null || typeof raw !== "object") return null;
  const asked = raw as Record<string, unknown>;
  return {
    username: typeof asked.username === "string" ? asked.username : "",
    label: typeof asked.label === "string" ? asked.label : "",
    length: typeof asked.length === "number" ? asked.length : GENERATED_PASSWORD_LENGTH,
    symbols: asked.symbols !== false,
  };
}
