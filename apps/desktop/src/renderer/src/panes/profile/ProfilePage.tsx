import { MCP_SECRET_STORAGE_NOTE, SPACE_COLORS, type McpServer, type Profile, type Skill, type Space } from "@realm/contracts";
import { Icon, type IconName } from "@realm/ui";
import { useEffect, useRef, useState } from "react";
import { useApp, type ProfilePageTab, type ProfileSkillsView, type ProfileUsage } from "../../state/store";
import { Menu } from "../../components/Menu";
import { MoveScopeConfirm } from "../../components/scoped/ScopeGroups";
import { McpServerForm } from "../../components/sidebar/McpSection";
import { IconPicker } from "../../components/IconPicker";
import { SpaceIcon, SpacePicture, useSpacePicture } from "../../components/SpaceIcon";
import type { PaneProps } from "../registry";
import { PageRail } from "../../components/page-nav";
import { PageScroll, useDissolve } from "../../components/ScrollFades";
import { MemoriesList } from "../../components/settings/MemoriesList";
import { MemoryDoc } from "../../components/settings/MemoryDoc";
import { MemoryRepoRow } from "../../components/settings/MemoryRepoRow";
import { MemoryLibraryRow } from "../../components/settings/MemoryPanel";
import { MemoryLearningRow } from "../../components/settings/MemoryLearningRow";
import { FileManagerMark } from "../../components/FileManagerMark";

const HEX = /^#[0-9a-f]{6}$/i;

const PROFILE_TABS: { id: ProfilePageTab; label: string; icon: IconName }[] = [
  { id: "general", label: "General", icon: "settings" },
  { id: "skills", label: "Skills", icon: "sparkles" },
  { id: "connections", label: "Connections", icon: "plug" },
  { id: "memory", label: "Memory", icon: "context" },
];

/** The one sentence every pre-scoping row carries here: these rows are governed per space, so the
 *  page points at where they are actually used instead of pretending to own them. */
const DEFAULT_SKILLS_VIEW: ProfileSkillsView = { scope: "all", sort: "asc" };
const SKILL_SCOPES: [ProfileSkillsView["scope"], string][] = [["all", "All locations"], ["profile", "This profile"], ["everywhere", "Everywhere"]];
const SKILL_SORTS: [ProfileSkillsView["sort"], string][] = [["asc", "A to Z"], ["desc", "Z to A"]];

const EVERYWHERE_NOTE = "Available in every space until someone moves it — manage it from a space page.";

/**
 * The profile PAGE (Plan 14 W2) — the defining-scope home W4-p12's "Edit in profile" affordances
 * pointed at, on W3's `.page` pattern. A `profile-page` destination item (sentinel refId,
 * `PAGE_REF_IDS`); the profile is derived LIVE from `item.spaceId`'s space — never stored — so a
 * space moved between profiles moves its page's subject with it, and the page can never keep editing
 * a profile its space has left (the named W2 mutant is the inverse: showing another profile's items).
 *
 * Each tab lists the profile's OWN items — defining scope = THIS profile — with the full editors and
 * no banner, because this page IS the defining scope the banners named. Pre-scoping ("Everywhere")
 * rows are listed read-only with a note pointing at their space of use; another profile's rows are
 * not listed at all. Demote ("Keep in one space…") pins an item to the VANTAGE space, per the W2-p12
 * semantics the shared confirm states.
 */
export function ProfilePage({ item }: PaneProps) {
  const spaceId = item.spaceId;
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  const profile = useApp((s) => s.profiles.find((p) => p.id === space?.profileId));
  const spaces = useApp((s) => s.spaces);
  const selectSpace = useApp((s) => s.selectSpace);
  const tab = useApp((s) => (profile ? s.profilePageTab[profile.id] : undefined) ?? "general");
  const setProfilePageTab = useApp((s) => s.setProfilePageTab);
  const navigateInPane = useApp((s) => s.navigateInPane); // tabs are stops on the pane's trail
  const railStrip = useRef<HTMLDivElement>(null);
  useDissolve(railStrip, "x");

  const run = useApp((s) => s.run);

  if (!space) return <div className="pane-placeholder muted">This page's space no longer exists.</div>;
  if (!profile) return <div className="pane-placeholder muted">This space's profile no longer exists.</div>;
  const profileSpaces = spaces.filter((sp) => sp.profileId === profile.id);

  return (
    <div className="page profile-page-pane">
      <div className="page-body">
        {/* Two lists, one rail. The page's sections and the profile's spaces are both "where this
            page can take you", and as a chip strip above the head the spaces were a third band that
            read as decoration over the title rather than as navigation beside it. Separate columns
            rather than one, so the gap between them can say "different kind of thing" while the rows
            inside each keep the rail's own rhythm. */}
        <PageRail label="Profile" back>
        <div className="page-rail" ref={railStrip}>
          <fieldset className="page-rail-list">
            <legend className="visually-hidden">Profile page section</legend>
            {PROFILE_TABS.map((t) => (
              <label key={t.id} className="settings-tab page-rail-tab" data-selected={tab === t.id || undefined}>
                <input type="radio" name={`profile-page-tab-${item.id}`} value={t.id} checked={tab === t.id} onChange={() => { setProfilePageTab(profile.id, t.id); navigateInPane(item.id, t.id); }} />
                <Icon name={t.icon} size={16} className="page-rail-glyph" />
                {t.label}
              </label>
            ))}
          </fieldset>
          {/* Buttons, not radios: a space is somewhere to GO, and the tabs above are a choice of what
              this page shows. Wearing the tabs' look would promise the rail keeps one of them lit. */}
          {profileSpaces.length > 0 && (
            <nav className="page-rail-list" aria-label={`Spaces of ${profile.name}`}>
              <span className="page-rail-head">Spaces</span>
              {profileSpaces.map((sp) => (
                <button key={sp.id} type="button" className="settings-tab page-rail-tab page-rail-space"
                  title={`Switch to ${sp.name}`} onClick={() => run(() => selectSpace(sp.id))}>
                  <SpaceIcon icon={sp.icon} size={14} />
                  <span className="page-rail-space-name">{sp.name}</span>
                </button>
              ))}
            </nav>
          )}
        </div>
        </PageRail>
        <PageScroll>
          {tab !== "general" && tab !== "skills" && (
            <header className="page-head">
              <div className="page-title"><h1>{profile.name}</h1></div>
            </header>
          )}
          {tab === "general" && <ProfileGeneralTab profile={profile} />}
          {tab === "skills" && <ProfileSkillsTab spaceId={spaceId} profileId={profile.id} profileName={profile.name} spaceName={space.name} />}
          {tab === "connections" && <ProfileConnectionsTab spaceId={spaceId} profileId={profile.id} profileName={profile.name} spaceName={space.name} />}
          {tab === "memory" && <ProfileMemoryTab profileId={profile.id} profileName={profile.name} />}
        </PageScroll>
      </div>
    </div>
  );
}

/**
 * The General tab (Plan 27 Phase 2): the profile's name, icon and colour, and deleting it. A profile is
 * an identity now — its own spaces, browser cookies, saved sign-ins and passkeys — so this is where it
 * is edited, as a space is on its own page.
 */
function ProfileGeneralTab({ profile }: { profile: Profile }) {
  const renameProfile = useApp((s) => s.renameProfile);
  const updateProfile = useApp((s) => s.updateProfile);
  const recolourProfile = useApp((s) => s.recolourProfile);
  const spaces = useApp((s) => s.spaces);
  const sessions = useApp((s) => s.sessions);
  const selectSpace = useApp((s) => s.selectSpace);
  const openSheet = useApp((s) => s.openSheet);
  const run = useApp((s) => s.run);
  const [name, setName] = useState(profile.name);
  const [hex, setHex] = useState(profile.color);
  useEffect(() => { setName(profile.name); }, [profile.name]);
  useEffect(() => { setHex(profile.color); }, [profile.color]);
  const commitName = () => {
    const n = name.trim();
    if (n && n !== profile.name) run(() => renameProfile(profile.id, n));
    else setName(profile.name);
  };
  const commitHex = (v: string) => {
    const h = v.trim().toLowerCase();
    setHex(h);
    if (HEX.test(h) && h !== profile.color) run(() => recolourProfile(profile.id, h));
  };
  const mine = spaces.filter((sp) => sp.profileId === profile.id);
  const sessionsIn = (spaceId: string) => Object.values(sessions).filter((x) => x.spaceId === spaceId).length;
  return (
    <>
      <header className="page-head sf-head sf-hero">
        {/* off-ladder: the mockup's hero glyph is 24 in its 48 tile, a rung above the ladder's 20 */}
        <span className="sf-tile" style={{ background: profile.color }}><SpaceIcon icon={profile.icon} size={24} solid /></span>
        <div className="txt"><h1>{profile.name}</h1><div className="sf-lede">Profile · {mine.length === 1 ? "1 space" : `${mine.length} spaces`}</div></div>
      </header>
      <div className="sf-page">

      <div className="sf-sec"><span className="t">General</span></div>
      <div className="sf-card group">
        <label className="sf-row sf-set">
          <div className="txt"><div className="lbl">Name</div></div>
          <span className="sf-field sm name-field">
            <input aria-label="Profile name" value={name} onChange={(e) => setName(e.target.value)} onBlur={commitName}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
          </span>
        </label>
        <div className="sf-row sf-set">
          <div className="txt"><div className="lbl">Icon and colour</div></div>
          <div className="sf-swatches" role="radiogroup" aria-label="Colour">
            {SPACE_COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={profile.color === c} aria-label={`Colour ${c}`} className={`sf-sw${profile.color === c ? " on" : ""}`}
                style={{ background: c }} onClick={() => commitHex(c)} />
            ))}
          </div>
          <span className="sf-field sm" style={{ width: 96 }}>
            <input aria-label="Custom colour" value={hex} onChange={(e) => commitHex(e.target.value)} placeholder="#rrggbb" spellCheck={false} />
          </span>
          <IconPicker icon={profile.icon} profileId={profile.id} buttonClass="sf-btn secondary icon" iconOnly onPick={(icon) => run(() => updateProfile({ id: profile.id, icon }))} />
        </div>
      </div>

      <div className="sf-sec"><span className="t">Spaces</span><span className="n">{mine.length}</span>
        <span className="end"><button type="button" className="sf-btn ghost sm" onClick={() => openSheet({ kind: "new-space" })}><Icon className="sf-glyph" name="add" size={16} />New space</button></span>
      </div>
      <div className="sf-card group">
        {mine.map((sp) => {
          const n = sessionsIn(sp.id);
          return (
            <button key={sp.id} type="button" className="sf-row sf-set" title={`Switch to ${sp.name}`} onClick={() => run(() => selectSpace(sp.id))}>
              <SpaceRowTile space={sp} />
              <div className="txt"><div className="lbl">{sp.name}</div></div>
              <span className="sf-num">{n === 1 ? "1 session" : `${n} sessions`}</span>
              <Icon className="go" name="chevronRight" size={16} />
            </button>
          );
        })}
      </div>

      <DeleteProfile profile={profile} />
      </div>
    </>
  );
}

/** "3 spaces and 12 sessions" — what the delete takes, counted, in words. */
function SpaceRowTile({ space }: { space: Space }) {
  const picture = useSpacePicture(space.icon);
  return picture
    ? <span className="sf-tile"><SpacePicture src={picture} /></span>
    : <span className="sf-tile" style={{ background: space.color }}><SpaceIcon icon={space.icon} size={16} solid /></span>;
}

export function usageWords(u: ProfileUsage): string {
  const spaces = u.spaces === 1 ? "1 space" : `${u.spaces} spaces`;
  const sessions = u.sessions === 1 ? "1 session" : `${u.sessions} sessions`;
  return `${spaces} and ${sessions}`;
}

/**
 * Deleting a profile, guarded the way the thing it destroys deserves. It takes the profile's spaces and
 * every session in them — running agents are stopped — and its browser cookies, saved sign-ins and
 * passkeys. So the confirm says how much, in counts read from the server at the moment it opens, and
 * asks for the profile's name to be typed: a stray click on the second button of a two-step confirm is
 * exactly the accident this cannot afford. The last profile is never offered — every space needs one —
 * and the button says why rather than vanishing.
 */
function DeleteProfile({ profile }: { profile: Profile }) {
  const last = useApp((s) => s.profiles.length <= 1);
  const profileUsage = useApp((s) => s.profileUsage);
  const deleteProfile = useApp((s) => s.deleteProfile);
  const run = useApp((s) => s.run);
  const [usage, setUsage] = useState<ProfileUsage | null>(null);
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState("");
  const open = () => { setTyped(""); setUsage(null); setAsking(true); void profileUsage(profile.id).then(setUsage, () => setUsage(null)); };
  const row = (children: React.ReactNode) => <><div className="sf-sec"><span className="t">Delete</span></div><div className="sf-card group">{children}</div></>;
  if (last) {
    return row(
      <div className="sf-row sf-set">
        <div className="txt"><div className="lbl">Delete this profile<span className="sf-info" title="This is the only profile, so it can't be deleted. Make another profile first."><Icon name="info" size={14} /></span></div></div>
        <button type="button" className="sf-btn secondary muted" disabled>Delete profile…</button>
      </div>,
    );
  }
  if (!asking) {
    return row(
      <div className="sf-row sf-set">
        <div className="txt"><div className="lbl">Delete this profile</div></div>
        <button type="button" className="sf-btn secondary danger-text" onClick={open}>Delete profile…</button>
      </div>,
    );
  }
  const matches = typed.trim() === profile.name;
  return row(
    <div className="sf-row sf-confirm profile-delete" role="group" aria-label={`Delete ${profile.name}`}>
      <p className="settings-hint">
        {usage === null
          ? `Deleting ${profile.name} deletes its spaces and every session in them.`
          : `Deleting ${profile.name} deletes its ${usageWords(usage)}.`}{" "}
        Running agents in them are stopped, and its browser sign-ins, saved sign-ins and passkeys are
        deleted. Folders on disk are kept.
      </p>
      <label className="settings-input-label">Type {profile.name} to confirm
        <input aria-label={`Type ${profile.name} to confirm`} value={typed} autoComplete="off" spellCheck={false}
          onChange={(e) => setTyped(e.target.value)} />
      </label>
      <div className="form-actions">
        <button type="button" className="sf-btn secondary" onClick={() => setAsking(false)}>Cancel</button>
        <button type="button" className="sf-btn danger" disabled={!matches} onClick={() => run(() => deleteProfile(profile.id))}>Delete {profile.name}</button>
      </div>
    </div>,
  );
}

/** Is this row the page's OWN? Strictly the page's profile — a row scoped to any OTHER profile is
 *  not shown here at all: rendering (or worse, editing) it would be the named W2 mutant. */
const ownedBy = (scope: Skill["scope"] | McpServer["scope"], profileId: string) =>
  scope.kind === "profile" && scope.profileId === profileId;
const isEverywhere = (scope: Skill["scope"] | McpServer["scope"]) =>
  scope.kind === "space" && scope.spaceId === null;

/**
 * The Skills tab: the profile's own skills, plus pre-scoping rows read-only. Skills have no editor at
 * any scope (a skill IS its directory — SkillsPanel's rule), so "full editor" here means the full
 * defining-scope affordance set: the row, and the demote move. Enablement stays per space — each
 * space's own Skills tab holds that switch — so no toggle pretends otherwise here.
 *
 * The search, filter and sort are mockup 03's. The filter is where a skill is defined (the only
 * thing a skill's data says about it), the sort is by name, and both are kept per profile.
 */
function ProfileSkillsTab({ spaceId, profileId, profileName, spaceName }: { spaceId: string; profileId: string; profileName: string; spaceName: string }) {
  const skills = useApp((s) => s.spaceSkills[spaceId]);
  const view = useApp((s) => s.profileSkillsView[profileId]) ?? DEFAULT_SKILLS_VIEW;
  const setView = useApp((s) => s.setProfileSkillsView);
  const refreshSkills = useApp((s) => s.refreshSkills);
  const openSkillPage = useApp((s) => s.openSkillPage);
  const run = useApp((s) => s.run);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<"filter" | "sort" | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const sortButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { run(() => refreshSkills(spaceId)); }, [spaceId, refreshSkills, run]);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (!event.metaKey || event.key.toLowerCase() !== "f" || !searchField.current?.getClientRects().length) return;
      event.preventDefault();
      searchField.current.focus();
      searchField.current.select();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const header = (
    <header className="page-head sf-head">
      <div className="txt">
        <h1>{profileName}</h1>
        <div className="sf-lede skills-lede">Skills here are seen by every space of {profileName}.<span className="sf-info" title="Each space keeps its own on/off switch, on its Skills tab."><Icon name="info" size={14} /></span></div>
      </div>
    </header>
  );
  if (!skills) return <>{header}<div className="form settings-panel"><p className="env-empty">Loading…</p></div></>;

  const needle = query.trim().toLowerCase();
  const arrange = (list: Skill[]) => list
    .filter((sk) => sk.name.toLowerCase().includes(needle))
    .sort((a, b) => view.sort === "asc" ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name));
  const ownAll = skills.filter((sk) => ownedBy(sk.scope, profileId));
  const everywhereAll = skills.filter((sk) => isEverywhere(sk.scope));
  const own = arrange(ownAll);
  const everywhere = arrange(everywhereAll);
  const choose = (next: Partial<ProfileSkillsView>) => setView(profileId, { ...view, ...next });

  return (
    <>
      {header}
      <div className="sf-page sf-skillspage">
        <div className="sf-search">
          <label className="sf-search-field"><Icon name="search" size={16} />
            <input ref={searchField} type="search" aria-label="Search skills" placeholder="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} />
            <kbd className="sf-kbd" aria-hidden="true">⌘F</kbd>
          </label>
          <button ref={filterButton} type="button" className={`sf-search-action${view.scope !== "all" ? " on" : ""}`} aria-label="Filter" title="Filter"
            aria-haspopup="menu" aria-expanded={menu === "filter"} onClick={() => setMenu(menu === "filter" ? null : "filter")}>
            <Icon name="filter" size={16} />
          </button>
          <button ref={sortButton} type="button" className="sf-search-action" aria-label="Sort" title="Sort"
            aria-haspopup="menu" aria-expanded={menu === "sort"} onClick={() => setMenu(menu === "sort" ? null : "sort")}>
            <Icon name="librarySort" size={16} />
          </button>
        </div>
        {menu === "filter" && <Menu inApp className="sf-search-menu" align="right" anchorRef={filterButton} label="Show skills from" onClose={() => setMenu(null)}
          items={[{ kind: "header", label: "Show skills from" }, ...SKILL_SCOPES.map(([scope, label]) => ({ label, checked: view.scope === scope, checkIcon: "check02" as const, onSelect: () => choose({ scope }) }))]} />}
        {menu === "sort" && <Menu inApp className="sf-search-menu" align="right" anchorRef={sortButton} label="Sort by name" onClose={() => setMenu(null)}
          items={[{ kind: "header", label: "Sort by name" }, ...SKILL_SORTS.map(([sort, label]) => ({ label, checked: view.sort === sort, checkIcon: "check02" as const, onSelect: () => choose({ sort }) }))]} />}

        {view.scope !== "everywhere" && (
          <div>
            <div className="sf-sec"><span className="t">{profileName}’s skills</span></div>
            {ownAll.length === 0 ? (
              <div className="sf-card sf-empty">
                <span className="sf-skill-tile"><Icon name="magicWand" size={18} /></span>
                <div><div className="t">No skills here yet</div><div className="c">Move one here with “Move to profile…” on a space’s Skills tab.</div></div>
              </div>
            ) : own.length === 0 ? (
              <div className="sf-card sf-empty">
                <span className="sf-skill-tile"><Icon name="search" size={18} /></span>
                <div><div className="t">Nothing matches</div><div className="c">No skill of {profileName}’s has that in its name.</div></div>
              </div>
            ) : (
              <ul className="sf-card group sf-skills">
                {own.map((sk) => <ProfileSkillRow key={sk.id} spaceId={spaceId} skill={sk} profileName={profileName} spaceName={spaceName} onOpen={() => run(() => openSkillPage(sk.id))} />)}
              </ul>
            )}
          </div>
        )}
        {view.scope !== "profile" && everywhereAll.length > 0 && (
          <div>
            <div className="sf-sec"><span className="t">Everywhere</span><span className="n">{everywhereAll.length}</span><span className="sf-info" title={EVERYWHERE_NOTE}><Icon name="info" size={14} /></span></div>
            {everywhere.length === 0
              ? <div className="sf-card sf-empty">
                  <span className="sf-skill-tile"><Icon name="search" size={18} /></span>
                  <div><div className="t">Nothing matches</div><div className="c">No skill available everywhere has that in its name.</div></div>
                </div>
              : <ul className="sf-card group sf-skills">
                  {everywhere.map((sk) => <ProfileSkillRow key={sk.id} skill={sk} onOpen={() => run(() => openSkillPage(sk.id))} />)}
                </ul>}
          </div>
        )}
      </div>
    </>
  );
}

/** One skill row, the mockup's: tile, name and description, and an arrow. The whole row opens the
 *  Library's one skill viewer; the name is the keyboard's door to it. The profile's own skills also
 *  carry their demote move behind the shared confirm (a pre-scoping row has none: it is governed per
 *  space). */
function ProfileSkillRow({ spaceId, skill: sk, profileName, spaceName, onOpen }: { spaceId?: string; skill: Skill; profileName?: string; spaceName?: string; onOpen: () => void }) {
  const demoteSkill = useApp((s) => s.demoteSkill);
  const run = useApp((s) => s.run);
  const [confirming, setConfirming] = useState(false);
  const canDemote = spaceId !== undefined && profileName !== undefined && spaceName !== undefined;
  return (
    <li className="sf-row sf-skill" data-invalid={!sk.valid || undefined} title={sk.valid ? sk.description : sk.reason ?? undefined}>
      <span className="sf-skill-tile"><Icon name={sk.valid ? "magicWand" : "alert"} size={16} /></span>
      <div className="txt">
        <button type="button" className="name skill-open" onClick={onOpen}>{sk.name}</button>
        <div className="what">{sk.valid ? sk.description : sk.reason}</div>
      </div>
      {canDemote && sk.valid && !confirming && (
        <button type="button" className="btn-quiet scope-move" onClick={() => setConfirming(true)}>Keep in one space…</button>
      )}
      {canDemote && confirming && (
        <div className="scope-confirm-slot">
          <MoveScopeConfirm direction="demote" name={sk.name} profileName={profileName} spaceName={spaceName}
            onCancel={() => setConfirming(false)}
            onConfirm={() => { setConfirming(false); run(() => demoteSkill(spaceId, sk.id)); }} />
        </div>
      )}
      <span className="go"><Icon name="chevronRight" size={16} /></span>
    </li>
  );
}

/**
 * The Connections tab: the profile's own MCP servers with the FULL editor — the same McpServerForm,
 * worn without a banner, because this page is the defining scope the banner used to name — plus
 * pre-scoping rows read-only. Fetches through the same store slot McpSection uses (clear first, so a
 * stale space's rows never flash; the cleanup un-records the mounted panel).
 */
function ProfileConnectionsTab({ spaceId, profileId, profileName, spaceName }: { spaceId: string; profileId: string; profileName: string; spaceName: string }) {
  const servers = useApp((s) => s.mcpServers);
  const refreshMcpServers = useApp((s) => s.refreshMcpServers);
  const clearMcpServers = useApp((s) => s.clearMcpServers);
  const run = useApp((s) => s.run);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- run/refreshMcpServers/clearMcpServers are stable store actions
  useEffect(() => {
    clearMcpServers(spaceId); run(() => refreshMcpServers(spaceId));
    return () => clearMcpServers(null);
  }, [spaceId]);

  const own = servers.filter((sv) => ownedBy(sv.scope, profileId));
  const everywhere = servers.filter((sv) => isEverywhere(sv.scope));

  return (
    <div className="form settings-panel">
      <div className="field">
        <span>{profileName}'s MCP servers</span>
        {own.length === 0
          ? <p className="env-empty">No servers are defined at this profile yet — move one here with "Move to profile…" on a space's Connections tab.</p>
          : <ul className="env-list">{own.map((sv) => <ProfileServerRow key={sv.id} spaceId={spaceId} server={sv} profileName={profileName} spaceName={spaceName} />)}</ul>}
      </div>
      {everywhere.length > 0 && (
        <div className="field">
          <span>Everywhere</span>
          <p className="settings-hint">{EVERYWHERE_NOTE}</p>
          <ul className="env-list">
            {everywhere.map((sv) => (
              <li key={sv.id} className="env-row mcp-row">
                <div className="env-main">
                  <span className="env-name">{sv.name}</span>
                  <span className="env-kind">{sv.transport}</span>
                </div>
                <div className="env-meta">
                  <code className="env-path">{(sv.transport === "stdio" ? [sv.command, ...sv.args].filter(Boolean).join(" ") : sv.url) || "(no endpoint set)"}</code>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="settings-note">{MCP_SECRET_STORAGE_NOTE}</p>
    </div>
  );
}

/** One of the profile's own servers: full edit (no banner — this IS the defining scope), removal with
 *  its reach named, and the demote move. Enablement is per space and lives on space pages. */
function ProfileServerRow({ spaceId, server, profileName, spaceName }: { spaceId: string; server: McpServer; profileName: string; spaceName: string }) {
  const demoteMcpServer = useApp((s) => s.demoteMcpServer);
  const removeMcpServer = useApp((s) => s.removeMcpServer);
  const run = useApp((s) => s.run);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmMove, setConfirmMove] = useState(false);
  const endpoint = server.transport === "stdio" ? [server.command, ...server.args].filter(Boolean).join(" ") : server.url;
  return (
    <li className="env-row mcp-row">
      <div className="env-main">
        <span className="env-name">{server.name}</span>
        <span className="env-kind">{server.transport}</span>
      </div>
      <div className="env-meta">
        <code className="env-path">{endpoint || "(no endpoint set)"}</code>
      </div>
      <div className="env-actions">
        <button type="button" className="btn-quiet" onClick={() => setEditing((v) => !v)}>{editing ? "Close" : "Edit"}</button>
        {!confirmMove && (
          <button type="button" className="btn-quiet" onClick={() => setConfirmMove(true)}>Keep in one space…</button>
        )}
        {confirmDelete
          ? <>
              <span className="muted">Removes it for every space of {profileName}.</span>
              <button type="button" className="btn-quiet" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button type="button" className="btn-quiet danger" onClick={() => run(() => removeMcpServer(server.id))}>Remove</button>
            </>
          : <button type="button" className="btn-quiet" onClick={() => setConfirmDelete(true)}>Remove…</button>}
      </div>
      {confirmMove && (
        <MoveScopeConfirm direction="demote" name={server.name} profileName={profileName} spaceName={spaceName}
          onCancel={() => setConfirmMove(false)}
          onConfirm={() => { setConfirmMove(false); run(() => demoteMcpServer(spaceId, server.id)); }} />
      )}
      {editing && <McpServerForm spaceId={spaceId} server={server} onDone={() => setEditing(false)} />}
    </li>
  );
}

/**
 * The Memory tab: the profile document at its defining scope, edited in full — the one place it is
 * edited at all, now that the Library's row shows what it says rather than a second editor. The
 * reach is still SAID (a save lands in every space of the profile), as page copy rather than a
 * warning about being somewhere else. Cap posture is MemoryDoc's: over MEMORY_DOC_MAX nothing is
 * sent, and the overage is named.
 */
function ProfileMemoryTab({ profileId, profileName }: { profileId: string; profileName: string }) {
  const stored = useApp((s) => s.profileMemory[profileId]);
  const refreshProfileMemory = useApp((s) => s.refreshProfileMemory);
  const saveProfileMemoryDoc = useApp((s) => s.saveProfileMemoryDoc);
  const run = useApp((s) => s.run);
  // The standing notes open when there is something in them; an empty document is a row to open.
  const [notesOpen, setNotesOpen] = useState<boolean | null>(null);
  useEffect(() => { run(() => refreshProfileMemory(profileId)); }, [profileId, refreshProfileMemory, run]);

  if (!stored) return <div className="form settings-panel"><p className="env-empty">Loading…</p></div>;
  const reveal = window.realm?.files?.reveal;
  const empty = stored.doc.trim() === "";
  const open = notesOpen ?? !empty;
  // The same page a space's memory is (MemoryDoc), keyed by the profile so a draft never follows
  // the page from one profile to the next. The reach is page copy, not a banner: this page IS the
  // defining scope.
  return (
    <div className="form settings-panel memory-page sp-memory">
      <div className="sp-lede">Goes into every new session in {profileName}.
        <span className="sp-info" title="Added before each space's own memory."><Icon name="info" size={14} /></span>
      </div>

      <div className="sp-card group" style={{ marginTop: 24 }}>
        <button type="button" className="sp-row sp-set" aria-expanded={open} onClick={() => setNotesOpen(!open)}>
          <span className="sp-tile32"><Icon name="note02" size={16} /></span>
          <div className="txt"><div className="lbl">Standing notes</div><div className="cap">Conventions, links and instructions for every space</div></div>
          <span className="val">{empty ? "Empty" : `${stored.doc.length.toLocaleString("en-US")} characters`}</span>
          <Icon name="chevronRight" size={16} className="go" />
        </button>
      </div>
      {open && (
        <>
          <div className="settings-row scope-doc-row" style={{ marginTop: 8 }}>
            <MemoryDoc key={profileId} label={`${profileName} memory document`} doc={stored.doc}
              onSave={(text) => saveProfileMemoryDoc(profileId, text)}
              placeholder={`Durable context for every ${profileName} space — conventions, links, standing instructions…`} />
          </div>
          <div className="settings-group">
            <div className="settings-row memory-path-row">
              <div className="settings-row-main">
                <span className="settings-row-name">Stored at</span>
                <code className="env-path settings-row-desc">{stored.path}</code>
              </div>
              {reveal && <button type="button" className="btn-quiet" onClick={() => { void reveal(stored.path); }}><FileManagerMark size={14} fallback={null} />Show in Finder</button>}
            </div>
          </div>
        </>
      )}

      <MemoriesList profileId={profileId} />

      {/* What agents write, under what the user writes: the standing notes above are instructions,
          the repo is memory an agent saves and every engine reads back. */}
      <div className="sp-sec">
        <span className="t">Memory repo</span>
        <span className="sp-info" title="Every memory is a file in a git repo on this Mac."><Icon name="info" size={14} /></span>
      </div>
      <MemoryRepoRow owner={{ scope: "profile", id: profileId }} />
      <MemoryLearningRow profileId={profileId} />
      <MemoryLibraryRow />
    </div>
  );
}
