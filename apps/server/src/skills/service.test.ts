import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { openDatabase } from "../db/database";
import { SettingsStore } from "../store/settings";
import { RpcError } from "../store/rows";
import { STARTER_SKILLS, SkillsService, bundledSkillsDir, skillsRoot } from "./service";
import { PAST_BUNDLED, skillHash } from "./bundled";

let home: string;
let bundled: string;
let service: SkillsService;
let settings: SettingsStore;
const SPACE = "spc_1";

const skill = (dir: string, id: string, body = `---\nname: ${id}\ndescription: does ${id}.\n---\n\n# ${id}\n`) => {
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, "SKILL.md"), body);
};

beforeEach(() => {
  home = tempDir("realm-skills-home-");
  bundled = tempDir("realm-skills-bundle-");
  settings = new SettingsStore(openDatabase(join(home, "realm.db")));
  service = new SkillsService({ home, settings, bundledDir: bundled });
});
afterEach(() => {
  for (const d of [home, bundled]) rmSync(d, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const ids = (spaceId = SPACE) => service.list(spaceId).skills.map((s) => s.id);
const byId = (id: string, spaceId = SPACE) => service.list(spaceId).skills.find((s) => s.id === id)!;
const staged = (inj: { root: string }) => readdirSync(inj.root).sort();

describe("SkillsService.list", () => {
  it("is empty, not an error, before the library directory exists", () => {
    expect(service.list(SPACE)).toEqual({ root: skillsRoot(home), skills: [] });
  });

  it("reads name and description off each SKILL.md, enabled by default", () => {
    skill(service.root, "mac");
    expect(service.list(SPACE).skills).toEqual([
      { id: "mac", name: "mac", description: "does mac.", path: join(service.root, "mac", "SKILL.md"), enabled: true, valid: true, reason: null,
        scope: { kind: "space", spaceId: null },
        origin: { kind: "library", key: "library", label: "Realm library", root: service.root } },
    ]);
  });

  it("lists a malformed skill as invalid rather than hiding it", () => {
    // Silence is the failure mode here: a skill that vanished because of a typo has to be findable, or the
    // user's only debugging tool is guessing.
    skill(service.root, "no-fence", "# not a skill\n");
    skill(service.root, "no-name", "---\ndescription: x\n---\n");
    skill(service.root, "no-description", "---\nname: y\n---\n");
    mkdirSync(join(service.root, "no-file"), { recursive: true });
    skill(service.root, "good");
    expect(ids()).toEqual(["good", "no-description", "no-fence", "no-file", "no-name"]);
    expect(byId("no-fence").reason).toMatch(/frontmatter/);
    expect(byId("no-name").reason).toMatch(/`name`/);
    expect(byId("no-description").reason).toMatch(/`description`/);
    expect(byId("no-file").reason).toMatch(/no SKILL.md/);
    expect(service.list(SPACE).skills.filter((s) => s.valid).map((s) => s.id)).toEqual(["good"]);
  });

  it("skips dotfiles, loose files and names that are not addressable ids", () => {
    skill(service.root, "good");
    mkdirSync(join(service.root, ".git"), { recursive: true });
    mkdirSync(join(service.root, "has space"), { recursive: true });
    writeFileSync(join(service.root, "README.md"), "hi");
    expect(ids()).toEqual(["good"]);
  });
});

describe("SkillsService per-space enable/disable", () => {
  it("disables a skill for one space and leaves every other space alone", () => {
    skill(service.root, "mac");
    skill(service.root, "notes");
    service.setEnabled(SPACE, "mac", false);
    expect(byId("mac").enabled).toBe(false);
    expect(byId("notes").enabled).toBe(true);
    expect(byId("mac", "spc_2").enabled).toBe(true);
    service.setEnabled(SPACE, "mac", true);
    expect(byId("mac").enabled).toBe(true);
  });

  it("remembers a preference for a skill that is not on disk right now", () => {
    // Deleting a skill and putting it back must not silently re-enable it — the folder is the user's, and
    // they move things around in it.
    service.setEnabled(SPACE, "mac", false);
    skill(service.root, "mac");
    expect(byId("mac").enabled).toBe(false);
  });
});

describe("SkillsService.injectionFor", () => {
  it("stages a directory that is a Claude plugin and a Codex root at once", () => {
    skill(service.root, "mac");
    const inj = service.injectionFor(SPACE, "claude")!;
    expect(inj.root).toBe(join(inj.pluginPath, "skills"));
    const manifest = JSON.parse(readFileSync(join(inj.pluginPath, ".claude-plugin", "plugin.json"), "utf8")) as { name: string };
    expect(manifest.name).toBe("realm");
    expect(staged(inj)).toEqual(["mac"]);
    // A symlink, not a copy: an edit the user makes mid-session is live, and both agents resolve it.
    expect(realpathSync(join(inj.root, "mac"))).toBe(realpathSync(join(service.root, "mac")));
  });

  it("leaves an invalid skill out of the staged root however enabled it is", () => {
    skill(service.root, "mac");
    skill(service.root, "broken", "not frontmatter at all");
    expect(byId("broken").enabled).toBe(true);
    expect(staged(service.injectionFor(SPACE, "claude")!)).toEqual(["mac"]);
  });

  it("returns null when nothing is enabled, so Claude keeps the user's own settings", () => {
    // Null rather than an empty root on purpose: on Claude the option's *presence* is what sets
    // `settingSources: []`, so an empty library must not cost the user their CLAUDE.md.
    expect(service.injectionFor(SPACE, "claude")).toBeNull();
    skill(service.root, "mac");
    service.setEnabled(SPACE, "mac", false);
    expect(service.injectionFor(SPACE, "claude")).toBeNull();
  });

  it("returns null for the agents that have no route for a skills directory", () => {
    skill(service.root, "mac");
    expect(service.injectionFor(SPACE, "acp:cursor")).toBeNull();
    expect(service.injectionFor(SPACE, "acp:gemini")).toBeNull();
    expect(service.injectionFor(SPACE, "fake")).toBeNull();
    expect(service.injectionFor(SPACE, "codex")).not.toBeNull();
  });

  it("stages each space separately", () => {
    skill(service.root, "mac");
    skill(service.root, "notes");
    service.setEnabled("spc_a", "notes", false);
    const a = service.injectionFor("spc_a", "codex")!;
    const b = service.injectionFor("spc_b", "codex")!;
    expect(a.root).not.toBe(b.root);
    expect(staged(a)).toEqual(["mac"]);
    expect(staged(b)).toEqual(["mac", "notes"]);
  });

  it("rebuilds the staged root rather than reconciling it", () => {
    skill(service.root, "mac");
    skill(service.root, "notes");
    const first = service.injectionFor(SPACE, "codex")!;
    expect(staged(first)).toEqual(["mac", "notes"]);
    rmSync(join(service.root, "notes"), { recursive: true, force: true });
    // A stale symlink to a skill that is gone is exactly what reconciliation would leave behind, and both
    // agents would then log an unreadable root.
    expect(staged(service.injectionFor(SPACE, "codex")!)).toEqual(["mac"]);
  });

  it("degrades to null instead of throwing when staging itself fails", () => {
    skill(service.root, "mac");
    // A session with no skills is a smaller failure than a session that will not start.
    writeFileSync(join(home, ".cache"), "not a directory"); // nothing can be staged underneath a file
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(service.injectionFor(SPACE, "claude")).toBeNull();
    expect(err).toHaveBeenCalled();
  });
});

describe("SkillsService.installBundled", () => {
  it("copies a repo-shipped skill into the library on first boot", () => {
    skill(bundled, "mac");
    expect(service.installBundled().installed).toEqual(["mac"]);
    expect(byId("mac").valid).toBe(true);
    // Copied, not linked: `~/Realm/skills` is the user's folder, and a skill they cannot edit is not theirs.
    expect(readFileSync(join(service.root, "mac", "SKILL.md"), "utf8")).toContain("name: mac");
  });

  it("installs once — a skill the user deletes stays deleted", () => {
    skill(bundled, "mac");
    expect(service.installBundled().installed).toEqual(["mac"]);
    rmSync(join(service.root, "mac"), { recursive: true, force: true });
    expect(service.installBundled().installed).toEqual([]);
    expect(ids()).toEqual([]);
  });

  it("never overwrites a skill the user has edited", () => {
    skill(bundled, "mac");
    skill(service.root, "mac", "---\nname: mac\ndescription: mine now.\n---\n");
    // Present already but not yet recorded: it must be adopted, not clobbered.
    expect(service.installBundled().installed).toEqual([]);
    expect(byId("mac").description).toBe("mine now.");
    expect(service.installBundled().installed).toEqual([]);
  });

  it("copies the whole skill directory, not just SKILL.md", () => {
    skill(bundled, "mac");
    mkdirSync(join(bundled, "mac", "references"), { recursive: true });
    writeFileSync(join(bundled, "mac", "references", "cli.md"), "reference");
    service.installBundled();
    expect(readFileSync(join(service.root, "mac", "references", "cli.md"), "utf8")).toBe("reference");
  });

  it("does nothing when there are no bundled skills", () => {
    expect(new SkillsService({ home, settings, bundledDir: null }).installBundled().installed).toEqual([]);
    expect(service.installBundled().installed).toEqual([]); // empty bundle dir
  });

  it("ignores a bundled directory with no SKILL.md", () => {
    mkdirSync(join(bundled, "scripts"), { recursive: true });
    expect(service.installBundled().installed).toEqual([]);
  });
});

describe("bundled skills that update", () => {
  const v1 = "---\nname: mac\ndescription: version one.\n---\n";
  const v2 = "---\nname: mac\ndescription: version two.\n---\n";
  const v3 = "---\nname: mac\ndescription: version three.\n---\n";
  const mine = "---\nname: mac\ndescription: mine now.\n---\n";
  const installedText = () => readFileSync(join(service.root, "mac", "SKILL.md"), "utf8");
  /** A restart: a new service over the same home and settings, the way the app boots. */
  const reboot = (pastBundled?: Record<string, string[]>) =>
    (service = new SkillsService({ home, settings, bundledDir: bundled, ...(pastBundled ? { pastBundled } : {}) }));

  it("replaces an unedited install with the new bundled version", () => {
    skill(bundled, "mac", v1);
    service.installBundled();
    skill(bundled, "mac", v2);
    expect(reboot().installBundled()).toEqual({ installed: [], updated: ["mac"] });
    expect(installedText()).toBe(v2);
    expect(byId("mac").updateAvailable).toBeFalsy();
    expect(reboot().installBundled()).toEqual({ installed: [], updated: [] });
  });

  it("brings files added to and removed from the bundled skill along", () => {
    skill(bundled, "mac", v1);
    writeFileSync(join(bundled, "mac", "old.md"), "old");
    service.installBundled();
    rmSync(join(bundled, "mac", "old.md"));
    writeFileSync(join(bundled, "mac", "new.md"), "new");
    reboot().installBundled();
    expect(readdirSync(join(service.root, "mac")).sort()).toEqual(["SKILL.md", "new.md"]);
  });

  it("keeps an edited install and offers the new version instead", () => {
    skill(bundled, "mac", v1);
    service.installBundled();
    writeFileSync(join(service.root, "mac", "SKILL.md"), mine);
    skill(bundled, "mac", v2);
    expect(reboot().installBundled()).toEqual({ installed: [], updated: [] });
    expect(installedText()).toBe(mine);
    expect(byId("mac").updateAvailable).toBe(true);
  });

  it("counts a file the person added as an edit, and Finder's .DS_Store as nothing", () => {
    skill(bundled, "mac", v1);
    service.installBundled();
    writeFileSync(join(service.root, "mac", ".DS_Store"), "finder");
    skill(bundled, "mac", v2);
    expect(reboot().installBundled().updated).toEqual(["mac"]);
    writeFileSync(join(service.root, "mac", "notes.md"), "mine");
    skill(bundled, "mac", v3);
    expect(reboot().installBundled().updated).toEqual([]);
    expect(readFileSync(join(service.root, "mac", "notes.md"), "utf8")).toBe("mine");
    expect(byId("mac").updateAvailable).toBe(true);
  });

  it("sets the old copy aside when it updates, so hidden files the person put in it are kept", () => {
    skill(bundled, "mac", v1);
    service.installBundled();
    writeFileSync(join(service.root, "mac", ".env"), "KEY=mine");
    skill(bundled, "mac", v2);
    expect(reboot().installBundled().updated).toEqual(["mac"]);
    expect(installedText()).toBe(v2);
    const aside = readdirSync(join(home, "skills-replaced")).filter((n) => n.startsWith("mac-"));
    expect(aside).toHaveLength(1);
    expect(readFileSync(join(home, "skills-replaced", aside[0]!, ".env"), "utf8")).toBe("KEY=mine");
  });

  it("offers nothing for an edit when Realm has no new version", () => {
    skill(bundled, "mac", v1);
    service.installBundled();
    writeFileSync(join(service.root, "mac", "SKILL.md"), mine);
    reboot().installBundled();
    expect(byId("mac").updateAvailable).toBeFalsy();
  });

  it("updates an install from before hashes were kept when it matches a version Realm shipped", () => {
    // The previous state, written by hand: the install-once list and the copy, no hashes key.
    settings.set("skills.bundledInstalled", ["mac"]);
    skill(service.root, "mac", v1);
    const past = skillHash(join(service.root, "mac"));
    skill(bundled, "mac", v2);
    expect(reboot({ mac: [past] }).installBundled().updated).toEqual(["mac"]);
    expect(installedText()).toBe(v2);
  });

  it("treats an install from before hashes were kept that matches no shipped version as edited", () => {
    settings.set("skills.bundledInstalled", ["mac"]);
    skill(service.root, "mac", mine);
    skill(bundled, "mac", v2);
    expect(reboot({ mac: [] }).installBundled().updated).toEqual([]);
    expect(installedText()).toBe(mine);
    expect(byId("mac").updateAvailable).toBe(true);
  });

  it("ships a past-version table for every bundled skill", () => {
    const real = bundledSkillsDir()!;
    for (const id of readdirSync(real).filter((n) => existsSync(join(real, n, "SKILL.md")))) {
      expect(PAST_BUNDLED[id]?.length, id).toBeGreaterThan(0);
    }
  });

  it("never offers over a folder of the same name the person made first", () => {
    skill(service.root, "mac", mine);
    skill(bundled, "mac", v1);
    service.installBundled();
    skill(bundled, "mac", v2);
    expect(reboot().installBundled().updated).toEqual([]);
    expect(installedText()).toBe(mine);
    expect(byId("mac").updateAvailable).toBeFalsy();
  });

  it("leaves a deleted bundled skill deleted when a new version ships", () => {
    skill(bundled, "mac", v1);
    service.installBundled();
    rmSync(join(service.root, "mac"), { recursive: true });
    skill(bundled, "mac", v2);
    expect(reboot().installBundled()).toEqual({ installed: [], updated: [] });
    expect(existsSync(join(service.root, "mac"))).toBe(false);
  });

  it("updates an edited skill only when asked, setting the person's copy aside", () => {
    skill(bundled, "mac", v1);
    service.installBundled();
    writeFileSync(join(service.root, "mac", "SKILL.md"), mine);
    skill(bundled, "mac", v2);
    reboot().installBundled();
    const { movedTo } = service.updateBundled("mac");
    expect(installedText()).toBe(v2);
    expect(readFileSync(join(movedTo, "SKILL.md"), "utf8")).toBe(mine);
    expect(movedTo.startsWith(`${service.root}/`)).toBe(false); // out of the library, or it would list twice
    expect(byId("mac").updateAvailable).toBeFalsy();
    // Realm's copy again, so the next version updates it in place.
    skill(bundled, "mac", v3);
    expect(reboot().installBundled().updated).toEqual(["mac"]);
  });

  it("refuses to update a skill that has no offer", () => {
    skill(bundled, "mac", v1);
    service.installBundled();
    expect(() => service.updateBundled("mac")).toThrow(RpcError);
    expect(() => service.updateBundled("nope")).toThrow(RpcError);
  });

  it("keeps the person's version when they say so, until the next version ships", () => {
    skill(bundled, "mac", v1);
    service.installBundled();
    writeFileSync(join(service.root, "mac", "SKILL.md"), mine);
    skill(bundled, "mac", v2);
    reboot().installBundled();
    service.keepEdited("mac");
    expect(byId("mac").updateAvailable).toBeFalsy();
    reboot().installBundled();
    expect(byId("mac").updateAvailable).toBeFalsy();
    expect(installedText()).toBe(mine);
    skill(bundled, "mac", v3);
    reboot().installBundled();
    expect(byId("mac").updateAvailable).toBe(true);
    expect(installedText()).toBe(mine);
  });
});

describe("starter skills by space kind", () => {
  let folder: string;
  let projectRoots: string[];
  beforeEach(() => {
    folder = tempDir("realm-skills-space-");
    projectRoots = [];
    service = new SkillsService({ home, settings, bundledDir: bundled, spaces: { folderPathOf: () => folder, projectRootsOf: () => projectRoots } });
    for (const id of ["mac", "deslop", "swiftui", "lecture-notes"]) skill(bundled, id);
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));
  const on = () => service.list(SPACE).skills.filter((s) => s.enabled).map((s) => s.id);

  it("turns on only the every-space starters in a space of no kind", () => {
    service.installBundled();
    expect(on()).toEqual(["mac"]);
  });

  it("reads the kind from the space folder and its projects, each time it is asked", () => {
    service.installBundled();
    mkdirSync(join(folder, "lectures"));
    expect(on()).toEqual(["lecture-notes", "mac"]);
    const app = tempDir("realm-skills-app-");
    mkdirSync(join(app, ".git"));
    writeFileSync(join(app, "Package.swift"), "");
    projectRoots = [app];
    expect(on()).toEqual(["deslop", "lecture-notes", "mac", "swiftui"]);
    rmSync(app, { recursive: true, force: true });
  });

  it("keeps a hand-made switch whatever the kind says", () => {
    service.installBundled();
    service.setEnabled(SPACE, "swiftui", true);
    mkdirSync(join(folder, ".git"));
    service.setEnabled(SPACE, "deslop", false);
    expect(on()).toEqual(["mac", "swiftui"]);
  });

  it("leaves skills an older Realm installed on everywhere, so an upgrade switches nothing off", () => {
    settings.set("skills.bundledInstalled", ["lecture-notes", "mac"]);
    skill(service.root, "lecture-notes");
    skill(service.root, "mac");
    expect(service.installBundled().installed).toEqual(["deslop", "swiftui"]);
    expect(on()).toEqual(["lecture-notes", "mac"]);
  });

  it("does not treat the user's own folder of the same name as a starter", () => {
    skill(service.root, "deslop", "---\nname: deslop\ndescription: mine.\n---\n");
    service.installBundled();
    expect(on()).toContain("deslop");
  });
});

describe("bundledSkillsDir", () => {
  it("ships every skill a starter set names", () => {
    for (const id of Object.values(STARTER_SKILLS).flat()) expect(existsSync(join(bundledSkillsDir()!, id, "SKILL.md")), id).toBe(true);
  });

  it("ships no one's name or home path", () => {
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, e.name);
        if (e.isDirectory()) walk(path);
        else if (/carlton|caikins|\/Users\//i.test(readFileSync(path, "latin1"))) hits.push(path);
      }
    };
    walk(bundledSkillsDir()!);
    expect(hits).toEqual([]);
  });

  it("every skill this repo ships parses, and says what it is for", () => {
    /* A skill whose frontmatter is broken is not a skill that works badly — `parseMeta` marks it
       invalid and it never reaches an agent at all. Nothing else in the suite reads the REAL
       skills/ directory, so a shipped skill with a typo'd `---` block would install on first boot
       and silently do nothing. Every agent picks a skill from its DESCRIPTION alone, so an empty
       one is the same failure wearing a valid file. */
    const real = new SkillsService({ home, settings, bundledDir: bundledSkillsDir()! });
    real.installBundled();
    const shipped = real.list(SPACE).skills;
    expect(shipped.length).toBeGreaterThan(0);
    for (const s of shipped) {
      expect(s.valid, `${s.id}: ${s.reason ?? ""}`).toBe(true);
      expect(s.name.trim(), s.id).not.toBe("");
      expect(s.description.trim(), s.id).not.toBe("");
    }
  });

  it("honours REALM_BUNDLED_SKILLS, and reports nothing when it points nowhere", () => {
    vi.stubEnv("REALM_BUNDLED_SKILLS", bundled);
    expect(bundledSkillsDir()).toBe(bundled);
    vi.stubEnv("REALM_BUNDLED_SKILLS", join(bundled, "missing"));
    expect(bundledSkillsDir()).toBeNull();
    vi.unstubAllEnvs();
  });
});

describe("scoping (W2) — profile vs space defining scope", () => {
  // Two profiles, three spaces: A1/A2 belong to PA, B1 to PB. The seam is exactly what app.ts wires
  // from SpacesStore, reduced to the one question SkillsService asks.
  const A1 = "spc_a1", A2 = "spc_a2", B1 = "spc_b1";
  const profileOf: Record<string, string> = { [A1]: "PA", [A2]: "PA", [B1]: "PB" };
  const scoped = () => new SkillsService({ home, settings, bundledDir: null, scopes: { profileIdOf: (sid) => profileOf[sid] ?? null } });

  it("keeps a pre-scoping skill visible and toggleable in every space of every profile", () => {
    // The migration IS the absence of a scope entry: nothing written on upgrade, nothing moves.
    const svc = scoped();
    skill(svc.root, "mac");
    for (const sp of [A1, A2, B1]) expect(svc.list(sp).skills.map((x) => [x.id, x.enabled])).toEqual([["mac", true]]);
    expect(svc.list(A1).skills[0]!.scope).toEqual({ kind: "space", spaceId: null });
  });

  it("promote scopes a skill to the profile: inherited by every space of THAT profile and no other", () => {
    // The named mutant: inheritance math wrong — a PA-scoped skill leaking into PB's space.
    const svc = scoped();
    skill(svc.root, "mac");
    svc.promote(A1, "mac");
    expect(svc.list(A1).skills.map((x) => x.id)).toEqual(["mac"]);
    expect(svc.list(A2).skills.map((x) => x.id)).toEqual(["mac"]);
    expect(svc.list(B1).skills).toEqual([]);
    expect(svc.list(A2).skills[0]!.scope).toEqual({ kind: "profile", profileId: "PA" });
  });

  it("promote never arms a space that had the skill disabled", () => {
    // The named mutant: promotion silently re-enabling. Skills share ONE per-space disabled-set across
    // both scopes, so the preservation is structural — this test is what notices if that ever splits.
    const svc = scoped();
    skill(svc.root, "mac");
    svc.setEnabled(A2, "mac", false);
    svc.promote(A1, "mac");
    expect(svc.list(A1).skills[0]!.enabled).toBe(true);
    expect(svc.list(A2).skills[0]!.enabled).toBe(false);
  });

  it("disabling an inherited skill in one space leaves its sibling alone", () => {
    // The named mutant: a per-space override bleeding across siblings.
    const svc = scoped();
    skill(svc.root, "mac");
    svc.promote(A1, "mac");
    svc.setEnabled(A1, "mac", false);
    expect(svc.list(A1).skills[0]!.enabled).toBe(false);
    expect(svc.list(A2).skills[0]!.enabled).toBe(true);
    svc.setEnabled(A1, "mac", true);
    expect(svc.list(A1).skills[0]!.enabled).toBe(true);
  });

  it("demote pins the skill to one space, preserving that space's enable state", () => {
    const svc = scoped();
    skill(svc.root, "mac");
    svc.promote(A1, "mac");
    svc.setEnabled(A2, "mac", false);
    svc.demote(A2, "mac");
    // A2 keeps its (disabled) state; A1 — a sibling — stops seeing it entirely.
    expect(svc.list(A2).skills.map((x) => [x.id, x.enabled])).toEqual([["mac", false]]);
    expect(svc.list(A1).skills).toEqual([]);
    expect(svc.list(A2).skills[0]!.scope).toEqual({ kind: "space", spaceId: A2 });
  });

  it("refuses scope moves that make no sense, with a code a client can act on", () => {
    const svc = scoped();
    skill(svc.root, "mac");
    expect(() => svc.demote(A1, "mac")).toThrow(RpcError);              // not profile-scoped yet
    expect(() => svc.promote(A1, "ghost")).toThrow(RpcError);           // not in the library
    svc.promote(A1, "mac");
    expect(() => svc.promote(A1, "mac")).toThrow(RpcError);             // already profile-scoped
    expect(() => svc.demote(B1, "mac")).toThrow(RpcError);              // B1 is not in PA
    svc.demote(A2, "mac");
    expect(() => svc.promote(A1, "mac")).toThrow(RpcError);             // now defined in A2, not A1
    expect(() => svc.promote(B1, "mac")).toThrow(RpcError);
  });

  it("stages exactly the effective set: a profile skill of PA never reaches a PB session", () => {
    // `injectionFor` consumes `list()` — this is the wire-side half of the leak mutant: the staged
    // library an agent actually reads must agree with what the panel showed.
    const svc = scoped();
    skill(svc.root, "mac");
    svc.promote(A1, "mac");
    expect(svc.wouldInject(A2, "claude")).toBe(true);
    expect(staged(svc.injectionFor(A2, "claude")!)).toEqual(["mac"]);
    expect(svc.wouldInject(B1, "claude")).toBe(false);
    expect(svc.injectionFor(B1, "claude")).toBeNull();
  });
});

/**
 * Discovery: skills the user installed for other agents, listed here without a byte written into their
 * folders. The whole feature turns on the two polarities below being opposite — a library skill is on
 * until switched off, an installed one is off until switched on — so each is pinned from both sides.
 */
describe("SkillsService discovery", () => {
  const agentsDir = () => join(home, ".agents", "skills");

  it("lists skills from the user's agent directories alongside the library, qualified by root", () => {
    skill(service.root, "mac");
    skill(agentsDir(), "apple-design");
    expect(ids()).toEqual(["mac", "agents.apple-design"]);
    const found = byId("agents.apple-design");
    expect(found.origin).toEqual({ kind: "user", key: "agents", label: "~/.agents/skills", root: agentsDir() });
    expect(found.description).toBe("does apple-design.");
  });

  it("leaves a discovered skill OFF until it is switched on; a library skill is ON until switched off", () => {
    skill(service.root, "mac");
    skill(agentsDir(), "apple-design");
    // The named mutant is one shared polarity. Default-on for discovery would put every skill the user
    // ever installed for another tool into every agent's context, unasked.
    expect(byId("mac").enabled).toBe(true);
    expect(byId("agents.apple-design").enabled).toBe(false);
    service.setEnabled(SPACE, "agents.apple-design", true);
    service.setEnabled(SPACE, "mac", false);
    expect(byId("agents.apple-design").enabled).toBe(true);
    expect(byId("mac").enabled).toBe(false);
  });

  it("keeps the two polarities in separate keys, so neither can flip the other", () => {
    skill(service.root, "mac");
    skill(agentsDir(), "apple-design");
    service.setEnabled(SPACE, "agents.apple-design", true);
    expect(settings.get(`skills.external:${SPACE}`)).toEqual(["agents.apple-design"]);
    expect(settings.get(`skills.disabled:${SPACE}`) ?? []).toEqual([]);
    service.setEnabled(SPACE, "mac", false);
    expect(settings.get(`skills.disabled:${SPACE}`)).toEqual(["mac"]);
    expect(settings.get(`skills.external:${SPACE}`)).toEqual(["agents.apple-design"]);
  });

  it("enables per SPACE, never globally", () => {
    skill(agentsDir(), "apple-design");
    service.setEnabled("spc_a", "agents.apple-design", true);
    expect(byId("agents.apple-design", "spc_a").enabled).toBe(true);
    expect(byId("agents.apple-design", "spc_b").enabled).toBe(false);
  });

  it("routes a toggle for a skill that is not on disk right now by its prefix, so the preference survives", () => {
    skill(agentsDir(), "apple-design");
    service.setEnabled(SPACE, "agents.apple-design", true);
    rmSync(join(agentsDir(), "apple-design"), { recursive: true, force: true });
    expect(ids()).toEqual([]);
    // Put it back: still on. The mutant is routing an unknown id to the library's disabled-set, which
    // would silently drop the preference on the floor.
    skill(agentsDir(), "apple-design");
    expect(byId("agents.apple-design").enabled).toBe(true);
  });

  it("stages an enabled discovered skill by symlink, writing nothing into the directory it came from", () => {
    skill(agentsDir(), "apple-design");
    service.setEnabled(SPACE, "agents.apple-design", true);
    const injection = service.injectionFor(SPACE, "claude");
    expect(injection).not.toBeNull();
    // The staged name is the qualified id, and it resolves back to the user's own untouched directory.
    expect(readdirSync(injection!.root)).toEqual(["agents.apple-design"]);
    expect(realpathSync(join(injection!.root, "agents.apple-design"))).toBe(realpathSync(join(agentsDir(), "apple-design")));
    // Nothing was added to the source folder — no marker, no copy, no plugin manifest.
    expect(readdirSync(join(agentsDir(), "apple-design"))).toEqual(["SKILL.md"]);
  });

  it("does not stage a discovered skill that was never switched on", () => {
    skill(agentsDir(), "apple-design");
    expect(service.injectionFor(SPACE, "claude")).toBeNull();
  });

  it("reports every root it read, with what each contributed", () => {
    skill(service.root, "mac");
    skill(agentsDir(), "apple-design");
    const sources = service.sources(SPACE);
    expect(sources.map((s) => [s.key, s.count])).toEqual([["library", 1], ["agents", 1]]);
    // Only a user-added folder is the user's to remove; the rest are facts about the machine.
    expect(sources.every((s) => !s.removable)).toBe(true);
  });

  it("adds and removes a scan folder, and refuses one that is relative or absent", () => {
    const extra = join(home, "elsewhere");
    skill(extra, "custom");
    service.addScanRoot(extra);
    expect(ids()).toEqual(["elsewhere.custom"]);
    expect(service.sources(SPACE).find((s) => s.key === "elsewhere")?.removable).toBe(true);
    service.removeScanRoot(extra);
    expect(ids()).toEqual([]);
    expect(() => service.addScanRoot("relative/path")).toThrow(RpcError);
    expect(() => service.addScanRoot(join(home, "nope"))).toThrow(RpcError);
  });

  it("re-reads a SKILL.md that changed on disk, and does not re-parse one that did not", () => {
    // The memo is keyed on the file's own mtime and size, so an edit in Finder is visible at once —
    // the property the library has always had and the reason the class refused a broader cache.
    skill(agentsDir(), "note");
    expect(byId("agents.note").description).toBe("does note.");
    writeFileSync(join(agentsDir(), "note", "SKILL.md"), `---
name: note
description: rewritten.
---
`);
    expect(byId("agents.note").description).toBe("rewritten.");
  });

  it("sees a skill dropped into a folder between two calls — enumeration is never memoized", () => {
    expect(ids()).toEqual([]);
    skill(agentsDir(), "fresh");
    expect(ids()).toEqual(["agents.fresh"]);
  });
});

describe("SkillsService.detail — one skill, whole", () => {
  it("splits the document off the frontmatter and carries the row unchanged", () => {
    skill(service.root, "mac", "---\nname: mac\ndescription: drives Calendar.\nlicense: MIT\n---\n\n# Using mac\n\nRun `mac --help`.\n");
    const d = service.detail(SPACE, "mac");
    expect(d.skill).toEqual(byId("mac"));
    expect(d.body).toBe("\n# Using mac\n\nRun `mac --help`.\n");
    // Every key the reader made sense of, Realm's own two included — the viewer picks what to show.
    expect(d.frontmatter).toEqual({ name: "mac", description: "drives Calendar.", license: "MIT" });
    expect(d.truncated).toBe(false);
  });

  it("opens an INVALID skill too, with the raw file as its body — that is how its author sees what is wrong", () => {
    skill(service.root, "broken", "no frontmatter here\njust prose\n");
    const d = service.detail(SPACE, "broken");
    expect(d.skill.valid).toBe(false);
    expect(d.body).toBe("no frontmatter here\njust prose\n");
    expect(d.frontmatter).toEqual({});
  });

  it("lists what is bundled beside the SKILL.md, depth-first, and never the SKILL.md itself", () => {
    skill(service.root, "viz");
    mkdirSync(join(service.root, "viz", "references"), { recursive: true });
    mkdirSync(join(service.root, "viz", ".git"), { recursive: true });
    writeFileSync(join(service.root, "viz", "references", "palette.md"), "# Palette\n");
    writeFileSync(join(service.root, "viz", "render.py"), "print(1)\n");
    writeFileSync(join(service.root, "viz", "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(join(service.root, "viz", ".hidden"), "x");
    expect(service.detail(SPACE, "viz").resources).toEqual([
      { rel: "logo.png", size: 4, readable: false },
      { rel: "references/palette.md", size: 10, readable: true },
      { rel: "render.py", size: 9, readable: true },
    ]);
  });

  it("refuses an id this space cannot see rather than reading a directory it has no claim on", () => {
    skill(service.root, "mac");
    expect(() => service.detail(SPACE, "nope")).toThrow(RpcError);
  });
});

describe("SkillsService.readFile — a bundled file, confined to its skill", () => {
  it("reads a file beside the SKILL.md by its relative path", () => {
    skill(service.root, "viz");
    mkdirSync(join(service.root, "viz", "references"), { recursive: true });
    writeFileSync(join(service.root, "viz", "references", "palette.md"), "# Palette\n");
    expect(service.readFile(SPACE, "viz", "references/palette.md")).toEqual({ text: "# Palette\n", truncated: false });
  });

  it("refuses a path that climbs out of the skill's own directory", () => {
    skill(service.root, "viz");
    skill(service.root, "other");
    writeFileSync(join(home, "secret.txt"), "shh");
    // The escape resolves to a real file either way — the refusal has to come from the confinement
    // check, not from the read failing.
    expect(() => service.readFile(SPACE, "viz", "../other/SKILL.md")).toThrow(RpcError);
    expect(() => service.readFile(SPACE, "viz", "../../secret.txt")).toThrow(RpcError);
  });

  it("refuses a SYMLINK out of the skill, which resolving the path alone would let through", () => {
    skill(service.root, "viz");
    writeFileSync(join(home, "secret.txt"), "shh");
    symlinkSync(join(home, "secret.txt"), join(service.root, "viz", "escape.txt"));
    expect(() => service.readFile(SPACE, "viz", "escape.txt")).toThrow(RpcError);
  });

  it("refuses a directory, and says so rather than answering with its listing", () => {
    skill(service.root, "viz");
    mkdirSync(join(service.root, "viz", "references"), { recursive: true });
    expect(() => service.readFile(SPACE, "viz", "references")).toThrow(RpcError);
  });
});
