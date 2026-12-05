import { plainCode, withCode } from "../../components/with-code";
import { Icon } from "@realm/ui";
import { useEffect } from "react";
import { useApp } from "../../state/store";
import { AppIcon, COMPUTER_GRANT_IDS, TCC_STATE_LABEL } from "./SettingsShared";
import { FileManagerMark } from "../../components/FileManagerMark";

export function PermissionsTab() {
  return (
    <div className="form">
      <MacAccessSection />
      <RealmAccessSection />
    </div>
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
          <button type="button" className="btn-quiet" onClick={() => run(() => revealRealmApp())}><FileManagerMark size={14} fallback={null} />Show app in Finder</button>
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
