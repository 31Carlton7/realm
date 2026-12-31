import { QuickChatModelRow } from "../../components/settings/QuickChatModelRow";
import { MeetingsRow } from "../../components/settings/MeetingsRow";
import { SubagentsNestRow } from "../../components/settings/SubagentsNestRow";
import { LeadsAnswerRow } from "../../components/settings/LeadsAnswerRow";
import { TERMINAL_COLOR_SCHEMES, TERMINALS_COLORS_COPY, AGENT_META, AGENT_SUPPORTS_PERMISSION_MODES, PERMISSION_MODES, SELECTABLE_AGENT_KINDS, TERMINALS_HISTORY_COPY, EVENT_RETENTION_COPY, retentionChoicesFor, type AgentKind, type MidTurnMode, EDITOR_NAMES, resolveEditor, type OpenFilesIn, type LinksOpenIn, type TerminalDockEdge, FEATURE_REQUEST_URL, REALM_REPO_URL, bugReportUrl } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useState } from "react";
import { useBypassConfirm } from "../session/Composer";
import { useApp, type HomeChoice, type PrompterLayout, type SubmitKey } from "../../state/store";
import { Signature } from "./Signature";
import { capabilities } from "../../platform";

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

/** Classic is the card with its control row and the strip under it. One row keeps the card to the "+",
 *  the words, the mic and send, with a second row for the model, access, computer and context, in the
 *  card or under it (the default). */
const PROMPTER_LAYOUT_CHOICES: { pref: PrompterLayout; label: string }[] = [
  { pref: "classic", label: "Classic" },
  { pref: "one-row", label: "One row" },
  { pref: "one-row-below", label: "One row, under" },
];
/** What's waiting is the 4.0 start screen; Just the ask box is the landing before it. */
const HOME_CHOICE_LABELS: { pref: HomeChoice; label: string }[] = [
  { pref: "plain", label: "What's waiting" },
  { pref: "greeting", label: "Just the ask box" },
];
const SUBMIT_KEY_CHOICES: { pref: SubmitKey; label: string }[] = [
  { pref: "enter", label: "Enter" }, { pref: "cmdEnter", label: "⌘/Ctrl+Enter" },
];

/** Named for what happens to the MESSAGE, not for the mechanism: "steer" is the word the adapters and
 *  `AGENT_MIDTURN_DELIVERY` use, and it says nothing to someone who has not read them. */
const MID_TURN_CHOICES: { mode: MidTurnMode; label: string }[] = [
  { mode: "queue", label: "Waits its turn" }, { mode: "steer", label: "Sends now" },
];

/**
 * General: how sessions start and send, how the sidebar orders itself, what asks before it deletes,
 * the terminals, updates, power, and the eggs. The credit closes it, because this is the page about
 * the app itself.
 */
export function GeneralTab() {
  const submitKey = useApp((s) => s.submitKey);
  const setSubmitKey = useApp((s) => s.setSubmitKey);
  const home = useApp((s) => s.home);
  const setHome = useApp((s) => s.setHome);
  const formatAsYouType = useApp((s) => s.formatAsYouType);
  const setFormatAsYouType = useApp((s) => s.setFormatAsYouType);
  const prompterLayout = useApp((s) => s.prompterLayout);
  const setPrompterLayout = useApp((s) => s.setPrompterLayout);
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
  const autoInstallUpdates = useApp((s) => s.autoInstallUpdates);
  const setAutoInstallUpdates = useApp((s) => s.setAutoInstallUpdates);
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
        <div className="settings-row" data-setting="home"
          title="What's waiting lists, under the ask box, what needs your OK, what is working and what finished since you looked, from every space. Just the ask box keeps the greeting and the ask box alone.">
          <div className="settings-row-main"><span className="settings-row-name">Start screen</span></div>
          <fieldset className="settings-tabs" aria-label="Start screen">
            {HOME_CHOICE_LABELS.map((k) => (
              <label key={k.pref} className="settings-tab" data-selected={home === k.pref || undefined}>
                <input type="radio" name="settings-home" value={k.pref} checked={home === k.pref}
                  onChange={() => run(() => setHome(k.pref))} />
                {k.label}
              </label>
            ))}
          </fieldset>
        </div>
        <div className="settings-row" data-setting="format-as-you-type"
          title="A quote, inline code and a code block look in the prompter as they will once sent. The agent is sent exactly the markdown you typed, either way.">
          <div className="settings-row-main">
            <span className="settings-row-name">Format as you type</span>
            <span className="settings-row-detail">Quotes and code look in the prompter as they will once sent</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Format as you type"
            checked={formatAsYouType}
            onChange={(e) => run(() => setFormatAsYouType(e.target.checked))} />
        </div>
        <div className="settings-row" data-setting="prompter-layout"
          title="Classic is the prompter as it is. One row keeps the card to the add button, your words, the mic and send, and puts the model, access, computer and context on a second row, inside the card or under it.">
          <div className="settings-row-main">
            <span className="settings-row-name">Prompter layout</span>
            <span className="settings-row-detail">One row moves the model, access and computer under your words</span>
          </div>
          <fieldset className="settings-tabs" aria-label="Prompter layout">
            {PROMPTER_LAYOUT_CHOICES.map((k) => (
              <label key={k.pref} className="settings-tab" data-selected={prompterLayout === k.pref || undefined}>
                <input type="radio" name="settings-prompter-layout" value={k.pref} checked={prompterLayout === k.pref}
                  onChange={() => run(() => setPrompterLayout(k.pref))} />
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
              {/* data-no-agent: the mode every new session starts in, which an agent driving the window must
                  not raise for all the sessions after it. */}
              <fieldset className="settings-tabs" aria-label="Default permission mode" data-no-agent="default permission"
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
                <button type="button" className="chip-base composer-chip bypass-confirm" data-no-agent="default permission"
                  onClick={() => { setConfirmBypass(false); void run(() => setDefaultPermissionMode("bypassPermissions")); }}>
                  Every new session will run tools and edit files without asking first. Confirm Full access as the default
                </button>
              )}
            </>
          )}
        </div>
        {prefs !== null && <QuickChatModelRow stored={prefs.quickChatModel} />}
      </div>

      <h3 className="settings-head">Sub-agents</h3>
      <SubagentsNestRow />
      <LeadsAnswerRow />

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
          title={`${EVENT_RETENTION_COPY.rule} ${EVENT_RETENTION_COPY.timing} ${EVENT_RETENTION_COPY.compaction}`}>
          <div className="settings-row-main">
            <span className="settings-row-name">{EVENT_RETENTION_COPY.label}</span>
            <span className="settings-row-desc">{EVENT_RETENTION_COPY.detail}</span>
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
      <ul className="settings-list">
        <UpdatesField />
        <li className="settings-row" data-setting="auto-install-updates" title="Realm downloads updates either way. With this on, a downloaded update installs as Realm quits: ⌘Q with no session or task working, Quit Realm & stop agents, or the Mac logging out or shutting down. Realm never restarts itself for an update. With it off, nothing installs until you press Restart to update.">
          <div className="settings-row-main">
            <span className="settings-row-name">Install updates automatically</span>
            <span className="settings-row-detail">The next time you quit Realm with nothing working</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Install updates automatically"
            checked={autoInstallUpdates}
            onChange={(e) => run(() => setAutoInstallUpdates(e.target.checked))} />
        </li>
      </ul>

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
  if (!status) return <li className="settings-row"><span className="env-empty">Loading…</span></li>;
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
    <li className="settings-row update-row" data-setting="updates">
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
    </li>
  );
}
