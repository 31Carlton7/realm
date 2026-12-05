import { plainCode, withCode } from "../../components/with-code";
import { Icon } from "@realm/ui";
import { useEffect } from "react";
import { useApp } from "../../state/store";
import { AppIcon, COMPUTER_GRANT_IDS, TCC_STATE_LABEL } from "./SettingsShared";
import { FileManagerMark } from "../../components/FileManagerMark";

/** British English for its list without a serial comma: "A, B and C". */
const labelList = new Intl.ListFormat("en-GB", { type: "conjunction" });

export function PermissionsTab() {
  return (
    <div className="form sp-perms">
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

/** The system's own mark on the button that asks it: Apple's, Windows' or Tux. */
const PLATFORM_MARK = window.realm?.platform === "win32" ? "windows" : window.realm?.platform === "linux" ? "linux" : "apple";

/** A row's state as a pill: the success colour for a real grant, the warning for a refusal or a half grant. */
function StateChip({ tone, label }: { tone: string; label: string }) {
  return (
    <span className="tcc-state" data-state={tone}>
      {tone === "granted" && <Icon name="check" size={12} />}
      {label}
    </span>
  );
}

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

  if (status === null) return <div className="mac-access-field" data-setting="mac-apps"><div className="sp-sec"><span className="t">Apps on this Mac</span></div><p className="env-empty">Checking…</p></div>;

  if (!status.cli.present) {
    return (
      <div className="mac-access-field" data-setting="mac-apps"><div className="sp-sec"><span className="t">Apps on this Mac</span></div>
        <p className="sp-lede">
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
      <div className="sp-sec"><span className="t">Apps on this Mac</span></div>
      <div className="sp-lede" title={`macOS grants these to ${status.host.name}, once, for every session: granting here is what stops an agent from stalling mid-task to ask you for them.`}>
        <span>What agents can reach through the <code>mac</code> command: Calendar, Mail, Messages, Notes and the rest.</span>
      </div>
      {/* The dev caveat, stated where it matters: under `pnpm dev` the host is Electron, and every
          grant made here lands on Electron rather than on the Realm the user will ship and run. */}
      {!status.host.packaged && (
        <p className="sp-note alert perm-note">
          This is a development build, so macOS will attribute these grants to “{status.host.name}”. They won't carry into the packaged Realm.app.
        </p>
      )}

      <div className="sp-card group perm-summary">
        <div className="sp-row sp-set">
          <div className="txt">
            <div className="lbl">{granted} of {rows.length} granted</div>
            {/* What the button will DO stays on the page: it opens system dialogs one after another,
                and that is worth knowing before clicking. The mechanics behind it are a title. */}
            <div className="cap" title={promptable.length === 0 ? undefined
              : `Realm runs one read-only command per capability, the listed one, and macOS puts up its own dialog for each. ${
                  promptable.some((r) => r.launchesApp) ? "The app-control ones open their app to ask." : "Nothing opens."}`}>
              {promptable.length === 0
                ? "Every capability macOS can be asked about has been asked about."
                : "macOS puts up its own dialog for each, one at a time."}
              {settingsOnly.length > 0 && ` ${labelList.format(settingsOnly.map((r) => r.label))} can't be asked for here; turn ${settingsOnly.length === 1 ? "it" : "them"} on in System Settings.`}
            </div>
          </div>
          <button type="button" className="sp-btn secondary" disabled={busy || promptable.length === 0}
            onClick={() => run(() => grantAllMacAccess())}>
            {promptable.length > 0 && !busy && <Icon name={PLATFORM_MARK} size={14} className="sp-glyph" />}
            {busy ? `Asking macOS… ${position || 1} of ${queue.length || 1}` : promptable.length === 0 ? "Nothing left to ask" : `Ask for all ${promptable.length}`}
          </button>
        </div>
      </div>

      {MAC_GROUP_COPY.map(({ group, label, hint }) => {
        const groupRows = rows.filter((r) => r.group === group);
        if (groupRows.length === 0) return null;
        return (
          <div key={group} className="mac-access-group">
            <div className="sp-sec"><span className="t">{label}</span>
              <span className="sp-info" title={hint}><Icon name="info" size={14} /></span>
            </div>
            <ul className="sp-card group perm-list" aria-label={label}>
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
    <li className="sp-row sp-set perm-row" aria-label={`${row.label}: ${MAC_STATE_LABEL[row.state]}`} title={plainCode(row.detail)}>
      <AppIcon id={row.id} />
      <div className="txt">
        <div className="lbl">{row.label}<StateChip tone={MAC_STATE_TONE[row.state]} label={MAC_STATE_LABEL[row.state]} /></div>
        {/* Doctor's own fix line, but only where it is still telling the reader something. On a
            granted row it restates the chip beside it, and on a promptable one it paraphrases the
            command printed directly underneath. Where asking cannot work, it is the instruction that
            matters and it stays. The row's title keeps all of them. */}
        {says && <div className="cap settings-row-desc">{withCode(row.detail)}</div>}
        {/* The command is shown BEFORE it runs, not described after: the user can read exactly what
            Realm is about to execute on their machine, and every one of them only lists. */}
        {row.canPrompt && row.grantCommand && (
          <div className="cap settings-row-desc mac-grant-cmd">
            Realm will run <code>{row.grantCommand}</code>{row.launchesApp ? `, which opens ${row.label}.` : "."}
          </div>
        )}
      </div>
      {(row.canPrompt || row.needsSettings) && (
        <div className="sp-actions perm-actions">
          {row.canPrompt && (
            <button type="button" className="sp-btn ghost sm" disabled={busy}
              onClick={() => run(() => grantMacAccess(row.id))}>
              <Icon name={PLATFORM_MARK} size={14} className="sp-glyph" />{mine ? "Waiting for macOS…" : "Ask macOS"}
            </button>
          )}
          {row.needsSettings && (
            <button type="button" className="sp-btn ghost sm" onClick={() => run(() => openMacAccessPane(row.id))}>Open System Settings</button>
          )}
          {/* Full Disk Access is a drag-the-app list, so hand the user the app to drag. */}
          {row.group === "disk" && row.needsSettings && (
            <button type="button" className="sp-btn ghost sm" onClick={() => run(() => revealRealmApp())}><FileManagerMark size={14} fallback={null} />Show app in Finder</button>
          )}
        </div>
      )}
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
      <div className="sp-sec"><span className="t">Realm's own access</span>
        <span className="sp-info" title="What macOS lets the app itself touch. Realm only claims a state it has a real, prompt-free way to check; the rest say so."><Icon name="info" size={14} /></span>
      </div>
      {rows === null ? <p className="env-empty">Checking…</p> : (
        <ul className="sp-card group perm-list" aria-label="Realm's own access">
          {rows.map((r) => (
            <li key={r.id} className="sp-row sp-set perm-row" aria-label={`${r.label}: ${TCC_STATE_LABEL[r.state]}`} title={plainCode(r.detail)}>
              <AppIcon id={r.id} />
              <div className="txt">
                <div className="lbl">{r.label}<StateChip tone={r.state} label={TCC_STATE_LABEL[r.state]} /></div>
                {r.state !== "granted" && <div className="cap settings-row-desc">{withCode(r.detail)}</div>}
              </div>
              {/* Accessibility and Screen Recording are asked for, repaired and watched under Computer
                  use; a second button here that only deep-linked would be a weaker copy of that one. */}
              {COMPUTER_GRANT_IDS.has(r.id) ? (
                <button type="button" className="sp-btn ghost sm" onClick={() => openSettingsPage("computer-use")}>Set up in Computer use</button>
              ) : (
                <button type="button" className="sp-btn ghost sm" onClick={() => run(() => openTccPane(r.id))}>Open System Settings</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
