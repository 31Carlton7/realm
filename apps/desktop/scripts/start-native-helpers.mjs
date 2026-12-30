// Starts each Swift helper in <dir> the way the app would, with a request that reads nothing and asks
// for no permission, and prints whether it ran. dyld does not refuse a binary for its minos alone, but
// one that links a Swift library this macOS lacks never reaches its own code: dyld aborts it at launch
// and says why on stderr, as v2.12.0's scrollphase and phonescreen did on macOS 15.
//
//   node scripts/start-native-helpers.mjs <dir>
//
// Exits 1 when any helper did not start. With GITHUB_STEP_SUMMARY set, the table is written there too.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { release } from "node:os";
import { join } from "node:path";

/** Five of Apple's symbols every supported macOS has, then a name none has. */
const SYMBOLS = ["house.fill", "gearshape", "star.fill", "chevron.right", "magnifyingglass"];
const NOT_A_SYMBOL = "realm.not.a.symbol";

/**
 * symboldraw's answers, read as the server reads them: each of SYMBOLS a PNG mask of 128 pixels to the em
 * of its box (SymbolDraw.swift's PIXELS_PER_EM), a box and baseline of a sensible size, and null for NOT_A_SYMBOL.
 * Returns what is wrong, or null.
 */
function symbolAnswers(stdout) {
  const answers = new Map(stdout.trim().split("\n").filter(Boolean).map((line) => { const a = JSON.parse(line); return [a.id, a.symbol]; }));
  const problems = [];
  SYMBOLS.forEach((name, id) => {
    const s = answers.get(id);
    if (!s) { problems.push(`${name} not drawn`); return; }
    const png = Buffer.from(s.png, "base64");
    const wide = png.readUInt32BE(16), tall = png.readUInt32BE(20);
    const fits = (n, lo, hi) => typeof n === "number" && n >= lo && n <= hi;
    if (png.toString("latin1", 1, 4) !== "PNG") problems.push(`${name} is not a PNG`);
    else if (!fits(s.w, 0.3, 2.5) || !fits(s.h, 0.5, 2) || !fits(s.baseline, 0, 0.6)) problems.push(`${name} is ${s.w}×${s.h} em, baseline ${s.baseline}`);
    else if (Math.abs(wide - s.w * 128) > 2 || Math.abs(tall - s.h * 128) > 2) problems.push(`${name}'s mask is ${wide}×${tall} for ${s.w}×${s.h} em`);
  });
  if (answers.get(SYMBOLS.length) !== null) problems.push(`${NOT_A_SYMBOL} was not null`);
  return problems.length ? problems.join("; ") : null;
}

/** binary → how to start it, and the exits that mean its own code ran; `check`, what its answer must be. */
const STARTS = {
  // Quits when stdin closes; 2 when macOS refuses the event tap, which a runner without Input Monitoring may.
  scrollphase: { args: [], input: "", exits: [0, 2] },
  axhelper: { args: [], input: '{"id":1,"method":"ping"}\n', exits: [0] },
  phonescreen: { args: ["status"], exits: [0] },
  deviceowner: { args: ["can"], exits: [0] },
  // Both refuse a call without arguments before touching the Keychain.
  policystamp: { args: [], exits: [2] },
  realmkeychain: { args: [], exits: [2] },
  // Prints the power state once and quits when stdin closes.
  backdropstate: { args: [], input: "", exits: [0] },
  // Reads who holds the microphone from Core Audio's properties, which needs no permission, and quits
  // when stdin closes. The calendar mode is left alone: it would read the runner's calendar access.
  meetingwatch: { args: ["calls"], input: "", exits: [0] },
  // Its mode that makes no event tap: it reads nothing here and quits when stdin closes.
  realmkeys: { args: ["decide"], input: "", exits: [0] },
  // Measures nothing for an empty list of queries.
  videometadata: { args: [], exits: [64] },
  diskusage: { args: [], input: '{"queries":[]}', exits: [0] },
  // Draws in memory and asks for no permission; quits when stdin closes.
  symboldraw: {
    args: [], exits: [0], check: symbolAnswers,
    input: [...SYMBOLS, NOT_A_SYMBOL].map((name, id) => JSON.stringify({ id, name, weight: id % 2 ? "bold" : "regular" })).join("\n") + "\n",
  },
};

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node scripts/start-native-helpers.mjs <dir>");
  process.exit(64);
}

const macos = spawnSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).stdout.trim();
const rows = [];
for (const [binary, start] of Object.entries(STARTS)) {
  const path = join(dir, binary);
  if (!existsSync(path)) {
    rows.push({ binary, started: false, exit: "missing", message: "" });
    continue;
  }
  const run = spawnSync(path, start.args, { input: start.input ?? "", encoding: "utf8", timeout: 20_000 });
  const exit = run.signal ?? run.status;
  let message = run.stderr.trim().split("\n").filter(Boolean).slice(0, 3).join(" / ");
  let started = start.exits.includes(run.status) && !/dyld/.test(run.stderr);
  if (started && start.check) {
    let wrong;
    try { wrong = start.check(run.stdout); } catch (e) { wrong = `unreadable answer: ${e.message}`; }
    if (wrong) { started = false; message = [message, wrong].filter(Boolean).join(" / "); }
  }
  rows.push({ binary, started, exit, message });
}

const lines = [
  `macOS ${macos} (Darwin ${release()}), helpers from ${dir}`,
  "",
  "| helper | started | exit | stderr |",
  "| --- | --- | --- | --- |",
  ...rows.map((r) => `| ${r.binary} | ${r.started ? "yes" : "**no**"} | ${r.exit} | ${r.message.replaceAll("|", "\\|")} |`),
];
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n\n`);
if (rows.some((r) => !r.started)) process.exit(1);
