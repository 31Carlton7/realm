import { AGENT_VIEW_LIVE_LIST_MAX, liveText, type AgentViewLiveTests } from "@realm/contracts";

/**
 * The latest test run of a session, read from its own command items: the command line says whether it
 * was a test run and which runner, the output says how it went. Realm keeps no other record of one.
 *
 * Pure, and it never guesses: a run is "passed" or "failed" only when the runner's summary says so, or
 * when the exit Realm saw is the test command's own. Anything else is "unknown".
 */

export type CommandRun = {
  command: string; output: string | null; isError: boolean; startedAt: number; endedAt: number | null;
  /** Sent to the background (Claude's `run_in_background`): its result says only that it started. */
  background?: boolean;
};

type Segment = {
  words: string[];
  /** The operator after it: "&&", "||", "|", ";", "&", or "" at the end. */
  op: string;
  /** Led by `!`, `if`, `while`, `do` and the like: the line's exit is not this command's own. */
  compound?: boolean;
};

/** Words that open or continue a compound command; the command after them is read as any other. */
const KEYWORDS = new Set(["!", "{", "if", "then", "elif", "else", "while", "until", "do"]);

/** The index just past the `)` that closes the `(` before `from`, counting nested ones and skipping quotes. */
function closeParen(command: string, from: number): number {
  let depth = 1;
  for (let i = from; i < command.length; i++) {
    const c = command[i]!;
    if (c === "\\") i++;
    else if (c === "'") {
      const close = command.indexOf("'", i + 1);
      i = close === -1 ? command.length : close;
    }
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i + 1;
  }
  return command.length;
}

/**
 * A command line cut into simple commands, as a shell would: quotes keep their text one word (so
 * `git commit -m "x; pnpm test"` is one command), `$(...)` and backticks stay inside their word, a
 * heredoc's body is not read, and `(`, `)` group without changing what runs. The operator after each
 * command is kept, since it decides whether the line's exit is that command's.
 */
function segments(command: string): Segment[] {
  const out: Segment[] = [];
  let words: string[] = [];
  let word = "";
  let inWord = false;
  /** Heredocs opened on this line, whose bodies start at the next newline: [delimiter, tabs stripped]. */
  let heredocs: [string, boolean][] = [];
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endSegment = (op: string) => {
    endWord();
    let compound = false;
    while (words.length && KEYWORDS.has(words[0]!)) {
      words.shift();
      compound = true;
    }
    if (words.length) out.push({ words, op, ...(compound ? { compound } : {}) });
    else if (out.length && op) out[out.length - 1]!.op = op;
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === "'") {
      const close = command.indexOf(c, i + 1);
      const end = close === -1 ? command.length : close;
      word += command.slice(i + 1, end);
      inWord = true;
      i = end;
    } else if (c === '"') {
      // Inside double quotes a backslash escapes only these: \" \\ \$ \` and a newline.
      for (i++; i < command.length && command[i] !== '"'; i++) {
        if (command[i] === "\\" && '"\\$`\n'.includes(command[i + 1] ?? "")) i++;
        word += command[i];
      }
      inWord = true;
    } else if (c === "\\" && i + 1 < command.length) {
      word += command[++i];
      inWord = true;
    } else if (c === "$" && command[i + 1] === "(") {
      const end = closeParen(command, i + 2);
      word += command.slice(i, end);
      inWord = true;
      i = end - 1;
    } else if (c === "`") {
      const close = command.indexOf("`", i + 1);
      const end = close === -1 ? command.length : close;
      word += command.slice(i, end + 1);
      inWord = true;
      i = end;
    } else if (command.startsWith("<<<", i)) {
      // A here-string: its word is text on this line.
      endWord();
      i += 2;
    } else if (command.startsWith("<<", i)) {
      // `<<EOF`, `<<'EOF'`, `<<"EOF"`, `<<-EOF`: the lines after this one, up to the delimiter, are text.
      const m = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([^\s;&|<>()]+))/.exec(command.slice(i));
      if (m) {
        endWord();
        heredocs.push([m[2] ?? m[3] ?? m[4]!, m[1] === "-"]);
        i += m[0].length - 1;
      } else word += c;
    } else if (c === " " || c === "\t" || c === "(" || c === ")") endWord();
    else if (c === "\n" || c === ";") {
      endSegment(";");
      if (c === "\n" && heredocs.length) {
        for (const [delimiter, tabs] of heredocs) {
          for (;;) {
            const next = command.indexOf("\n", i + 1);
            const line = command.slice(i + 1, next === -1 ? command.length : next);
            i = next === -1 ? command.length : next;
            if ((tabs ? line.replace(/^\t+/, "") : line) === delimiter || next === -1) break;
          }
        }
        heredocs = [];
      }
    } else if (c === "&" && (command[i + 1] === ">" || command[i - 1] === ">")) {
      // `2>&1`, `&>file`: a redirection, not an operator.
      word += c;
      inWord = true;
    } else if (c === "&" || c === "|") {
      const two = command[i + 1] === c;
      endSegment(two ? c + c : c);
      if (two) i++;
    } else {
      word += c;
      inWord = true;
    }
  }
  endSegment("");
  return out.flatMap((seg) => {
    // A shell started with a script, as Codex runs every command: `/bin/zsh -lc 'pnpm vitest run'`.
    const [sh, flag, script] = seg.words;
    if (sh && /^(ba|z|da|k)?sh$/.test(sh.split("/").at(-1)!) && flag && /^-[a-z]*c[a-z]*$/.test(flag) && script !== undefined) {
      const inner = segments(script);
      if (inner.length) inner[inner.length - 1]!.op = seg.op;
      return seg.compound ? inner.map((s) => ({ ...s, compound: true })) : inner;
    }
    return [seg];
  });
}

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** Words that run the words after them: the options of theirs that take a value, and how many plain words they take first. */
const LAUNCHERS: Record<string, { valued?: RegExp; positional?: number }> = {
  npx: { valued: /^(-p|--package|-c|--call)$/ }, pnpx: {}, bunx: {}, exec: { valued: /^-a$/ }, command: {},
  env: { valued: /^(-u|--unset|-C|--chdir|-S)$/ }, time: { valued: /^(-o|-f)$/ }, nice: { valued: /^(-n|--adjustment)$/ },
  timeout: { valued: /^(-s|--signal|-k|--kill-after)$/, positional: 1 }, stdbuf: { valued: /^(-i|-o|-e)$/ },
  caffeinate: { valued: /^(-t|-w)$/ }, "xvfb-run": { valued: /^(-n|-s|-f|-e|-p)$/ },
};
/** Options that make a runner list, build or describe its tests without running them. */
const NO_RUN = /^(--version|-V|--help|-h|--collect-only|--co|--no-run|--listTests|--list-tests|--showConfig)$/;
const MANAGERS = new Set(["pnpm", "npm", "yarn", "bun", "uv", "poetry", "pipenv", "hatch", "pdm"]);

/** The runner one simple command runs, or null. */
function runnerOf(input: readonly string[]): string | null {
  const words = [...input];
  for (;;) {
    while (words.length && ENV_ASSIGNMENT.test(words[0]!)) words.shift();
    const launcher = LAUNCHERS[words[0]?.split("/").at(-1) ?? ""];
    if (!launcher) break;
    words.shift();
    while (words[0]?.startsWith("-")) if (launcher.valued?.test(words.shift()!)) words.shift();
    words.splice(0, launcher.positional ?? 0);
  }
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
  // `vitest --version`, `vitest list`, `pytest --collect-only`, `cargo test --no-run`: they run no tests.
  const args = words.slice(1);
  if (args.some((w) => NO_RUN.test(w)) || (bin === "vitest" && args[0] === "list") || (bin === "go" && args.some((w) => w === "-c" || w === "-list" || w.startsWith("-list=")))) return null;
  if (bin === "vitest" || bin === "jest" || bin === "pytest" || bin === "py.test") return bin === "py.test" ? "pytest" : bin;
  if (bin === "go" && second === "test") return "go test";
  if (bin === "cargo" && (second === "test" || second === "nextest")) return `cargo ${second}`;
  if (bin === "swift" && second === "test") return "swift test";
  if (bin === "xcodebuild" && words.some((w) => w === "test" || w === "test-without-building")) return "xcodebuild";
  if (manager && (first === "test" || first === "t" || /^test(:|$)/.test(first))) return `${manager} test`;
  return null;
}

/**
 * The test run a command line holds, or null when it holds none. Each simple command is read from its
 * first word, after environment assignments and launchers (`timeout 60`, `nice -n 5`, `npx -y`), and a
 * shell's `-c` script is read as a line of its own. Only the first command of a pipe counts: `grep
 * vitest log` and `cat test.log` are not test runs, `pnpm vitest run | tail` is.
 *
 * `ownExit` is whether the line's exit is the test command's: it is alone, or last in an `&&` chain,
 * with no pipe, `;`, `||`, `&`, `!`, loop or condition anywhere.
 */
export function testCommand(command: string): { runner: string; ownExit: boolean } | null {
  const segs = segments(command);
  for (let i = 0; i < segs.length; i++) {
    if (i > 0 && segs[i - 1]!.op === "|") continue;
    const runner = runnerOf(segs[i]!.words);
    if (!runner) continue;
    const last = segs.length - 1;
    return { runner, ownExit: i === last && segs.every((s, j) => !s.compound && s.op === (j === last ? "" : "&&")) };
  }
  return null;
}

/** The runner a command line runs, or null when it is not a test run. */
export const testRunner = (command: string): string | null => testCommand(command)?.runner ?? null;

type Counts = {
  passed: number | null; failed: number | null; skipped: number | null; failing: string[]; runner?: string;
  /** A failure the counts above leave out: a test file or suite that failed before its tests ran. */
  filesFailed?: boolean;
};

/** Lines longer than this are not a summary Realm reads; past it, a hostile line could only cost time. */
const LINE_MAX = 1_000;
/** Only the end of an output is read: every runner's summary is there. */
const OUTPUT_TAIL = 200_000;

const count = (line: string, word: string): number => {
  const m = new RegExp(`(\\d+) ${word}\\b`).exec(line);
  return m ? Number(m[1]) : 0;
};

/** Counts and failing names from a runner's own summary, or null when the output has none Realm knows. */
export function readTestOutput(output: string): Counts | null {
  // eslint-disable-next-line no-control-regex
  const text = output.slice(-OUTPUT_TAIL).replace(/\u001b\[[0-9;]*m/g, "");
  const lines = text.split(/\r?\n/).filter((l) => l.length <= LINE_MAX);
  const names = (re: RegExp, at = 1) => [...new Set(lines.map((l) => re.exec(l)?.[at]?.trim()).filter((n): n is string => !!n))];

  // vitest: " Tests  2 failed | 10 passed | 1 skipped (13)", after " Test Files  1 failed | 2 passed (3)".
  const vitest = lines.findLast((l) => /^\s*Tests {2,}\S/.test(l) && /\(\d+\)\s*$/.test(l));
  if (vitest) {
    const files = lines.findLast((l) => /^\s*Test Files {2,}\S/.test(l));
    return { runner: "vitest", passed: count(vitest, "passed"), failed: count(vitest, "failed"),
      skipped: count(vitest, "skipped") + count(vitest, "todo"), filesFailed: !!files && count(files, "failed") > 0,
      // " FAIL  src/a.test.ts > adds > one". With projects the label comes first: "|desktop|" without
      // colour, " desktop " on a coloured ground with it.
      failing: names(/^\s*(?:FAIL|×|✗)\s+(?:\S+\s+)?(\S+\.\w+ > [^\n]+?)(?:\s+\d+m?s)?$/) };
  }
  // jest: "Tests:       1 failed, 2 skipped, 5 passed, 8 total", after "Test Suites: 1 failed, 1 passed, 2 total".
  const jest = lines.findLast((l) => /^Tests:\s+\S/.test(l) && /\d+ total\s*$/.test(l));
  if (jest) {
    const suites = lines.findLast((l) => /^Test Suites:\s+\S/.test(l));
    return { runner: "jest", passed: count(jest, "passed"), failed: count(jest, "failed"),
      skipped: count(jest, "skipped") + count(jest, "todo"), filesFailed: !!suites && count(suites, "failed") > 0,
      failing: names(/^\s*● (\S[^\n]*)$/).map((n) => n.trimEnd()).filter((n) => !n.startsWith("Test suite failed to run")) };
  }
  // pytest: "==== 1 failed, 3 passed, 1 skipped in 0.12s ====" (or "no tests ran").
  const pytest = lines.findLast((l) => l.startsWith("=") && l.trimEnd().endsWith("=") && / in [\d.]+s\b/.test(l)
    && /\b(passed|failed|skipped|errors?|no tests ran)\b/.test(l));
  if (pytest) {
    return { runner: "pytest", passed: count(pytest, "passed"), failed: count(pytest, "failed") + count(pytest, "errors?"),
      skipped: count(pytest, "skipped"), failing: names(/^(?:FAILED|ERROR) (\S+)/) };
  }
  // cargo test: "test result: FAILED. 3 passed; 1 failed; 0 ignored; ..." once per test binary.
  const cargo = lines.filter((l) => /^test result: \w+\. \d+ passed; \d+ failed; \d+ ignored/.test(l));
  if (cargo.length) {
    const sum = (w: string) => cargo.reduce((n, l) => n + count(l, w), 0);
    return { runner: "cargo test", passed: sum("passed"), failed: sum("failed"), skipped: sum("ignored"),
      failing: names(/^test (\S+) \.\.\. FAILED$/) };
  }
  // swift test runs XCTest and then Swift Testing, and each prints its own summary; xcodebuild prints XCTest's.
  // XCTest: "Executed 5 tests, with 1 test skipped and 1 failure (0 unexpected) in ..."
  // Swift Testing: "✘ Test run with 2 tests in 0 suites failed after 0.001 seconds with 1 issue."
  const xc = lines.findLast((l) => /Executed \d+ tests?, with /.test(l));
  const st = lines.findLast((l) => /Test run with \d+ tests?(?: in \d+ suites?)? (passed|failed)/.test(l));
  if (xc || st) {
    const xcTotal = xc ? Number(/Executed (\d+) test/.exec(xc)![1]) : 0;
    const xcFailed = xc ? count(xc, "failures?") : 0;
    const xcSkipped = xc ? count(xc, "tests? skipped") : 0;
    const stTotal = st ? Number(/with (\d+) tests?/.exec(st)![1]) : 0;
    // Swift Testing's summary counts issues, not tests: the failed tests are the ones it names.
    const stFailing = names(/✘ Test (\S+\(\)) (?:failed|recorded an issue)/);
    const stFailed = !st || /passed/.test(st) ? 0 : stFailing.length || null;
    const failed = stFailed === null ? null : xcFailed + stFailed;
    return { passed: failed === null ? null : xcTotal + stTotal - failed - xcSkipped, failed, skipped: xc ? xcSkipped : null,
      failing: [...names(/Test Case '(?:-\[)?([^'\]]+)\]?' failed/), ...stFailing], filesFailed: failed === null };
  }
  // go test: "--- FAIL: TestX (0.00s)"; with -v every test has a line, without it only failures do.
  const goFail = names(/^\s*--- FAIL: (\S+)/);
  const goPass = lines.filter((l) => /^\s*--- PASS: /.test(l)).length;
  const goSkip = lines.filter((l) => /^\s*--- SKIP: /.test(l)).length;
  const verbose = lines.some((l) => /^=== RUN\s/.test(l));
  const packages = lines.filter((l) => /^(ok|FAIL)\s+\S+\s+[\d.]+s/.test(l));
  if (goFail.length || goPass || packages.length) {
    return { runner: "go test", passed: verbose ? goPass : null, failed: goFail.length, skipped: verbose ? goSkip : null, failing: goFail,
      filesFailed: packages.some((l) => l.startsWith("FAIL")) };
  }
  return null;
}

/**
 * A result the harness wrote in place of the command's output, saying it never ran to its end: Claude's
 * refusal, interruption and timeout lines, Codex's and ACP's "interrupted" and "turn ended without a
 * result" (map-codex.ts, acp-adapter.ts). Only its first line is read, so a test named "times out" is not one.
 */
const CUT_SHORT = /^(?:Error: |<error>)?(?:The user doesn't want to proceed|\[Request interrupted|Command timed out|Command was aborted|user rejected|Interrupted by user|interrupted$|turn ended without a result)/i;
/** Codex's output ends with the exit when it is not 0. */
const CODEX_EXIT = /\[exit (\d+)\]\s*$/;

/** An absolute path, up to the file's name: "/Users/x/app/a.test.ts" leaves "a.test.ts". */
const ABSOLUTE_DIRS = /(?<![\w.~-])(?:~|[A-Za-z]:)?[\\/](?:[^\s\\/]+[\\/])+(?=[^\s\\/])/g;

const NONE: AgentViewLiveTests = { state: "none", passed: null, failed: null, skipped: null, command: null, startedAt: null, endedAt: null, failing: [] };

/** The value a view following "tests" sees for one command, or null when it was not a test run. */
export function testRunValue(run: CommandRun): AgentViewLiveTests | null {
  const test = testCommand(run.command);
  if (!test) return null;
  const base = { command: liveText(test.runner), startedAt: run.startedAt, endedAt: run.output === null ? null : run.endedAt,
    passed: null, failed: null, skipped: null, failing: [] };
  // Realm sees a background run start, never end: its later output reaches the agent, not this item.
  if (run.background) return { ...base, state: "unknown" };
  if (run.output === null) return { ...base, state: "running" };
  const read = readTestOutput(run.output);
  // A runner's own summary says more than the harness's line around it.
  if (!read && CUT_SHORT.test(run.output.trimStart().split("\n", 1)[0]!)) return { ...base, state: "unknown" };
  const failing = (read?.failing ?? []).slice(0, AGENT_VIEW_LIVE_LIST_MAX).map((n) => liveText(n.replace(ABSOLUTE_DIRS, "")));
  // "pnpm test" names no runner; its output does.
  const name = read?.runner && / test$/.test(test.runner) && MANAGERS.has(test.runner.split(" ")[0]!) ? read.runner : test.runner;
  const exitFailed = run.isError || CODEX_EXIT.test(run.output);
  const summaryFailed = read && ((read.failed ?? 0) > 0 || read.filesFailed);
  const summaryPassed = read && read.failed === 0 && !read.filesFailed && (read.passed ?? 0) > 0;
  const state = summaryFailed || (test.ownExit && exitFailed) ? "failed" : summaryPassed || test.ownExit ? "passed" : "unknown";
  return { ...base, command: liveText(name), state, passed: read?.passed ?? null, failed: read?.failed ?? null, skipped: read?.skipped ?? null, failing };
}

/** The value a view following "tests" sees for the latest test run among `runs`, oldest first. */
export function latestTestRun(runs: readonly CommandRun[]): AgentViewLiveTests {
  for (let i = runs.length - 1; i >= 0; i--) {
    const value = testRunValue(runs[i]!);
    if (value) return value;
  }
  return NONE;
}
