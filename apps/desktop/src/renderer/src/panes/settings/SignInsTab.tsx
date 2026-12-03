import { CREDENTIAL_2FA_LIMITS_NOTE, CREDENTIAL_PRESENCE_TTLS, CREDENTIAL_STORAGE_NOTE, GENERATED_CREDENTIAL_NOTE, PASSWORDS_IMPORT_NOTE, PASSKEY_STORAGE_NOTE } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { UNLOCK_POLICIES, UNLOCK_SESSION_HOURS, type BrowserCredential, type UnlockPolicy, type UnlockPolicyKind, type UnlockPolicyStatus, type UnlockSessionHours } from "@realm/contracts";
import { useEffect, useState } from "react";
import { Sheet } from "../../components/Sheet";
import { relativeTime } from "../../components/CheckpointsSheet";
import { Spinner } from "../../components/Spinner";
import { useApp } from "../../state/store";
import { ShareWith } from "../../components/profiles/ShareWith";
import { EditPasswordSheet, ImportPasswordsButton, KeychainNeededNotice, KeychainPasswords, PasswordExceptions, PasswordRowActions, SecurityCodesSwitch, UnreadablePasswordsNotice, matchesPasswordSearch } from "./PasswordsSection";
import { AgentSigninsSection } from "./AgentSigninsSection";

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
      <div className="sp-row sp-set unlock-policy" data-setting="unlock-policy" data-no-agent="sign-in unlock setting"
        title={status ? unlockDescription(status, profileName, Date.now()) : undefined}>
        <div className="txt">
          <div className="lbl">Unlock {profileName}'s sign-ins with</div>
          {(status === null || error !== null && !confirming || current?.kind === "unattended") && (
            <div className="cap" role={error !== null && !confirming ? "alert" : undefined}>
              {error !== null && !confirming ? error : status ? unlockDescription(status, profileName, Date.now()) : "Loading…"}
            </div>
          )}
        </div>
        {current?.kind === "session" && (
          <label className="sp-btn secondary drop">
            {current.hours === 1 ? "1 hour" : `${current.hours} hours`}<Icon name="chevronDown" size={14} className="sp-glyph" />
            <select aria-label="Session length" disabled={busy} value={current.hours}
              onChange={(e) => { void apply({ kind: "session", hours: Number(e.target.value) as UnlockSessionHours }); }}>
              {UNLOCK_SESSION_HOURS.map((hours) => <option key={hours} value={hours}>{hours === 1 ? "1 hour" : `${hours} hours`}</option>)}
            </select>
          </label>
        )}
        <label className="sp-btn secondary drop">
          {current ? UNLOCK_LABELS[current.kind] : "Loading…"}<Icon name="chevronDown" size={14} className="sp-glyph" />
          <select aria-label="Unlock sign-ins with" disabled={busy || status === null} value={current?.kind ?? ""}
            onChange={(e) => choose(e.target.value as UnlockPolicyKind)}>
            {current === null && <option value="" />}
            {UNLOCK_POLICIES.map((kind) => <option key={kind} value={kind}>{UNLOCK_LABELS[kind]}</option>)}
          </select>
        </label>
      </div>
      {current?.kind === "unattended" && (
        <div className="sp-row sp-set">
          <div className="txt">
            <div className="lbl">Fill without asking is on</div>
            <div className="cap">Anyone using Realm on this Mac, and any agent in {profileName}, can sign in to these accounts.</div>
          </div>
          <button type="button" className="sp-btn secondary" disabled={busy} onClick={() => { void apply({ kind: "touch-id" }); }}>
            Ask for Touch ID again
          </button>
        </div>
      )}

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
export function SignInsTab() {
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
    <div className="form signins sp-passwords">

      <UnreadablePasswordsNotice />
      {keychainNeeded && (
        <KeychainNeededNotice onUnlocked={() => { setKeychainNeeded(false); if (profileId) void run(() => refreshCredentials(profileId)); }} />
      )}
      {!keychainNeeded && status !== null && !status.available && (
        <p className="sp-note alert" role="alert">
          macOS isn't offering Realm an encryption key right now, so sign-ins can't be saved. Realm
          won't store one unencrypted.
        </p>
      )}
      {/* Only while the profile is on Touch ID alone: that is the one policy this Mac cannot satisfy. */}
      {status !== null && status.available && !status.canPromptTouchID && (unlock === null || unlock.policy.kind === "touch-id") && (
        <p className="sp-note alert" role="alert">
          {status.canPromptDeviceOwner
            ? "This Mac has no Touch ID sensor, so fills that need Touch ID are refused here. Under Security, choose Touch ID or password to unlock with this Mac's login password."
            : "This Mac has no Touch ID sensor. Sign-ins can be saved, but filling one needs Touch ID, so fills will be refused here."}
        </p>
      )}
      {/* Whose these are, in one line under the title. The why is the info mark's tooltip. */}
      {profile && (
        <div className="sp-lede" data-setting="signins-profile">
          Only {profile.name}'s agents and browser panes can use these.
          <span className="sp-info" title="Each profile keeps its own passwords, passkeys and browser cookies. Share with ▸ copies one into another profile."><Icon name="info" size={14} /></span>
        </div>
      )}
      <AgentSigninsSection profileId={profileId} profileName={profile?.name ?? "this profile"} />

      <div className="sp-sec" data-setting="saved-signins">
        <span className="t">Saved passwords</span>
        <span className="end">
          <label className="sp-field sm">
            <Icon name="search" size={16} className="sp-glyph" />
            <input type="search" aria-label="Search saved passwords" placeholder="Search passwords"
              value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          {profileId && <ImportPasswordsButton profileId={profileId} onImported={() => { void run(() => refreshCredentials(profileId)); }} />}
          {/* A saved sign-in is a secret. Composing one is a sequence — an address, a username, a
              password, and the pinning rule that governs all three — so it is a sheet you start and
              finish, not four fields sitting open in the middle of the page. */}
          <button type="button" className="sp-btn secondary" disabled={status !== null && !status.available}
            onClick={() => setAdding(true)}>
            <Icon name="add" size={16} className="sp-glyph" />Add password
          </button>
        </span>
      </div>
      {credentials === null || shown === null ? <p className="env-empty">Loading…</p> : (
        <div className="sp-card group creds-list" role="list">
          {credentials.length === 0 ? (
            /* The empty state carries the one thing a person needs before saving a secret in an app:
               what happens to it. One line of it; the rest is in the sheet that takes the secret. */
            <div className="sp-empty">
              <span className="sp-tile32"><Icon name="key" size={16} /></span>
              <div>
                <div className="t">No saved passwords yet</div>
                <div className="c" style={{ display: "flex", alignItems: "center", gap: 6 }}>An agent types one into its site without ever seeing it.
                  <span className="sp-info" title="Or Realm makes a new one for a sign-up. You approve each fill, and unlock it as set under Security."><Icon name="info" size={14} /></span></div>
              </div>
            </div>
          ) : shown.length === 0 ? (
            <div className="sp-empty"><div className="t">Nothing saved matches “{search.trim()}”.</div></div>
          ) : shown.map((c) => (
            <div key={c.id} role="listitem" className="sp-row sp-set" aria-label={`${c.origin}${c.username ? `: ${c.username}` : ""}`}>
              <span className="sp-tile32"><Icon name="padlock" size={16} /></span>
              <div className="txt">
                <div className="lbl">{c.origin}</div>
                {/* "Generated by Realm" earns its place on the row rather than in the hint below: it is
                    the one fact that changes what this sign-in means to the person reading it. Text,
                    not a pill — the list is metadata and a pill would read as a control. */}
                <div className="cap">
                  {[c.username, c.label, c.generated ? "Generated by Realm" : "", c.source === "imported" ? "Imported" : ""].filter(Boolean).join(" · ") || "No username or label"}
                </div>
              </div>
              {profileId && <PasswordRowActions profileId={profileId} credential={c} onEdit={() => setEditing(c)} />}
              {profileId && <ShareWith fromProfileId={profileId} what={`the sign-in for ${c.origin}`} share={(to) => shareCredential(profileId, c.id, to)} />}
              <button type="button" className="sp-btn ghost sm" onClick={() => { if (profileId) run(() => removeCredential(profileId, c.id)); }}>Remove</button>
            </div>
          ))}
        </div>
      )}
      {/* Only when there is one to explain. A note that appears every session is a note nobody reads
          by the third, and the recovery story for a password the user chose themselves is not this. */}
      {credentials?.some((c) => c.generated) && <p className="sp-lede">{GENERATED_CREDENTIAL_NOTE}</p>}

      {/* Passkeys have no Add button, and the absence is the feature: one exists because a site asked
          for it in a pane and the user answered Touch ID. There is nothing to type and no IPC an
          agent could call to mint one. */}
      <div className="sp-sec" data-setting="passkeys"><span className="t">Passkeys</span></div>
      {passkeys === null ? <p className="env-empty">Loading…</p> : (
        <div className="sp-card group creds-list" role="list">
          {passkeys.length === 0 ? (
            <div className="sp-empty">
              <span className="sp-tile32"><Icon name="fingerprint" size={16} /></span>
              <div>
                <div className="t">No passkeys yet</div>
                <div className="c">Set one up on a site in a browser pane and Realm keeps it here.</div>
              </div>
            </div>
          ) : passkeys.map((p) => (
            <div key={p.id} role="listitem" className="sp-row sp-set" aria-label={`${p.rpId}${p.userName ? `: ${p.userName}` : ""}`}>
              <span className="sp-tile32"><Icon name="fingerprint" size={16} /></span>
              <div className="txt">
                <div className="lbl">{p.rpId}</div>
                <div className="cap">
                  {[p.userName || p.userDisplayName, p.lastUsedAt === null ? "Never used" : `Used ${relativeTime(p.lastUsedAt, Date.now())}`]
                    .filter(Boolean).join(" · ")}
                </div>
              </div>
              {profileId && <ShareWith fromProfileId={profileId} what={`the passkey for ${p.rpId}`} share={(to) => sharePasskey(profileId, p.id, to)} />}
              <button type="button" className="sp-btn ghost sm" onClick={() => { if (profileId) run(() => removePasskey(profileId, p.id)); }}>Remove</button>
            </div>
          ))}
        </div>
      )}
      {/* The half a Remove button cannot do, which is the half that locks someone out if they
          assume it did. Only where there is something to remove. */}
      {passkeys !== null && passkeys.length > 0 && (
        <p className="sp-lede">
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

      <div className="sp-sec"><span className="t">Security</span></div>
      <div className="sp-card group">
        {profileId && profile && <UnlockPolicyRows profileId={profileId} profileName={profile.name} />}
        <div className="sp-row sp-set" data-setting="touch-id"
          title="A window only starts after a successful check, and never survives quitting Realm.">
          <div className="txt">
            <div className="lbl">Ask for Touch ID<span className="sp-info" title="Signing in is often two fills seconds apart. A window covers both with one touch."><Icon name="info" size={14} /></span></div>
          </div>
          <fieldset className="sp-seg" aria-label="Ask for Touch ID">
            {CREDENTIAL_PRESENCE_TTLS.map((ms) => (
              <label key={ms} data-on={status?.presenceTtlMs === ms || undefined}>
                <input type="radio" name="settings-credential-ttl" value={ms} checked={status?.presenceTtlMs === ms}
                  onChange={() => run(() => setCredentialPresenceTtl(ms))} />
                {PRESENCE_TTL_LABELS[ms]}
              </label>
            ))}
          </fieldset>
        </div>
        {/* The limits, folded to one row. They were three paragraphs at the foot of the page, read
            once; the row names all three, and the full sentences are one click under it. */}
        <details className="sp-more sp-row">
          <summary className="sp-set">
            <div className="txt"><div className="lbl">What Realm can't do</div></div>
            <Icon name="chevronRight" size={16} className="go sp-go" />
          </summary>
          <div className="sp-more-body">
            <p className="sp-lede">{CREDENTIAL_2FA_LIMITS_NOTE}</p>
            <p className="sp-lede">{CREDENTIAL_STORAGE_NOTE}</p>
            <p className="sp-lede">{PASSWORDS_IMPORT_NOTE}</p>
            <p className="sp-lede">{PASSKEY_STORAGE_NOTE}</p>
          </div>
        </details>
      </div>
    </div>
  );
}
