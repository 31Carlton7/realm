import { mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { sessionEvent } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { keepOwnMedia, NAMED_ROOT_DEPTH, OWN_ROOT_DEPTH, REACH_EVENT_TYPES, sweepTurnMedia, toolEffect, turnSearchRoots, turnsReach, type TurnReach } from "./turn-media";

/** Counts the `realpath` calls the module makes. */
const realpathCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, realpath: ((path: string) => { realpathCalls.n++; return fs.realpath(path); }) as typeof fs.realpath };
});

const T0 = 1_700_000_000_000;
/** A file at `path` (folders made), its mtime set to `at`. */
function put(path: string, at: number, bytes = "x"): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, bytes);
  utimesSync(path, at / 1000, at / 1000);
}
const window = { from: T0, to: T0 + 10_000, max: 200 };
const bash = (command: string) => sessionEvent("tool_call", { toolUseId: "t1", name: "Bash", input: { command }, parentToolUseId: null });

describe("turnSearchRoots", () => {
  it("adds every folder a tool call named, outside the cwd, with ~ expanded", async () => {
    const home = realpathSync(tempDir("realm-home-"));
    mkdirSync(join(home, "work/realm"), { recursive: true });
    mkdirSync(join(home, "work/versed/content/decks"), { recursive: true });
    const roots = await turnSearchRoots({
      cwd: join(home, "work/realm"), spaceFolder: null, home,
      events: [bash("cd ~/work/versed/content/decks && node compose.mjs deck v1")],
    });
    expect(roots).toEqual([
      { path: join(home, "work/realm"), depth: OWN_ROOT_DEPTH, own: true },
      { path: join(home, "work/versed/content/decks"), depth: NAMED_ROOT_DEPTH, own: false },
    ]);
  });

  it("refuses the disk, the home and the home's Library, and folders that do not exist", async () => {
    const home = tempDir("realm-home-");
    mkdirSync(join(home, "Library"), { recursive: true });
    // THE mutant: no floor under a root. The Realm space has an environment at `/`; this would walk the disk.
    const roots = await turnSearchRoots({
      cwd: "/", spaceFolder: home, home,
      events: [bash(`ls ${home}/Library/ /tmp/ ${home}/nowhere/at/all`)],
    });
    expect(roots).toEqual([]);
  });

  it("refuses the whole disk by any name and the shared temp folders, but walks a folder inside one (#1259)", async () => {
    const home = realpathSync(tempDir("realm-home-"));
    const mine = realpathSync(tempDir("realm-mine-"));
    const temp = realpathSync(tmpdir());
    // THE mutant: the old two-segment floor, which let `/System/Volumes/Data` walk the disk three deep.
    const roots = await turnSearchRoots({
      cwd: null, spaceFolder: null, home,
      events: [bash(`df -h /System/Volumes/Data; ls /System/Volumes/ /private/ /tmp/ /private/tmp/ /var/folders/ ${temp}/ ${tmpdir()}/; ls /System/Volumes/Data${mine}`)],
    });
    expect(roots).toEqual([{ path: mine, depth: NAMED_ROOT_DEPTH, own: false }]);
  });
});

describe("keepOwnMedia", () => {
  const roots = [{ path: "/w/realm", depth: OWN_ROOT_DEPTH, own: true }, { path: "/shared", depth: NAMED_ROOT_DEPTH, own: false }];
  const files = ["/w/realm/out/a.png", "/shared/theirs/b.png", "/shared/mine/c.png"].map((path) => ({ path, size: 1 }));
  const turn = (reach: Partial<TurnReach> = {}): TurnReach => ({ own: [], said: [], named: [], files: [], writes: [], ...reach });
  const kept = async (named: string[], { r = roots, printed = [] as string[], theirFiles = [] as string[] } = {}) =>
    (await keepOwnMedia(files, r, turn(), async () => ({ turns: [turn({ named, files: theirFiles })], printed }))).map((f) => f.path);

  it("drops a file when another turn reaches it as closely and no write decides it, its own folder included (#1277)", async () => {
    // THE mutants: keeping everything (another space's screenshots listed), and skipping the own
    // roots (a session that only listed its space folder would take a render another session made there).
    expect(await kept(["/shared/theirs", "/w/realm"])).toEqual(["/shared/mine/c.png"]);
    expect(await kept(["/shared/theirs"])).toEqual(["/w/realm/out/a.png", "/shared/mine/c.png"]);
    expect(await kept(["/shared"])).toEqual(["/w/realm/out/a.png"]);
    expect(await kept([])).toEqual(files.map((f) => f.path));
  });

  it("keeps it when this turn named its folder more closely than the other turn did", async () => {
    // THE mutant: any overlap drops it, so the session writing screenshots loses them to one that
    // only listed the parent.
    expect(await kept(["/shared"], { r: [...roots, { path: "/shared/mine", depth: NAMED_ROOT_DEPTH, own: false }] }))
      .toEqual(["/w/realm/out/a.png", "/shared/mine/c.png"]);
  });

  it("keeps a file this turn's own input named while its write ran, even when another turn named its folder too (#1263, #1277)", async () => {
    const dir = realpathSync(tempDir("realm-named-"));
    const file = join(dir, "mine/c.png");
    mkdirSync(join(dir, "mine"));
    writeFileSync(file, "x");
    utimesSync(file, 1_700_000_000, 1_700_000_000);
    const keep = async (writes: TurnReach["writes"]) => (await keepOwnMedia(
      [{ path: file, size: 1 }], [{ path: dir, depth: NAMED_ROOT_DEPTH, own: false }], turn({ files: [file], writes }),
      async () => ({ turns: [turn({ named: [join(dir, "mine")] })], printed: [] }),
    )).map((f) => f.path);
    const running = { from: 1_700_000_000_000 - 1_000, to: 1_700_000_000_000 + 1_000, checkout: false, unknown: false };
    // THE mutant: the exact name not counted, so a writer ties with an `ls` of its folder and loses.
    expect(await keep([{ ...running, files: [file], dirs: [] }])).toEqual([file]);
    // THE mutant: the exact name counted with no write running at the mtime, so a Read of the file
    // after the fact reaches it more closely than the folder the other turn named.
    expect(await keep([])).toEqual([]);
    // THE mutant: the exact name counted when another call was the one running (a test run open while
    // the turn later Read the file), so a looker with any command open takes the picture.
    expect(await keep([{ ...running, files: [], dirs: [] }])).toEqual([]);
  });

  it("loses a file another turn's input named to that turn, when this turn reached only its folder", async () => {
    // THE mutant: another turn's named files not counted, so a looker ties with a writer whose tool is not one that counts.
    expect(await kept([], { theirFiles: ["/shared/mine/c.png"] })).toEqual(["/w/realm/out/a.png", "/shared/theirs/b.png"]);
  });

  it("does not lose a file to a folder another turn only printed, unless that folder is closer (#1263)", async () => {
    const deeper = [...roots, { path: "/shared/mine", depth: NAMED_ROOT_DEPTH, own: false }];
    // THE mutant: printed folders counted like named ones, so a `find` that prints the writer's folder takes its renders.
    expect(await kept([], { r: deeper, printed: ["/shared/mine"] })).toEqual(files.map((f) => f.path));
    // THE mutant: printed folders ignored, so a `mktemp -d` folder another turn wrote into is claimed by a parent's namer.
    expect(await kept([], { printed: ["/shared/mine"] })).toEqual(["/w/realm/out/a.png", "/shared/theirs/b.png"]);
  });

  it("does not take a sibling folder sharing a prefix as covering it", async () => {
    expect(await kept(["/shared/the"])).toEqual(files.map((f) => f.path));
  });

  it("does not ask for other turns' reach when the sweep found nothing", async () => {
    const reach = vi.fn(async () => ({ turns: [], printed: [] }));
    // THE mutant: the peer scan run for every settle, though nothing was found.
    expect(await keepOwnMedia([], roots, turn(), reach)).toEqual([]);
    expect(reach).not.toHaveBeenCalled();
  });
});

describe("turnsReach", () => {
  it("resolves the files a turn's tool inputs name, and not those only its replies or tools' output name", async () => {
    const home = realpathSync(tempDir("realm-home-"));
    const { turns: [turn] } = await turnsReach([{ cwd: "/w/realm", spaceFolder: null, events: [
      bash("screencapture -x ~/shots/1.png ./out/2.png"),
      sessionEvent("tool_result", { toolUseId: "t1", content: "/w/printed.png", isError: false }),
      sessionEvent("assistant_text", { messageId: "m1", text: "see /w/replied.png" }, T0),
      sessionEvent("assistant_text", { messageId: "m2", text: "still in /w/replied.png" }, T0 + 5_000),
    ] }], home);
    expect(turn!.files.sort()).toEqual([join(home, "shots/1.png"), "/w/realm/out/2.png"]);
    // And the same for the call that named them, alongside the folders it named.
    expect(turn!.writes.map((s) => [s.files.sort(), s.dirs.sort()])).toEqual([[[join(home, "shots/1.png"), "/w/realm/out/2.png"], [join(home, "shots"), "/w/realm/out"]]]);
    // THE mutant: keeping the time of a later reply naming the same folder.
    expect(turn!.said).toEqual([{ dir: "/w", at: T0 }]);
  });

  it("covers another turn's folders named in its commands, printed by its tools and in its cwd, but not the disk or the home", async () => {
    const home = realpathSync(tempDir("realm-home-"));
    const reach = await turnsReach([{
      cwd: "/w/other", spaceFolder: home,
      events: [
        bash("cd / && ls ~ && screencapture -x /System/Volumes/Data/private/tmp/shots-1/a.png"),
        sessionEvent("tool_result", { toolUseId: "t1", content: "/var/folders/xy/T/tmp.Ab12/\n", isError: false }),
      ],
    }], home);
    // THE mutant: reading only tool inputs, when a `mktemp -d` folder is named only in its output.
    expect(reach.turns[0]!.named.sort()).toEqual(["/private/tmp/shots-1", "/w/other"]);
    expect(reach.printed).toEqual(["/var/folders/xy/T/tmp.Ab12"]);
  });

  it("resolves each folder once however many turns and events name it (#1263)", async () => {
    const home = realpathSync(tempDir("realm-home-"));
    const events = Array.from({ length: 50 }, (_, i) => i % 2 ? bash("ls /w/a /w/b/c.png")
      : sessionEvent("tool_result", { toolUseId: "t1", content: "/w/a/x.png", isError: false }));
    const turns = Array.from({ length: 8 }, () => ({ cwd: "/w/shared", spaceFolder: null, events }));
    realpathCalls.n = 0;
    const reach = await turnsReach(turns, home);
    // THE mutants: one realpath per path per event per turn; one more for a folder both named and printed.
    expect(realpathCalls.n).toBe(4);
    expect(reach.turns.map((t) => t.named.sort())).toEqual(Array(8).fill(["/w/a", "/w/b", "/w/shared"]));
  });

  it("lets the event loop run between one turn and the next", async () => {
    const home = realpathSync(tempDir("realm-home-"));
    let ranBetween = false;
    let readAfter = false;
    setImmediate(() => { ranBetween = true; });
    const events = [bash("ls /w/a")];
    await turnsReach([
      { cwd: "/w/one", spaceFolder: null, events },
      { cwd: "/w/two", spaceFolder: null, get events() { readAfter = ranBetween; return events; } },
    ], home);
    expect(readAfter).toBe(true);
  });
});

describe("the events a turn's reach is read from", () => {
  it("are every type this module looks at", () => {
    // A type compared here but missing from REACH_EVENT_TYPES would never reach it from the log.
    const source = readFileSync(new URL("./turn-media.ts", import.meta.url), "utf8");
    const compared = new Set([...source.matchAll(/\.type [!=]== "(\w+)"/g)].map((m) => m[1]));
    expect([...compared].sort()).toEqual([...REACH_EVENT_TYPES].sort());
  });

  it("are enough: the types left out change no turn's reach", async () => {
    const home = realpathSync(tempDir("realm-home-"));
    const events = [
      sessionEvent("user_message", { text: "render the chart into /w/asked/chart.png", attachments: [] }),
      sessionEvent("status", { status: "running" }),
      bash("node render.mjs --out /w/kept/chart.png"),
      sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: { command: "node render.mjs --out /w/asked" }, title: "Allow Bash?", suggestions: [], toolUseId: "t1" }),
      sessionEvent("tool_result", { toolUseId: "t1", content: "wrote /w/printed/chart.png", isError: false }),
      sessionEvent("assistant_text", { messageId: "m1", text: "Saved it in /w/said." }),
      sessionEvent("status", { status: "idle" }),
    ];
    const read = events.filter((e) => (REACH_EVENT_TYPES as readonly string[]).includes(e.type));
    expect(read).toHaveLength(3);
    expect(await turnsReach([{ cwd: "/w/realm", spaceFolder: null, events: read }], home))
      .toEqual(await turnsReach([{ cwd: "/w/realm", spaceFolder: null, events }], home));
  });
});

describe("sweepTurnMedia", () => {
  it("finds a picture made in a folder outside the cwd, inside the turn's window", async () => {
    const home = realpathSync(tempDir("realm-home-"));
    const cwd = join(home, "realm");
    mkdirSync(cwd, { recursive: true });
    put(join(home, "versed/decks/deck/v1/01.png"), T0 + 5_000);
    const roots = await turnSearchRoots({ cwd, spaceFolder: null, home, events: [bash(`cd ${home}/versed/decks && node compose.mjs deck v1`)] });
    // THE mutant: sweeping the cwd only — the shape of the bug that hid the deck.
    expect(await sweepTurnMedia(roots, window)).toEqual({ files: [{ path: join(home, "versed/decks/deck/v1/01.png"), size: 1 }], total: 1 });
  });

  it("ignores a picture older than the turn, and anything that is not media", async () => {
    const dir = tempDir("realm-sweep-");
    put(join(dir, "old.png"), T0 - 2_500);
    put(join(dir, "deck.json"), T0 + 1_000);
    put(join(dir, "notes.md"), T0 + 1_000);
    put(join(dir, "edge.png"), T0 - 1_500); // inside the slack
    put(join(dir, "clip.mp4"), T0 + 11_000); // a render finishing as the settle lands
    // THE mutants: no window check (old.png), and no media filter (deck.json, notes.md).
    const { files } = await sweepTurnMedia([{ path: dir, depth: 2 }], window);
    expect(files.map((f) => f.path)).toEqual([join(dir, "clip.mp4"), join(dir, "edge.png")]);
  });

  it("lists the newest up to the cap, and says how many there were", async () => {
    const dir = tempDir("realm-sweep-");
    for (let i = 0; i < 5; i++) put(join(dir, `0${i}.png`), T0 + i * 1_000);
    // THE mutant: an unbounded list.
    const { files, total } = await sweepTurnMedia([{ path: dir, depth: 0 }], { ...window, max: 2 });
    expect(files.map((f) => f.path)).toEqual([join(dir, "04.png"), join(dir, "03.png")]);
    expect(total).toBe(5);
  });

  it("skips hidden folders and ones a fetch or a build fills, and stops at the depth it was given", async () => {
    const dir = tempDir("realm-sweep-");
    put(join(dir, "node_modules/pkg/x.png"), T0 + 1);
    put(join(dir, ".git/x.png"), T0 + 1);
    put(join(dir, "Pods/x.png"), T0 + 1);
    put(join(dir, "a/b/deep.png"), T0 + 1);
    put(join(dir, "a/near.png"), T0 + 1);
    // THE mutant: losing the hidden-dir skip.
    const { files } = await sweepTurnMedia([{ path: dir, depth: 1 }], window);
    expect(files.map((f) => f.path)).toEqual([join(dir, "a/near.png")]);
  });

  it("reads a folder two roots reach once", async () => {
    const dir = tempDir("realm-sweep-");
    put(join(dir, "v1/01.png"), T0 + 1);
    const { files, total } = await sweepTurnMedia([{ path: dir, depth: 2 }, { path: join(dir, "v1"), depth: 3 }], window);
    expect(files).toHaveLength(1);
    expect(total).toBe(1);
  });

  it("gives up at its deadline, keeping what it found", async () => {
    const dir = tempDir("realm-sweep-");
    put(join(dir, "a/01.png"), T0 + 1);
    put(join(dir, "b/02.png"), T0 + 1);
    let clock = 0;
    // Each read of the clock moves it on a second: the budget runs out partway through the walk.
    const { files } = await sweepTurnMedia([{ path: dir, depth: 2 }], { ...window, now: () => (clock += 400) });
    expect(files.length).toBeLessThan(2);
  });
});

describe("toolEffect", () => {
  it("knows Realm's tools that save a file by the names Claude and Codex give them", () => {
    // THE mutant: only the shell and edit tools counted, so a saved simulator screenshot loses its tie to an `ls`.
    for (const name of ["mcp__realm__realm-simulator__simulator_screenshot", "realm.realm-simulator__simulator_screenshot"]) {
      expect(toolEffect(name, undefined, { simulatorId: "s", save: true })).toBe("writes");
      expect(toolEffect(name, undefined, { simulatorId: "s" })).toBe("looks");
    }
    for (const name of ["mcp__realm__realm-browser__browser_download", "realm.realm-memory__memory_write_file", "mcp__realm__realm-computer__computer_do", "image_generation"]) {
      expect(toolEffect(name, undefined, {})).toBe("writes");
    }
  });

  it("says a tool only looks when it is one Realm knows reads, and unknown otherwise", () => {
    for (const name of ["mcp__realm__realm-browser__browser_screenshot", "realm.realm-computer__computer_snapshot", "mcp__realm__realm-agent__agent_wait", "Read", "WebSearch"]) {
      expect(toolEffect(name, undefined, {})).toBe("looks");
    }
    // THE mutant: any tool that is not a shell or an edit taken as a reader, so its picture goes to whoever ran `ls`.
    for (const name of ["mcp__charts__render_chart", "realm.realm-new__new_tool", "Task", "dynamicToolCall"]) {
      expect(toolEffect(name, undefined, {})).toBe("unknown");
    }
    expect(toolEffect("Run the script", "execute", {})).toBe("writes");
    expect(toolEffect("Move shot.png", "move", {})).toBe("writes");
    expect(toolEffect("Read notes.md", "read", {})).toBe("looks");
    expect(toolEffect("Do something", "other", {})).toBe("unknown");
  });

  it("calls a shell command made only of looking programs a look, and anything else a possible writer", () => {
    const shell = (command: string) => toolEffect("Bash", undefined, { command });
    const looks = ["file chart.png", "ls -la out | head -3", "cd out && stat chart.png; wc -c chart.png", "sips -g pixelWidth chart.png", "mdls chart.png", "open chart.png",
      "exiftool chart.png", "exiftool -Title chart.png", "tail x.log", "ls 2>&1 && file chart.png", "find . -name '*.png' -print", "less chart.txt", "open -R chart.png"];
    expect(looks.filter((command) => shell(command) !== "looks")).toEqual([]);
    // THE mutants: a redirect, a copy, a script, an unknown program, a sips edit, a find -exec, a substitution,
    // a writer after `;` or a lone `&`, an exiftool write, and a looker's flag that writes or runs something.
    const writes = ["file chart.png > out.txt", "cp chart.png b.png", "node render.mjs", "screencapture -x chart.png", "file chart.png && node r.mjs",
      "sips -s format jpeg chart.png --out b.jpg", "find . -name '*.png' -exec rm {} ;", "cat $(node r.mjs)", "exiftool -all= chart.png", "ls | tee list.txt",
      "ls; node r.mjs", "ls & touch x.png", "ls & python gen.py",
      "exiftool -XMP:Title=x chart.png", "exiftool \"-Comment=hello world\" chart.png", "exiftool -tagsFromFile a.png chart.png",
      "exiftool -w txt chart.png", "exiftool -W %f.txt chart.png", "exiftool -o out/ chart.png", "exiftool -geotag track.gpx chart.png",
      "find . -fls list.txt", "find . -fprint list.txt", "rg --pre ./conv.sh png", "rg --pre=./conv.sh png", "less -o log.txt chart.txt", "less -O log.txt chart.txt",
      "open run.command", "open ./build.sh", "open Tool.app", "open fix.tool",
      "open 'run.command'", "exiftool \"-tagsFromFile\" a.png chart.png"];
    expect(writes.filter((command) => shell(command) !== "writes")).toEqual([]);
    expect(toolEffect("Run it", "execute", { command: "file chart.png" })).toBe("looks");
  });
});
