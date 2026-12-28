import { AGENT_VIEW_LIVE_LIST_MAX, liveText, type AgentViewLiveTests } from "@realm/contracts";

/**
 * The latest test run of a session, read from its own command items: the command line says whether it
 * was a test run and which runner, the output says how it went. Realm keeps no other record of one.
 *
 * Pure, and it never guesses: an output it cannot read gives null counts and the verdict of the
 * command's exit alone.
 */

export type CommandRun = { command: string; output: string | null; isError: boolean; startedAt: number; endedAt: number | null };

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;
/** Words that run the next word: a package manager, a launcher. */
const LAUNCHERS = new Set(["npx", "pnpx", "bunx", "exec", "dlx", "env", "time", "nice", "command"]);
const MANAGERS = new Set(["pnpm", "npm", "yarn", "bun", "uv", "poetry", "pipenv", "hatch", "pdm"]);

/**
 * The runner a command line runs, or null when it is not a test run. Each part between `&&`, `||` and
 * `;` is read from its first word, after environment assignments and launchers, and only the first
 * command of a pipe: `grep vitest log` and `cat test.log` are not test runs, `pnpm vitest run | tail` is.
 */
export function testRunner(command: string): string | null {
  for (const part of command.split(/&&|\|\||;|\n/)) {
    const words = (part.split(/(?<!\|)\|(?!\|)/)[0] ?? "").trim().split(/\s+/).filter(Boolean);
    while (words.length && (ENV_ASSIGNMENT.test(words[0]!) || LAUNCHERS.has(words[0]!))) words.shift();
    let manager: string | null = null;
    if (words.length && MANAGERS.has(words[0]!)) {
      manager = words.shift()!;
      while (words[0]?.startsWith("-") || words[0] === "run" || words[0] === "exec" || words[0] === "dlx") {
        const w = words.shift()!;
        // A filter's value: `pnpm --filter app test`.
        if (/^--?(filter|F|C|dir|prefix|workspace|w)$/.test(w)) words.shift();
      }
    }
    if ((words[0] === "python" || words[0] === "python3") && words[1] === "-m") words.splice(0, 2);
    const [first, second] = [words[0] ?? "", words[1] ?? ""];
    const bin = first.split("/").at(-1)!;
    if (bin === "vitest" || bin === "jest" || bin === "pytest" || bin === "py.test") return bin === "py.test" ? "pytest" : bin;
    if (bin === "go" && second === "test") return "go test";
    if (bin === "cargo" && (second === "test" || second === "nextest")) return `cargo ${second}`;
    if (bin === "swift" && second === "test") return "swift test";
    if (bin === "xcodebuild" && words.some((w) => w === "test" || w === "test-without-building")) return "xcodebuild";
    if (manager && (first === "test" || first === "t" || /^test(:|$)/.test(first))) return `${manager} test`;
  }
  return null;
}

type Counts = { passed: number | null; failed: number | null; skipped: number | null; failing: string[]; runner?: string };

const num = (s: string | undefined) => (s === undefined ? 0 : Number(s));

/** Counts and failing names from a runner's own summary, or null when the output has none Realm knows. */
export function readTestOutput(output: string): Counts | null {
  // eslint-disable-next-line no-control-regex
  const text = output.replace(/\u001b\[[0-9;]*m/g, "");
  const lines = text.split(/\r?\n/);
  const names = (re: RegExp, at = 1) => [...new Set(lines.map((l) => re.exec(l)?.[at]?.trim()).filter((n): n is string => !!n))];

  // vitest: " Tests  2 failed | 10 passed | 1 skipped (13)"
  const vitest = lines.findLast((l) => /^\s*Tests\s{2,}.*\(\d+\)\s*$/.test(l));
  if (vitest) {
    const c = (w: string) => num(new RegExp(`(\\d+) ${w}`).exec(vitest)?.[1]);
    return { runner: "vitest", passed: c("passed"), failed: c("failed"), skipped: c("skipped") + c("todo"),
      failing: names(/^\s*(?:FAIL|×|✗)\s+(\S+\.\w+ > .+?)(?:\s+\d+m?s)?$/) };
  }
  // jest: "Tests:       1 failed, 2 skipped, 5 passed, 8 total"
  const jest = lines.findLast((l) => /^Tests:\s+.*\d+ total/.test(l));
  if (jest) {
    const c = (w: string) => num(new RegExp(`(\\d+) ${w}`).exec(jest)?.[1]);
    return { runner: "jest", passed: c("passed"), failed: c("failed"), skipped: c("skipped") + c("todo"),
      failing: names(/^\s*● (.+?)\s*$/).filter((n) => !/^Test suite failed to run/.test(n)) };
  }
  // pytest: "==== 1 failed, 3 passed, 1 skipped in 0.12s ====" (or "no tests ran")
  const pytest = lines.findLast((l) => /^=+ .*\b(passed|failed|skipped|error|errors|no tests ran)\b.* in [\d.]+s.* =+$/.test(l));
  if (pytest) {
    const c = (w: string) => num(new RegExp(`(\\d+) ${w}`).exec(pytest)?.[1]);
    return { runner: "pytest", passed: c("passed"), failed: c("failed") + c("errors?"), skipped: c("skipped"),
      failing: names(/^(?:FAILED|ERROR) (\S+)/) };
  }
  // cargo test: "test result: FAILED. 3 passed; 1 failed; 0 ignored; ..." once per test binary.
  const cargo = lines.filter((l) => /^test result: \w+\. \d+ passed; \d+ failed; \d+ ignored/.test(l));
  if (cargo.length) {
    const sum = (w: string) => cargo.reduce((n, l) => n + num(new RegExp(`(\\d+) ${w}`).exec(l)?.[1]), 0);
    return { runner: "cargo test", passed: sum("passed"), failed: sum("failed"), skipped: sum("ignored"),
      failing: names(/^test (\S+) \.\.\. FAILED$/) };
  }
  // XCTest, from swift test or xcodebuild: "Executed 5 tests, with 1 test skipped and 1 failure (0 unexpected) in ..."
  const xc = lines.findLast((l) => /Executed \d+ tests?, with /.test(l));
  if (xc) {
    const total = num(/Executed (\d+) test/.exec(xc)?.[1]);
    const failed = num(/(\d+) failures?/.exec(xc)?.[1]);
    const skipped = num(/(\d+) tests? skipped/.exec(xc)?.[1]);
    return { passed: total - failed - skipped, failed, skipped,
      failing: names(/Test Case '(?:-\[)?([^'\]]+)\]?' failed/) };
  }
  // Swift Testing: "✔ Test run with 4 tests passed after 0.01 seconds." / "✘ Test run with 4 tests failed after ... with 2 issues."
  const st = lines.findLast((l) => /Test run with \d+ tests? (passed|failed)/.test(l));
  if (st) {
    const total = num(/with (\d+) tests?/.exec(st)?.[1]);
    const failing = names(/✘ Test (\S+\(\)) (?:failed|recorded an issue)/);
    const failed = /passed/.test(st) ? 0 : failing.length || null;
    return { passed: failed === null ? null : total - failed, failed, skipped: null, failing };
  }
  // go test: "--- FAIL: TestX (0.00s)"; with -v every test has a line, without it only failures do.
  const goFail = names(/^\s*--- FAIL: (\S+)/);
  const goPass = lines.filter((l) => /^\s*--- PASS: /.test(l)).length;
  const goSkip = lines.filter((l) => /^\s*--- SKIP: /.test(l)).length;
  const verbose = lines.some((l) => /^=== RUN\s/.test(l));
  if (goFail.length || goPass || /^(ok|FAIL)\s+\S+\s+[\d.]+s/m.test(text)) {
    return { runner: "go test", passed: verbose ? goPass : null, failed: goFail.length, skipped: verbose ? goSkip : null, failing: goFail };
  }
  return null;
}

/** The value a view following "tests" sees for the latest test run among `runs`, oldest first. */
export function latestTestRun(runs: readonly CommandRun[]): AgentViewLiveTests {
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]!;
    const runner = testRunner(run.command);
    if (!runner) continue;
    const base = { command: liveText(runner), startedAt: run.startedAt, endedAt: run.output === null ? null : run.endedAt };
    if (run.output === null) return { ...base, state: "running", passed: null, failed: null, skipped: null, failing: [] };
    const read = readTestOutput(run.output);
    const failing = (read?.failing ?? []).slice(0, AGENT_VIEW_LIVE_LIST_MAX).map(liveText);
    const failed = run.isError || (read?.failed ?? 0) > 0;
    // "pnpm test" names no runner; its output does.
    const name = read?.runner && /^(pnpm|npm|yarn|bun|uv|poetry|pipenv|hatch|pdm) test$/.test(runner) ? read.runner : runner;
    return { ...base, command: liveText(name),
      state: failed ? "failed" : "passed", passed: read?.passed ?? null, failed: read?.failed ?? null, skipped: read?.skipped ?? null, failing };
  }
  return { state: "none", passed: null, failed: null, skipped: null, command: null, startedAt: null, endedAt: null, failing: [] };
}
