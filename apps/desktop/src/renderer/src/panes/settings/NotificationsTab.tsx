import { NOTIFICATION_CATEGORIES } from "@realm/contracts";
import { type SessionDoneWhen } from "@realm/contracts";
import { Fragment, useEffect } from "react";
import { useApp } from "../../state/store";
import { CATEGORY_COPY } from "./settings-index";
import { Slider } from "./SettingsShared";

/**
 * Notifications: whether a notification leaves the app and how, then which kinds count. The first
 * group goes unheaded for the reason Appearance's does.
 */
export function NotificationsTab() {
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
  const approvalPopups = useApp((s) => s.approvalPopups);
  const setApprovalPopups = useApp((s) => s.setApprovalPopups);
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
        {/* Inside Realm, unlike the rows around it. Off keeps a request in its transcript and under
            Needs you only, as before the popups. */}
        <li className="settings-row" data-setting="approval-popups">
          <div className="settings-row-main">
            <span className="settings-row-name">Approval popups</span>
            <span className="settings-row-desc">Show a request an agent is waiting on in the corner of the window when its card is out of view.</span>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Approval popups"
            checked={approvalPopups}
            onChange={(e) => run(() => setApprovalPopups(e.target.checked))} />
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
                <li className="settings-row" data-setting="session-done-when" title="Done means nothing will start another turn of it on its own: no sub-agent or teammate still working for it, no goal still going, no message waiting in its queue. A failure or an end is always told.">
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
