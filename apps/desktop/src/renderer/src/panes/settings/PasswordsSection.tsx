import { useEffect, useRef, useState } from "react";
import { Icon } from "@realm/ui";
import {
  KEYCHAIN_PASSWORDS_NOTE, PASSWORDS_IMPORT_NOTE, SECURITY_CODES_NOTE,
  type BrowserCredential, type KeychainPasswordsStatus, type PasswordFillAllow, type SecurityCodeSourceName, type SecurityCodesStatus,
} from "@realm/contracts";
import { Menu } from "../../components/Menu";
import { Sheet } from "../../components/Sheet";
import { Spinner } from "../../components/Spinner";
import { capabilities } from "../../platform";
import { FileManagerMark } from "../../components/FileManagerMark";

/**
 * Settings ▸ Passwords' Realm 2.3 parts: Show, Copy and Edit on a row, Import, the login keychain, the
 * sites never offered a save, and where agents may fill without a card. Every press goes to main over
 * IPC (`main/passwords-ipc.ts`), and none of them brings a password back — Show draws it in a native
 * sheet and Copy puts it on the clipboard, both from main — so nothing an agent can read of this
 * window ever holds one. Each control carries `data-no-agent`: an agent driving Realm's window is not
 * the person these are for.
 */

const api = () => window.realm?.credentials;

/**
 * A saved-passwords file Realm could not read, kept aside instead of written over (main's
 * `secrets-file.ts`). Said here, once: it stays until the person closes it, and never comes back for
 * the same file. Not a sheet — nothing is being asked of them, and nothing is lost.
 */
export function UnreadablePasswordsNotice() {
  const [notice, setNotice] = useState<{ path: string; at: number } | null>(null);
  useEffect(() => {
    let live = true;
    void api()?.unreadable?.().then((n) => { if (live) setNotice(n); }, () => {});
    return () => { live = false; };
  }, []);
  if (!notice) return null;
  return (
    <div className="settings-alert passwords-unreadable" role="status" data-setting="passwords-unreadable">
      <p>Realm couldn't read your saved passwords, so it kept the file aside at {notice.path} and started fresh. Nothing was deleted.</p>
      <button type="button" className="sp-btn ghost sm" onClick={() => { void api()?.revealUnreadable?.(); }}><FileManagerMark size={14} fallback={null} />Show in {capabilities().fileManager}</button>
      <button type="button" className="icon-btn" aria-label="Dismiss" title="Dismiss"
        onClick={() => { setNotice(null); void api()?.dismissUnreadable?.(); }}>
        <Icon name="close" size={12} />
      </button>
    </div>
  );
}

/**
 * Saved passwords the Keychain will not open for Realm right now — access refused, or not available
 * yet. Nothing is wrong with them, and nothing was moved: Try again asks macOS once more, and
 * `onUnlocked` runs once it says yes.
 */
export function KeychainNeededNotice({ onUnlocked }: { onUnlocked: () => void }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      if ((await api()?.retryKeychain?.()) === false) onUnlocked();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="settings-alert passwords-keychain" role="status" data-setting="passwords-keychain">
      <p>Realm needs Keychain access to read your saved passwords.</p>
      <button type="button" className="sp-btn ghost sm" disabled={busy} onClick={() => { void retry(); }}>Try again</button>
    </div>
  );
}

/** A row's actions: Show password, Copy password, Edit…. A note beside it says what happened. */
export function PasswordRowActions({ profileId, credential, onEdit }: { profileId: string; credential: BrowserCredential; onEdit?: () => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const reveal = (action: "show" | "copy") => {
    setNote(null);
    void api()?.reveal?.(profileId, credential.id, action).then(
      (r) => setNote(r.ok ? (action === "copy" ? "Copied. Cleared from the clipboard in 30 seconds." : null) : r.error),
      () => setNote("That password could not be read."),
    );
  };
  const items = [
    { label: "Show password", onSelect: () => reveal("show") },
    { label: "Copy password", onSelect: () => reveal("copy") },
    ...(onEdit ? [{ label: "Edit…", onSelect: onEdit }] : []),
  ];
  return (
    <span className="password-actions" data-no-agent="saved password">
      {note !== null && <span className="share-note" role="status">{note}</span>}
      <button ref={anchor} type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={open}
        aria-label={`Actions for ${credential.origin}`} title="Show, copy or edit" onClick={() => setOpen(true)}>
        <Icon name="more" size={14} />
      </button>
      {open && <Menu anchorRef={anchor} align="right" label={`Password for ${credential.origin}`} onClose={() => setOpen(false)} items={items} />}
    </span>
  );
}

/** Edit a saved password: its username and label, and — only when one is typed — its password. */
export function EditPasswordSheet({ profileId, credential, onClose, onSaved }: {
  profileId: string; credential: BrowserCredential; onClose: () => void; onSaved: () => void;
}) {
  const [username, setUsername] = useState(credential.username);
  const [label, setLabel] = useState(credential.label);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api()?.update?.(profileId, credential.id, { username: username.trim(), label: label.trim(), ...(value ? { value } : {}) });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That password could not be changed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={`Edit ${new URL(credential.origin).host}`} onClose={onClose} width={480}>
      <div className="form creds-form" data-no-agent="saved password">
        <label className="settings-input-label">Username
          <input type="text" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="settings-input-label">Label
          <input type="text" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="settings-input-label">New password
          <input type="password" autoComplete="new-password" placeholder="Leave empty to keep the current one" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        {error !== null && <p className="settings-hint" role="alert">{error}</p>}
        <div className="sheet-actions">
          <span className="diff-head-spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => { void save(); }}>
            {busy && <Spinner size={12} />}
            Save
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** Import… : the system's open panel in main, then counts — never a row of the file. */
export function ImportPasswordsButton({ profileId, onImported }: { profileId: string; onImported: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (!api()?.import) return null;
  const run = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await api()!.import!(profileId);
      if (r.ok) {
        onImported();
        const parts = [`${r.added} added`, r.updated ? `${r.updated} updated` : "", r.unchanged ? `${r.unchanged} already saved` : "", r.skipped ? `${r.skipped} skipped` : ""].filter(Boolean);
        setNote(`Imported ${r.fileName}: ${parts.join(", ")}.${r.trashed ? " The file is in the Trash." : ""}`);
      } else if (!("cancelled" in r)) setNote(r.error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {note !== null && <span className="share-note passwords-import-note" role="status">{note}</span>}
      <button type="button" className="sp-btn ghost" disabled={busy} title={PASSWORDS_IMPORT_NOTE} data-no-agent="import passwords"
        onClick={() => { void run(); }}>
        {busy ? <Spinner size={12} /> : <Icon name="settingsImport" size={16} className="sp-glyph" />}Import…
      </button>
    </>
  );
}

/** The login keychain: a switch, a count, and the items it offers. A Mac's alone. */
export function KeychainPasswords({ profileId }: { profileId: string }) {
  const [status, setStatus] = useState<KeychainPasswordsStatus | null>(null);
  const [rows, setRows] = useState<BrowserCredential[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void api()?.keychainStatus?.().then((s) => { if (live) setStatus(s); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!status?.enabled) { setRows([]); return; }
    let live = true;
    void api()?.keychainList?.().then((r) => { if (live) setRows(r); });
    return () => { live = false; };
  }, [status?.enabled]);
  if (!status?.supported) return null;
  const toggle = async () => {
    setBusy(true);
    try { setStatus((await api()?.setKeychain?.(!status.enabled)) ?? status); } finally { setBusy(false); }
  };
  const desc = status.error ?? (status.enabled
    ? `${status.count ?? rows.length} internet password${(status.count ?? rows.length) === 1 ? "" : "s"} offered from your login keychain.`
    : "Offer the internet passwords in your login keychain too.");
  return (
    <>
      <div className="sp-sec" data-setting="keychain-passwords"><span className="t">Login keychain</span></div>
      <div className="sp-card group">
        <div className="sp-row sp-set" title={KEYCHAIN_PASSWORDS_NOTE} data-no-agent="keychain passwords">
          <div className="txt">
            <div className="lbl">Use passwords from the login keychain</div>
            <div className="cap">{desc}</div>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Use passwords from the login keychain"
            checked={status.enabled} disabled={busy} onChange={() => { void toggle(); }} />
        </div>
        {status.enabled && rows.map((c) => (
          <div key={c.id} className="sp-row sp-set" aria-label={`${c.origin}${c.username ? `: ${c.username}` : ""}`}>
            <span className="sp-tile32"><Icon name="key" size={16} /></span>
            <div className="txt">
              <div className="lbl">{c.origin}</div>
              <div className="cap">{c.username || "No username"}</div>
            </div>
            <PasswordRowActions profileId={profileId} credential={c} />
          </div>
        ))}
      </div>
    </>
  );
}

/**
 * Security codes: offer the code a site just sent by text or email in its code field. Off until the
 * person turns it on, and main's switch, not a setting an agent can reach (`security-codes.ts`). The
 * line under it says what Realm reads and when; once on, it says instead which source macOS is keeping
 * from Realm, since a switch that reads On while nothing can be read is a claim the system is not
 * keeping.
 */
export function SecurityCodesSwitch() {
  const [status, setStatus] = useState<SecurityCodesStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void api()?.codesStatus?.().then((s) => { if (live) setStatus(s); }, () => {});
    return () => { live = false; };
  }, []);
  if (!status) return null;
  const toggle = async () => {
    setBusy(true);
    try { setStatus((await api()?.setCodes?.(!status.enabled)) ?? status); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="sp-sec" data-setting="security-codes"><span className="t">Security codes</span></div>
      <div className="sp-card group">
        <div className="sp-row sp-set" title={SECURITY_CODES_NOTE} data-no-agent="security codes">
          <div className="txt">
            <div className="lbl">Fill codes from Messages and Mail<span className="sp-info" title="Realm reads nothing while this is off, keeps nothing it reads, and sends no code anywhere. An agent fills one only while Let agents finish sign-ins is on, and is never told it."><Icon name="info" size={14} /></span></div>
            <div className="cap" title={securityCodesLine(status)}>{securityCodesCaption(status)}</div>
          </div>
          <input type="checkbox" role="switch" className="switch" aria-label="Fill codes from Messages and Mail"
            checked={status.enabled} disabled={busy} onChange={() => { void toggle(); }} />
        </div>
      </div>
    </>
  );
}

/** The row's one line: the short form while nothing is wrong, and the full sentence (the row's tooltip) when macOS is holding something back. */
export function securityCodesCaption(status: SecurityCodesStatus): string {
  const line = securityCodesLine(status);
  return line.startsWith("When you click a code field") && !line.includes(" Only ") ? "Finds a code from the last 5 minutes when you click a code field" : line;
}

export function securityCodesLine(status: SecurityCodesStatus): string {
  const reads = "When you click a code field in a browser pane, Realm looks for a code in the messages and emails that reached this Mac in the last 5 minutes.";
  if (!status.enabled || !status.sources) return reads;
  const names = Object.keys(status.sources) as SecurityCodeSourceName[];
  // Messages read means Full Disk Access is on, so notifications Realm still can't read are their
  // database moved or locked, which no switch in System Settings fixes.
  const fullDisk = status.sources.Messages === "ok";
  const locked = fullDisk && status.sources.Notifications === "no_access";
  const denied = names.filter((n) => status.sources![n] === "no_access" && !(locked && n === "Notifications"));
  if (denied.length > 0) return `macOS isn't letting Realm read ${denied.join(" or ")}. Turn on Realm under System Settings ▸ Privacy & Security ▸ Full Disk Access.`;
  if (locked) return "Realm can't read notifications on this Mac.";
  const readable = names.filter((n) => status.sources![n] === "ok");
  if (readable.length === 0) return "There is no Messages history or mail on this Mac for Realm to read.";
  if (readable.length === 1) return `${reads} Only ${readable[0]} can be read here.`;
  return reads;
}

/** The sites never offered a save, and where agents may fill without a card. Shown only when there
 *  is one of either: each row is one click to put the question back. */
export function PasswordExceptions({ profileId, credentials }: { profileId: string; credentials: readonly BrowserCredential[] }) {
  const [never, setNever] = useState<string[]>([]);
  const [allows, setAllows] = useState<PasswordFillAllow[]>([]);
  const [keychain, setKeychain] = useState<BrowserCredential[]>([]);
  useEffect(() => {
    let live = true;
    void api()?.neverList?.(profileId).then((l) => { if (live) setNever(l); });
    void api()?.fillAllows?.(profileId).then((l) => {
      if (!live) return;
      setAllows(l);
      // An allow can name a keychain password, which is not among the profile's own rows.
      if (l.some((a) => a.credentialId.startsWith("kc_"))) void api()?.keychainList?.().then((k) => { if (live) setKeychain(k); });
    });
    return () => { live = false; };
  }, [profileId]);
  const name = (id: string) => {
    const c = credentials.find((x) => x.id === id) ?? keychain.find((x) => x.id === id);
    return c ? (c.username || c.origin) : "A saved password";
  };
  return (
    <>
      {allows.length > 0 && (
        <>
          <div className="sp-sec" data-setting="agent-fill-allows"><span className="t">Agents fill without asking</span></div>
          <div className="sp-card group" data-no-agent="agent fill allows">
            {allows.map((a) => (
              <div key={`${a.credentialId}|${a.origin}`} className="sp-row sp-set" title="The card is skipped there. Touch ID, or however this profile unlocks, still applies to every fill.">
                <div className="txt">
                  <div className="lbl">{name(a.credentialId)}</div>
                  <div className="cap">On {a.origin}</div>
                </div>
                <button type="button" className="sp-btn ghost sm" onClick={() => {
                  void api()?.clearFillAllow?.(profileId, a.credentialId, a.origin).then(() => setAllows((l) => l.filter((x) => x !== a)));
                }}>Ask again</button>
              </div>
            ))}
          </div>
        </>
      )}
      {never.length > 0 && (
        <>
          <div className="sp-sec" data-setting="never-saved"><span className="t">Never saved</span></div>
          <div className="sp-card group" data-no-agent="never saved sites">
            {never.map((origin) => (
              <div key={origin} className="sp-row sp-set">
                <div className="txt"><div className="lbl">{origin}</div></div>
                <button type="button" className="sp-btn ghost sm" onClick={() => { void api()?.setNever?.(profileId, origin, false).then(setNever); }}>Remove</button>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** Whether a row answers a search: its site, username or label, case-insensitive. */
export function matchesPasswordSearch(c: BrowserCredential, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === "" || [c.origin, c.username, c.label].some((f) => f.toLowerCase().includes(q));
}
