import { pickSpaceColor } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useId, useRef, useState } from "react";
import { folderName, useApp, type NewSpaceProgress } from "../../state/store";
import { Sheet } from "../Sheet";
import { Spinner } from "../Spinner";
import { DEFAULT_SPACE_ICON, SpaceFolderField, SpaceIdentityField } from "../space-fields";

/** The profile list's last row: not a profile but the way to make one, as a Mac popup's "New…" is. */
const NEW_PROFILE = "new-profile";

const MEMORY_INFO = "Every session in this space reads it before it starts.";

/**
 * New space: what a space is made of, chosen before it exists, and a Create that opens it on a
 * session.
 *
 * The identity leads — the name, with the icon tile beside it and the swatches under it, the same
 * fields first run asks with (`space-fields.tsx`) — because the name is the one thing anybody has to
 * give. Under it, one card of the rest, each with a working default: the folder (or where the space
 * works without one), the profile it belongs to (a new one made in place), and the memory every
 * session there reads first. The line by Create says what it does — the space opens on a new
 * session, on the agent last used — and that is where the window lands, prompter focused, never the
 * space's settings (`openNewSpace`).
 *
 * Fast on purpose: the name has the keyboard when the sheet opens and Enter creates, so a name and
 * Return is the whole of it. With zero profiles (transient boot states) the profile field is forced
 * open and the dead end is explained, instead of a Create that is silently disabled.
 *
 * Nothing typed is lost to a failure. The sheet stays up while Create runs — the button busy, the
 * fields locked — and the store closes it as it lands. A failure keeps every field and says what went
 * wrong beside Create, and Create again finishes what the failed run made rather than making a second
 * space. Escape (or Cancel, the ×, a click outside) still leaves at once: the run stops where it is.
 */
export function NewSpaceSheet() {
  const profiles = useApp((s) => s.profiles);
  const spaces = useApp((s) => s.spaces);
  const activeProfileId = useApp((s) => s.activeProfileId);
  const createSpace = useApp((s) => s.createSpace);
  const createProfile = useApp((s) => s.createProfile);
  const closeSheet = useApp((s) => s.closeSheet);
  const run = useApp((s) => s.run);
  const nameRef = useRef<HTMLInputElement>(null);
  const profileSelect = useId();
  const moreId = useId();
  const [showMore, setMore] = useState(false);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState(DEFAULT_SPACE_ICON);
  // The next colour along, so a new space does not start out wearing its neighbour's.
  const [color, setColor] = useState(() => pickSpaceColor(spaces.length));
  const [folder, setFolder] = useState<string | null>(null);
  // Null while the row is folded: most spaces start without memory, and the row is a line until asked.
  const [memory, setMemory] = useState<string | null>(null);
  const [chosenProfileId, setChosenProfileId] = useState(activeProfileId ?? profiles[0]?.id ?? "");
  const [addingProfile, setAddingProfile] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // What a failed run already made, handed back to the next so it finishes rather than duplicates.
  const made = useRef<NewSpaceProgress>({});
  const running = useRef<AbortController | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  // Fall back to the first profile when the chosen one is gone or unset (profiles may arrive after mount).
  const profileId = profiles.some((p) => p.id === chosenProfileId) ? chosenProfileId : profiles[0]?.id ?? "";
  const noProfiles = profiles.length === 0;
  // After the sheet's own focus, which goes to its first control — the icon tile.
  useEffect(() => { nameRef.current?.focus(); }, []);
  // Dismissed while Create runs, the run stops where it stands.
  useEffect(() => () => running.current?.abort(), []);
  // Locking the fields takes the keyboard off whichever one had it; a failure gives it back.
  useEffect(() => { if (!busy && returnTo.current) { returnTo.current.focus(); returnTo.current = null; } }, [busy]);

  const chooseProfile = (id: string) => {
    // An uploaded or generated icon is filed under the profile it was made in, and drawn from that
    // library; carried into another profile's space it would come out as the folder glyph.
    if (id !== profileId && icon.startsWith("asset:")) setIcon(DEFAULT_SPACE_ICON);
    setChosenProfileId(id);
  };
  const addProfile = () => {
    const n = profileName.trim(); if (!n) return;
    run(async () => {
      const p = await createProfile(n);
      chooseProfile(p.id); setProfileName(""); setAddingProfile(false);
    });
  };

  // A folder names the space when nothing is typed, as on first run.
  const suggested = folder ? folderName(folder) : "";
  const spaceName = name.trim() || suggested;
  const ready = spaceName !== "" && profileId !== "";
  const submit = () => {
    if (!ready || busy) return;
    const attempt = new AbortController();
    running.current = attempt;
    // Where the keyboard was — the name on Enter, Create on a click — for a failure to give it back to.
    const had = document.activeElement;
    returnTo.current = had instanceof HTMLElement && had !== document.body ? had : nameRef.current;
    setBusy(true); setFailure(null);
    createSpace({ name: spaceName, icon, color, profileId, folder, memory: memory ?? undefined }, { made: made.current, signal: attempt.signal })
      .catch((e: unknown) => {
        // Gone from the screen, the sheet has nowhere to say it; the app's own error surface does.
        if (attempt.signal.aborted) { run(async () => { throw e; }); return; }
        const reason = e instanceof Error ? e.message : String(e);
        setFailure(made.current.spaceId ? `The space was created, but didn't open: ${reason}` : `The space wasn't created: ${reason}`);
        setBusy(false);
      });
  };

  return (
    <Sheet title="New space" onClose={closeSheet} width={480}>
      <form className="form new-space" aria-busy={busy || undefined} onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <fieldset className="new-space-fields" disabled={busy}>
          <SpaceIdentityField nameRef={nameRef} name={name} onName={setName} placeholder={suggested || "e.g. Versed"}
            icon={icon} onIcon={setIcon} color={color} onColor={setColor} profileId={profileId} />
          <SpaceFolderField className="new-space-folder" folder={folder} onFolder={setFolder} profileId={profileId} name={spaceName} />
          <button type="button" className="new-space-more" aria-expanded={showMore || noProfiles} aria-controls={moreId}
            onClick={() => setMore((v) => !v)}>
            <Icon name="chevronRight" size={12} />More options
          </button>
          {(showMore || noProfiles) && (
            <div className="settings-group" id={moreId}>
              <div className="settings-row new-space-row">
                <label className="settings-row-name" htmlFor={profileSelect}>Profile</label>
                {noProfiles
                  ? <span className="new-space-note">No profiles yet — name one below and Create unlocks.</span>
                  : (
                    <select id={profileSelect} aria-label="Profile" value={profileId}
                      onChange={(e) => { if (e.target.value === NEW_PROFILE) setAddingProfile(true); else chooseProfile(e.target.value); }}>
                      {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      <hr />
                      <option value={NEW_PROFILE}>New profile…</option>
                    </select>
                  )}
                {(addingProfile || noProfiles) && (
                  <div className="profile-add-row">
                    {/* Enter adds the profile rather than submitting the sheet, which would make the
                        space in the profile the name was about to replace. */}
                    <input aria-label="New profile name" placeholder="Profile name" value={profileName} autoFocus={!noProfiles}
                      onChange={(e) => setProfileName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addProfile(); } }} />
                    <button type="button" className="btn" onClick={addProfile} disabled={!profileName.trim()}>Add</button>
                  </div>
                )}
              </div>
              <div className="settings-row new-space-row">
                <span className="settings-row-name new-space-memory-name">
                  Memory
                  <span className="new-space-info" role="img" aria-label={MEMORY_INFO} title={MEMORY_INFO}><Icon name="info" size={12} /></span>
                </span>
                {memory === null
                  ? <button type="button" className="btn new-space-memory-add" onClick={() => setMemory("")}>Write memory…</button>
                  : (
                    <textarea className="new-space-memory" aria-label="Memory" rows={3} autoFocus value={memory}
                      placeholder="A convention, a warning, a preference — “Use pnpm. Never push to main.”"
                      onChange={(e) => setMemory(e.target.value)}
                      // ⌘↩ creates, as it sends in the prompter; Return alone is a new line in a paragraph.
                      onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }} />
                  )}
              </div>
            </div>
          )}
        </fieldset>
        <div className="new-space-foot">
          {failure && <p className="new-space-summary" role="alert" data-tone="danger">{failure}</p>}
          <button type="button" className="btn new-space-cancel" onClick={closeSheet}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!ready || busy} aria-busy={busy || undefined}>
            {busy ? <><Spinner size={16} /> Creating…</> : "Create"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
