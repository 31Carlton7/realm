import { useEffect, useRef, useState } from "react";
import { Icon } from "@realm/ui";
import { AGENT_META, type Account, type AccountKind } from "@realm/contracts";
import { useApp } from "../../state/store";
import { AccountSignInSteps, signInLive } from "../../components/AccountSignIn";
import { Menu } from "../../components/Menu";

/**
 * An engine's accounts, on its card: each login its CLI can run on — its own folder, and every one
 * added here — as a row with who it is over whether it is signed in. A row carries one button, and only
 * when there is something to do (Sign in); Rename and Remove are the occasional actions and sit behind
 * ⋯, the split the Scripts and Skills rows make. Add account is the card's last row: it makes a new
 * folder and runs the CLI's own login in it, followed in place.
 */
export function EngineAccounts({ kind }: { kind: AccountKind }) {
  const accounts = useApp((s) => s.accounts).filter((a) => a.kind === kind);
  const refreshAccounts = useApp((s) => s.refreshAccounts);
  const addAccount = useApp((s) => s.addAccount);
  const run = useApp((s) => s.run);
  const [adding, setAdding] = useState(false);
  /** The account Add made, until its first sign-in ends: one cancelled there was never wanted. */
  const [added, setAdded] = useState<string | null>(null);
  // Asked once as the card mounts; every change after rides `accounts.changed`.
  useEffect(() => { run(() => refreshAccounts(true)); }, [run, refreshAccounts]);
  return (
    <div className="engine-accounts" role="group" aria-label={`${AGENT_META[kind].label} accounts`}>
      <ul className="engine-accounts-list">
        {accounts.map((a) => <AccountRow key={a.id} account={a} added={a.id === added} onSettled={() => setAdded(null)} />)}
      </ul>
      <button type="button" className="sp-set engine-accounts-add" disabled={adding}
        onClick={() => run(async () => { setAdding(true); try { setAdded(await addAccount(kind)); } finally { setAdding(false); } })}>
        <span className="sp-tile32"><Icon name="add" size={16} /></span>
        <span className="txt"><span className="lbl">Add account</span></span>
      </button>
    </div>
  );
}

function AccountRow({ account: a, added, onSettled }: { account: Account; added: boolean; onSettled: () => void }) {
  const signIn = useApp((s) => s.accountSignIns[a.id]);
  const signInAccount = useApp((s) => s.signInAccount);
  const sendCode = useApp((s) => s.sendAccountSignInCode);
  const cancelSignIn = useApp((s) => s.cancelAccountSignIn);
  const renameAccount = useApp((s) => s.renameAccount);
  const removeAccount = useApp((s) => s.removeAccount);
  const run = useApp((s) => s.run);
  const [naming, setNaming] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const live = signInLive(signIn) ? signIn : null;
  useEffect(() => { if (added && signIn && !live) onSettled(); }, [added, signIn, live, onSettled]);
  const own = a.configDir === null;
  const failed = signIn?.state === "failed";
  const state = failed ? "Sign-in didn't finish" : a.signedIn === true ? "Signed in" : a.signedIn === false ? "Signed out" : null;
  const warn = failed || a.signedIn === false;
  const saveName = () => {
    const label = naming?.trim() ?? "";
    setNaming(null);
    if (label && label !== a.label) run(() => renameAccount(a.id, label));
  };
  return (
    <li className="engine-account" data-own={own || undefined}>
      <div className="sp-set engine-account-row">
        <span className="sp-tile32"><Icon name="user" size={16} /></span>
        <div className="txt">
          {naming !== null ? (
            <input className="engine-account-rename" aria-label={`Name for ${a.label}`} value={naming} autoFocus maxLength={60}
              onChange={(e) => setNaming(e.target.value)} onBlur={saveName}
              onKeyDown={(e) => { if (e.key === "Enter") saveName(); else if (e.key === "Escape") { e.stopPropagation(); setNaming(null); } }} />
          ) : (
            <div className="lbl"><b className="engine-account-name" title={own ? "The CLI's own folder" : a.configDir ?? undefined}>{a.label}</b></div>
          )}
          {(a.email || state) && (
            <div className="cap engine-account-cap">
              {a.email && <span className="engine-account-email" title={a.email}>{a.email}</span>}
              {state && (
                <span className="engine-account-state" data-tone={warn ? "warning" : undefined} title={failed ? signIn?.detail ?? undefined : undefined}>
                  {warn && <Icon name="alert" size={12} />}{state}
                </span>
              )}
            </div>
          )}
        </div>
        {(a.signedIn === false || failed) && !live && (
          <button type="button" className="sf-btn secondary sm" onClick={() => run(() => signInAccount(a.id))}>Sign in</button>
        )}
        <button ref={menuBtn} type="button" className="icon-btn engine-account-more" aria-haspopup="menu" aria-expanded={menuOpen}
          aria-label={`More for ${a.label}`} onClick={() => setMenuOpen((v) => !v)}>
          <Icon name="more" size={14} />
        </button>
        {menuOpen && (
          <Menu anchorRef={menuBtn} align="right" label={`Actions for ${a.label}`} onClose={() => setMenuOpen(false)}
            items={[
              { label: "Rename", icon: <Icon name="edit" size={14} />, onSelect: () => { setConfirming(false); setNaming(a.label); } },
              ...(own ? [] : [{ label: "Remove…", icon: <Icon name="trash" size={14} />, danger: true, onSelect: () => setConfirming(true) }]),
            ]} />
        )}
      </div>
      {confirming && (
        <div className="engine-account-confirm" role="group" aria-label={`Remove ${a.label}`}>
          <p>Remove {a.label}? Realm signs it out and deletes its folder. Sessions on it move to the default account.</p>
          <span className="engine-account-confirm-actions">
            <button type="button" className="sf-btn secondary sm" onClick={() => setConfirming(false)}>Cancel</button>
            <button type="button" className="sf-btn danger sm" onClick={() => { setConfirming(false); run(() => removeAccount(a.id)); }}>Remove {a.label}</button>
          </span>
        </div>
      )}
      {/* Cancelling the sign-in Add started takes back the account it made. */}
      {live && <AccountSignInSteps signIn={live} name={a.label} onCode={(code) => run(() => sendCode(a.id, code))}
        onCancel={() => run(async () => { await cancelSignIn(a.id); if (added) await removeAccount(a.id); })} />}
    </li>
  );
}
