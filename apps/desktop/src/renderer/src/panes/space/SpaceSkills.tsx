import type { Skill } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useRef, useState } from "react";
import { useApp } from "../../state/store";
import { Menu } from "../../components/Menu";
import { NEWER_VERSION_NOTE, useBundledUpdate } from "../../components/settings/bundled-update";
import { MoveScopeConfirm, SCOPE_LABEL, scopeGroupOf } from "../../components/scoped/ScopeGroups";
import { SkillsDetails } from "../../components/settings/SkillsPanel";

type Show = "all" | "on";
const SHOWS: [Show, string][] = [["all", "All skills"], ["on", "On in this space"]];

/**
 * The space's Skills tab, on the Profile ▸ Skills page's design (mockup 03): a search with its filter,
 * then the skills in cards by where they are defined (this space, the profile, everywhere), then each
 * installed folder. Each row is the Library's skill (the name opens its viewer) with this space's switch.
 */
export function SpaceSkills({ spaceId }: { spaceId: string }) {
  const skills = useApp((s) => s.spaceSkills[spaceId]);
  const sources = useApp((s) => s.spaceSkillSources[spaceId]);
  const root = useApp((s) => s.skillsRoot);
  const profiles = useApp((s) => s.profiles);
  const refreshSkills = useApp((s) => s.refreshSkills);
  const refreshSkillSources = useApp((s) => s.refreshSkillSources);
  const openSkillPage = useApp((s) => s.openSkillPage);
  const run = useApp((s) => s.run);
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [menu, setMenu] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { run(() => refreshSkills(spaceId)); run(() => refreshSkillSources(spaceId)); },
    [spaceId, refreshSkills, refreshSkillSources, run]);

  const all = skills ?? [];
  const needle = query.trim().toLowerCase();
  const shown = all.filter((sk) => (show === "all" || sk.enabled)
    && (!needle || sk.name.toLowerCase().includes(needle) || sk.description.toLowerCase().includes(needle)));

  const groups = new Map<string, { label: string; skills: Skill[] }>();
  const add = (key: string, label: string, sk: Skill) => {
    const g = groups.get(key) ?? { label, skills: [] };
    g.skills.push(sk);
    groups.set(key, g);
  };
  for (const sk of shown) {
    if (sk.origin.kind !== "library") { add(`origin:${sk.origin.key}`, sk.origin.label, sk); continue; }
    const id = scopeGroupOf(sk.scope);
    const label = id === "this-space" ? SCOPE_LABEL.thisSpace : id === "everywhere" ? SCOPE_LABEL.everywhere
      : `From ${profiles.find((p) => `profile:${p.id}` === id)?.name ?? "profile"}`;
    add(id, label, sk);
  }
  const rank = (key: string) => (key === "this-space" ? 0 : key.startsWith("profile:") ? 1 : key === "everywhere" ? 2 : 3);
  const ordered = [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  const onCount = all.filter((sk) => sk.enabled && sk.valid).length;

  return (
    <div className="sf-page sf-skillspage space-skills">
      <div className="sf-search">
        <label className="sf-search-field"><Icon name="search" size={16} />
          <input type="search" aria-label="Search skills" placeholder={`Search ${all.length} skills`} value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <button ref={filterButton} type="button" className={`sf-search-action${show !== "all" ? " on" : ""}`} aria-label="Filter" title="Filter"
          aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <Icon name="filter" size={16} />
        </button>
      </div>
      {menu && <Menu className="sf-search-menu" align="right" anchorRef={filterButton} label="Show" onClose={() => setMenu(false)}
        items={[{ kind: "header", label: "Show" }, ...SHOWS.map(([id, label]) => ({ label: id === "on" ? `${label} (${onCount})` : label, checked: show === id, checkIcon: "check02" as const, onSelect: () => setShow(id) }))]} />}

      {!skills ? (
        <p className="sf-lede-note">Loading…</p>
      ) : all.length === 0 ? (
        <div className="sf-card sf-empty space-skills-empty">
          <span className="sf-skill-tile"><Icon name="magicWand" size={18} /></span>
          <div><div className="t">No skills yet</div><div className="c">Drop a folder with a SKILL.md into <code className="env-path">{root}</code>.</div></div>
        </div>
      ) : ordered.length === 0 ? (
        <div className="sf-card sf-empty space-skills-empty">
          <span className="sf-skill-tile"><Icon name="search" size={18} /></span>
          <div><div className="t">Nothing matches</div><div className="c">No skill here has that in its name or description.</div></div>
        </div>
      ) : ordered.map(([key, g]) => (
        <section key={key} aria-label={g.label}>
          <div className="sf-sec"><span className="t">{g.label}</span><span className="n">{g.skills.length}</span></div>
          <ul className="sf-card group sf-skills">
            {g.skills.map((sk) => <SpaceSkillRow key={sk.id} spaceId={spaceId} skill={sk} onOpen={() => run(() => openSkillPage(sk.id))} />)}
          </ul>
        </section>
      ))}

      <div className="sf-sec"><span className="t">About skills</span></div>
      <div className="sf-card space-skills-about">
        <SkillsDetails spaceId={spaceId} sources={sources} root={root} empty={skills !== undefined && all.length === 0} hasSkills={all.length > 0} />
      </div>
    </div>
  );
}

/** One skill: tile, name (which opens the Library's viewer) and description, its move behind ⋯, and
 *  this space's switch. For an inherited skill the switch is this space's override. */
function SpaceSkillRow({ spaceId, skill: sk, onOpen }: { spaceId: string; skill: Skill; onOpen: () => void }) {
  const profiles = useApp((s) => s.profiles);
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  const setSkillEnabled = useApp((s) => s.setSkillEnabled);
  const promoteSkill = useApp((s) => s.promoteSkill);
  const demoteSkill = useApp((s) => s.demoteSkill);
  const run = useApp((s) => s.run);
  const update = useBundledUpdate(spaceId, sk);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const inherited = sk.scope.kind === "profile";
  const profileId = sk.scope.kind === "profile" ? sk.scope.profileId : space?.profileId;
  const profileName = profiles.find((p) => p.id === profileId)?.name ?? "profile";
  return (
    <li className="sf-row sf-skill skill-row" data-invalid={!sk.valid || undefined} title={sk.valid ? sk.description : sk.reason ?? undefined}>
      <span className="sf-skill-tile"><Icon name={sk.valid ? "magicWand" : "alert"} size={16} /></span>
      <div className="txt">
        <button type="button" className="name skill-open" onClick={onOpen}>{sk.name}</button>
        <div className={sk.valid ? "what" : "what space-skill-problem"}>{sk.valid ? sk.description : sk.reason}</div>
        {sk.updateAvailable && <div className="what">{NEWER_VERSION_NOTE}</div>}
      </div>
      {confirming ? (
        <div className="scope-confirm-slot">
          <MoveScopeConfirm direction={inherited ? "demote" : "promote"} name={sk.name} profileName={profileName}
            onCancel={() => setConfirming(false)}
            onConfirm={() => { setConfirming(false); run(() => (inherited ? demoteSkill : promoteSkill)(spaceId, sk.id)); }} />
        </div>
      ) : sk.valid && (
        <button ref={menuBtn} type="button" className="icon-btn skill-more space-skill-control" aria-haspopup="menu" aria-expanded={menuOpen}
          aria-label={`More for ${sk.name}`} onClick={() => setMenuOpen((v) => !v)}>
          <Icon name="more" size={14} />
        </button>
      )}
      {sk.valid && (
        <input type="checkbox" role="switch" className="switch space-skill-control" aria-label={`Skill ${sk.name} in this space`}
          title={inherited ? `Defined in ${profileName}. This switch is this space's override.` : undefined}
          checked={sk.enabled} onChange={(e) => run(() => setSkillEnabled(spaceId, sk.id, e.target.checked))} />
      )}
      {menuOpen && (
        <Menu anchorRef={menuBtn} align="right" label={`Actions for ${sk.name}`} onClose={() => setMenuOpen(false)}
          items={[...update.items, { label: inherited ? "Move to this space…" : "Move to profile…", noAgent: "skill reach", onSelect: () => setConfirming(true) }]} />
      )}
      {update.sheet}
    </li>
  );
}
