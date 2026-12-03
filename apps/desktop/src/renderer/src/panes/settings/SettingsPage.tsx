import { PageScroll, useDissolve } from "../../components/ScrollFades";
import { plainCode, withCode } from "../../components/with-code";
import { AppIconPicker, canChooseAppIcon } from "../../components/settings/AppIconPicker";
import { BackgroundPicker } from "../../components/settings/BackgroundPicker";
import { FoldedList } from "../../components/settings/FoldedList";
import { CaretSettings } from "../../components/settings/CaretSettings";
import { QuickChatModelRow } from "../../components/settings/QuickChatModelRow";
import { MeetingsRow } from "../../components/settings/MeetingsRow";
import { TERMINAL_COLOR_SCHEMES, TERMINALS_COLORS_COPY, AGENT_CLI_COMMANDS, AGENT_LOGIN_HINTS, AGENT_META, AGENT_SUPPORTS_PERMISSION_MODES,
  CREDENTIAL_2FA_LIMITS_NOTE, CREDENTIAL_PRESENCE_TTLS, CREDENTIAL_STORAGE_NOTE, GENERATED_CREDENTIAL_NOTE, PASSWORDS_IMPORT_NOTE, NOTIFICATION_CATEGORIES, PASSKEY_STORAGE_NOTE,
  PERMISSION_MODES, SELECTABLE_AGENT_KINDS, TERMINALS_HISTORY_COPY, EVENT_RETENTION_COPY, retentionChoicesFor, hasAccounts, type AgentKind, type MidTurnMode, type ReducedMotionPref,
  EDITOR_NAMES, resolveEditor, type OpenFilesIn, type LinksOpenIn, type TerminalDockEdge,
  FEATURE_REQUEST_URL, REALM_REPO_URL, bugReportUrl, } from "@realm/contracts";
import { CONTRAST_RANGE, DEFAULT_GROUND_ALPHA, FONT_FACES, FONT_WEIGHTS, GROUND_ALPHA_RANGE, Icon, REALM_SEED,
  THEMES, contrastMisses, derivationFor, exportTheme, importTheme, isHexColour, isOverridden, overrideKey,
  allThemes, paletteFor, seedFor, themeModes, themeSwatches,
  type FontId, type FontRole, type FontWeight, type Mode, type ThemeName, type ThemeOverride, LEADING_RANGE,
  CODE_SIZE_RANGE, DEFAULT_PANE_ALPHA, PANE_ALPHA_RANGE, UI_SIZE_RANGE } from "@realm/ui";
import { UNLOCK_POLICIES, UNLOCK_SESSION_HOURS, type BrowserCredential, type SessionDoneWhen, type EditorTheme, type ThemeSeed, type UnlockPolicy, type UnlockPolicyKind, type UnlockPolicyStatus } from "@realm/contracts";
import { Fragment, useEffect, useId, useReducer, useRef, useState, type CSSProperties, type Dispatch, type RefObject, type SetStateAction } from "react";
import { Sheet } from "../../components/Sheet";
import { Menu, type MenuItem } from "../../components/Menu";
import { relativeTime } from "../../components/CheckpointsSheet";
import { Spinner } from "../../components/Spinner";
import { useBypassConfirm } from "../session/Composer";
import { CommandCopy } from "../../components/CommandCopy";
import { agentAvailability, isBlocked, probeReasonSentence } from "../../state/agent-availability";
import { useApp, type CliJob, type SubmitKey } from "../../state/store";
import type { PaneProps } from "../registry";
import { hasWindowMaterial, useResolvedMode, type ThemePref } from "../../theme/useTheme";
import { ImportPanel } from "../../components/settings/ImportPanel";
import { EngineAccounts } from "./EngineAccounts";
import { UsagePanel } from "./usage/UsagePanel";
import { RamPanel } from "./RamPanel";
import { StoragePanel } from "./StoragePanel";
import { FailoverPanel } from "./FailoverPanel";
import { LayaSection } from "./LayaSection";
import { DevicesPanel } from "./DevicesPanel";
import { Signature } from "./Signature";
import { KeybindingsPanel } from "../../components/settings/KeybindingsPanel";
import { SpaceIcon } from "../../components/SpaceIcon";
import { ShareWith } from "../../components/profiles/ShareWith";
import { EditPasswordSheet, ImportPasswordsButton, KeychainNeededNotice, KeychainPasswords, PasswordExceptions, PasswordRowActions, SecurityCodesSwitch, UnreadablePasswordsNotice, matchesPasswordSearch } from "./PasswordsSection";
import { AgentSigninsSection } from "./AgentSigninsSection";
import { PageRail } from "../../components/page-nav";
import { PLAIN_REASON_TEXT, type Look } from "../../glass/look";
import { usePlainReason } from "../../glass/use-look";
import { CATEGORY_COPY, SETTINGS_INDEX, searchSettings, settingPlace, settingsTabLabel, tabAvailable, visibleSettingsGroups, type SettingEntry, type SettingsTab } from "./settings-index";
import { capabilities } from "../../platform";

/**
 * The Settings page (Plan 12 W6, Universe screenshot 5) — a `settings-page` destination on W4's
 * sentinel convention, reached from the bottom-left gear and the palette. Pages down the
 * `.page-rail`, under a heading per kind of question (`SETTINGS_GROUPS`), with a search over every
 * row above them.
 *
 * The pane's `item` goes unused: nothing here has a per-space vantage —
 * engines, app preferences and TCC grants are facts about the machine and the app, not a space.
 */

/** "2.1.223" → "v2.1.223", but "codex-cli 0.146.0" stays as-is — the v is for bare numbers only
 *  (live-pass finding: "vcodex-cli"). */
export function engineVersionLabel(version: string): string {
  return /^\d/.test(version) ? `v${version}` : version;
}

/** How long a row a search landed on keeps its mark: long enough to find on a page that scrolled to
 *  it, short enough that it is gone before anyone reads it as a state. */
const FOUND_MS = 1600;

export function SettingsPage(_props: PaneProps) {
  // In the store so an opener can land on a tab — the browser pane's "Browser settings" opens Sign-ins.
  // A page this OS has nothing for (settings-index.ts `tabAvailable`) — asked for by name, or kept
  // from another machine — opens General instead.
  const askedTab = useApp((s) => s.settingsPageTab);
  const tab = tabAvailable(askedTab) ? askedTab : "general";
  const setTab = useApp((s) => s.setSettingsPageTab);
  const [query, setQuery] = useState("");
  /** The row a search result asked for, held until its page has rendered it. */
  const [landing, setLanding] = useState<string | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const lists = useRef<HTMLDivElement>(null);
  useDissolve(lists);
  useDissolve(lists, "x");
  const ids = useId();
  // Read once for the whole page: Devices draws it, Notifications draws a row only with a phone paired,
  // and the search finds that row only then. `remote.changed` keeps it current from here.
  const refreshRemote = useApp((s) => s.refreshRemote);
  useEffect(() => { void refreshRemote(); }, [refreshRemote]);
  const phonesPaired = useApp((s) => (s.remote?.phones.length ?? 0) > 0);
  const results = query.trim() === "" ? null : searchSettings(query, { phonesPaired });

  const open = (next: SettingsTab) => { setQuery(""); setTab(next); };
  const jump = (entry: SettingEntry) => {
    open(entry.tab);
    setLanding(entry.page ? null : entry.id);
  };
  const openSetting = (id: string) => { const entry = SETTINGS_INDEX.find((e) => e.id === id); if (entry) jump(entry); };
  useLanding(page, landing, setLanding);

  return (
    <div className="page settings-page-pane" ref={page}>
      <div className="page-body">
        <PageRail label="Settings" back>
        <div className="page-rail settings-rail">
          {/* Above the pages it searches, because it answers the question the rail cannot: which page
              is that switch on. Enter takes the first result; Escape gives the page back. */}
          <input className="search-field settings-search" type="search" aria-label="Search settings" placeholder="Search"
            value={query} spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results?.[0]) { e.preventDefault(); jump(results[0]); }
              if (e.key === "Escape" && query !== "") { e.preventDefault(); e.stopPropagation(); setQuery(""); }
            }} />
          <div className="settings-rail-lists" ref={lists}>
            {/* One fieldset per heading, all one radio group: the name is what makes them one
                choice, so the arrow keys still walk the whole rail. While a search is showing,
                nothing is checked — the column is not any of these pages, and a lit tab over a list
                of results would say it was. */}
            {visibleSettingsGroups().map((g) => (
              <fieldset key={g.label} className="page-rail-list" aria-labelledby={`${ids}-${g.label}`}>
                <span className="page-rail-head" id={`${ids}-${g.label}`}>{g.label}</span>
                {g.tabs.map((t) => {
                  const on = results === null && tab === t.id;
                  return (
                    <label key={t.id} className="settings-tab page-rail-tab" data-selected={on || undefined}>
                      <input type="radio" name="settings-page-tab" value={t.id} checked={on} onChange={() => open(t.id)} />
                      <Icon name={t.icon} size={16} className="page-rail-glyph" />
                      {t.label}
                    </label>
                  );
                })}
              </fieldset>
            ))}
          </div>
        </div>
        </PageRail>
        {/* Both ends dissolve, but only when there is something under them — and only over the
            column. The rail is a sibling of the wrapper rather than a thing under a band: a blurred
            tab row reads as a rendering fault, and it is the one row that has to stay legible while
            the content beneath it scrolls. Keyed by what it shows, because a scroll position belongs
            to a page: one scroller for all of them opened General as far down as Appearance had been
            left, which a jump to a row near the bottom of a page made the usual case. */}
        <PageScroll key={results === null ? tab : "results"}>
          {/* The page names the section it shows, as Codex's does — "Sign-ins" over sign-ins. "Settings"
              is already the pane bar's word and the column's, and a third copy of it here was the one
              heading on the page that said nothing about what was under it. */}
          <header className="page-head">
            <div className="page-title"><h1>{results !== null ? "Search" : settingsTabLabel(tab)}</h1></div>
          </header>
          {results !== null ? <SearchResults query={query.trim()} results={results} onPick={jump} /> : (
            <>
              {tab === "general" && <GeneralTab />}
              {tab === "appearance" && <AppearanceTab />}
              {tab === "keys" && <KeybindingsPanel />}
              {tab === "notifications" && <NotificationsTab />}
              {tab === "dictation" && <DictationTab />}
              {tab === "devices" && <DevicesPanel onOpenSetting={openSetting} />}
              {tab === "engines" && <EnginesTab />}
              {tab === "usage" && <UsagePanel />}
              {tab === "ram" && <RamPanel />}
              {tab === "signins" && <SignInsTab />}
              {tab === "permissions" && <PermissionsTab />}
              {tab === "computer-use" && <ComputerUseTab />}
              {tab === "import" && <ImportPanel />}
              {tab === "archived" && <ArchivedTab />}
              {tab === "storage" && <StoragePanel />}
            </>
          )}
        </PageScroll>
      </div>
    </div>
  );
}

/**
 * What a search found: each row's label and where it lives, in place of the page.
 *
 * A list of places rather than the controls themselves. Drawing a row's real control here would mean
 * running its page — the Usage page reads a time range on mount, the Engines page probes every CLI —
 * for the sake of a row someone may only have been looking for. A result is one click from the real
 * thing, which then shows itself where it always is.
 */
function SearchResults({ query, results, onPick }: { query: string; results: SettingEntry[]; onPick: (entry: SettingEntry) => void }) {
  if (results.length === 0) return <p className="env-empty">No setting matches “{query}”.</p>;
  return (
    <ul className="settings-list settings-results" aria-label="Matching settings">
      {results.map((r) => (
        <li key={r.id} className="settings-row settings-result">
          <button type="button" className="settings-result-hit" aria-label={`${r.label}, in ${settingPlace(r)}`} onClick={() => onPick(r)}>
            <span className="settings-row-name">{r.label}</span>
            <span className="settings-result-place">{settingPlace(r)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const FOCUSABLE = "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), summary";

/**
 * Landing on a row a search result named, once its page has drawn it.
 *
 * Some rows arrive a beat after their page does — the budget waits on the Usage page's read, the
 * shortcuts on the keymap file — so a row that is not there yet is watched for rather than given up
 * on, for as long as a slow read could reasonably take. On arrival: a row folded behind a disclosure
 * is opened (a jump that ends on a closed summary has not found anything), the row is brought into
 * the column, its control takes focus so the keyboard carries on from there, and it wears an accent
 * edge for a moment so the eye does too.
 */
function useLanding(page: RefObject<HTMLDivElement | null>, landing: string | null, setLanding: Dispatch<SetStateAction<string | null>>) {
  const found = useRef<{ el: HTMLElement; timer: ReturnType<typeof setTimeout> } | null>(null);
  useEffect(() => () => { if (found.current) clearTimeout(found.current.timer); }, []);
  useEffect(() => {
    const root = page.current?.querySelector<HTMLElement>(".page-content");
    if (!landing || !root) return;
    const landed = () => setLanding(null);
    const land = (): boolean => {
      const el = root.querySelector<HTMLElement>(`[data-setting="${landing}"]`);
      if (!el) return false;
      const fold = el instanceof HTMLDetailsElement ? el : el.querySelector<HTMLDetailsElement>(":scope > details");
      if (fold && !fold.open) fold.open = true;
      const row = el.closest<HTMLElement>(".settings-row, .engine-card");
      el.scrollIntoView?.({ block: row ? "center" : "start" });
      const control = el.querySelector<HTMLElement>(FOCUSABLE);
      if (control) control.focus({ preventScroll: true });
      else { el.tabIndex = -1; el.focus({ preventScroll: true }); }
      if (row) {
        if (found.current) { clearTimeout(found.current.timer); delete found.current.el.dataset.found; }
        row.dataset.found = "";
        found.current = { el: row, timer: setTimeout(() => { delete row.dataset.found; found.current = null; }, FOUND_MS) };
      }
      landed();
      return true;
    };
    if (land()) return;
    const watch = new MutationObserver(() => { if (land()) watch.disconnect(); });
    watch.observe(root, { childList: true, subtree: true });
    const giveUp = setTimeout(() => { watch.disconnect(); landed(); }, 4000);
    return () => { watch.disconnect(); clearTimeout(giveUp); };
  }, [page, landing, setLanding]);
}

/**
 * The output pane is scrolled to the tail on every chunk: a package manager's interesting line is
 * almost always its last, and a user watching an install is watching the end of it.
 */
function CliJobPanel({ job, onDismiss }: { job: CliJob; onDismiss: () => void }) {
  const tail = useRef<HTMLPreElement>(null);
  useDissolve(tail);
  useEffect(() => { const el = tail.current; if (el) el.scrollTop = el.scrollHeight; }, [job.output]);
  const state = job.state === "running" ? "Running…" : job.state === "ok" ? "Finished" : job.error ?? "Failed";
  return (
    <div className="cli-job" data-state={job.state} role="group" aria-label={`${job.command}: ${state}`}>
      <div className="cli-job-head">
        <span className="cli-job-state">{state}</span>
        {/* No dismiss while it runs: hiding a package manager's output while it is still writing to
            the machine is the one moment that output matters most. */}
        {job.state !== "running" && (
          <button type="button" className="btn" onClick={onDismiss}>Dismiss</button>
        )}
      </div>
      <pre className="cli-job-output" ref={tail}>{job.output || "Waiting for output…"}</pre>
    </div>
  );
}

/** Engine rows in a fixed, honest order: every offerable kind, then anything else the server's adapter
 *  registry probes (the dev harness's fake, and any kind withheld from the picker).
 *
 *  Gemini used to be appended by hand here because it was registered but not offered. Plan 18 put it
 *  back in SELECTABLE_AGENT_KINDS — so the hand-append became a DUPLICATE row, which is exactly why
 *  this list is derived rather than restated. Anything withheld still shows up, through the probe tail
 *  below; nothing needs naming twice. */
const ENGINE_ORDER: AgentKind[] = [...SELECTABLE_AGENT_KINDS];

function EnginesTab() {
  const agentProbe = useApp((s) => s.agentProbe);
  const probeAgents = useApp((s) => s.probeAgents);
  const refreshCliStatus = useApp((s) => s.refreshCliStatus);
  const checkForNewModels = useApp((s) => s.checkForNewModels);
  const modelCheck = useApp((s) => s.modelCheck);
  const run = useApp((s) => s.run);
  /** Which check is in flight, so its own button can say so and neither can be double-fired. */
  const [checking, setChecking] = useState<"updates" | "models" | null>(null);
  // Mount rides both server caches — the 30s probe and the six-hour version sweep. Only the buttons
  // force past them, and only the buttons reach the network.
  useEffect(() => { void run(() => probeAgents(false)); void run(() => refreshCliStatus(false)); }, [run, probeAgents, refreshCliStatus]);
  const kinds: AgentKind[] = [...ENGINE_ORDER, ...agentProbe.map((p) => p.kind).filter((k) => !ENGINE_ORDER.includes(k))];
  /* The page's one primary: every update Realm found and can apply, in one press. Each card keeps its
     own plain button, so three cards behind were three accent buttons in one viewport. */
  const cliStatus = useApp((s) => s.cliStatus);
  const cliJobs = useApp((s) => s.cliJobs);
  const runCliAction = useApp((s) => s.runCliAction);
  const behind = cliStatus.filter((c) => c.action === "update" && c.updateAvailable && c.command && cliJobs[c.kind]?.state !== "running").map((c) => c.kind);
  return (
    <div className="form">
      {/* No lede. "The agent CLIs Realm can run" is what the tab is called and what the cards below
          plainly are; a sentence restating a page's own name is the chrome this pass removed
          everywhere else. */}
      <div className="engines-head" data-setting="engine-checks">
        {/* The named mutant: a cached answer shown as fresh. Both are forced, so what renders after
            a click is what a child process and a registry just reported — never the caches the mount
            ride uses. The probe is forced alongside the status because the two answer different
            halves of a row: the status knows versions, only the probe knows sign-in. */}
        <button type="button" className="btn" disabled={checking === "updates"}
          onClick={() => run(async () => {
            setChecking("updates");
            try { await Promise.all([probeAgents(true), refreshCliStatus(true)]); }
            finally { setChecking(null); }
          })}>
          {/* The button says what it is doing while it does it. Both calls shell out to child
              processes and a registry, which on a cold machine is seconds — long enough that a
              button which only ever looked idle read as one that had not registered the click. */}
          {checking === "updates" && <Spinner size={12} />}
          {checking === "updates" ? "Checking…" : "Check for updates"}
        </button>
        {/* Nothing here is a new list Realm made up: it re-asks each provider for the catalog it
            reports live, and refetches the public price rows. */}
        <button type="button" className="btn" disabled={checking === "models"}
          onClick={() => run(async () => {
            setChecking("models");
            try { await checkForNewModels(); } finally { setChecking(null); }
          })}>
          {checking === "models" && <Spinner size={12} />}
          {checking === "models" ? "Checking…" : "Check for new models"}
        </button>
        {behind.length > 0 && (
          <button type="button" className="btn primary engines-update-all"
            onClick={() => run(async () => { for (const k of behind) await runCliAction(k, "update"); })}>
            {behind.length === 1 ? `Update ${AGENT_META[behind[0]!].label}` : `Update all (${behind.length})`}
          </button>
        )}
      </div>
      {modelCheck && (
        <p className="settings-hint" role="status">
          {modelCheck.added.length === 0
            ? "No new models — every provider is reporting the same catalog as before."
            : `New models: ${modelCheck.added.map((m) => `${AGENT_META[m.kind].label} ${m.label}`).join(", ")}.`}
        </p>
      )}
      {agentProbe.length === 0
        ? <p className="env-empty">Checking the installed CLIs…</p>
        : <ul className="engines-list">{kinds.map((k) => <EngineCard key={k} kind={k} />)}</ul>}
      {/* Directly under the engine list, because it is a statement ABOUT that list: which of these
          may take over when the one a session is on cannot finish. */}
      <h3 className="settings-head" data-setting="failover">Failover</h3>
      <FailoverPanel />
      {/* A model Realm runs itself, beside the ones it runs agents on: installed, started and watched
          from here, and — unlike every engine above — never handed a turn. */}
      {capabilities().laya && <>
        <h3 className="settings-head" data-setting="laya">Laya (local decisions)</h3>
        <LayaSection />
      </>}
    </div>
  );
}

/**
 * One engine, as a card.
 *
 * It was a flat row that flattened four different questions into one run-on sentence — "Installed ·
 * 0.146.0 · signed in · v0.153.4 available" — and then, for anything not ready, stacked a command
 * block and up to three explanatory paragraphs underneath it. With twelve engines and most of them
 * not installed, that is the wall of text this page was.
 *
 * Two changes carry the redesign. The facts are separate words on a line under the name — the state
 * as a dot and its word, the version, the sign-in — so "is it there", "which version" and "am I
 * signed in" are things you can find rather than one sentence you have to parse, without a pill for
 * each. And the prose — install commands, login hints, probe reasons — folds behind a disclosure,
 * opened by default only when the engine needs something from you.
 */
function EngineCard({ kind }: { kind: AgentKind }) {
  const agentProbe = useApp((s) => s.agentProbe);
  const cli = useApp((s) => s.cliStatus).find((r) => r.kind === kind);
  const job = useApp((s) => s.cliJobs[kind]);
  const runCliAction = useApp((s) => s.runCliAction);
  const dismissCliJob = useApp((s) => s.dismissCliJob);
  const run = useApp((s) => s.run);
  const p = agentProbe.find((x) => x.kind === kind);
  const meta = AGENT_META[kind];
  const a = agentAvailability(kind, agentProbe);
  const { install, login } = AGENT_CLI_COMMANDS[kind];
  // The one command a click would run, and the label for the click. The server decided both; the
  // card only renders them, so a button can never offer something the server would refuse.
  /* Three offers, not two. An update with a known newer version NAMES it. An update where nothing
     newer is known is the CLI's own updater — five of them ship one, and it resolves latest against
     the vendor's channel rather than the npm registry Realm watches, which is the only channel
     cursor-agent has at all. That one says what it really does: it runs the updater, which goes and
     looks. Calling it "Update" would promise an update nobody has found, and "Check for updates" is
     the page's own button, which only asks. */
  const offer = cli && cli.action !== "none" && cli.command
    ? {
        command: cli.command,
        action: cli.action,
        label: cli.action === "install" ? "Install"
          : cli.updateAvailable && cli.latest ? `Update to ${engineVersionLabel(cli.latest)}`
          : "Run its updater",
      }
    : null;
  const offered = (SELECTABLE_AGENT_KINDS as readonly AgentKind[]).includes(kind);
  const blocked = isBlocked(a) && kind !== "fake";
  // "unchecked": the CLI is there but crashed or hung on its probe, and the server is leaving it alone
  // for a while. Saying "Not installed" would send the user to install what they already have.
  const state = !p ? "unknown" : p.crashed ? "unchecked" : !p.available ? "missing" : p.loggedIn === false ? "logged_out" : "ready";
  const STATE_LABEL = { unknown: "Checking…", unchecked: "Couldn't check", missing: "Not installed", logged_out: "Signed out", ready: "Ready" };

  /* The facts after the state. Each is a separate answer, and only the ones there is an answer FOR
     are drawn — an engine that is not installed has no version, and a probe that could not tell
     whether you are signed in (Claude's keychain, every ACP agent) says nothing rather than guessing. */
  const facts: string[] = [];
  if (p?.available && p.version) facts.push(engineVersionLabel(p.version));
  if (p?.loggedIn === true) facts.push("Signed in");
  if (!offered && kind !== "fake") facts.push("Not offered for new sessions");
  /* An update Realm can APPLY gets the button in the head. One it cannot — a Homebrew or a
     hand-built install, where running npm would leave a second copy on the PATH — gets a button too,
     because "there is a newer version" with no affordance beside it reads as a dead end. That one
     opens the card's own details, which hold the command and the reason. */
  const update = cli?.updateAvailable && cli.latest ? engineVersionLabel(cli.latest) : null;

  // Everything wordy. Open by default only when the engine needs something FROM YOU — a job in
  // flight, or a block to clear. Deliberately not a refusal: "there is a newer version and Realm
  // will not install it for you" is worth knowing and not worth two sentences of your attention
  // unprompted, and the chip above already says a newer version exists.
  const [openDetails, setOpenDetails] = useState(false);
  const details = [
    offer ? "offer" : null,
    !offer && a.state === "missing" && install ? "install" : null,
    a.state === "logged_out" && login ? "login" : null,
    cli?.refusal ? "refusal" : null,
    blocked ? "hint" : null,
    p && !p.available && p.reason ? "reason" : null,
  ].filter(Boolean);
  const wantsYou = Boolean(job) || blocked;

  return (
    <li className="engine-card" aria-label={`${meta.label}: ${STATE_LABEL[state]}`} data-state={state}
      data-setting={offered ? `engine:${kind}` : undefined}>
      <div className="engine-head">
        <span className="engine-mark"><Icon name={meta.icon} size={20} colored /></span>
        <span className="engine-title">
          <span className="engine-name">{meta.label}</span>
          <span className="engine-facts">
            <span className="engine-state" data-state={state}>{STATE_LABEL[state]}</span>
            {facts.map((f) => <span key={f} className="engine-fact">{f}</span>)}
          </span>
        </span>
        {offer ? (
          <button type="button" className="btn engine-run" disabled={job?.state === "running"}
            onClick={() => run(() => runCliAction(kind, offer.action as "install" | "update"))}>
            {job?.state === "running" && <Spinner size={12} />}
            {job?.state === "running" ? "Working…" : offer.label}
          </button>
        ) : update ? (
          <button type="button" className="btn engine-run" onClick={() => setOpenDetails(true)}>
            Update to {update}
          </button>
        ) : null}
      </div>
      {/* The logins it can run on, where its CLI keeps one per folder and is here to sign one in. */}
      {hasAccounts(kind) && p?.available && <EngineAccounts kind={kind} />}
      {details.length > 0 && (
        <details className="engine-details" open={wantsYou || openDetails || undefined}
          onToggle={(e) => setOpenDetails((e.currentTarget as HTMLDetailsElement).open)}>
          <summary><Icon name="chevronRight" size={12} className="disclosure-mark" />{blocked ? "What to do" : "Details"}</summary>
          <div className="engine-details-body">
            {offer && <CommandCopy command={offer.command} />}
            {!offer && a.state === "missing" && install && <CommandCopy command={install} />}
            {/* Signing in is never Realm's to run — it is a browser flow or an API key, and a command
                that would sit waiting on a prompt Realm has closed. */}
            {a.state === "logged_out" && login && <CommandCopy command={login} />}
            {/* An update Realm found but will not apply says why, with the copy it is talking about —
                "which one?" is the next question for anyone with two of something on their PATH. */}
            {cli?.refusal && <p className="settings-hint">{cli.refusal}{cli.binPath ? ` (${cli.binPath})` : ""}</p>}
            {/* The login hint on ANY blocked card, not just un-offered ones. It used to hang off
                `!offered`, which held only while every kind with something awkward to explain was
                also withheld. Gemini broke that when it was offered again: `login` is null for it
                (it needs an API key, Vertex credentials, or a gateway), so the card would have gone
                from a full explanation to nothing but "Not installed". */}
            {blocked && <p className="settings-hint">{withCode(AGENT_LOGIN_HINTS[kind])}</p>}
            {p && !p.available && p.reason && <p className="settings-hint">{probeReasonSentence(p.reason)}</p>}
          </div>
        </details>
      )}
      {job && <CliJobPanel job={job} onDismiss={() => dismissCliJob(kind)} />}
    </li>
  );
}


/**
 * A range input whose FILL is drawn by us.
 *
 * `accent-color` fills a native track but leaves its geometry alone, and `appearance: none` gives
 * back the geometry but takes the fill with it. Neither alone produces a track that matches the rest
 * of the app, so the filled portion rides a CSS variable computed here — from the same three numbers
 * the input itself is given, so the paint and the value cannot disagree.
 */
function Slider({ value, min, max, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { value: number; min: number; max: number }) {
  const pct = max === min ? 0 : ((value - min) / (max - min)) * 100;
  return <input type="range" {...rest} min={min} max={max} value={value}
    style={{ "--fill": `${pct}%` } as React.CSSProperties} />;
}

const THEME_CHOICES: { pref: ThemePref; label: string }[] = [
  { pref: "system", label: "System" }, { pref: "light", label: "Light" }, { pref: "dark", label: "Dark" },
];

/** Opacity ⇄ transparency across a surface's allowed range. Its own involution, so one function
 *  serves the read and the write and the two can never disagree about which end is which. */
const flip = (range: { min: number; max: number }, pct: number): number => range.min + range.max - pct;

/** Only for the sentence explaining why the transparency controls are inert; nothing branches on it. */
const PLATFORM_NAMES: Record<string, string> = { win32: "Windows", linux: "Linux" };

/**
 * One surface's translucency: a switch and an amount over ONE stored number, not two controls that
 * can disagree. Fully opaque IS off, because covering the material completely is the same as not
 * having asked for it — so the switch reads `alpha < max` and writes either the maximum or the
 * surface's default, and the slider is inert while it is off.
 *
 * The slider runs the way its label reads — right is MORE transparent — while the stored value is the
 * ground's OPACITY, because that is what the stylesheet composes; `flip` is the one place the two
 * meet. Step 1, not a coarser grid: a range may span an odd number of points, and any step above 1
 * leaves one of its two ends unreachable.
 *
 * Two of these since Plan 26 rather than one control moving both: the sidebar holds labels and goes
 * to 55%, a pane holds the reading and stops at 84, and someone who wants one see-through and the
 * other solid could not say so.
 */
function TranslucencyRow({ id, label, amount, alpha, range, fallback, material, title, why, onChange }: {
  id: string; label: string; amount: string; alpha: number; range: { min: number; max: number }; fallback: number;
  material: boolean; title: string; why?: string; onChange: (alpha: number) => void;
}) {
  const on = alpha < range.max;
  return (
    <div className="settings-row" data-setting={id}>
      <div className="settings-row-main">
        <span className="settings-row-name">{label}</span>
        {why && <span className="settings-row-desc">{why}</span>}
      </div>
      <div className="slider-row" title={material ? title : undefined}>
        <input type="checkbox" role="switch" className="switch" aria-label={label}
          disabled={!material} checked={on}
          onChange={(e) => onChange(e.target.checked ? fallback : range.max)} />
        <Slider aria-label={amount} disabled={!material || !on}
          min={range.min} max={range.max} step={1}
          value={flip(range, alpha)} onChange={(e) => onChange(flip(range, Number(e.target.value)))} />
        <span className="slider-value">{100 - alpha}%</span>
      </div>
    </div>
  );
}

/** System is the Mac's own Reduce Motion; On and Off are Realm's answer whatever the Mac says. */
const MOTION_CHOICES: { pref: ReducedMotionPref; label: string }[] = [
  { pref: "system", label: "System" }, { pref: "on", label: "On" }, { pref: "off", label: "Off" },
];

const LOOK_CHOICES: { look: Look; label: string }[] = [{ look: "plain", label: "Plain" }, { look: "glass", label: "Glass" }];

const TERMINAL_DOCK_CHOICES: { edge: TerminalDockEdge; label: string }[] = [
  { edge: "right", label: "Right" }, { edge: "bottom", label: "Bottom" },
];

/**
 * The editor the transcript's path menu offers, from the ones this Mac has.
 *
 * Only installed editors are listed: one that is not here could only be a choice that does nothing.
 * A preference naming an editor since removed keeps its own option, marked, the way a missing font
 * family does — a blank select would say the setting was empty when it is not. And on a Mac with
 * none of them the control is absent and the row says why, which is the one sentence it owes.
 */
function OpenFilesInRow() {
  const editors = useApp((s) => s.editors);
  const pref = useApp((s) => s.openFilesIn);
  const setOpenFilesIn = useApp((s) => s.setOpenFilesIn);
  const refreshEditors = useApp((s) => s.refreshEditors);
  const run = useApp((s) => s.run);
  // Read again here, not only at boot: this is where someone looks after installing one.
  useEffect(() => { void run(() => refreshEditors()); }, [run, refreshEditors]);
  const chosen = resolveEditor(pref, editors);
  const missing = pref !== null && pref !== "realm" && chosen === null ? pref : null;
  return (
    <div className="settings-row" data-setting="open-files-in"
      title="A click on a file or folder a session names offers to open it in this editor. Realm's own documents pane is offered beside it.">
      <div className="settings-row-main">
        <span className="settings-row-name">Open files in</span>
        {editors.length === 0 && !missing && (
          <span className="settings-row-desc">This Mac has none of Cursor, VS Code, Zed or Xcode, so files open in Realm.</span>
        )}
      </div>
      {(editors.length > 0 || missing) && (
        <select aria-label="Open files in" value={missing ?? chosen?.id ?? "realm"}
          onChange={(e) => run(() => setOpenFilesIn(e.target.value as OpenFilesIn))}>
          {editors.map((ed) => <option key={ed.id} value={ed.id}>{ed.name}</option>)}
          {missing && <option value={missing}>{EDITOR_NAMES[missing]} — not installed</option>}
          <option value="realm">Realm</option>
        </select>
      )}
    </div>
  );
}

const LINKS_OPEN_IN_CHOICES: { pref: LinksOpenIn; label: string }[] = [
  { pref: "default", label: "Default browser" }, { pref: "realm", label: "Realm Browser" },
];

/** Where a click on a web link opens. The detail names ⌘-click, because it is the only place the
 *  other browser is said to be one keypress away — the right-click menu offers both. */
function OpenLinksInRow() {
  const pref = useApp((s) => s.linksOpenIn);
  const setLinksOpenIn = useApp((s) => s.setLinksOpenIn);
  const run = useApp((s) => s.run);
  return (
    <ul className="settings-list">
      <li className="settings-row" data-setting="open-links-in"
        title="A web link clicked anywhere in Realm — a transcript, a document, a card — opens here. A Realm Browser tab opens beside the session. Mail and app links still open where macOS sends them.">
        <div className="settings-row-main">
          <span className="settings-row-name">Open links in</span>
          <span className="settings-row-detail">⌘-click opens a link in the other one</span>
        </div>
        <fieldset className="settings-tabs" aria-label="Open links in">
          {LINKS_OPEN_IN_CHOICES.map((c) => (
            <label key={c.pref} className="settings-tab" data-selected={pref === c.pref || undefined}>
              <input type="radio" name="settings-open-links-in" value={c.pref} checked={pref === c.pref}
                onChange={() => run(() => setLinksOpenIn(c.pref))} />
              {c.label}
            </label>
          ))}
        </fieldset>
      </li>
    </ul>
  );
}

const SUBMIT_KEY_CHOICES: { pref: SubmitKey; label: string }[] = [
  { pref: "enter", label: "Enter" }, { pref: "cmdEnter", label: "⌘/Ctrl+Enter" },
];

/** Named for what happens to the MESSAGE, not for the mechanism: "steer" is the word the adapters and
 *  `AGENT_MIDTURN_DELIVERY` use, and it says nothing to someone who has not read them. */
const MID_TURN_CHOICES: { mode: MidTurnMode; label: string }[] = [
  { mode: "queue", label: "Waits its turn" }, { mode: "steer", label: "Sends now" },
];

/** The seed a face is really wearing. `seedFor` answers null for an untouched Realm, whose whole
 *  point is to write nothing — but a field showing the current colour and a preview painting it both
 *  need values, and Realm's own seeds are the only honest ones to show. */
function faceSeed(name: ThemeName, face: Mode, override: ThemeOverride | undefined): ThemeSeed {
  return seedFor(name, face, override ?? {}) ?? REALM_SEED[face];
}

/** ...and as the palette it derives to. Realm's face is the static CSS in tokens.css, which a preview
 *  nested in the page cannot reach — `data-mode` only flips the token blocks at `:root` — so it is
 *  derived here like any other palette's. */
function facePalette(name: ThemeName, face: Mode, override: ThemeOverride | undefined, contrast: number): Record<string, string> {
  return derivationFor(name)(faceSeed(name, face, override), face, contrast);
}

/** The window, small enough to read at a glance: the ground, the sidebar over it, two cards and the
 *  accent. Built from the derived palette rather than from swatches, so the thing being previewed is
 *  the arrangement the app actually is and not four dots in a row. */
function MiniWindow({ vars }: { vars: Record<string, string> }) {
  return (
    <span className="mini-window" style={vars as CSSProperties} aria-hidden>
      <span className="mini-sidebar"><i /><i /><i /></span>
      <span className="mini-body"><span className="mini-card"><i /><i className="mini-accent" /></span><span className="mini-card"><i /></span></span>
    </span>
  );
}

/** A diff in the palette on the row above it. The spans carry highlight.js's own class names, which
 *  styles.css already maps onto the ten `--syn-*` roles — so this themes itself off the scope's
 *  custom properties exactly as a real transcript does, and cannot drift from one. */
function CodePreview({ vars }: { vars: Record<string, string> }) {
  return (
    <pre className="code-preview" style={vars as CSSProperties} aria-label="Preview">
      <code>
        <span className="cp-line"><span className="hljs-comment">{"// resolve the palette for this face"}</span></span>
        <span className="cp-line"><span className="hljs-keyword">export function</span>{" "}<span className="hljs-title">paletteFor</span>(<span className="hljs-params">selection</span>: <span className="hljs-type">ThemeSelection</span>) {"{"}</span>
        <span className="cp-line" data-diff="del">  <span className="hljs-keyword">return</span> selection.<span className="hljs-attr">dark</span>;</span>
        <span className="cp-line" data-diff="add">  <span className="hljs-keyword">const</span> name = selection[<span className="hljs-string">&quot;light&quot;</span>];</span>
        <span className="cp-line" data-diff="add">  <span className="hljs-keyword">return</span> faces(name).length &gt; <span className="hljs-number">0</span> ? name : <span className="hljs-string">&quot;realm&quot;</span>;</span>
        <span className="cp-line">{"}"}</span>
      </code>
    </pre>
  );
}

/**
 * Importing a VS Code colour theme, and what is already imported.
 *
 * Under the grid rather than in it: importing is a thing you do once, and a card shaped like a
 * palette that is actually a file picker would be a card that repaints nothing when you press it.
 *
 * Each imported theme gets a line rather than only a card, because a card cannot say the two things
 * an import owes you — where it came from, and how much of it Realm had to work out. A theme whose
 * file stated three of the thirteen colours looks like a theme until you notice it is mostly Realm.
 */
function ImportedThemes({ face, selected, live }: { face: Mode; selected: ThemeName; live?: boolean }) {
  const themes = useApp((s) => s.customThemes);
  const removeCustomTheme = useApp((s) => s.removeCustomTheme);
  const run = useApp((s) => s.run);
  // Only the ones with THIS face. A dark import has nothing to offer the light slot, and listing it
  // under a grid that cannot select it would be a row that does nothing.
  const mine = themes.filter((t) => t.mode === face);
  return (
    <div className="theme-vsc-list" data-setting={live ? "vscode-theme" : undefined}>
      {mine.length > 0 && <FoldedList items={mine} keyOf={(t) => t.id} chosen={selected} listClass="theme-vsc-rows" render={(t) => (
        <div className="theme-vsc">
          <span className="theme-vsc-name">{t.label}</span>
          {/* What the file did not say. Silent when it said everything, because a note that appears
              every time is a note nobody reads by the third import. */}
          {t.source.derived.length > 0 && (
            <span className="theme-vsc-note" title={`Not stated in the file: ${t.source.derived.join(", ")}`}>
              {t.source.derived.length} of 13 worked out
            </span>
          )}
          <button type="button" className="btn-quiet" aria-label={`Remove ${t.label}`}
            onClick={() => run(() => removeCustomTheme(t.id))}>Remove</button>
        </div>
      )} />}
      <ImportThemeButton face={face} />
    </div>
  );
}

/**
 * Import a theme: a menu of what needs no typing first, the themes the editors on this Mac have
 * installed for this face, grouped by editor; then a theme file; then a theme described in words.
 * Each opens a new session with the import under way in its prompter, and the agent's
 * `theme_import` puts the theme on when it lands. The list is read when the menu opens, so a theme
 * installed in an editor a minute ago is on it.
 */
function ImportThemeButton({ face }: { face: Mode }) {
  const listEditorThemes = useApp((s) => s.listEditorThemes);
  const importThemeInSession = useApp((s) => s.importThemeInSession);
  const run = useApp((s) => s.run);
  const anchor = useRef<HTMLButtonElement>(null);
  const [installed, setInstalled] = useState<EditorTheme[] | null>(null);
  const items: MenuItem[] = [];
  let editor: string | null = null;
  for (const theme of installed ?? []) {
    if (theme.editor !== editor) items.push({ kind: "header", label: theme.editor });
    editor = theme.editor;
    items.push({ label: theme.label, title: theme.path, onSelect: () => run(() => importThemeInSession(theme)) });
  }
  if (items.length > 0) items.push({ kind: "separator" });
  items.push(
    { label: "Choose a theme file…", onSelect: () => run(() => importThemeInSession("file")) },
    { label: "Describe a theme…", onSelect: () => run(() => importThemeInSession("describe")) },
  );
  return (
    <>
      <button ref={anchor} type="button" className="btn-quiet theme-vsc-add" aria-haspopup="menu" aria-expanded={installed !== null}
        onClick={() => run(async () => setInstalled((await listEditorThemes()).filter((t) => t.mode === face)))}>
        Import a theme
      </button>
      {installed && <Menu anchorRef={anchor} label="Import a theme" onClose={() => setInstalled(null)} items={items} />}
    </>
  );
}

/**
 * A face for one role: the bundled family, a system stack, anything installed on this Mac, and
 * anything downloaded from Google Fonts.
 *
 * Grouped, because the four sources answer different questions and a flat list of seven hundred
 * families answers none of them. The two Realm ships lead, because they are the ones guaranteed to
 * have the axes the chrome is drawn against.
 *
 * The CODE role is offered only monospace families out of the Google catalog, and every local family
 * regardless — the OS list carries no category, and refusing to show someone a font they have
 * installed because Realm cannot tell what kind it is would be guessing at their expense.
 */
const FONT_ROLE_LABEL: Record<FontRole, string> = { ui: "UI font", code: "Code font", content: "Content font" };

function FontSelect({ role, value, onPick }: { role: FontRole; value: FontId; onPick: (id: FontId) => void }) {
  const installed = useApp((s) => s.installedFonts);
  const local = useApp((s) => s.localFonts);
  const refreshLocalFonts = useApp((s) => s.refreshLocalFonts);
  const run = useApp((s) => s.run);
  // Read when the control mounts, not at boot: it is a permissioned call for a list most launches
  // never look at.
  useEffect(() => { if (local.length === 0) run(() => refreshLocalFonts()); }, [local.length, refreshLocalFonts, run]);
  /* A family that is no longer on offer — uninstalled from the Mac since it was chosen, or a theme
     file edited by hand. Without a matching option the select renders BLANK, which tells the reader
     their font setting is empty when it is not: the stack still names that family and still falls
     through to the fallback behind it. So it gets an option of its own that says what happened. */
  const known = FONT_FACES[role].some((f) => f.id === value)
    || installed.some((f) => f.family === value) || local.includes(value);
  return (
    <select aria-label={FONT_ROLE_LABEL[role]} value={value}
      onChange={(e) => onPick(e.target.value)}>
      {FONT_FACES[role].map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      {!known && <option value={value}>{value} — not installed</option>}
      {installed.length > 0 && (
        <optgroup label="From Google Fonts">
          {installed.map((f) => <option key={f.family} value={f.family}>{f.family}</option>)}
        </optgroup>
      )}
      {local.length > 0 && (
        <optgroup label="On this Mac">
          {local.map((f) => <option key={f} value={f}>{f}</option>)}
        </optgroup>
      )}
    </select>
  );
}

/**
 * Getting a family from Google Fonts, and what has already been got.
 *
 * It DOWNLOADS rather than linking, and the row says so, because that is the fact a person needs:
 * the font is on this Mac afterwards and the app never asks Google about it again. An app that
 * re-fetched its own typeface every launch would have no text the first time you opened it on a
 * plane, and would be telling Google when you open your editor.
 *
 * The catalog is fetched when this is first opened rather than at boot — two thousand entries and a
 * 2.7MB download, for a list most launches never look at.
 */
function FontLibrary() {
  const installed = useApp((s) => s.installedFonts);
  const catalog = useApp((s) => s.fontCatalog);
  const refreshFontCatalog = useApp((s) => s.refreshFontCatalog);
  const installFont = useApp((s) => s.installFont);
  const removeFont = useApp((s) => s.removeFont);
  const run = useApp((s) => s.run);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const results = useRef<HTMLUListElement>(null);
  useDissolve(results);
  useEffect(() => { if (open && !catalog) run(() => refreshFontCatalog()); }, [open, catalog, refreshFontCatalog, run]);

  const have = new Set(installed.map((f) => f.family));
  const q = query.trim().toLowerCase();
  /* Capped at twenty. The catalog is two thousand families and a select of all of them is a list
     nobody scrolls — the search is the way through it, and a cap is what makes typing feel like it
     is doing something. */
  const shown = (catalog ?? []).filter((f) => !have.has(f.family) && (!q || f.family.toLowerCase().includes(q))).slice(0, 20);

  return (
    <div className="font-library" data-setting="font-library">
      {installed.length > 0 && (
        <ul className="font-installed">
          {installed.map((f) => (
            <li key={f.family}>
              {/* Set IN the family it names — the only honest preview of a typeface is the typeface. */}
              <span className="font-installed-name" style={{ fontFamily: `"${f.family}", var(--font-ui)` }}>{f.family}</span>
              <span className="font-installed-size">{Math.round(f.bytes / 1024)} KB</span>
              <button type="button" className="btn-quiet" aria-label={`Remove ${f.family}`}
                onClick={() => run(() => removeFont(f.family))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn-quiet font-library-toggle" aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>
        {open ? "Close" : "Add a font from Google Fonts…"}
      </button>
      {open && (
        <div className="font-browser">
          <input className="search-field" type="search" aria-label="Search Google Fonts"
            placeholder={catalog ? `Search ${catalog.length} families…` : "Loading the catalogue…"}
            value={query} onChange={(e) => setQuery(e.target.value)} />
          {catalog === null ? <p className="env-empty">Fetching the list from Google…</p> : shown.length === 0 ? (
            <p className="env-empty">{q ? "No family matches that." : "Everything here is already installed."}</p>
          ) : (
            <ul className="font-results" ref={results}>
              {shown.map((f) => (
                <li key={f.family}>
                  <span className="font-result-name">{f.family}</span>
                  <span className="font-result-cat">{f.category}</span>
                  <button type="button" className="btn-quiet" disabled={busy !== null}
                    onClick={() => run(async () => {
                      setBusy(f.family);
                      try { await installFont(f.family); } finally { setBusy(null); }
                    })}>{busy === f.family ? "Downloading…" : "Add"}</button>
                </li>
              ))}
            </ul>
          )}
          {/* The one fact that is not obvious and that the whole design turns on. */}
          <p className="settings-hint">Realm downloads the files once and keeps them on this Mac. Nothing is fetched from Google afterwards.</p>
        </div>
      )}
    </div>
  );
}

/** The palette the konami sequence pays out, and the only one the grid ever withholds. */
const LOCKED_PALETTE: ThemeName = "phosphor";

/** One face's palette picker. A card is painted in the palette it names, in the face this row is
 *  for, off the same derivation the app applies — so what is on the card is what the window becomes.
 *  Only palettes with that face are offered: a palette that cannot dress a lit window has no honest
 *  card to show in the light row.
 *
 *  The cards and their disclosure, without a row around them: the live face is a row of the
 *  Appearance group and the other face is a disclosure inside one, and a `.settings-row` nested in a
 *  `.settings-row` would paint a second surface on top of the first.
 *
 *  `live` marks the face the window is wearing: its colours and its import are the ones a search
 *  lands on, since the other face's sit inside a disclosure of their own. */
function PaletteChoices({ face, selected, onSelect, live }:
  { face: Mode; selected: ThemeName; onSelect: (name: ThemeName) => void; live?: boolean }) {
  const konamiUnlocked = useApp((s) => s.konamiUnlocked);
  // Hidden rather than disabled: a locked card in the grid would advertise that something is missing
  // and turn the whole thing into a puzzle with a visible answer slot.
  /* `allThemes()` rather than `THEMES`: an imported VS Code theme is a palette like any other once
     it has been translated, and the grid is where you choose a palette. It is read through the store
     so the grid re-renders when one is imported — the registry itself is module state and would not
     notify anyone. */
  useApp((s) => s.customThemes);
  const offered = allThemes().filter((t) => themeModes(t.name).includes(face) && (t.name !== LOCKED_PALETTE || konamiUnlocked));
  const palette = offered.find((t) => t.name === selected) ?? THEMES[0]!;
  // The preview is of the palette AS EDITED, at the contrast in force — a preview of something other
  // than what the window will do is worse than no preview.
  const override = useApp((s) => s.themeOverrides[overrideKey(palette.name, face)]);
  const contrast = useApp((s) => s.contrast);
  return (
    <>
      <FoldedList items={offered} keyOf={(t) => t.name} chosen={selected} listClass="theme-grid"
        label={face === "light" ? "Light theme" : "Dark theme"}
        render={(t) => {
          const [page, surface, accent, string, line] = themeSwatches(t.name, face);
          return (
            <label className="theme-card" data-selected={selected === t.name || undefined}
              style={{ background: page, borderColor: surface }}>
              <input type="radio" name={`settings-palette-${face}`} value={t.name} checked={selected === t.name}
                onChange={() => onSelect(t.name)} />
              <span className="theme-card-swatches" aria-hidden>
                {[surface, accent, string].map((c, i) => <span key={i} style={{ background: c, boxShadow: `0 0 0 1px ${line}` }} />)}
              </span>
              <span className="theme-card-name" style={{ color: accent }}>{t.label}</span>
            </label>
          );
        }} />
      <ImportedThemes face={face} selected={selected} live={live} />
      {/* The blurb, the code preview and the three seed fields are all answers to "what does this
          palette actually look like in use" — a question you ask once, while choosing, and never
          again. Open, they were two screens of chrome per face, on a tab whose other six settings
          are one row each. Behind one disclosure they are still a click away and no longer the
          shape of the page. */}
      <details className="theme-detail" data-setting={live ? "theme-colours" : undefined}>
        <summary><Icon name="chevronRight" size={12} className="disclosure-mark" />{palette.label}: preview and colours</summary>
        <p className="settings-hint">{palette.blurb}{palette.credit ? ` ${palette.credit}.` : ""}</p>
        <CodePreview vars={facePalette(palette.name, face, override, contrast)} />
        <ThemeOverrideEditor name={palette.name} face={face} />
      </details>
    </>
  );
}

/** The three seeds that decide what a palette feels like — its paper, its text and its one hue.
 *  Edits go into the SEED and back through the same derivation a vendored palette goes through, so a
 *  moved background gets the surface ladder, the ink ramp and the contrast correction rather than a
 *  raw value written past all three. */
const OVERRIDE_FIELDS = [
  { role: "accent", label: "Accent" }, { role: "bg", label: "Background" }, { role: "ink", label: "Foreground" },
] as const;

function ThemeOverrideEditor({ name, face }: { name: ThemeName; face: Mode }) {
  const override = useApp((s) => s.themeOverrides[overrideKey(name, face)]);
  const contrast = useApp((s) => s.contrast);
  const setThemeOverride = useApp((s) => s.setThemeOverride);
  const resetThemeOverride = useApp((s) => s.resetThemeOverride);
  const run = useApp((s) => s.run);
  const [copied, setCopied] = useState(false);
  const [importing, setImporting] = useState(false);
  const [rejected, setRejected] = useState<string | null>(null);
  const paste = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const seed = faceSeed(name, face, override);
  // Measured at the contrast the app is actually running at, not at the default — the ramp's spread
  // is one of the things a tier's ratio depends on, and a warning computed against a setting the
  // user is not using would name the wrong roles.
  const misses = contrastMisses(seed, face, contrast, derivationFor(name));
  const label = THEMES.find((t) => t.name === name)?.label ?? name;

  return (
    <fieldset className="theme-overrides" aria-label={`${face === "light" ? "Light" : "Dark"} theme colours`}>
      {OVERRIDE_FIELDS.map(({ role, label }) => (
        <label key={role} className="theme-override">
          <span>{label}</span>
          <input type="color" aria-label={`${label} colour`} value={seed[role]}
            onChange={(e) => run(() => setThemeOverride(name, face, { [role]: e.target.value }))} />
          {/* Text as well as a swatch: a hex is a value you paste from somewhere else, and the OS
              colour picker cannot be typed into. Committed on blur/Enter rather than per keystroke —
              every prefix of a hex is a different colour, and "#f" would repaint the window red on
              the way to "#f92672". */}
          <input type="text" className="hex" aria-label={`${label} hex`} defaultValue={seed[role]} key={seed[role]}
            spellCheck={false} maxLength={7}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            onBlur={(e) => {
              const hex = e.target.value.trim();
              if (isHexColour(hex)) run(() => setThemeOverride(name, face, { [role]: hex }));
              else e.target.value = seed[role];
            }} />
        </label>
      ))}
      {isOverridden(override) && (
        <button type="button" className="btn-quiet" onClick={() => run(() => resetThemeOverride(name, face))}>
          Reset to {label}
        </button>
      )}
      {/* Copy emits the face AS EDITED, so what lands on the clipboard is what is on screen — the
          palette's own seeds under a set of overrides would be a theme the user was not looking at. */}
      <button type="button" className="btn-quiet"
        onClick={() => { void navigator.clipboard?.writeText(exportTheme(label, face, seed)); setCopied(true); }}>
        {copied ? "Copied" : "Copy theme"}
      </button>
      <button type="button" className="btn-quiet" aria-expanded={importing}
        onClick={() => { setImporting((o) => !o); setRejected(null); }}>Import</button>
      {importing && (
        // A paste box rather than a button that reads the clipboard: a rejection has to be shown
        // beside the thing that was rejected, and reaching for the clipboard on a click is a
        // permission prompt in exchange for one saved keystroke.
        <div className="theme-vsc">
          <textarea aria-label="Theme to import" spellCheck={false} rows={4}
            placeholder={`{ "realmTheme": 1, "name": …, "mode": "${face}", "seed": { … } }`}
            onChange={() => setRejected(null)} ref={paste} />
          <div className="theme-import-actions">
            <button type="button" className="btn" onClick={() => {
              const result = importTheme(paste.current?.value ?? "", face);
              if (!result.ok) { setRejected(result.reason); return; }
              setRejected(null); setImporting(false);
              run(() => setThemeOverride(name, face, { ...result.doc.seed }));
            }}>Apply</button>
            {rejected && <p className="settings-hint" data-tone="danger">{rejected}</p>}
          </div>
        </div>
      )}
      {/* Named, not corrected. The ground and the ink are the two seeds nothing lifts — moving them
          silently to clear a floor hands back a theme the user did not pick — and a hue that misses
          after its whole lift budget is one this ramp cannot carry. Either way the useful thing to
          show is which colour, and by how much. */}
      {misses.length > 0 && (
        <p className="settings-hint" data-tone="warn">
          {`Below the contrast Realm holds every palette to: ${misses.map((m) => `${m.role} ${m.ratio.toFixed(1)}:1 (needs ${m.floor}:1)`).join(", ")}.`}
        </p>
      )}
    </fieldset>
  );
}

/**
 * Appearance: what the window looks like, and the faces it is set in.
 *
 * Grouped lists, not a form of stacked fields with a paragraph under each. A settings page is
 * scanned for the control you came for; every sentence between two rows is a sentence between every
 * visit and that control. What survives on screen is a label, its control, and the few lines that
 * say something the control cannot — an unavailable option's reason, a consequence that outlives the
 * click. The rest rides the control's own `title`.
 *
 * The first group has no heading: it is what the page is called, and a heading restating the page's
 * own name is the chrome every other page here dropped.
 */
function AppearanceTab() {
  const themePref = useApp((s) => s.themePref);
  const setThemePref = useApp((s) => s.setThemePref);
  const themeNames = useApp((s) => s.themeNames);
  const themeOverrides = useApp((s) => s.themeOverrides);
  const setThemeName = useApp((s) => s.setThemeName);
  const contrast = useApp((s) => s.contrast);
  const setContrast = useApp((s) => s.setContrast);
  const fonts = useApp((s) => s.fonts);
  const setFonts = useApp((s) => s.setFonts);
  const groundAlpha = useApp((s) => s.groundAlpha);
  const setGroundAlpha = useApp((s) => s.setGroundAlpha);
  const paneAlpha = useApp((s) => s.paneAlpha);
  const setPaneAlpha = useApp((s) => s.setPaneAlpha);
  const reduceMotion = useApp((s) => s.reduceMotion);
  const setReduceMotion = useApp((s) => s.setReduceMotion);
  const prompterFollowsPane = useApp((s) => s.prompterFollowsPane);
  const setPrompterFollowsPane = useApp((s) => s.setPrompterFollowsPane);
  const themeBubble = useApp((s) => s.themeBubble);
  const setThemeBubble = useApp((s) => s.setThemeBubble);
  const clearOverPicture = useApp((s) => s.clearOverPicture);
  const setClearOverPicture = useApp((s) => s.setClearOverPicture);
  const look = useApp((s) => s.look);
  const setLook = useApp((s) => s.setLook);
  const plainReason = usePlainReason();
  const run = useApp((s) => s.run);

  // The face on screen. Both slots are always editable — the point of two is that you set the one
  // you are not looking at — so this only decides which row is marked as the live one.
  const mode = useResolvedMode(themePref);
  const other: Mode = mode === "light" ? "dark" : "light";
  const material = hasWindowMaterial();

  return (
    <div className="form">
      <div className="settings-group">
        <div className="settings-row" data-stack data-setting="theme">
          <div className="settings-row-main"><span className="settings-row-name">Theme</span></div>
          {/* A card per choice, each showing the window it produces. "System" shows both faces because
              that is what choosing it means — the card cannot promise which one you will get. */}
          <fieldset className="mode-grid" aria-label="Theme">
            {THEME_CHOICES.map((t) => (
              <label key={t.pref} className="mode-card" data-selected={themePref === t.pref || undefined}>
                <input type="radio" name="settings-theme" value={t.pref} checked={themePref === t.pref}
                  onChange={() => run(() => setThemePref(t.pref))} />
                <span className="mode-card-preview" data-split={t.pref === "system" || undefined}>
                  {(t.pref === "system" ? (["light", "dark"] as const) : [t.pref as Mode]).map((face) => (
                    <MiniWindow key={face} vars={facePalette(paletteFor(themeNames, face), face, themeOverrides[overrideKey(paletteFor(themeNames, face), face)], contrast)} />
                  ))}
                </span>
                <span className="mode-card-name">{t.label}</span>
              </label>
            ))}
          </fieldset>
        </div>

        {/* The face you are LOOKING at, in full. `data-live` marks it so the window and the page agree
            about which row explains what is in front of you. */}
        <div className="settings-row" data-stack data-live data-setting={`palette-${mode}`}>
          <div className="settings-row-main">
            <span className="settings-row-name">{mode === "light" ? "Light theme" : "Dark theme"}</span>
          </div>
          <PaletteChoices face={mode} selected={themeNames[mode]} live
            onSelect={(name) => run(() => setThemeName(mode, name))} />
        </div>
        {/* And the other one, folded away. Setting the face you are not in is the whole reason there
            are two rows — but it is a thing you do occasionally, and open it doubled the length of the
            page with a grid nobody looking at this window can see the effect of. Named as the live row
            is, so a search for "Light theme" lands on a row that says so. */}
        <div className="settings-row" data-stack data-setting={`palette-${other}`}>
          <details className="theme-other">
            <summary><Icon name="chevronRight" size={12} className="disclosure-mark" />{other === "light" ? "Light theme" : "Dark theme"}</summary>
            <PaletteChoices face={other} selected={themeNames[other]}
              onSelect={(name) => run(() => setThemeName(other, name))} />
          </details>
        </div>

        <div className="settings-row" data-setting="contrast">
          <div className="settings-row-main"><span className="settings-row-name">Contrast</span></div>
          <div className="slider-row" title="Adjusts the contrast of labels, metadata, fills, and borders.">
            <Slider aria-label="Contrast"
              min={CONTRAST_RANGE.min} max={CONTRAST_RANGE.max} step={1}
              value={contrast} onChange={(e) => run(() => setContrast(Number(e.target.value)))} />
            <span className="slider-value">{contrast}</span>
          </div>
        </div>

        <TranslucencyRow id="sidebar-translucency" label="Sidebar translucency" amount="Sidebar transparency"
          alpha={groundAlpha} range={GROUND_ALPHA_RANGE} fallback={DEFAULT_GROUND_ALPHA} material={material}
          onChange={(v) => run(() => setGroundAlpha(v))}
          title="How much of the desktop behind the window shows through the sidebar, all the way to none of the sidebar at all. Past the default its labels get harder to read over a bright or busy desktop. Realm also follows the system's Reduce Transparency setting: with it on the sidebar is opaque whatever this says, and your value comes back when you turn it off."
          /* Off macOS both controls are inert, and a disabled control with no reason beside it is
             the one case where the sentence has to stay on the page. Once, on the first of the two:
             the second is disabled for the same reason, directly under it. */
          why={material ? undefined : `${PLATFORM_NAMES[window.realm?.platform ?? ""] ?? "This platform"} has no window material — there is nothing behind the window to reveal. Both settings are kept and apply on a Mac.`} />
        <TranslucencyRow id="pane-translucency" label="Pane translucency" amount="Pane transparency"
          alpha={paneAlpha} range={PANE_ALPHA_RANGE} fallback={DEFAULT_PANE_ALPHA} material={material}
          onChange={(v) => run(() => setPaneAlpha(v))}
          title="How much of the desktop behind the window shows through the panes, all the way to none of the pane at all. Realm starts at the see-through end; over a bright or busy desktop, move it toward opaque to keep text easy to read. Reduce Transparency makes the panes opaque as well." />

        <div className="settings-row" data-setting="prompter-ground">
          <div className="settings-row-main"><span className="settings-row-name">Prompter on plain panes</span></div>
          <fieldset className="settings-tabs" aria-label="Prompter on plain panes"
            title="Choose the Plain prompter's fill on panes without wallpaper. Match pane follows the Pane translucency slider.">
            {([[false, "Canvas"], [true, "Match pane"]] as const).map(([followsPane, label]) => (
              <label key={label} className="settings-tab" data-selected={prompterFollowsPane === followsPane || undefined}>
                <input type="radio" name="settings-prompter-ground" checked={prompterFollowsPane === followsPane}
                  onChange={() => run(() => setPrompterFollowsPane(followsPane))} />
                {label}
              </label>
            ))}
          </fieldset>
        </div>

        <div className="settings-row" data-setting="your-messages">
          <div className="settings-row-main"><span className="settings-row-name">Your messages</span></div>
          <fieldset className="settings-tabs" aria-label="Your messages"
            title="See-through follows Pane translucency and over a background shows the picture. Theme colour keeps the theme's solid bubble.">
            {([[false, "See-through"], [true, "Theme colour"]] as const).map(([v, label]) => (
              <label key={label} className="settings-tab" data-selected={themeBubble === v || undefined}>
                <input type="radio" name="settings-your-messages" checked={themeBubble === v}
                  onChange={() => run(() => setThemeBubble(v))} />
                {label}
              </label>
            ))}
          </fieldset>
        </div>

        <div className="settings-row" data-setting="look">
          <div className="settings-row-main">
            <span className="settings-row-name">Controls</span>
            {/* Glass chosen and held back says why, so the choice never reads as one that did nothing. */}
            {plainReason && (
              <span className="settings-row-detail">{PLAIN_REASON_TEXT[plainReason]}</span>
            )}
          </div>
          <fieldset className="settings-tabs" aria-label="Controls"
            title="Glass bends and softens what is behind the prompter, its pickers, switches and segmented controls, and over a background carries the picture's colour. It goes back to plain while Reduce Transparency or the Mac's Low Power Mode is on. Realm's own Low power leaves it on.">
            {LOOK_CHOICES.map((c) => (
              <label key={c.look} className="settings-tab" data-selected={look === c.look || undefined}>
                <input type="radio" name="settings-look" value={c.look} checked={look === c.look}
                  onChange={() => run(() => setLook(c.look))} />
                {c.label}
              </label>
            ))}
          </fieldset>
        </div>

        {/* The app's one motion mechanism is the system's `prefers-reduced-motion`, and this is an
            answer to that same question rather than a second one: main has the window report the
            chosen value, so every rule and listener that already honours the Mac honours this. */}
        <div className="settings-row" data-setting="reduce-motion">
          <div className="settings-row-main"><span className="settings-row-name">Reduce motion</span></div>
          <fieldset className="settings-tabs" aria-label="Reduce motion"
            title="System follows the Mac's own Reduce Motion setting. On and Off decide it for Realm whatever the Mac says.">
            {MOTION_CHOICES.map((m) => (
              <label key={m.pref} className="settings-tab" data-selected={reduceMotion === m.pref || undefined}>
                <input type="radio" name="settings-reduce-motion" value={m.pref} checked={reduceMotion === m.pref}
                  onChange={() => run(() => setReduceMotion(m.pref))} />
                {m.label}
              </label>
            ))}
          </fieldset>
        </div>

        {/* Offered only where main can put it on a Dock. The sentence is the one fact the tiles cannot
            say: a running app can change its own Dock tile and nothing else, so the Finder keeps the
            bundle's icon (main/app-icon.ts). */}
        {canChooseAppIcon() && (
          <div className="settings-row" data-stack data-setting="app-icon">
            <div className="settings-row-main">
              <span className="settings-row-name">App icon</span>
              <span className="settings-row-desc">Shown in the Dock while Realm is open. The Finder and Launchpad keep the standard icon.</span>
            </div>
            <AppIconPicker />
          </div>
        )}
      </div>

      <h3 className="settings-head">Background</h3>
      <div className="settings-group">
        <BackgroundPicker mode={mode} />
        <div className="settings-row" data-setting="prompter-over-picture">
          <div className="settings-row-main"><span className="settings-row-name">Prompter over a picture</span></div>
          <fieldset className="settings-tabs" aria-label="Prompter over a picture"
            title="Blur shows the picture behind the prompter softened and dimmed so its words read. Clear shows the picture as it is.">
            {([[false, "Blur"], [true, "Clear"]] as const).map(([v, label]) => (
              <label key={label} className="settings-tab" data-selected={clearOverPicture === v || undefined}>
                <input type="radio" name="settings-prompter-over-picture" checked={clearOverPicture === v}
                  onChange={() => run(() => setClearOverPicture(v))} />
                {label}
              </label>
            ))}
          </fieldset>
        </div>
      </div>

      <h3 className="settings-head">Text</h3>
      <div className="settings-group">
        <div className="settings-row" data-setting="ui-font">
          <div className="settings-row-main"><span className="settings-row-name">UI font</span></div>
          <div className="font-row">
            <FontSelect role="ui" value={fonts.ui} onPick={(id) => run(() => setFonts({ ui: id }))} />
            <select aria-label="UI font weight" value={fonts.uiWeight}
              onChange={(e) => run(() => setFonts({ uiWeight: e.target.value as FontWeight }))}>
              {FONT_WEIGHTS.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
            </select>
          </div>
        </div>
        <div className="settings-row" data-setting="ui-font-size">
          <div className="settings-row-main"><span className="settings-row-name">UI font size</span></div>
          {/* The size the body text is set at, every other size in proportion to it — what ⌘+ and ⌘−
              do to the text without what they do to the layout. They stay page zoom. */}
          <div className="slider-row" title="Every label, row and message, in proportion — the smallest labels stop at 11px. ⌘+ and ⌘− still zoom the whole window, layout and all.">
            <Slider aria-label="UI font size"
              min={UI_SIZE_RANGE.min} max={UI_SIZE_RANGE.max} step={1}
              value={fonts.uiSize} onChange={(e) => run(() => setFonts({ uiSize: Number(e.target.value) }))} />
            <span className="slider-value">{fonts.uiSize}px</span>
          </div>
        </div>
        <div className="settings-row" data-setting="content-font">
          <div className="settings-row-main"><span className="settings-row-name">Content font</span></div>
          <div className="font-row" title="Messages, rendered markdown and documents. Everything else stays in the UI font.">
            <FontSelect role="content" value={fonts.content} onPick={(id) => run(() => setFonts({ content: id }))} />
          </div>
        </div>
        <div className="settings-row" data-setting="line-height">
          <div className="settings-row-main"><span className="settings-row-name">Line height</span></div>
          {/* An OFFSET, not a value. Prose is 1.6, markdown 1.55 and a code block 1.65, and those
              three are a judgement about each surface — a control that set one number would flatten
              them and lose the reason a code block breathes more than a paragraph. The readout names
              the ratio prose lands on, because "+10" is a number about the control and 1.70 is a
              number about the text. */}
          <div className="slider-row" title="Moves the leading of messages, markdown and the prompter together, each from its own starting ratio. Code panes, terminals and diffs keep theirs — their line box is a grid the gutter is measured against.">
            <Slider aria-label="Line height"
              min={LEADING_RANGE.min} max={LEADING_RANGE.max} step={LEADING_RANGE.step}
              value={fonts.leading} onChange={(e) => run(() => setFonts({ leading: Number(e.target.value) }))} />
            <span className="slider-value">{(1.6 + fonts.leading / 100).toFixed(2)}</span>
          </div>
        </div>
        <div className="settings-row" data-setting="code-font">
          <div className="settings-row-main"><span className="settings-row-name">Code font</span></div>
          <div className="font-row" title="Code, diffs, terminals and keyboard hints. Open terminals change face with this setting.">
            <FontSelect role="code" value={fonts.code} onPick={(id) => run(() => setFonts({ code: id }))} />
          </div>
        </div>
        <div className="settings-row" data-setting="code-font-size">
          <div className="settings-row-main"><span className="settings-row-name">Code font size</span></div>
          <div className="slider-row" title="Everything set in the code font: code blocks, diffs, the editor, terminals and keyboard hints.">
            <Slider aria-label="Code font size"
              min={CODE_SIZE_RANGE.min} max={CODE_SIZE_RANGE.max} step={1}
              value={fonts.codeSize} onChange={(e) => run(() => setFonts({ codeSize: Number(e.target.value) }))} />
            <span className="slider-value">{fonts.codeSize}px</span>
          </div>
        </div>
      </div>
      {/* Kept on the page, where the rest of this page's prose went to a title: it explains a control
          that ISN'T there. The asymmetry is a fact about the stylesheet, not a judgement — every mono
          surface sets its font with the `font:` shorthand, which resets weight by definition, so a
          code weight would mean editing fifty-odd rules or hiding a weight inside a family name. */}
      <p className="settings-hint">Weight follows the app's own scale here.</p>
      <FontLibrary />
      <CaretSettings />
    </div>
  );
}

/**
 * General: how sessions start and send, how the sidebar orders itself, what asks before it deletes,
 * the terminals, updates, power, and the eggs. The credit closes it, because this is the page about
 * the app itself.
 */
function GeneralTab() {
  const submitKey = useApp((s) => s.submitKey);
  const setSubmitKey = useApp((s) => s.setSubmitKey);
  const prefs = useApp((s) => s.settingsPrefs);
  const refreshSettingsPrefs = useApp((s) => s.refreshSettingsPrefs);
  const setDefaultPermissionMode = useApp((s) => s.setDefaultPermissionMode);
  const setMidTurnMode = useApp((s) => s.setMidTurnMode);
  const midTurnMode = useApp((s) => s.midTurnMode);
  const sidebarActivityOrder = useApp((s) => s.sidebarActivityOrder);
  const setSidebarActivityOrder = useApp((s) => s.setSidebarActivityOrder);
  const confirmDelete = useApp((s) => s.confirmDelete);
  const setConfirmDelete = useApp((s) => s.setConfirmDelete);
  const terminalHistory = useApp((s) => s.terminalHistory);
  const setTerminalHistory = useApp((s) => s.setTerminalHistory);
  const eventRetentionDays = useApp((s) => s.eventRetentionDays);
  const setEventRetentionDays = useApp((s) => s.setEventRetentionDays);
  const terminalColors = useApp((s) => s.terminalColors);
  const setTerminalColors = useApp((s) => s.setTerminalColors);
  const lowPower = useApp((s) => s.lowPower);
  const setLowPower = useApp((s) => s.setLowPower);
  const preventSleep = useApp((s) => s.preventSleep);
  const setPreventSleep = useApp((s) => s.setPreventSleep);
  const terminalDock = useApp((s) => s.terminalDock);
  const setTerminalDock = useApp((s) => s.setTerminalDock);
  const easterEggs = useApp((s) => s.easterEggs);
  const setEasterEggs = useApp((s) => s.setEasterEggs);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => refreshSettingsPrefs()); }, [run, refreshSettingsPrefs]);
  // bypassPermissions must never be a one-click slip, HERE least of all: this is every future
  // session at once. Same two-step as the composer chip.
  const [confirmBypass, setConfirmBypass] = useBypassConfirm();

  const supported = SELECTABLE_AGENT_KINDS.filter((k) => AGENT_SUPPORTS_PERMISSION_MODES[k]);
  const unsupported = SELECTABLE_AGENT_KINDS.filter((k) => !AGENT_SUPPORTS_PERMISSION_MODES[k]);
  const labels = (ks: readonly AgentKind[]) => ks.map((k) => AGENT_META[k].label).join(", ");

  return (
    <div className="form">
      <h3 className="settings-head">Sessions</h3>
      <div className="settings-group">
        <div className="settings-row" data-setting="submit-key">
          <div className="settings-row-main"><span className="settings-row-name">Send message with</span></div>
          <fieldset className="settings-tabs" aria-label="Send message with"
            title={submitKey === "enter" ? "Enter sends; Shift+Enter inserts a newline." : "⌘/Ctrl+Enter sends; Enter inserts a newline."}>
            {SUBMIT_KEY_CHOICES.map((k) => (
              <label key={k.pref} className="settings-tab" data-selected={submitKey === k.pref || undefined}>
                <input type="radio" name="settings-submit-key" value={k.pref} checked={submitKey === k.pref}
                  onChange={() => run(() => setSubmitKey(k.pref))} />
                {k.label}
              </label>
            ))}
          </fieldset>
        </div>
        {/* One line under the label; the whole of what each choice does is the row's tooltip. */}
        <div className="settings-row" data-setting="mid-turn"
          title="Codex takes a steered message into the turn it is already running. Every other agent has its turn stopped to take it, which aborts the tool call in flight and denies any permission prompt waiting. A queued message goes out when the turn ends, or now, from its row above the prompter.">
          <div className="settings-row-main">
            <span className="settings-row-name">A message typed while a turn is running</span>
            <span className="settings-row-detail">Sending now stops the turn, except in Codex</span>
          </div>
          <fieldset className="settings-tabs" aria-label="Mid-turn prompts">
            {MID_TURN_CHOICES.map((c) => (
              <label key={c.mode} className="settings-tab" data-selected={midTurnMode === c.mode || undefined}>
                <input type="radio" name="settings-mid-turn" value={c.mode} checked={midTurnMode === c.mode}
                  onChange={() => run(() => setMidTurnMode(c.mode))} />
                {c.label}
              </label>
            ))}
          </fieldset>
        </div>
        {/* Which agents obey this is not decoration: it is the difference between a default and a
            wish, and there is no other place the app says so. It is the row's tooltip, and the line
            under the label says the exception. */}
        <div className="settings-row" data-stack={confirmBypass || undefined} data-setting="default-permission"
          title={`Applies to new ${labels(supported)} sessions; each session's chip can still change it.${unsupported.length > 0 ? ` ${labels(unsupported)} sessions ignore it and start on the agent's own default.` : ""}`}>
          <div className="settings-row-main">
            <span className="settings-row-name">New sessions start in</span>
            {unsupported.length > 0 && <span className="settings-row-detail">Not every agent takes it</span>}
          </div>
          {prefs === null ? <p className="env-empty">Loading preferences…</p> : (
            <>
              <fieldset className="settings-tabs" aria-label="Default permission mode"
                title="Realm can't set an ACP agent's permission mode — those mode ids are the agent's own, with nothing honest to map ours onto.">
                {PERMISSION_MODES.map((m) => (
                  <label key={m.id} className="settings-tab" data-selected={prefs.defaultPermissionMode === m.id || undefined}>
                    <input type="radio" name="settings-default-permission" value={m.id} checked={prefs.defaultPermissionMode === m.id}
                      onChange={() => {
                        if (m.id === "bypassPermissions" && prefs.defaultPermissionMode !== "bypassPermissions") { setConfirmBypass(true); return; }
                        setConfirmBypass(false);
                        void run(() => setDefaultPermissionMode(m.id));
                      }} />
                    {m.label}
                  </label>
                ))}
              </fieldset>
              {confirmBypass && (
                <button type="button" className="composer-chip bypass-confirm"
                  onClick={() => { setConfirmBypass(false); void run(() => setDefaultPermissionMode("bypassPermissions")); }}>
                  Every new session will run tools and edit files without asking first. Confirm Full access as the default
                </button>
              )}
            </>
          )}
        </div>
        {prefs !== null && <QuickChatModelRow stored={prefs.quickChatModel} />}
      </div>

      {/* The switch the sidebar's space sections take their order from (Plan 27). It used to appear
          twice, a second "Sort by activity" further down the page writing the same key; one switch
          is one setting. */}
      <h3 className="settings-head">Files</h3>
      <OpenFilesInRow />

      <h3 className="settings-head">Links</h3>
      <OpenLinksInRow />

      {capabilities().meetings && <>
        <h3 className="settings-head">Meetings</h3>
        <MeetingsRow />
      </>}

      <h3 className="settings-head">Sidebar</h3>
      <ul className="settings-list">
        <li className="settings-row" data-setting="sidebar-activity-order" title="The sidebar keeps its spaces in the order you dragged them into. This orders them by what is happening instead — a space with a question waiting first, then whichever moved most recently — and leaves the dragged order untouched underneath, so turning this off puts it back exactly as you left it.">
          <div className="settings-row-main">
            <span className="settings-row-name">Sort spaces by activity</span>
            <span className="settings-row-detail">A waiting question first, then whatever moved last</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Sort spaces by activity"
            checked={sidebarActivityOrder}
            onChange={(e) => run(() => setSidebarActivityOrder(e.target.checked))} />
        </li>
      </ul>
      {/* Says what it COSTS, because the sections stop answering the drag while it is on and a switch
          that quietly disabled a gesture would read as the gesture breaking. */}
      <p className="settings-hint">
        While this is on the sidebar reorders its spaces itself, so spaces cannot be dragged — a drop
        into a spot the next status change would move away from is a drop that did nothing.
      </p>

      <h3 className="settings-head">Deleting</h3>
      <ul className="settings-list">
        <li className="settings-row" data-setting="confirm-delete" title="Applies to deleting an item or a schedule. Removing a split and discarding a quick chat still ask, because neither is a delete — the panes come back and the draft was never saved.">
          <div className="settings-row-main">
            <span className="settings-row-name">Ask before deleting</span>
            <span className="settings-row-detail">A delete takes the object with it, and nothing here brings one back</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Ask before deleting"
            checked={confirmDelete}
            onChange={(e) => run(() => setConfirmDelete(e.target.checked))} />
        </li>
      </ul>

      <h3 className="settings-head">Storage</h3>
      <ul className="settings-list">
        <li className="settings-row" data-setting="event-retention"
          title={EVENT_RETENTION_COPY.rule}>
          <div className="settings-row-main">
            <span className="settings-row-name">{EVENT_RETENTION_COPY.label}</span>
            <span className="settings-row-desc">{EVENT_RETENTION_COPY.detail} {EVENT_RETENTION_COPY.compaction}</span>
          </div>
          <fieldset className="settings-tabs" aria-label={EVENT_RETENTION_COPY.label}>
            {retentionChoicesFor(eventRetentionDays).map((c) => (
              <label key={c.days} className="settings-tab" data-selected={eventRetentionDays === c.days || undefined}>
                <input type="radio" name="settings-event-retention" value={c.days} checked={eventRetentionDays === c.days}
                  onChange={() => run(() => setEventRetentionDays(c.days))} />
                {c.label}
              </label>
            ))}
          </fieldset>
        </li>
      </ul>

      <h3 className="settings-head">Terminals</h3>
      <ul className="settings-list">
        <li className="settings-row" data-setting="terminal-history">
          <div className="settings-row-main">
            <span className="settings-row-name">{TERMINALS_HISTORY_COPY.label}</span>
            {/* The detail names what is actually being kept, because "terminal output" is whatever a
                command printed — and says what turning it off does, because it does something. */}
            <span className="settings-row-desc">{TERMINALS_HISTORY_COPY.detail}</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label={TERMINALS_HISTORY_COPY.label}
            checked={terminalHistory}
            onChange={(e) => run(() => setTerminalHistory(e.target.checked))} />
        </li>
        {/* A pair rather than a switch: both answers are somebody's palette, and the row says whose. */}
        <li className="settings-row" data-setting="terminal-colors" title="Realm's are sixteen colours drawn for the pane's ground and the theme you chose, each held to the contrast the app's own text is. My shell's are xterm's own, for prompts and tools tuned against them. A powerlevel10k prompt draws in 256-colour and truecolor codes, which never pass through these sixteen, so it keeps its colours under either — lifted only where one would be unreadable on the ground.">
          <div className="settings-row-main">
            <span className="settings-row-name">{TERMINALS_COLORS_COPY.label}</span>
            <span className="settings-row-detail">Your prompt's own colours show under either</span>
          </div>
          <fieldset className="settings-tabs" aria-label={TERMINALS_COLORS_COPY.label}>
            {TERMINAL_COLOR_SCHEMES.map((scheme) => (
              <label key={scheme} className="settings-tab" data-selected={terminalColors === scheme || undefined}>
                <input type="radio" name="settings-terminal-colors" value={scheme} checked={terminalColors === scheme}
                  onChange={() => run(() => setTerminalColors(scheme))} />
                {TERMINALS_COLORS_COPY.options[scheme]}
              </label>
            ))}
          </fieldset>
        </li>
        <li className="settings-row" data-setting="terminal-dock" title="Where ⌘J opens a session's terminal: as a tab of the pane beside the transcript, or docked under it. The dock pins when the pane has the room and floats when it does not, and closing it keeps the shell.">
          <div className="settings-row-main"><span className="settings-row-name">Session terminal</span></div>
          <fieldset className="settings-tabs" aria-label="Session terminal">
            {TERMINAL_DOCK_CHOICES.map((c) => (
              <label key={c.edge} className="settings-tab" data-selected={terminalDock === c.edge || undefined}>
                <input type="radio" name="settings-terminal-dock" value={c.edge} checked={terminalDock === c.edge}
                  onChange={() => run(() => setTerminalDock(c.edge))} />
                {c.label}
              </label>
            ))}
          </fieldset>
        </li>
      </ul>

      <h3 className="settings-head">Updates</h3>
      <UpdatesField />

      <h3 className="settings-head">Power</h3>
      <ul className="settings-list">
        {/* Says what it leaves alone, because "keep the Mac awake" sounds like a lit screen all night:
            it holds only while a session is working (or, with an iPhone paired, waiting on an answer
            the phone can give), and the display may sleep throughout. */}
        <li className="settings-row" data-setting="prevent-sleep" title="Realm holds macOS's app-suspension assertion only while a session is running, and lets go when the last turn ends. A session waiting on your answer keeps the Mac up only while an iPhone is paired, because you might answer from the phone.">
          <div className="settings-row-main">
            <span className="settings-row-name">Keep the Mac awake while agents work</span>
            <span className="settings-row-detail">The display still sleeps</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Keep the Mac awake while agents work"
            checked={preventSleep}
            onChange={(e) => run(() => setPreventSleep(e.target.checked))} />
        </li>
        <li className="settings-row" data-setting="low-power" title="Realm already stops its animations while its window is in the background. This keeps them off while you are looking at it too, and stops the transcript's dissolve from blurring what passes under it. Nothing about what an agent does changes.">
          <div className="settings-row-main">
            <span className="settings-row-name">Low power</span>
            <span className="settings-row-detail">Keep the motion off, and the dissolve unblurred</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Low power"
            checked={lowPower}
            onChange={(e) => run(() => setLowPower(e.target.checked))} />
        </li>
      </ul>
      {/* The number is the point: a claim about battery that does not say how much is a claim nobody
          can check. It is measured by `scripts/power-audit.mjs` against the built app. */}
      <p className="settings-hint">
        Realm stops animating whenever its window loses focus, which is most of the time an agent is
        working. This switch keeps it off while the window is in front too — about half a core per
        pane, on the machine it was measured on.
      </p>

      <h3 className="settings-head">Easter eggs</h3>
      <ul className="settings-list">
        <li className="settings-row" data-setting="easter-eggs" title="Run labels that name the people Carlton works with, a gradient on the heavier models, and one thing you have to find.">
          <div className="settings-row-main">
            <span className="settings-row-name">Let Realm mess around</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Let Realm mess around"
            checked={easterEggs}
            onChange={(e) => run(() => setEasterEggs(e.target.checked))} />
        </li>
      </ul>
      {/* Deliberately vague. Listing them here is the one thing that would spend them. */}
      <p className="settings-hint">Off by default. None of it changes what an agent does.</p>
      <FriendPacks />

      <AboutLinks />
      <Attribution />
    </div>
  );
}

/**
 * Where Realm is made, in the browser: a bug report with this version filled in, a feature request,
 * and the repository, whose own page is where it is starred. The Help menu opens the same four
 * (`realm-repo.ts` holds the URLs for both). Each row is the link, so the whole row is the target.
 */
function AboutLinks() {
  const version = useApp((s) => s.updateStatus?.version ?? "");
  const links = [
    { id: "report-bug", label: "Report a bug", url: bugReportUrl(version), title: "Opens a bug report on GitHub with this version filled in." },
    { id: "request-feature", label: "Request a feature", url: FEATURE_REQUEST_URL, title: "Opens a feature request on GitHub." },
    { id: "star-realm", label: "Star Realm on GitHub", url: REALM_REPO_URL, title: "Opens Realm's repository on GitHub, where the Star button is." },
    { id: "realm-on-github", label: "Realm on GitHub", url: REALM_REPO_URL, title: "Opens Realm's repository on GitHub: its source, releases and issues." },
  ];
  return (
    <>
      <h3 className="settings-head">About</h3>
      <ul className="settings-list">
        {links.map((l) => (
          <li key={l.id} className="settings-row settings-link-row" data-setting={l.id}>
            <a className="settings-row-link" href={l.url} target="_blank" rel="noreferrer" title={l.title}>
              <span className="settings-row-name">{l.label}</span>
              <Icon name="external" size={14} />
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Dictation's settings: which microphone it hears, and whether what it heard is tidied first. */
function DictationTab() {
  const prefs = useApp((s) => s.voicePrefs);
  const loadVoicePrefs = useApp((s) => s.loadVoicePrefs);
  const setVoicePrefs = useApp((s) => s.setVoicePrefs);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => loadVoicePrefs()); }, [run, loadVoicePrefs]);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    const list = () => void media.enumerateDevices().then((all) => setMicrophones(all.filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications")));
    list();
    media.addEventListener?.("devicechange", list);
    return () => media.removeEventListener?.("devicechange", list);
  }, []);
  return (
    <div className="form">
      <ul className="settings-list">
        <li className="settings-row" data-setting="dictation-microphone">
          <div className="settings-row-main"><span className="settings-row-name">Microphone</span></div>
          <select aria-label="Microphone" value={prefs.microphone ?? ""}
            onChange={(e) => run(() => setVoicePrefs({ microphone: e.target.value || null }))}>
            <option value="">System default</option>
            {microphones.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
          </select>
        </li>
        <li className="settings-row" data-setting="dictation-clean-up">
          <div className="settings-row-main">
            <span className="settings-row-name">Clean up dictation</span>
            <span className="settings-row-desc">Takes out filler words and false starts, and fixes punctuation, before dictated words land in the prompter. Only the words go to Claude Haiku, on your Claude account. Off, dictation stays on this Mac.</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Clean up dictation" checked={prefs.cleanUp}
            onChange={(e) => run(() => setVoicePrefs({ cleanUp: e.target.checked }))} />
        </li>
      </ul>
    </div>
  );
}

/**
 * Notifications: whether a notification leaves the app and how, then which kinds count. The first
 * group goes unheaded for the reason Appearance's does.
 */
function NotificationsTab() {
  const prefs = useApp((s) => s.settingsPrefs);
  const refreshSettingsPrefs = useApp((s) => s.refreshSettingsPrefs);
  const setNotificationCategoryEnabled = useApp((s) => s.setNotificationCategoryEnabled);
  const setSessionDoneWhen = useApp((s) => s.setSessionDoneWhen);
  // Not part of `settingsPrefs`: this one is loaded at boot (the first toast can beat a visit here),
  // so it is never null and the row never renders a loading state the others need.
  const desktopNotifications = useApp((s) => s.desktopNotifications);
  const setDesktopNotifications = useApp((s) => s.setDesktopNotifications);
  const soundCues = useApp((s) => s.soundCues);
  const soundVolume = useApp((s) => s.soundVolume);
  const setSoundCues = useApp((s) => s.setSoundCues);
  const setSoundVolume = useApp((s) => s.setSoundVolume);
  const relay = useApp((s) => s.notificationRelay);
  const setNotificationRelay = useApp((s) => s.setNotificationRelay);
  const phonesPaired = useApp((s) => (s.remote?.phones.length ?? 0) > 0);
  const iphoneNotifications = useApp((s) => s.iphoneNotifications);
  const setIphoneNotifications = useApp((s) => s.setIphoneNotifications);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => refreshSettingsPrefs()); }, [run, refreshSettingsPrefs]);

  return (
    <div className="form">
      <ul className="settings-list">
        <li className="settings-row" data-setting="desktop-notifications">
          <div className="settings-row-main">
            <span className="settings-row-name">Notify me outside Realm</span>
            {/* The two things one switch does. Kept visible: a switch that also counts badges is
                doing something its label does not say. */}
            <span className="settings-row-desc">Post a system notification, and count them on the Dock until you come back to Realm.</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Notify me outside Realm"
            checked={desktopNotifications}
            onChange={(e) => run(() => setDesktopNotifications(e.target.checked))} />
        </li>
        {/* Nested under the switch above, and inert while it is off, because the sound is part of a
            notification rather than a second way of being told: it plays only alongside one that
            was actually posted. */}
        <li className="settings-row" data-setting="sound-cues" title="One cue when a turn finishes, another when an agent is waiting on you. The sound follows the system volume, so muting the machine mutes it.">
          <div className="settings-row-main"><span className="settings-row-name">Play a sound with it</span></div>
          <input type="checkbox" role="switch" className="switch" aria-label="Play a sound with it"
            disabled={!desktopNotifications} checked={soundCues}
            onChange={(e) => run(() => setSoundCues(e.target.checked))} />
        </li>
        {/* The volume is a row of its own with its own label, rather than a bare slider under the
            switch: the readout used to have to name its own quantity ("Volume 50%") because nothing
            beside it did. In a labelled row the number is just the number. */}
        <li className="settings-row" data-setting="sound-volume">
          <div className="settings-row-main"><span className="settings-row-name">Volume</span></div>
          <div className="slider-row">
            <Slider aria-label="Sound volume" disabled={!desktopNotifications || !soundCues}
              min={0} max={100} step={5}
              value={Math.round(soundVolume * 100)}
              onChange={(e) => run(() => setSoundVolume(Number(e.target.value) / 100))} />
            <span className="slider-value">{Math.round(soundVolume * 100)}%</span>
          </div>
        </li>
        {/* Beyond the machine. Independent of the desktop switch: the point is the moments you are
            NOT at this Mac. Only a permission waiting, a finished session or a blocked run leave —
            never MCP or probe chatter — and a repeat of one open condition is sent once. */}
        <li className="settings-row" data-setting="relay-imessage" title="Sent through Messages on this Mac (the `mac` CLI). A phone number or Apple ID email, exactly as Messages knows it.">
          <div className="settings-row-main">
            <span className="settings-row-name">Text me when an agent needs me</span>
            <span className="settings-row-desc">An iMessage when a session is waiting on a permission, finishes, or fails.</span>
          </div>
          <input className="settings-text" type="text" aria-label="iMessage handle" placeholder="+1 555 123 4567 or you@icloud.com"
            value={relay.imessage} spellCheck={false}
            onChange={(e) => run(() => setNotificationRelay({ imessage: e.target.value }))} />
        </li>
        <li className="settings-row" data-setting="relay-slack" title="A Slack incoming-webhook URL. The same three moments, posted as one line.">
          <div className="settings-row-main"><span className="settings-row-name">Post to Slack</span></div>
          <input className="settings-text" type="url" aria-label="Slack webhook URL" placeholder="https://hooks.slack.com/services/…"
            value={relay.slackWebhook} spellCheck={false}
            onChange={(e) => run(() => setNotificationRelay({ slackWebhook: e.target.value }))} />
        </li>
        {/* Drawn only once a phone is paired: before that there is nowhere for a push to go, and a
            switch for it would be a control for something nobody has set up. Its line says the one way
            it differs from the two above — it waits while you are at this Mac. */}
        {phonesPaired && (
          <li className="settings-row" data-setting="relay-iphone" title="A push to Realm on your iPhone, for the same moments: a permission or question waiting, a session that finished or failed, a run that needs you. Sealed on this Mac, so the relay and Apple carry nothing they can read.">
            <div className="settings-row-main">
              <span className="settings-row-name">Notify my iPhone</span>
              <span className="settings-row-desc">Held while you're at this Mac, and sent if it's still waiting two minutes later.</span>
            </div>
            <input type="checkbox" role="switch" className="switch" aria-label="Notify my iPhone"
              checked={iphoneNotifications}
              onChange={(e) => run(() => setIphoneNotifications(e.target.checked))} />
          </li>
        )}
      </ul>
      {/* The one thing the rows above do not say: none of it happens while you are looking at Realm.
          The iPhone's own line says how it differs, so with that row drawn this names the two it is
          about rather than claiming all of them. */}
      <p className="settings-hint" title="Clicking one opens the session it came from. The categories below decide what counts; this decides whether it leaves the app.">
        {phonesPaired ? "Texts and posts go only when Realm is not the app you are in." : "Only when Realm is not the app you are in."}
      </p>

      <h3 className="settings-head">Notify me about</h3>
      {prefs === null ? <p className="env-empty">Loading preferences…</p> : (
        <ul className="settings-list">
          {/* Nine rows, nine labels. The sentence each used to carry restated its own label for the
              length of a paragraph — "Permission requests: an agent is waiting on your yes or no" —
              and nine of them were most of the reading on this page. They ride the row now. */}
          {NOTIFICATION_CATEGORIES.map((c) => (
            <Fragment key={c}>
              <li className="settings-row" data-setting={`notify:${c}`} title={CATEGORY_COPY[c].desc}>
                <div className="settings-row-main">
                  <span className="settings-row-name">{CATEGORY_COPY[c].label}</span>
                </div>
                <input type="checkbox" role="switch" className="switch" aria-label={CATEGORY_COPY[c].label}
                  checked={!prefs.disabledCategories.includes(c)}
                  onChange={(e) => run(() => setNotificationCategoryEnabled(c, e.target.checked))} />
              </li>
              {/* Nested under its switch and inert while it is off, as the sound is under the desktop
                  switch: it chooses which finishes count, so with none counting it has nothing to say. */}
              {c === "session_done" && (
                <li className="settings-row" data-setting="session-done-when" title="Done means nothing will start another turn of it on its own: no sub-agent still running, no goal still going, no message waiting in its queue. A failure or an end is always told.">
                  <div className="settings-row-main"><span className="settings-row-name">Tell me</span></div>
                  <select aria-label="Tell me" value={prefs.sessionDoneWhen}
                    disabled={prefs.disabledCategories.includes("session_done")}
                    onChange={(e) => run(() => setSessionDoneWhen(e.target.value as SessionDoneWhen))}>
                    <option value="done">When the work is done</option>
                    <option value="turn">After every turn</option>
                  </select>
                </li>
              )}
            </Fragment>
          ))}
        </ul>
      )}
      <p className="settings-hint">Switching one off stops Realm telling you about it from now on.</p>
    </div>
  );
}

/**
 * The friend packs: a word, and the groups it has opened.
 *
 * The field says what it is for and nothing about what exists. There is no list of locked groups, no
 * count, and no "close, try again" — a wrong word gets the same nothing as a word for a group that
 * was never written. That is not coyness for its own sake: the packs are named after the words that
 * open them, so anything this told you about the ones you have not unlocked would be a hint at
 * somebody else's passphrase.
 *
 * Only shown while the eggs are ON. The switch above is the consent boundary for the whole feature,
 * and a passphrase box under a switch someone left off is a puzzle they did not opt into.
 */
function FriendPacks() {
  const eggs = useApp((s) => s.easterEggs);
  const packs = useApp((s) => s.eggPacks);
  const unlockEggPack = useApp((s) => s.unlockEggPack);
  const forgetEggPack = useApp((s) => s.forgetEggPack);
  const refreshEggPacks = useApp((s) => s.refreshEggPacks);
  const run = useApp((s) => s.run);
  const [word, setWord] = useState("");
  const [state, setState] = useState<"idle" | "trying" | "wrong">("idle");
  useEffect(() => { void run(() => refreshEggPacks()); }, [run, refreshEggPacks]);
  if (!eggs) return null;

  const submit = async () => {
    const typed = word.trim();
    if (!typed || state === "trying") return;
    setState("trying");
    // Through `run` like every other action, but the ANSWER is drawn here: a wrong word is not an
    // error the error bar should carry, it is a thing the field says.
    const pack = await unlockEggPack(typed).catch(() => null);
    if (pack) { setWord(""); setState("idle"); return; }
    setState("wrong");
  };

  return (
    <div className="settings-packs">
      <label className="settings-pack-field">
        <span className="settings-row-name">If someone gave you a word</span>
        <input type="text" value={word} spellCheck={false} autoComplete="off"
          aria-label="Friend group passphrase"
          placeholder="type it here"
          onChange={(e) => { setWord(e.target.value); if (state === "wrong") setState("idle"); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(); } }} />
      </label>
      {/* One line, and it never says how close you were. */}
      {state === "wrong" && <p className="settings-hint" role="status">Nothing opens with that.</p>}
      {packs.length > 0 && (
        <ul className="settings-list">
          {packs.map((p) => (
            <li key={p.id} className="settings-row">
              <div className="settings-row-main">
                <span className="settings-row-name">{p.group}</span>
                <span className="settings-row-desc">{p.labels.length} lines, in the working labels</span>
              </div>
              {/* Forgetting drops the word, not the pack: the same word opens it again. */}
              <button type="button" className="btn btn-quiet" onClick={() => run(() => forgetEggPack(p.id))}>Forget</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Who made this, at the bottom of the last tab.
 *
 * Outside the easter-egg switch on purpose: authorship is not a joke, and a credit you have to
 * enable is not a credit. The signature is the playful part, and it is a behaviour of this row
 * rather than a treatment on the page — Settings is a page of controls someone sits on all day, and
 * `wash-surfaces.test.tsx` holds it plain.
 */
function Attribution() {
  return (
    <div className="settings-attribution">
      <Signature />
      <p className="settings-attribution-line">
        Made by <a href="https://x.com/31Carlton7" target="_blank" rel="noreferrer">Carlton Aikins</a>
      </p>
    </div>
  );
}


/**
 * Archived: the sessions shelved out of every space's list, in one place, newest first.
 *
 * The sidebar's shelf is per space and collapsed by design, which is right for the space you are in
 * and no help finding the session you put away in another one last week. A row names its space and
 * when it last moved, which is enough to pick it out without opening it.
 *
 * Restore and Delete are the shelf's own two actions, through the same calls. Delete is the session
 * itself and its transcript, so it asks twice whenever the confirm preference does — the same
 * preference the sidebar's Delete reads — and says what it takes on its title.
 */
function ArchivedTab() {
  const archived = useApp((s) => s.archivedSessions);
  const spaces = useApp((s) => s.spaces);
  const activityAt = useApp((s) => s.sessionActivityAt);
  const refreshArchivedSessions = useApp((s) => s.refreshArchivedSessions);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => refreshArchivedSessions()); }, [run, refreshArchivedSessions]);
  const spaceName = (id: string) => spaces.find((sp) => sp.id === id)?.name ?? null;
  return (
    <div className="form">
      {archived === null ? <p className="env-empty">Loading…</p> : archived.length === 0 ? (
        <p className="env-empty">No archived sessions. Archiving one from its row in the sidebar keeps it here, out of its space's list.</p>
      ) : (
        <ul className="settings-list" aria-label="Archived sessions">
          {archived.map((it) => (
            <ArchivedRow key={it.id} itemId={it.id} title={it.title} spaceName={spaceName(it.spaceId)}
              at={activityAt[it.refId] ?? it.createdAt} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** How long an armed Delete waits for its second click — the bypass confirm's five seconds. */
const DELETE_ARMED_MS = 5000;

function ArchivedRow({ itemId, title, spaceName, at }: { itemId: string; title: string; spaceName: string | null; at: number }) {
  const confirmDelete = useApp((s) => s.confirmDelete);
  const restoreArchivedSession = useApp((s) => s.restoreArchivedSession);
  const deleteArchivedSession = useApp((s) => s.deleteArchivedSession);
  const run = useApp((s) => s.run);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), DELETE_ARMED_MS);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <li className="settings-row archived-row">
      <div className="settings-row-main">
        <span className="settings-row-name">{title}</span>
        <span className="settings-row-detail">{[spaceName, at ? relativeTime(at, Date.now()) : null].filter(Boolean).join(" · ")}</span>
      </div>
      <div className="archived-actions">
        <button type="button" className="btn-quiet" aria-label={`Restore ${title}`} title="Back into its space's list, unopened"
          onClick={() => run(() => restoreArchivedSession(itemId))}>Restore</button>
        <button type="button" className="btn-quiet danger" aria-label={armed ? `Really delete ${title}` : `Delete ${title}`}
          title="Deletes the session and its transcript. Nothing in Realm brings it back."
          onClick={() => {
            if (confirmDelete && !armed) { setArmed(true); return; }
            setArmed(false);
            void run(() => deleteArchivedSession(itemId));
          }}>
          {armed ? "Really delete?" : "Delete"}
        </button>
      </div>
    </li>
  );
}

/** How long one Touch ID check licenses further fills. "Every time" is the default and the honest
 *  one; the windows exist because an SSO sign-in is often two fills a few seconds apart. */
const PRESENCE_TTL_LABELS: Record<number, string> = { 0: "Every time", 60_000: "For 1 minute", 300_000: "For 5 minutes" };

/** The rungs of the unlock ladder, strongest first, as the radio names them. */
const UNLOCK_LABELS: Record<UnlockPolicyKind, string> = {
  "touch-id": "Touch ID",
  "device-password": "Touch ID or password",
  session: "Once per session",
  unattended: "Without asking",
};

function unlockDescription(status: UnlockPolicyStatus, profileName: string, now: number): string {
  const { policy } = status;
  switch (policy.kind) {
    case "touch-id": return "Touch ID for each fill, or once for the short window below.";
    case "device-password": return "Touch ID, or this Mac's login password when there is no sensor or nobody at it.";
    case "session": {
      const span = `${policy.hours} ${policy.hours === 1 ? "hour" : "hours"}`;
      return status.sessionUntil !== null && status.sessionUntil > now
        ? `Unlocked for ${span} from one check. Open until ${new Date(status.sessionUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
        : `One Touch ID or password check unlocks ${profileName}'s sign-ins for ${span}.`;
    }
    case "unattended": return `Agents fill ${profileName}'s sign-ins and passkeys on this Mac without asking anyone. Every fill is logged.`;
  }
}

/**
 * Settings ▸ Sign-ins ▸ Unlock: how this profile's sign-ins and passkeys are unlocked for a fill.
 *
 * `data-no-agent` on all of it: an agent driving Realm's window must not be able to press a rung that
 * removes a gate. Main is the second guard — it asks macOS (Touch ID or the login password) before any
 * change that lets more through — and there is no RPC method or tool for this at all.
 *
 * "Without asking" is never one click. It opens a sheet that says what it costs, and turning it off is
 * one click on any other rung.
 */
function UnlockPolicyRows({ profileId, profileName }: { profileId: string; profileName: string }) {
  const status = useApp((s) => (s.credentialsProfileId === profileId ? s.unlockPolicy : null));
  const setUnlockPolicy = useApp((s) => s.setUnlockPolicy);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = status?.policy ?? null;

  async function apply(policy: UnlockPolicy): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      const r = await setUnlockPolicy(profileId, policy);
      if (!r.ok) setError(r.error);
      return r.ok;
    } finally {
      setBusy(false);
    }
  }

  function choose(kind: UnlockPolicyKind) {
    if (kind === current?.kind) return;
    if (kind === "unattended") { setError(null); setConfirming(true); return; }
    void apply(kind === "session" ? { kind, hours: 8 } : { kind });
  }

  return (
    <>
      {/* One row of the Security run, so it meshes with the rows after it; the sheet is portalled. */}
      <div className="settings-row unlock-policy" data-stack data-setting="unlock-policy" data-no-agent="sign-in unlock setting">
        <div className="settings-row-main">
          <span className="settings-row-name">Unlock {profileName}'s sign-ins with</span>
          <span className="settings-row-desc">{status ? unlockDescription(status, profileName, Date.now()) : "Loading…"}</span>
        </div>
        <fieldset className="settings-tabs" aria-label="Unlock sign-ins with" disabled={busy || status === null}>
          {UNLOCK_POLICIES.map((kind) => (
            <label key={kind} className="settings-tab" data-selected={current?.kind === kind || undefined}
              data-tone={kind === "unattended" ? "warning" : undefined}>
              <input type="radio" name={`settings-unlock-${profileId}`} value={kind} checked={current?.kind === kind}
                onChange={() => choose(kind)} />
              {UNLOCK_LABELS[kind]}
            </label>
          ))}
        </fieldset>
        {current?.kind === "session" && (
          <fieldset className="settings-tabs" aria-label="Session length" disabled={busy}>
            {UNLOCK_SESSION_HOURS.map((hours) => (
              <label key={hours} className="settings-tab" data-selected={current.hours === hours || undefined}>
                <input type="radio" name={`settings-unlock-hours-${profileId}`} value={hours} checked={current.hours === hours}
                  onChange={() => { void apply({ kind: "session", hours }); }} />
                {hours === 1 ? "1 hour" : `${hours} hours`}
              </label>
            ))}
          </fieldset>
        )}
        {error !== null && !confirming && <p className="settings-hint" role="alert">{error}</p>}
        {current?.kind === "unattended" && (
          <p className="settings-hint settings-alert unlock-unattended-note">
            Anyone using Realm on this Mac, and any agent in {profileName}, can sign in to these accounts.
            <button type="button" className="btn" disabled={busy} onClick={() => { void apply({ kind: "touch-id" }); }}>
              Ask for Touch ID again
            </button>
          </p>
        )}
      </div>

      {confirming && (
        <Sheet title="Fill without asking on this Mac?" onClose={() => setConfirming(false)} width={480}>
          <div className="form unlock-confirm" data-no-agent="sign-in unlock setting">
            <p>
              Agents in {profileName} will fill its saved sign-ins and passkeys with no Touch ID or password
              check. Anyone using Realm on this Mac can then sign in to those accounts too.
            </p>
            <p>Use this on a Mac set aside for {profileName}'s work, not for your personal accounts.</p>
            <ul className="unlock-confirm-list">
              <li>The agent still never receives a password. Realm types it into the page.</li>
              <li>Every fill is written to Realm's credential log.</li>
              <li>It works only on this Mac. A copy of Realm's files on another Mac asks for Touch ID again.</li>
              <li>While Let agents finish sign-ins is off, each fill still needs your approval in the session.</li>
            </ul>
            <p className="settings-hint">macOS asks for Touch ID or your login password to turn this on.</p>
            {error !== null && <p className="settings-hint" role="alert">{error}</p>}
            <div className="sheet-actions">
              <span className="diff-head-spacer" />
              <button type="button" className="btn" onClick={() => setConfirming(false)}>Cancel</button>
              <button type="button" className="btn primary" disabled={busy}
                onClick={() => { void apply({ kind: "unattended" }).then((ok) => { if (ok) setConfirming(false); }); }}>
                {busy && <Spinner size={12} />}
                Turn on for {profileName}
              </button>
            </div>
          </div>
        </Sheet>
      )}
    </>
  );
}

/**
 * Settings → Sign-ins: the one place a password of the USER's own can be saved.
 *
 * That is a security property, not a UI choice, and it is why this is a plain form with a native
 * password field rather than anything cleverer. There is no tool, no RPC method, no file importer and
 * no chat path that reaches `addCredential` — so an agent cannot enroll a password the user already
 * uses against the origin it is currently standing on and then ask to have it filled, which is the
 * attack the origin gate would otherwise be powerless against.
 *
 * Rows marked `generated` arrive the other way, from a `browser_fill_credential` the user approved on
 * its own card: Realm minted the value, so no secret of theirs was put anywhere by a model. That row
 * needs saying out loud, because it inverts what a saved password usually means — the user has never
 * seen this one and cannot, so the site's own reset is their route back rather than their memory.
 *
 * The list is metadata: origin, username, label. Show and Copy (Realm 2.3) ask macOS for the person
 * first and answer in a native sheet or on the clipboard, from main — never with the value here, in a
 * window an agent can be asked to read. Edit changes a password only when a new one is typed, the same
 * one-way channel as Add. Import, the login keychain, the sites never offered a save and agents'
 * "Always allow" are `PasswordsSection.tsx`.
 *
 * Everything here is the window's PROFILE's (Plan 27 Phase 2), as its browser cookies are: a sign-in
 * saved here is offered only to that profile's agents and panes. Share with ▸ copies one into another
 * profile.
 */
function SignInsTab() {
  const profileId = useApp((s) => s.activeProfileId);
  const profile = useApp((s) => s.profiles.find((p) => p.id === profileId) ?? null);
  // A list read for another profile is never shown as this one's — a profile switch with this tab
  // open would otherwise show the last profile's rows under this profile's name.
  const loaded = useApp((s) => s.credentialsProfileId !== null && s.credentialsProfileId === profileId);
  const credentials = useApp((s) => (loaded ? s.credentials : null));
  const passkeys = useApp((s) => (loaded ? s.passkeys : null));
  const status = useApp((s) => s.credentialStatus);
  const refreshCredentials = useApp((s) => s.refreshCredentials);
  const addCredential = useApp((s) => s.addCredential);
  const removeCredential = useApp((s) => s.removeCredential);
  const removePasskey = useApp((s) => s.removePasskey);
  const shareCredential = useApp((s) => s.shareCredential);
  const sharePasskey = useApp((s) => s.sharePasskey);
  const setCredentialPresenceTtl = useApp((s) => s.setCredentialPresenceTtl);
  const unlock = useApp((s) => (loaded ? s.unlockPolicy : null));
  const run = useApp((s) => s.run);
  useEffect(() => { if (profileId) void run(() => refreshCredentials(profileId)); }, [run, refreshCredentials, profileId]);
  /* Saved passwords the Keychain will not open for Realm right now. Said instead of the line about
     saving below, which is the same shut Keychain seen from the other side. */
  const [keychainNeeded, setKeychainNeeded] = useState(false);
  useEffect(() => {
    let live = true;
    void window.realm?.credentials?.keychainNeeded?.().then((needed) => { if (live) setKeychainNeeded(needed); }, () => {});
    return () => { live = false; };
  }, []);

  const [origin, setOrigin] = useState("");
  const [username, setUsername] = useState("");
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Whether the add-a-sign-in sheet is up. Closed by a successful save, so the list behind it is
   *  the confirmation — a sheet that stayed open over the row it just made would ask "did that
   *  work?" of someone who can see that it did. */
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<BrowserCredential | null>(null);
  const shown = credentials?.filter((c) => matchesPasswordSearch(c, search)) ?? null;

  const canSave = origin.trim() !== "" && value !== "" && !saving && profileId !== null;

  async function save() {
    if (!profileId) return;
    setError(null);
    setSaving(true);
    try {
      await addCredential(profileId, { origin: origin.trim(), username: username.trim(), label: label.trim(), value });
      // Cleared on success AND only on success: a rejected save keeps what the user typed so they can
      // fix the address without retyping the password.
      setOrigin(""); setUsername(""); setLabel(""); setValue("");
      // …and the sheet closes, so the new row IS the confirmation. A sheet left open over the thing
      // it just made asks "did that work?" of someone who can see that it did.
      setAdding(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That sign-in could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="form signins">

      <UnreadablePasswordsNotice />
      {keychainNeeded && (
        <KeychainNeededNotice onUnlocked={() => { setKeychainNeeded(false); if (profileId) void run(() => refreshCredentials(profileId)); }} />
      )}
      {!keychainNeeded && status !== null && !status.available && (
        <p className="settings-hint settings-alert" role="alert">
          macOS isn't offering Realm an encryption key right now, so sign-ins can't be saved. Realm
          won't store one unencrypted.
        </p>
      )}
      {/* Only while the profile is on Touch ID alone: that is the one policy this Mac cannot satisfy. */}
      {status !== null && status.available && !status.canPromptTouchID && (unlock === null || unlock.policy.kind === "touch-id") && (
        <p className="settings-hint settings-alert" role="alert">
          {status.canPromptDeviceOwner
            ? "This Mac has no Touch ID sensor, so fills that need Touch ID are refused here. Under Security, choose Touch ID or password to unlock with this Mac's login password."
            : "This Mac has no Touch ID sensor. Sign-ins can be saved, but filling one needs Touch ID, so fills will be refused here."}
        </p>
      )}
      {/* Whose these are, in one line under the title. It was a paragraph that also explained why,
          which the Share with ▸ menu on every row already says by existing. */}
      {profile && (
        <p className="page-lede" data-setting="signins-profile"
          title={`Each profile keeps its own sign-ins and passkeys, as it keeps its own browser cookies. Share with ▸ copies one into another profile.`}>
          Only {profile.name}'s agents and browser panes can use these. Each profile keeps its own.
        </p>
      )}
      <AgentSigninsSection profileId={profileId} profileName={profile?.name ?? "this profile"} />

      <div className="settings-head-row" data-setting="saved-signins">
        <h3 className="settings-head">Saved passwords</h3>
        <label className="settings-input-label passwords-search">
          <input type="search" aria-label="Search saved passwords" placeholder="Search"
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        {profileId && <ImportPasswordsButton profileId={profileId} onImported={() => { void run(() => refreshCredentials(profileId)); }} />}
        {/* A saved sign-in is a secret. Composing one is a sequence — an address, a username, a
            password, and the pinning rule that governs all three — so it is a sheet you start and
            finish, not four fields sitting open in the middle of the page. */}
        <button type="button" className="btn" disabled={status !== null && !status.available}
          onClick={() => setAdding(true)}>
          <Icon name="add" size={14} /> Add a password
        </button>
      </div>
      {credentials === null || shown === null ? <p className="env-empty">Loading…</p> : (
        <ul className="settings-list creds-list">
          {credentials.length === 0 ? (
            /* The empty state carries the one thing a person needs before saving a secret in an app:
               what happens to it. One line of it; the rest is in the sheet that takes the secret. */
            <li className="settings-row creds-empty">
              <span className="creds-mark" aria-hidden="true"><Icon name="padlock" size={16} /></span>
              <div className="settings-row-main">
                <span className="settings-row-name">No saved passwords yet.</span>
                <span className="settings-row-desc">An agent can type one into its site without ever seeing it, or have Realm make a new one for a sign-up. You approve each fill, and unlock it as set under Security.</span>
              </div>
            </li>
          ) : shown.length === 0 ? (
            <li className="settings-row creds-empty"><span className="settings-row-name">Nothing saved matches “{search.trim()}”.</span></li>
          ) : shown.map((c) => (
            <li key={c.id} className="settings-row" aria-label={`${c.origin}${c.username ? `: ${c.username}` : ""}`}>
              <span className="creds-mark" aria-hidden="true"><Icon name="padlock" size={16} /></span>
              <div className="settings-row-main">
                <span className="settings-row-name">{c.origin}</span>
                {/* "Generated by Realm" earns its place on the row rather than in the hint below: it is
                    the one fact that changes what this sign-in means to the person reading it. Text,
                    not a pill — the list is metadata and a pill would read as a control. */}
                <span className="settings-row-desc">
                  {[c.username, c.label, c.generated ? "Generated by Realm" : "", c.source === "imported" ? "Imported" : ""].filter(Boolean).join(" · ") || "No username or label"}
                </span>
              </div>
              {profileId && <PasswordRowActions profileId={profileId} credential={c} onEdit={() => setEditing(c)} />}
              {profileId && <ShareWith fromProfileId={profileId} what={`the sign-in for ${c.origin}`} share={(to) => shareCredential(profileId, c.id, to)} />}
              <button type="button" className="btn-quiet" onClick={() => { if (profileId) run(() => removeCredential(profileId, c.id)); }}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {/* Only when there is one to explain. A note that appears every session is a note nobody reads
          by the third, and the recovery story for a password the user chose themselves is not this. */}
      {credentials?.some((c) => c.generated) && <p className="settings-hint">{GENERATED_CREDENTIAL_NOTE}</p>}

      {/* Passkeys have no Add button, and the absence is the feature: one exists because a site asked
          for it in a pane and the user answered Touch ID. There is nothing to type and no IPC an
          agent could call to mint one. */}
      <h3 className="settings-head" data-setting="passkeys">Passkeys</h3>
      {passkeys === null ? <p className="env-empty">Loading…</p> : (
        <ul className="settings-list creds-list">
          {passkeys.length === 0 ? (
            <li className="settings-row creds-empty">
              <span className="creds-mark" aria-hidden="true"><Icon name="key" size={16} /></span>
              <div className="settings-row-main">
                <span className="settings-row-name">No passkeys yet.</span>
                <span className="settings-row-desc">Set one up on a site in a browser pane and Realm keeps it here.</span>
              </div>
            </li>
          ) : passkeys.map((p) => (
            <li key={p.id} className="settings-row" aria-label={`${p.rpId}${p.userName ? `: ${p.userName}` : ""}`}>
              <span className="creds-mark" aria-hidden="true"><Icon name="key" size={16} /></span>
              <div className="settings-row-main">
                <span className="settings-row-name">{p.rpId}</span>
                <span className="settings-row-desc">
                  {[p.userName || p.userDisplayName, p.lastUsedAt === null ? "Never used" : `Used ${relativeTime(p.lastUsedAt, Date.now())}`]
                    .filter(Boolean).join(" · ")}
                </span>
              </div>
              {profileId && <ShareWith fromProfileId={profileId} what={`the passkey for ${p.rpId}`} share={(to) => sharePasskey(profileId, p.id, to)} />}
              <button type="button" className="btn-quiet" onClick={() => { if (profileId) run(() => removePasskey(profileId, p.id)); }}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      {/* The half a Remove button cannot do, which is the half that locks someone out if they
          assume it did. Only where there is something to remove. */}
      {passkeys !== null && passkeys.length > 0 && (
        <p className="settings-hint">
          Removing one deletes Realm's copy of the key. The site still lists the passkey, so remove it there too.
        </p>
      )}

      {profileId && <KeychainPasswords profileId={profileId} />}
      <SecurityCodesSwitch />
      {profileId && credentials && <PasswordExceptions profileId={profileId} credentials={credentials} />}
      {editing && profileId && (
        <EditPasswordSheet profileId={profileId} credential={editing} onClose={() => setEditing(null)}
          onSaved={() => { void run(() => refreshCredentials(profileId)); }} />
      )}

      {adding && (
      <Sheet title="Add a password" onClose={() => setAdding(false)} width={480}>
      <div className="form creds-form">
        <label className="settings-input-label">Site address
          <input type="url" inputMode="url" placeholder="https://example.com" value={origin}
            onChange={(e) => setOrigin(e.target.value)} />
        </label>
        <label className="settings-input-label">Username
          <input type="text" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="settings-input-label">Label
          <input type="text" autoComplete="off" placeholder="Work account" value={label}
            onChange={(e) => setLabel(e.target.value)} />
        </label>
        {/* A real password input: masked by the OS, excluded from autofill managers, and — because
            nothing reads it back — write-only from the moment it is saved. */}
        <label className="settings-input-label">Password
          <input type="password" autoComplete="new-password" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        {error !== null && <p className="settings-hint" role="alert">{error}</p>}
        {/* The pinning rule, next to the field it constrains rather than under the button. It is
            the thing a person needs BEFORE typing an address, not after committing one. And where
            the secret goes, on the one surface that takes it (CREDENTIAL_STORAGE_NOTE's duty). */}
        <p className="settings-hint">
          Realm offers it on this site — https://example.com, and its other addresses such as
          https://login.example.com when you pick it from a page's menu — and never on a lookalike.
        </p>
        <p className="settings-hint">{CREDENTIAL_STORAGE_NOTE}</p>
        <div className="sheet-actions">
          <span className="diff-head-spacer" />
          <button type="button" className="btn" onClick={() => setAdding(false)}>Cancel</button>
          <button type="button" className="btn primary" disabled={!canSave}
            onClick={() => { void save(); }}>
            {saving && <Spinner size={12} />}
            {saving ? "Saving…" : "Save password"}
          </button>
        </div>
      </div>
      </Sheet>
      )}

      <h3 className="settings-head">Security</h3>
      <div className="settings-group">
        {profileId && profile && <UnlockPolicyRows profileId={profileId} profileName={profile.name} />}
        <div className="settings-row" data-setting="touch-id"
          title="A window only starts after a successful check, and never survives quitting Realm.">
          <div className="settings-row-main">
            <span className="settings-row-name">Ask for Touch ID</span>
            <span className="settings-row-desc">Signing in is often two fills seconds apart, and a window covers both with one touch.</span>
          </div>
          <fieldset className="settings-tabs" aria-label="Ask for Touch ID">
            {CREDENTIAL_PRESENCE_TTLS.map((ms) => (
              <label key={ms} className="settings-tab" data-selected={status?.presenceTtlMs === ms || undefined}>
                <input type="radio" name="settings-credential-ttl" value={ms} checked={status?.presenceTtlMs === ms}
                  onChange={() => run(() => setCredentialPresenceTtl(ms))} />
                {PRESENCE_TTL_LABELS[ms]}
              </label>
            ))}
          </fieldset>
        </div>
        {/* The limits, folded to one row. They were three paragraphs at the foot of the page, read
            once; the row names all three, and the full sentences are one click under it. */}
        <details className="settings-row settings-disclosure">
          <summary>
            <div className="settings-row-main">
              <span className="settings-row-name">What Realm can't do</span>
              <span className="settings-row-desc">Two-factor steps, the Passwords app, and iCloud Keychain passkeys.</span>
            </div>
            <Icon name="chevronRight" size={14} className="settings-disclosure-caret" />
          </summary>
          <div className="settings-disclosure-body">
            <p>{CREDENTIAL_2FA_LIMITS_NOTE}</p>
            <p>{CREDENTIAL_STORAGE_NOTE}</p>
            <p>{PASSWORDS_IMPORT_NOTE}</p>
            <p>{PASSKEY_STORAGE_NOTE}</p>
          </div>
        </details>
      </div>
    </div>
  );
}

/** Why the Updates button is disabled, in words — one honest sentence per gate reason (Plan 15 W1).
 *  The reasons are main's (updater.ts): the renderer names them, it never decides them. */
export const UPDATE_DISABLED_COPY = {
  dev: "Update checks don't run in development builds.",
  platform: "Realm updates itself on macOS only. On Linux and Windows, install a new version from the releases page.",
  unsigned: "Updates unavailable: unsigned build — macOS can only install a signed update. Signing steps: docs/dev/signing.md.",
  "no-feed": "Updates unavailable: this build has no public update feed. See README → Updates.",
} as const;

/** One line per updater state — every word is a fact main reported, and the button only ever claims
 *  an action that would really run (no fake spinner: `checking` IS a check in flight in main). */
function UpdatesField() {
  const status = useApp((s) => s.updateStatus);
  const refreshUpdateStatus = useApp((s) => s.refreshUpdateStatus);
  const checkForUpdates = useApp((s) => s.checkForUpdates);
  const downloadUpdate = useApp((s) => s.downloadUpdate);
  const installUpdate = useApp((s) => s.installUpdate);
  const watchUpdateStatus = useApp((s) => s.watchUpdateStatus);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => refreshUpdateStatus()); }, [run, refreshUpdateStatus]);
  useEffect(() => watchUpdateStatus(), [watchUpdateStatus]);
  if (!status) return <p className="env-empty">Loading…</p>;
  const st = status.state;
  const desc =
    st.kind === "disabled" ? UPDATE_DISABLED_COPY[st.reason]
    : st.kind === "checking" ? "Checking for updates…"
    : st.kind === "up-to-date" ? "You're on the latest version."
    : st.kind === "available" ? `v${st.version} is available. Its download did not finish.`
    : st.kind === "downloading" ? `Downloading v${st.version}…${st.percent === null ? "" : ` ${Math.round(st.percent)}%`}`
    : st.kind === "downloaded" ? `v${st.version} is ready — restart to finish installing.`
    : st.kind === "error" ? (st.during === "install" ? `The update didn't install: ${st.message}` : `Update check failed: ${st.message}`)
    : "Realm checks for updates on launch. You can also check now.";
  /* The one row on this tab whose description is the whole point of it: what the updater is doing,
     or why it cannot. The section head above says "Updates", so the row says the version instead. */
  return (
    <div className="settings-row update-row" data-setting="updates">
      <div className="settings-row-main">
        <span className="settings-row-name">Realm v{status.version}</span>
        <span className="settings-row-desc">{desc}</span>
      </div>
      {st.kind === "downloaded"
        ? <button type="button" className="btn" onClick={() => run(() => installUpdate())}>Restart to update</button>
        : st.kind === "available"
        ? <button type="button" className="btn" onClick={() => run(() => downloadUpdate())}>Download v{st.version}</button>
        : <button type="button" className="btn" disabled={st.kind === "disabled" || st.kind === "checking" || st.kind === "downloading"}
            onClick={() => run(() => checkForUpdates())}>
            Check for updates
          </button>}
    </div>
  );
}

/**
 * The real macOS icon for each capability's app, fetched once and cached for the window's life.
 *
 * A permissions page that names Calendar, Reminders and Mail in words asks the reader to translate;
 * their own icons are the thing they already recognise. Realm draws no stand-in — a capability with
 * no app (Full Disk Access) and one whose app is not installed (the iWork bundles are optional) both
 * answer null, and those rows show nothing rather than a generic placeholder that would claim there
 * is an app to think about.
 */
const APP_ICONS = new Map<string, string | null>();
function useAppIcon(id: string): string | null {
  const macAppIcon = useApp((s) => s.macAppIcon);
  /* Read THROUGH the cache on every render, and re-render when it fills. The obvious shape — hold
     the url in state, set it when the promise lands — loses the answer whenever the effect's
     cleanup runs before that: the cache fills, `live` is already false, and nothing ever reads the
     cache again because `useState`'s initialiser only runs at mount. That is not hypothetical; it
     is what shipped and why the icons were missing in a real window while the IPC answered fine. */
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (APP_ICONS.has(id)) return;
    // Marked pending BEFORE the await, so a second row for the same app does not ask twice.
    APP_ICONS.set(id, null);
    void macAppIcon(id)
      .then((url) => { APP_ICONS.set(id, url); if (url) redraw(); })
      .catch(() => { /* stays null; the row simply shows nothing */ });
  }, [id, macAppIcon]);
  return APP_ICONS.get(id) ?? null;
}

/** The icon slot. Absent rather than empty when there is no app: a blank box in a column of icons
 *  reads as an image that failed to load. */
function AppIcon({ id }: { id: string }) {
  const icon = useAppIcon(id);
  return icon ? <img className="tcc-app-icon" src={icon} alt="" aria-hidden="true" /> : null;
}

const TCC_STATE_LABEL = { granted: "Granted", denied: "Not granted", unknown: "Can't be checked until used" } as const;
/** The grants Computer control asks for and repairs itself. */
const COMPUTER_GRANT_IDS: ReadonlySet<string> = new Set(["accessibility", "screenRecording"]);

function PermissionsTab() {
  return (
    <div className="form">
      <MacAccessSection />
      <RealmAccessSection />
    </div>
  );
}

/**
 * Computer use: the two macOS grants the `realm-computer` tools need, and then every space's own
 * switch for them with the apps its agents may drive without asking.
 *
 * It gathers and does not decide. Whether a space's agents may control this Mac stays that space's
 * — the same provider switch its Connections tab draws, written through the same call — and an app
 * still only arrives in a list from its own permission card. What this page adds is the answer to
 * "where is this on", which otherwise meant opening every space in turn.
 */
function ComputerUseTab() {
  const spaces = useApp((s) => s.spaces);
  const profiles = useApp((s) => s.profiles);
  const refreshComputerControl = useApp((s) => s.refreshComputerControl);
  const refreshComputerAllowedApps = useApp((s) => s.refreshComputerAllowedApps);
  const run = useApp((s) => s.run);
  const ids = spaces.map((sp) => sp.id).join(",");
  useEffect(() => {
    for (const id of ids.split(",").filter(Boolean)) {
      void run(() => refreshComputerControl(id));
      void run(() => refreshComputerAllowedApps(id));
    }
  }, [ids, refreshComputerControl, refreshComputerAllowedApps, run]);
  const profileName = (id: string) => profiles.find((p) => p.id === id)?.name ?? null;
  return (
    <div className="form">
      <ComputerAccessSection />
      <h3 className="settings-head" data-setting="computer-spaces">Spaces</h3>
      {/* The two things the switches below do not say on their face: they start off, and turning one
          on still asks before each app. */}
      <p className="settings-hint" title="An app is listed under a space when you answer Always allow on its permission card there, and removing it takes effect at once, in sessions already running too. Realm, System Settings, password prompts and terminals can never be driven.">
        Off until a space turns it on. Agents still ask before each app that is not listed under it.
      </p>
      {spaces.length === 0 ? <p className="env-empty">No spaces yet.</p> : spaces.map((sp) => (
        <ComputerSpaceRows key={sp.id} spaceId={sp.id} name={sp.name} icon={sp.icon}
          profile={profiles.length > 1 ? profileName(sp.profileId) : null} />
      ))}
    </div>
  );
}

/** One space: its switch, then the apps it lets agents drive, as one card. The switch reads what the
 *  space asked for; where this Mac cannot honour it, the state takes the switch's place, exactly as
 *  the space's own Connections row does. */
function ComputerSpaceRows({ spaceId, name, icon, profile }: { spaceId: string; name: string; icon: string; profile: string | null }) {
  const provider = useApp((s) => s.computerControl[spaceId]);
  const apps = useApp((s) => s.computerAllowedApps[spaceId]);
  const setComputerControl = useApp((s) => s.setComputerControl);
  const setComputerAllowedApps = useApp((s) => s.setComputerAllowedApps);
  const run = useApp((s) => s.run);
  const listed = apps ?? [];
  return (
    <ul className="settings-list" aria-label={`Computer control in ${name}`}>
      <li className="settings-row computer-space">
        <span className="computer-space-mark" aria-hidden="true"><SpaceIcon icon={icon} size={16} /></span>
        <div className="settings-row-main">
          <span className="settings-row-name">{name}</span>
          {profile && <span className="settings-row-detail">{profile}</span>}
        </div>
        {provider === undefined || provider?.offered === null ? <span className="mcp-provider-state" data-state="checking">Checking…</span>
          : provider === null ? <span className="mcp-provider-state" data-state="missing">Not available</span>
          : provider.offered ? (
            <input type="checkbox" role="switch" className="switch" aria-label={`Let agents in ${name} control this Mac`}
              checked={provider.enabled} onChange={(e) => run(() => setComputerControl(spaceId, e.target.checked))} />
          ) : (
            <span className="mcp-provider-state" data-state="missing"
              title={`${name}'s switch is kept, and comes back as it was once ${provider.needs ?? "what it needs"} is on this Mac.`}>
              {provider.needs ? `Needs ${provider.needs}` : "Not available on this Mac"}
            </span>
          )}
      </li>
      {listed.map((bundleId) => (
        <li key={bundleId} className="settings-row computer-app">
          <div className="settings-row-main"><code className="computer-app-id">{bundleId}</code></div>
          <button type="button" className="btn-quiet" aria-label={`Remove ${bundleId} from ${name}`}
            onClick={() => run(() => setComputerAllowedApps(spaceId, listed.filter((a) => a !== bundleId)))}>Remove</button>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Computer control" — the two grants the `realm-computer` tools need, and the only rows on this
 * page whose buttons can raise a prompt for Realm ITSELF (the "Apps on this Mac" rows prompt on the
 * `mac` CLI's behalf; "Realm's own access" only ever reads).
 *
 * One button per row does the whole trip: it asks macOS and opens the pane where the switch is, then
 * the row re-reads until the switch is on — so it turns Granted by itself when the user comes back.
 * It says "Allow in System Settings", not "Grant", because the switch is there: a row that stayed red
 * after "Grant" would look broken.
 *
 * A grant macOS stopped honouring after an update (made while Realm was unsigned, so pinned to one
 * build) looks exactly like a refusal, while System Settings still shows Realm switched on. Where the
 * row KNOWS that happened it leads with Repair; everywhere else Repair waits behind "Already on?",
 * which is the question the user is asking at that moment.
 */
function ComputerAccessSection() {
  const status = useApp((s) => s.computerAccess);
  const requesting = useApp((s) => s.computerRequesting);
  const awaiting = useApp((s) => s.computerAwaiting);
  const refreshComputerAccess = useApp((s) => s.refreshComputerAccess);
  const run = useApp((s) => s.run);
  useComputerAccessFresh(refreshComputerAccess, run);

  return (
    <div className="computer-access-field" data-setting="computer-control">
      <h3 className="settings-head">Computer control</h3>
      {/* One line on the page; the qualifications live in its title. A settings tab is scanned for
          the control you came for, and three sentences before the first switch is three sentences
          between every visit and that control. */}
      <p className="settings-hint" title="Off until you switch it on for a space, and every action against an app asks you first.">
        What agents need to read and drive other apps on this Mac.
      </p>
      {status === null ? <p className="env-empty">Checking…</p> : (
        <>
          {!status.helperAvailable && (
            <p className="settings-hint">This build has no accessibility helper, so computer control is unavailable whatever macOS has granted.</p>
          )}
          {!status.packaged && (
            <p className="settings-hint">Running from source: macOS will attribute these grants to “{status.hostName}”, not to Realm.app — they will not carry into a packaged build.</p>
          )}
          {status.packaged && !status.signed && (
            <p className="settings-hint" title="A signed Realm's grants are tied to its bundle id and team, and survive updates.">
              This copy of Realm is unsigned, so macOS ties these grants to this exact build and the next update will ask for them again.
            </p>
          )}
          <ul className="settings-list">
            {status.rows.map((r) => (
              <ComputerAccessRowView key={r.id} row={r} hostName={status.hostName}
                requesting={requesting} awaiting={awaiting === r.id} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Re-read on mount and whenever the window comes back to the front — which is the moment someone
 *  returns from System Settings, and after a watch has given up the only one left. */
function useComputerAccessFresh(refresh: () => Promise<void>, run: (fn: () => Promise<unknown>) => void) {
  useEffect(() => {
    run(() => refresh());
    const onFocus = () => run(() => refresh());
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [run, refresh]);
}

function ComputerAccessRowView({ row: r, hostName, requesting, awaiting }: {
  row: ComputerAccessRow; hostName: string; requesting: string | null; awaiting: boolean;
}) {
  const requestComputerAccess = useApp((s) => s.requestComputerAccess);
  const repairComputerAccess = useApp((s) => s.repairComputerAccess);
  const run = useApp((s) => s.run);
  const granted = r.state === "granted";
  const chip = granted ? TCC_STATE_LABEL.granted : r.stale ? "Not honoured" : TCC_STATE_LABEL[r.state];
  const busy = requesting !== null;
  const mine = requesting === r.id;
  // While the user is off in System Settings, the row's line is the one instruction that matters:
  // where the switch is, on this macOS, by the name System Settings itself uses.
  const desc = awaiting ? `Switch ${hostName} on in System Settings ▸ ${r.settingsPlace}. This row changes when you do.` : r.detail;
  const repair = (
    <button type="button" className="btn-quiet" disabled={busy} title={r.repairExplanation ?? undefined}
      onClick={() => run(() => repairComputerAccess(r.id))}>
      {mine ? "Waiting for macOS…" : r.stale ? "Repair" : "Already on?"}
    </button>
  );
  return (
    <li className="settings-row tcc-row" aria-label={`${r.label}: ${chip}`} title={plainCode(r.detail)}>
      <AppIcon id={r.id} />
      <div className="settings-row-main">
        <span className="settings-row-name">{r.label}</span>
        <span className="tcc-state" data-state={r.state}>
          {granted && <Icon name="check" size={12} />}
          {chip}
        </span>
        {/* What a grant BUYS is worth a sentence while you are deciding, and worth nothing once you
            have decided: a granted row's chip already says the only thing left to know. The sentence
            stays on the row's title either way. */}
        {!granted && <span className="settings-row-desc" aria-live="polite">{withCode(desc)}</span>}
      </div>
      {!granted && (
        <div className="mac-row-actions">
          {r.stale && r.canRepair ? repair : (
            /* `askExplanation` rides the BUTTON: it is a sentence about what clicking does, which is
               a thing to read at the button, not two lines above it and again for every row. */
            <button type="button" className="btn-quiet" disabled={busy} title={r.askExplanation ?? undefined}
              onClick={() => run(() => requestComputerAccess(r.id))}>
              {mine ? "Waiting for macOS…" : "Allow in System Settings"}
            </button>
          )}
          {!r.stale && r.canRepair && repair}
        </div>
      )}
    </li>
  );
}

/** One word per `mac doctor` state. `writeOnly` gets its own — it is a HALF grant (writes land,
 *  reads come back empty), and calling it "Granted" would put a green check over a capability that
 *  silently returns nothing. */
const MAC_STATE_LABEL: Record<MacAccessState, string> = {
  granted: "Granted",
  denied: "Refused",
  notRequested: "Not asked yet",
  writeOnly: "Add-only",
  unknown: "Unknown",
};

/** Green only for a real grant; `writeOnly` is deliberately styled as the warning it is. */
const MAC_STATE_TONE: Record<MacAccessState, "granted" | "denied" | "unknown"> = {
  granted: "granted", denied: "denied", writeOnly: "denied", notRequested: "unknown", unknown: "unknown",
};

const MAC_GROUP_COPY: { group: MacAccessRow["group"]; label: string; hint: string }[] = [
  { group: "data", label: "Calendar, Reminders & Contacts", hint: "macOS asks once, in a dialog. Nothing opens." },
  { group: "automation", label: "App control (Automation)", hint: "Each of these opens its app to ask — macOS only offers the dialog while the app is running." },
  { group: "disk", label: "Full Disk Access", hint: "The one macOS has no dialog for: it has to be switched on in System Settings." },
  { group: "other", label: "Also reported by mac doctor", hint: "Capabilities this version of Realm has no command for. Grant them in System Settings." },
];

/**
 * "Apps on this Mac" — the grantable half of the Permissions tab. Every claim here is `mac doctor`'s,
 * and every button only ever offers an action that can really work: rows macOS has already refused
 * point at System Settings instead of a prompt (denials are sticky — re-asking is guaranteed to
 * fail), and Full Disk Access, which has no dialog at all, offers the drag instead.
 */
function MacAccessSection() {
  const status = useApp((s) => s.macAccess);
  const granting = useApp((s) => s.macGranting);
  const queue = useApp((s) => s.macGrantQueue);
  const refreshMacAccess = useApp((s) => s.refreshMacAccess);
  const grantAllMacAccess = useApp((s) => s.grantAllMacAccess);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => refreshMacAccess()); }, [run, refreshMacAccess]);

  if (status === null) return <div className="mac-access-field" data-setting="mac-apps"><h3 className="settings-head">Apps on this Mac</h3><p className="env-empty">Checking…</p></div>;

  if (!status.cli.present) {
    return (
      <div className="mac-access-field" data-setting="mac-apps"><h3 className="settings-head">Apps on this Mac</h3>
        <p className="settings-hint">
          Realm drives Calendar, Mail, Messages, Notes and the rest through the <code>mac</code> CLI, which isn't on this
          machine — so there are no permissions to grant yet. Realm looked on your login shell's PATH and in {status.cli.searched.join(" and ")}.
        </p>
      </div>
    );
  }

  const rows = status.rows;
  const promptable = rows.filter((r) => r.canPrompt);
  const settingsOnly = rows.filter((r) => r.needsSettings && !r.canPrompt);
  const granted = rows.filter((r) => r.state === "granted").length;
  const busy = granting !== null;
  const position = queue.length > 0 && granting ? queue.indexOf(granting) + 1 : 0;

  return (
    <div className="mac-access-field" data-setting="mac-apps">
      <h3 className="settings-head">Apps on this Mac</h3>
      <p className="settings-hint" title={`macOS grants these to ${status.host.name}, once, for every session: granting here is what stops an agent from stalling mid-task to ask you for them.`}>
        What agents can reach through the <code>mac</code> command — Calendar, Mail, Messages, Notes and the rest.
      </p>
      {/* The dev caveat, stated where it matters: under `pnpm dev` the host is Electron, and every
          grant made here lands on Electron rather than on the Realm the user will ship and run. */}
      {!status.host.packaged && (
        <p className="settings-row-problem">
          <Icon name="shield" size={12} />
          This is a development build, so macOS will attribute these grants to “{status.host.name}” — they won't carry into the packaged Realm.app.
        </p>
      )}

      <div className="mac-access-head">
        <span className="settings-row-desc">{granted} of {rows.length} granted</span>
        <button type="button" className="btn" disabled={busy || promptable.length === 0}
          onClick={() => run(() => grantAllMacAccess())}>
          {busy ? `Asking macOS… ${position || 1} of ${queue.length || 1}` : promptable.length === 0 ? "Nothing left to ask" : `Ask for all ${promptable.length}`}
        </button>
      </div>
      {/* What the button will DO stays on the page — it opens system dialogs one after another, and
          that is worth knowing before clicking. The mechanics behind it are a title. */}
      <p className="settings-hint" title={promptable.length === 0 ? undefined
        : `Realm runs one read-only command per capability — the listed one — and macOS puts up its own dialog for each. ${
            promptable.some((r) => r.launchesApp) ? "The app-control ones open their app to ask." : "Nothing opens."}`}>
        {promptable.length === 0
          ? "Every capability macOS can be asked about has been asked about."
          : "macOS puts up its own dialog for each, one at a time."}
        {settingsOnly.length > 0 && ` ${settingsOnly.map((r) => r.label).join(", ")} can't be asked for at all and stay for System Settings.`}
      </p>

      {MAC_GROUP_COPY.map(({ group, label, hint }) => {
        const groupRows = rows.filter((r) => r.group === group);
        if (groupRows.length === 0) return null;
        return (
          <div key={group} className="mac-access-group">
            <p className="scope-group-label">{label}</p>
            <p className="settings-hint mac-group-hint">{hint}</p>
            <ul className="settings-list">
              {groupRows.map((r) => <MacAccessRowView key={r.id} row={r} />)}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function MacAccessRowView({ row }: { row: MacAccessRow }) {
  const granting = useApp((s) => s.macGranting);
  const grantMacAccess = useApp((s) => s.grantMacAccess);
  const openMacAccessPane = useApp((s) => s.openMacAccessPane);
  const revealRealmApp = useApp((s) => s.revealRealmApp);
  const run = useApp((s) => s.run);
  const busy = granting !== null;
  const mine = granting === row.id;
  const says = row.state !== "granted" && !(row.canPrompt && row.grantCommand);
  return (
    <li className="settings-row tcc-row" aria-label={`${row.label}: ${MAC_STATE_LABEL[row.state]}`} title={plainCode(row.detail)}>
      <AppIcon id={row.id} />
      <div className="settings-row-main">
        <span className="settings-row-name">{row.label}</span>
        <span className="tcc-state" data-state={MAC_STATE_TONE[row.state]}>
          {row.state === "granted" && <Icon name="check" size={12} />}
          {MAC_STATE_LABEL[row.state]}
        </span>
        {/* Doctor's own fix line, but only where it is still telling the reader something. On a
            granted row it restates the chip beside it ("macOS reports the grant"), and on a
            promptable one it paraphrases the command printed directly underneath ("run any `mac
            calendar` command") — fourteen rows of that is what made this page a wall. Where asking
            cannot work, it is the instruction that matters and it stays. The row's title keeps all
            of them. */}
        {says && <span className="settings-row-desc">{withCode(row.detail)}</span>}
        {/* The command is shown BEFORE it runs, not described after — the user can read exactly what
            Realm is about to execute on their machine, and every one of them only lists. */}
        {row.canPrompt && row.grantCommand && (
          <span className="settings-row-desc mac-grant-cmd">
            Realm will run <code>{row.grantCommand}</code>{row.launchesApp ? `, which opens ${row.label}.` : "."}
          </span>
        )}
      </div>
      <div className="mac-row-actions">
        {row.canPrompt && (
          <button type="button" className="btn-quiet" disabled={busy}
            onClick={() => run(() => grantMacAccess(row.id))}>
            {mine ? "Waiting for macOS…" : "Ask macOS"}
          </button>
        )}
        {row.needsSettings && (
          <button type="button" className="btn-quiet" onClick={() => run(() => openMacAccessPane(row.id))}>Open System Settings</button>
        )}
        {/* Full Disk Access is a drag-the-app list, so hand the user the app to drag. */}
        {row.group === "disk" && row.needsSettings && (
          <button type="button" className="btn-quiet" onClick={() => run(() => revealRealmApp())}>Show app in Finder</button>
        )}
      </div>
    </li>
  );
}

/** The original TCC rows (Plan 12 W6) — what macOS lets Realm ITSELF do. Nothing here can be granted
 *  from a settings page, which is exactly why every row's only action is a deep link. */
function RealmAccessSection() {
  const rows = useApp((s) => s.tccRows);
  const refreshTcc = useApp((s) => s.refreshTcc);
  const openTccPane = useApp((s) => s.openTccPane);
  const openSettingsPage = useApp((s) => s.openSettingsPage);
  const run = useApp((s) => s.run);
  useEffect(() => { void run(() => refreshTcc()); }, [run, refreshTcc]);
  return (
    <div className="realm-access-field" data-setting="realm-access">
      <h3 className="settings-head">Realm's own access</h3>
      <p className="settings-hint" title="Realm only claims a state it has a real, prompt-free way to check; the rest say so.">What macOS lets the app itself touch.</p>
      {rows === null ? <p className="env-empty">Checking…</p> : (
        <ul className="settings-list">
          {rows.map((r) => (
            <li key={r.id} className="settings-row tcc-row" aria-label={`${r.label}: ${TCC_STATE_LABEL[r.state]}`} title={plainCode(r.detail)}>
              <AppIcon id={r.id} />
              <div className="settings-row-main">
                <span className="settings-row-name">{r.label}</span>
                <span className="tcc-state" data-state={r.state}>
                  {r.state === "granted" && <Icon name="check" size={12} />}
                  {TCC_STATE_LABEL[r.state]}
                </span>
                {r.state !== "granted" && <span className="settings-row-desc">{withCode(r.detail)}</span>}
              </div>
              {/* Accessibility and Screen Recording are asked for, repaired and watched under Computer
                  use; a second button here that only deep-linked would be a weaker copy of that one. */}
              {COMPUTER_GRANT_IDS.has(r.id) ? (
                <button type="button" className="btn-quiet" onClick={() => openSettingsPage("computer-use")}>Set up in Computer use</button>
              ) : (
                <button type="button" className="btn-quiet" onClick={() => run(() => openTccPane(r.id))}>Open System Settings</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
