import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tempDir } from "@realm/test-utils";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bumpPackageJsonText, bumpVersion, changelogEntries, entriesFromGh, missingArtifacts, nextStepsText,
  parseReleaseArgs, preflight, prEntryFromSubject, prependChangelog, release, renderStub, serverTarballRun, smokeTestPackagedServer, waitForServerTarball,
} from "./release.mjs";

describe("parseReleaseArgs", () => {
  it("defaults to a patch, not a dry run", () => {
    expect(parseReleaseArgs([])).toEqual({ kind: "patch", dryRun: false });
  });
  it("--minor / --major pick the bump; --dry-run rides along", () => {
    expect(parseReleaseArgs(["--minor"])).toEqual({ kind: "minor", dryRun: false });
    expect(parseReleaseArgs(["--major", "--dry-run"])).toEqual({ kind: "major", dryRun: true });
  });
  it("refuses --minor with --major, and unknown flags", () => {
    expect(() => parseReleaseArgs(["--minor", "--major"])).toThrow(/exclusive/);
    expect(() => parseReleaseArgs(["--patch"])).toThrow(/unknown flag --patch/);
  });
});

describe("bumpVersion — the bump math, mutation-grade", () => {
  it("patch increments the last field only", () => {
    expect(bumpVersion("0.0.1", "patch")).toBe("0.0.2");
    expect(bumpVersion("1.2.3", "patch")).toBe("1.2.4");
    expect(bumpVersion("0.0.9", "patch")).toBe("0.0.10"); // numeric, not lexicographic
  });
  it("minor increments the middle field and RESETS patch", () => {
    expect(bumpVersion("1.2.3", "minor")).toBe("1.3.0");
    expect(bumpVersion("0.0.1", "minor")).toBe("0.1.0");
  });
  it("major increments the first field and RESETS both below it", () => {
    expect(bumpVersion("1.2.3", "major")).toBe("2.0.0");
    expect(bumpVersion("0.9.9", "major")).toBe("1.0.0");
  });
  it("refuses anything that isn't plain x.y.z", () => {
    expect(() => bumpVersion("1.2", "patch")).toThrow(/non-semver/);
    expect(() => bumpVersion("1.2.3-beta.1", "patch")).toThrow(/non-semver/);
    expect(() => bumpVersion("v1.2.3", "patch")).toThrow(/non-semver/);
  });
});

describe("bumpPackageJsonText — surgical, never a reformat", () => {
  it("replaces only the version value; every other byte survives", () => {
    const text = `{\n  "name": "@realm/desktop",\n  "version": "0.0.1",\n  "//dependencies": "intentionally none"\n}\n`;
    expect(bumpPackageJsonText(text, "0.0.2")).toBe(text.replace(`"version": "0.0.1"`, `"version": "0.0.2"`));
  });
  it("refuses zero or multiple version keys rather than guessing", () => {
    expect(() => bumpPackageJsonText(`{"name":"x"}`, "1.0.0")).toThrow(/found 0/);
    expect(() => bumpPackageJsonText(`{"version":"1","deps":{"version":"2"}}`, "1.0.0")).toThrow(/found 2/);
  });
});

describe("changelog degradation ladder (the named logic)", () => {
  it("PR-shaped subjects win: only they become entries, verbatim", () => {
    const r = changelogEntries(["Plan 13 — orchestration (#17)", "fixup lint", "Plan 14 — polish (#16)"]);
    expect(r).toEqual({ source: "pr-titles", entries: ["Plan 13 — orchestration (#17)", "Plan 14 — polish (#16)"] });
  });
  it("no PR-shaped subjects at all: degrade to plain commit subjects, merge noise dropped", () => {
    const r = changelogEntries(["fix the pty flake", "Merge branch 'main' into feat/x", "docs: notes"]);
    expect(r).toEqual({ source: "commit-subjects", entries: ["fix the pty flake", "docs: notes"] });
  });
  it("empty history degrades to empty entries, not a crash", () => {
    expect(changelogEntries([])).toEqual({ source: "commit-subjects", entries: [] });
  });
  it("prEntryFromSubject only matches a real trailing (#N)", () => {
    expect(prEntryFromSubject("Title (#12)")).toBe("Title (#12)");
    expect(prEntryFromSubject("Title (#12) plus")).toBeNull();
    expect(prEntryFromSubject("Title #12")).toBeNull();
    expect(prEntryFromSubject("(#12)")).toBeNull(); // a number with no title is not an entry
  });
});

describe("entriesFromGh", () => {
  const rows = [
    { number: 16, title: "Plan 14 — polish", mergedAt: "2026-08-20T10:00:00Z" },
    { number: 17, title: "Plan 13 — orchestration", mergedAt: "2026-08-30T10:00:00Z" },
    { number: 15, title: "Old one", mergedAt: "2026-08-01T10:00:00Z" },
  ];
  it("filters to strictly after sinceIso and sorts newest first", () => {
    expect(entriesFromGh(rows, "2026-08-10T00:00:00Z")).toEqual([
      "Plan 13 — orchestration (#17)",
      "Plan 14 — polish (#16)",
    ]);
  });
  it("a PR merged exactly AT the tag's instant is excluded — it was in the last release", () => {
    expect(entriesFromGh(rows, "2026-08-20T10:00:00Z")).toEqual(["Plan 13 — orchestration (#17)"]);
  });
  it("no previous tag (null since): everything, still newest first", () => {
    expect(entriesFromGh(rows, null)).toHaveLength(3);
    expect(entriesFromGh(rows, null)[0]).toBe("Plan 13 — orchestration (#17)");
  });
  it("malformed rows and non-array payloads degrade to nothing, not a crash", () => {
    expect(entriesFromGh([{ number: "x", title: 3 }, null, { title: "ok", number: 1, mergedAt: "2026-01-01T00:00:00Z" }] as never, null))
      .toEqual(["ok (#1)"]);
    expect(entriesFromGh({ not: "an array" } as never, null)).toEqual([]);
  });
});

describe("renderStub + prependChangelog", () => {
  it("stub carries version, date, provenance, and the entries as bullets", () => {
    const s = renderStub("0.0.2", "2026-09-01", ["A (#1)"], "pr-titles");
    expect(s).toContain("## v0.0.2 — 2026-09-01");
    expect(s).toContain("merged PR titles");
    expect(s).toContain("- A (#1)");
  });
  it("the commit-subjects provenance admits it degraded", () => {
    expect(renderStub("0.0.2", "2026-09-01", ["x"], "commit-subjects")).toContain("PR titles unavailable");
  });
  it("no entries still yields an honest fill-this-in bullet", () => {
    expect(renderStub("0.0.2", "2026-09-01", [], "commit-subjects")).toContain("fill this in");
  });
  it("first release creates the file with its header; later ones insert newest-first UNDER the header", () => {
    const first = prependChangelog(null, "## v0.0.2 — d\n\nbody\n");
    expect(first.startsWith("# Changelog\n\n## v0.0.2")).toBe(true);
    const second = prependChangelog(first, "## v0.0.3 — d\n\nbody3\n");
    expect(second.indexOf("## v0.0.3")).toBeLessThan(second.indexOf("## v0.0.2"));
    expect(second.startsWith("# Changelog\n")).toBe(true);
  });
  it("a headerless existing file survives on top of nothing lost", () => {
    const out = prependChangelog("old notes\n", "## v1 stub\n");
    expect(out.indexOf("## v1 stub")).toBeLessThan(out.indexOf("old notes"));
    expect(out).toContain("old notes");
  });
});

describe("missingArtifacts — version-matched by shape, not exact name", () => {
  it("a stale version's dmg does NOT satisfy the new release", () => {
    const m = missingArtifacts(["Realm-0.0.1-arm64.dmg", "Realm-0.0.2-arm64-mac.zip", "latest-mac.yml"], "0.0.2");
    expect(m).toEqual(["a 0.0.2 .dmg"]);
  });
  it("each absence is named", () => {
    expect(missingArtifacts([], "0.0.2")).toEqual(["a 0.0.2 .dmg", "a 0.0.2 .zip", "latest-mac.yml"]);
  });
});

// Everything below is integration: a real scratch git repo on disk, with build and gh stubbed
// through the exec seam.

function realExec(cmd: string, args: string[], opts: { cwd?: string; timeout?: number; stdio?: unknown } = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", cwd: opts.cwd, stdio: ["ignore", "pipe", "pipe"] });
}

describe("release() end to end in a scratch repo (the branch is pushed, the tag never is, nothing is published)", () => {
  let root: string;
  const logs: string[] = [];
  const log = (s: string) => logs.push(s);

  /** exec that is REAL git, stubbed pnpm (drops fake artifacts) and gh (behaves as scripted). */
  const calls: string[] = [];
  const gitPushes: string[][] = [];
  const dispatches: string[][] = [];
  const makeExec = (opts: { gh?: "ok" | "offline"; distFails?: boolean; runs?: unknown[][]; preflight?: "unauth" | "not-pushed" | "behind" | "no-workflow" | "no-dispatch" } = {}) => {
    const headSha = () => realExec("git", ["rev-parse", "HEAD"], { cwd: root }).trim();
    const runs = [...(opts.runs ?? [[{ databaseId: 77, status: "completed", conclusion: "success" }]])];
    return (cmd: string, args: string[], o: { cwd?: string } = {}) => {
      calls.push(`${cmd} ${args.slice(0, 2).join(" ")}`);
      if (cmd === "gh" && args[0] === "auth") { if (opts.preflight === "unauth") throw new Error("not logged in"); return ""; }
      if (cmd === "git" && args[0] === "fetch") { if (opts.preflight === "not-pushed") throw new Error("couldn't find remote ref"); return ""; }
      if (cmd === "git" && args[0] === "rev-parse" && args[1] === "origin/main") return opts.preflight === "behind" ? "0".repeat(40) : `${headSha()}\n`;
      if (cmd === "gh" && args[0] === "workflow" && args[1] === "view") {
        if (opts.preflight === "no-workflow") throw new Error("HTTP 404");
        return opts.preflight === "no-dispatch" ? "on:\n  push:\n" : "on:\n  push:\n  workflow_dispatch:\n";
      }
      if (cmd === "git" && args[0] === "push") { gitPushes.push(args); return ""; } // no remote in the scratch repo
      if (cmd === "gh" && args[0] === "workflow" && args[1] === "run") { dispatches.push(args); return ""; }
      if (cmd === "gh" && args[0] === "run" && args[1] === "list") {
        expect(args[args.indexOf("--commit") + 1]).toBe(headSha());
        return JSON.stringify(runs.length > 1 ? runs.shift() : runs[0]);
      }
      if (cmd === "gh" && args[0] === "run" && args[1] === "download") {
        const dir = args[args.indexOf("--dir") + 1];
        writeFileSync(join(dir, "SHA256SUMS"), "downloaded");
        return "";
      }
      if (cmd === "pnpm" && args[0] === "dist") {
        if (opts.distFails) throw new Error("electron-builder exploded");
        calls.push(`dist saw ${readdirSync(join(root, "apps", "desktop", "release", "server")).join(",")}`);
        const version = JSON.parse(readFileSync(join(root, "apps", "desktop", "package.json"), "utf8")).version;
        const dir = join(root, "apps", "desktop", "release");
        mkdirSync(dir, { recursive: true });
        for (const f of [`Realm-${version}-arm64.dmg`, `Realm-${version}-arm64-mac.zip`, "latest-mac.yml"]) writeFileSync(join(dir, f), "artifact");
        return "";
      }
      if (cmd === "gh") {
        if (opts.gh === "ok") return JSON.stringify([{ number: 21, title: "Ship the thing", mergedAt: "2026-08-30T00:00:00Z" }]);
        throw new Error("gh: could not connect");
      }
      return realExec(cmd, args, o);
    };
  };

  beforeEach(() => {
    logs.length = 0;
    calls.length = 0;
    gitPushes.length = 0;
    dispatches.length = 0;
    root = tempDir("realm-release-");
    realExec("git", ["init", "-q", "-b", "main"], { cwd: root });
    realExec("git", ["config", "user.email", "t@t"], { cwd: root });
    realExec("git", ["config", "user.name", "t"], { cwd: root });
    mkdirSync(join(root, "apps", "desktop"), { recursive: true });
    writeFileSync(join(root, ".gitignore"), "apps/desktop/release/\n"); // as the real repo ignores it
    writeFileSync(join(root, "apps", "desktop", "package.json"), `{\n  "name": "@realm/desktop",\n  "version": "0.0.1"\n}\n`);
    realExec("git", ["add", "-A"], { cwd: root });
    realExec("git", ["commit", "-q", "-m", "Plan 13 — orchestration (#17)"], { cwd: root });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("bumps, writes the stub, commits, pushes, builds and tags LOCALLY — and prints the manual next steps", () => {
    const r = release({ root, argv: [], smoke: () => {}, exec: makeExec({ gh: "offline" }), log, wait: () => {} });
    expect(r).toMatchObject({ next: "0.0.2", tag: "v0.0.2", source: "pr-titles", dryRun: false });
    expect(JSON.parse(readFileSync(join(root, "apps", "desktop", "package.json"), "utf8")).version).toBe("0.0.2");
    const cl = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    expect(cl).toContain("## v0.0.2");
    expect(cl).toContain("- Plan 13 — orchestration (#17)");
    expect(realExec("git", ["log", "-1", "--pretty=%s"], { cwd: root }).trim()).toBe("release: v0.0.2");
    expect(realExec("git", ["tag", "--list"], { cwd: root }).trim()).toBe("v0.0.2");
    expect(realExec("git", ["status", "--porcelain"], { cwd: root }).trim()).toBe(""); // everything committed
    const out = logs.join("\n");
    expect(out).toContain("the tag was not pushed, nothing was published");
    expect(out).toContain("git push origin v0.0.2");
    expect(out).toContain("&& git push origin main");
    expect(out).toContain("gh release create v0.0.2 --draft");
    // The install files are public before the app's draft exists, so a computer set up meanwhile can fetch them.
    expect(out.indexOf("pnpm release:server --upload")).toBeGreaterThan(-1);
    expect(out.indexOf("pnpm release:server --upload")).toBeLessThan(out.indexOf("gh release create v0.0.2 --draft"));
    expect(out).toContain("prerelease server-v0.0.2");
    expect(out).toContain("Realm-0.0.2-arm64.dmg");
  });

  it("gh answering takes the top rung: entries come from PR titles via gh", () => {
    const r = release({ root, argv: ["--minor"], smoke: () => {}, exec: makeExec({ gh: "ok" }), log, wait: () => {} });
    expect(r.next).toBe("0.1.0");
    expect(readFileSync(join(root, "CHANGELOG.md"), "utf8")).toContain("- Ship the thing (#21)");
  });

  it("dry run computes the same plan and writes NOTHING — no bump, no changelog, no commit, no tag", () => {
    const before = realExec("git", ["rev-parse", "HEAD"], { cwd: root }).trim();
    const r = release({ root, argv: ["--dry-run"], smoke: () => {}, exec: makeExec({ gh: "offline" }), log });
    expect(r).toMatchObject({ next: "0.0.2", dryRun: true });
    expect(JSON.parse(readFileSync(join(root, "apps", "desktop", "package.json"), "utf8")).version).toBe("0.0.1");
    expect(() => readFileSync(join(root, "CHANGELOG.md"))).toThrow();
    expect(realExec("git", ["rev-parse", "HEAD"], { cwd: root }).trim()).toBe(before);
    expect(realExec("git", ["tag", "--list"], { cwd: root }).trim()).toBe("");
  });

  it("counts changes since the app's last tag, not a server-v prerelease's", () => {
    realExec("git", ["tag", "v0.0.1"], { cwd: root });
    writeFileSync(join(root, "a.txt"), "a");
    realExec("git", ["add", "a.txt"], { cwd: root });
    realExec("git", ["commit", "-q", "-m", "Ship the server (#18)"], { cwd: root });
    realExec("git", ["tag", "server-v0.0.2"], { cwd: root });
    release({ root, argv: ["--dry-run"], smoke: () => {}, exec: makeExec({ gh: "offline" }), log });
    expect(logs.join("\n")).toContain("since v0.0.1");
    expect(logs.join("\n")).toContain("- Ship the server (#18)");
  });

  it("a dirty tree is refused before anything happens", () => {
    writeFileSync(join(root, "scratch.txt"), "x");
    expect(() => release({ root, argv: [], smoke: () => {}, exec: makeExec({}), log })).toThrow(/not clean/);
  });

  it("a failed build leaves the release commit but makes NO tag, and says so", () => {
    expect(() => release({ root, argv: [], smoke: () => {}, exec: makeExec({ distFails: true }), log, wait: () => {} })).toThrow(/NO tag was made/);
    expect(realExec("git", ["tag", "--list"], { cwd: root }).trim()).toBe("");
    expect(realExec("git", ["log", "-1", "--pretty=%s"], { cwd: root }).trim()).toBe("release: v0.0.2");
  });

  it("pushes the bump, waits for the Server tarball run, downloads its hashes into an emptied folder, then builds", () => {
    const stale = join(root, "apps", "desktop", "release", "server");
    mkdirSync(stale, { recursive: true });
    writeFileSync(join(stale, "SHA256SUMS-old"), "from the last release");
    const runs = [[], [{ databaseId: 77, status: "in_progress", conclusion: "" }], [{ databaseId: 77, status: "completed", conclusion: "success" }]];
    release({ root, argv: [], smoke: () => {}, exec: makeExec({ gh: "offline", runs }), log, wait: () => {} });
    expect(calls.indexOf("git push origin")).toBeGreaterThan(calls.indexOf("git commit -m"));
    expect(calls.indexOf("gh run list")).toBeGreaterThan(calls.indexOf("git push origin"));
    expect(calls.indexOf("gh run download")).toBeGreaterThan(calls.lastIndexOf("gh run list"));
    expect(calls.indexOf("pnpm dist")).toBeGreaterThan(calls.indexOf("gh run download"));
    expect(calls.indexOf("git tag v0.0.2")).toBeGreaterThan(calls.indexOf("pnpm dist"));
    // The branch is pushed by name and the tag never is; a run for the commit already exists, so nothing is dispatched.
    expect(gitPushes).toEqual([["push", "origin", "main"]]);
    expect(dispatches).toEqual([]);
    // The mutant: download into the folder as it was. The last release's file would ride into this build.
    expect(calls).toContain("dist saw SHA256SUMS");
  });

  it("dispatches the Server tarball workflow on the branch when CI never starts a run for the commit", () => {
    const runs = [[], [], [], [], [{ databaseId: 78, status: "completed", conclusion: "success" }]];
    release({ root, argv: [], smoke: () => {}, exec: makeExec({ runs }), log, wait: () => {} });
    expect(dispatches).toEqual([["workflow", "run", "Server tarball", "--ref", "main"]]);
    expect(gitPushes).toEqual([["push", "origin", "main"]]);
    expect(calls.indexOf("pnpm dist")).toBeGreaterThan(calls.indexOf("gh workflow run"));
  });

  it("runs the workflow again when a later push cancelled the release's run, and waits for the new one", () => {
    const runs = [
      [{ databaseId: 77, status: "in_progress", conclusion: "" }],
      [{ databaseId: 77, status: "completed", conclusion: "cancelled" }],
      [{ databaseId: 77, status: "completed", conclusion: "cancelled" }],
      [{ databaseId: 79, status: "completed", conclusion: "success" }, { databaseId: 77, status: "completed", conclusion: "cancelled" }],
    ];
    release({ root, argv: [], smoke: () => {}, exec: makeExec({ runs }), log, wait: () => {} });
    expect(dispatches).toHaveLength(1);
    expect(calls).toContain("dist saw SHA256SUMS");
  });

  it.each([
    ["unauth", /gh is not signed in/],
    ["not-pushed", /not on origin/],
    ["behind", /not the same as origin\/main/],
    ["no-workflow", /server-tarball\.yml is not on main/],
    ["no-dispatch", /no workflow_dispatch/],
  ] as const)("a failed preflight (%s) stops before the version commit and any push", (failure, message) => {
    const before = realExec("git", ["log", "--oneline"], { cwd: root });
    expect(() => release({ root, argv: [], smoke: () => {}, exec: makeExec({ preflight: failure }), log, wait: () => {} })).toThrow(message);
    expect(gitPushes).toEqual([]);
    expect(dispatches).toEqual([]);
    expect(realExec("git", ["log", "--oneline"], { cwd: root })).toBe(before);
    expect(JSON.parse(readFileSync(join(root, "apps", "desktop", "package.json"), "utf8")).version).toBe("0.0.1");
  });

  it("a red Server tarball run stops the release before the build and the tag", () => {
    const runs = [[{ databaseId: 77, status: "completed", conclusion: "failure" }]];
    expect(() => release({ root, argv: [], smoke: () => {}, exec: makeExec({ runs }), log, wait: () => {} })).toThrow(/run 77.*failure/);
    expect(calls.some((c) => c.startsWith("pnpm dist"))).toBe(false);
    expect(realExec("git", ["tag", "--list"], { cwd: root }).trim()).toBe("");
  });

  it("an existing tag for the target version is refused up front", () => {
    realExec("git", ["tag", "v0.0.2"], { cwd: root });
    expect(() => release({ root, argv: [], smoke: () => {}, exec: makeExec({}), log, wait: () => {} })).toThrow(/v0\.0\.2 already exists/);
  });

  /**
   * The gate v1.4.0 did not have. That release shipped a server that could not start — `@xterm/
   * headless` is CJS and tsup left it external, so the bundle carried an import Node refuses at
   * load — and every check was green, because the suite, `tsc` and `pnpm build` all decline to RUN
   * the thing they produce. The first execution was the packaged app's.
   */
  it("a packaged server that will not boot stops the release before any commit or tag", () => {
    const before = realExec("git", ["log", "--oneline"], { cwd: root });
    expect(() => release({
      root, argv: [], exec: makeExec({ gh: "offline" }), log, wait: () => {},
      smoke: () => { throw new Error("the packaged server did not come up"); },
    })).toThrow(/did not come up/);
    expect(realExec("git", ["log", "--oneline"], { cwd: root }).split("\n").length).toBe(before.split("\n").length + 1); // the pushed release commit only
    expect(realExec("git", ["tag", "--list"], { cwd: root }).trim()).not.toContain("v0.0.2");
  });

  it("changelog entries only cover commits since the last tag", () => {
    const exec = makeExec({ gh: "offline" });
    release({ root, argv: [], exec, log, smoke: () => {}, wait: () => {} }); // v0.0.2 tagged
    writeFileSync(join(root, "next.txt"), "y");
    realExec("git", ["add", "-A"], { cwd: root });
    realExec("git", ["commit", "-q", "-m", "New work after the release (#18)"], { cwd: root });
    release({ root, argv: [], exec, log, smoke: () => {}, wait: () => {} }); // v0.0.3
    const cl = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    const v3 = cl.slice(cl.indexOf("## v0.0.3"), cl.indexOf("## v0.0.2"));
    expect(v3).toContain("New work after the release (#18)");
    expect(v3).not.toContain("Plan 13"); // already released in v0.0.2
  });
});

/**
 * The smoke gate's own machinery, against a stand-in server rather than the real bundle.
 *
 * It needs its own tests because its first two versions were both broken in ways nothing else could
 * see. One collected the child's output through `stdout.on("data")` while waiting synchronously — so
 * the event loop never turned, the handler never ran, and every release failed with empty output.
 * The other called `log` from a module-level function that had no `log` in scope, which threw only
 * on the SUCCESS path, where the first bug guaranteed it would never reach.
 */
describe("waiting for the Server tarball run", () => {
  const rows = (...runs: unknown[][]) => {
    const queue = [...runs];
    return () => JSON.stringify(queue.length > 1 ? queue.shift() : queue[0]);
  };
  const wait = (list: () => string, maxPolls = 5) => waitForServerTarball({
    root: ".", sha: "abcdef0123456789", branch: "main", log: () => {}, wait: () => {}, maxPolls,
    exec: (cmd: string, args: string[]) => {
      if (cmd === "git") return args[0] === "fetch" ? "" : `${tip}\n`;
      return args[0] === "workflow" ? "" : list();
    },
  });
  let tip = "abcdef0123456789";

  it("takes the newest run for the commit", () => {
    expect(serverTarballRun([{ databaseId: 3 }, { databaseId: 9 }, { databaseId: 5 }])).toEqual({ databaseId: 9 });
    expect(serverTarballRun([])).toBeNull();
  });
  it("polls through no run yet and in progress, then returns the green run's id", () => {
    expect(wait(rows([], [{ databaseId: 4, status: "queued" }], [{ databaseId: 4, status: "completed", conclusion: "success" }]))).toBe(4);
  });
  it("does not dispatch when the branch moved past the release commit, and says so", () => {
    tip = "fedcba9876543210";
    const dispatched: string[] = [];
    expect(() => wait(rows([], [], [], [], []), 10)).toThrow("release branch main moved: expected abcdef0123456789, found fedcba9876543210; nothing was dispatched");
    tip = "abcdef0123456789";
  });
  it("stops on a run that did not succeed, and gives up when none ever finishes", () => {
    expect(() => wait(rows([{ databaseId: 4, status: "completed", conclusion: "failure" }]))).toThrow(/run 4.*failure/);
    const cancelled = [4, 5, 6, 7].map((databaseId) => [{ databaseId, status: "completed", conclusion: "cancelled" }]);
    expect(() => wait(rows(...cancelled), 10)).toThrow(/cancelled 4 times/);
    expect(() => wait(rows([{ databaseId: 4, status: "in_progress" }]), 3)).toThrow(/no green Server tarball run/);
  });
});

describe("smokeTestPackagedServer", () => {
  const stubServer = (body: string) => {
    const root = tempDir("realm-smoke-test-");
    mkdirSync(join(root, "apps", "server", "dist"), { recursive: true });
    writeFileSync(join(root, "apps", "server", "dist", "main.js"), body);
    return root;
  };

  it("passes when the server reports ready, and says so through the injected log", () => {
    // THE MUTANT: collect the child's output with an async handler. Nothing arrives while the wait
    // blocks the loop, so this times out — which is exactly how the real gate failed.
    const root = stubServer(`console.log(JSON.stringify({ type: "ready", port: 8799 })); setInterval(() => {}, 1000);`);
    const lines: string[] = [];
    expect(() => smokeTestPackagedServer(root, (m: string) => lines.push(m))).not.toThrow();
    expect(lines.join(" ")).toContain("booted");
  });

  it("fails fast on a bundle that cannot load, and attaches what it printed", () => {
    // The v1.4.0 fault itself: a named import from a CommonJS module, which Node refuses at load.
    const root = stubServer(`import { Terminal } from "./cjs.cjs"; void Terminal;`);
    writeFileSync(join(root, "apps", "server", "dist", "cjs.cjs"), "module.exports = {};");
    let err: Error | undefined;
    try { smokeTestPackagedServer(root, () => {}, 20_000); } catch (e) { err = e as Error; }
    expect(err?.message).toMatch(/could not load/);
    // The output is attached, because a gate that only says "it did not come up" leaves whoever is
    // cutting the release to go and reproduce it by hand.
    expect(err?.message).toContain("SyntaxError");
  });

  it("refuses when there is no packaged server at all", () => {
    const root = tempDir("realm-smoke-empty-");
    expect(() => smokeTestPackagedServer(root, () => {}, 5_000)).toThrow(/no packaged server/);
  });
});
