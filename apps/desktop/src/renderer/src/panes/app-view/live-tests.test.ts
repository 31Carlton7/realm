import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { latestTestRun, readTestOutput, testCommand, type CommandRun } from "./live-tests";

// Recorded outputs, in fixtures/, named by tool and version: vitest 3.2.7 from this repo's public CI logs
// (a failing and a passing shard, colour codes kept, excerpts with the summary whole), and go 1.24.1,
// cargo 1.83.0 and swift 6.4 (XCTest and Swift Testing) run on a three-test sample. The outputs below are
// written by hand from each runner's documented summary format: jest and pytest were not installed to record.
const testRunner = (command: string) => testCommand(command)?.runner ?? null;
const recorded = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");
const VITEST_FAIL = `
 RUN  v3.2.4 /work/app

 ✓ src/math.test.ts (3 tests) 4ms
 ❯ src/cart.test.ts (4 tests | 1 failed | 1 skipped) 9ms
   × cart > totals with tax 5ms
     → expected 10.8 to be 10.7

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  src/cart.test.ts > cart > totals with tax
AssertionError: expected 10.8 to be 10.7

 Test Files  1 failed | 1 passed (2)
      Tests  1 failed | 5 passed | 1 skipped (7)
   Start at  10:12:03
   Duration  412ms
`;
const VITEST_PASS = `
 ✓ src/math.test.ts (3 tests) 4ms
 ✓ src/cart.test.ts (4 tests) 6ms

 Test Files  2 passed (2)
      Tests  7 passed (7)
`;
const JEST_FAIL = `
FAIL src/cart.test.js
  ● cart › totals with tax

    expect(received).toBe(expected) // Object.is equality

PASS src/math.test.js

Test Suites: 1 failed, 1 passed, 2 total
Tests:       1 failed, 1 skipped, 5 passed, 7 total
Snapshots:   0 total
Time:        0.84 s
`;
const PYTEST_FAIL = `
============================= test session starts ==============================
collected 6 items

tests/test_cart.py ..F.s.                                                [100%]

=================================== FAILURES ===================================
_______________________________ test_tax_total _________________________________
=========================== short test summary info ============================
FAILED tests/test_cart.py::test_tax_total - assert 10.8 == 10.7
==================== 1 failed, 4 passed, 1 skipped in 0.12s ====================
`;
const CARGO_FAIL = `
running 3 tests
test cart::adds ... ok
test cart::tax_total ... FAILED
test cart::empty ... ignored

failures:
    cart::tax_total

test result: FAILED. 1 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s

running 2 tests
test math::sum ... ok
test math::mul ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`;
const XCTEST_FAIL = `
Test Suite 'All tests' started at 2026-12-01 10:00:00.000.
Test Case '-[CartTests.CartTests testTaxTotal]' started.
/work/Tests/CartTests.swift:12: error: -[CartTests.CartTests testTaxTotal] : XCTAssertEqual failed: ("10.8") is not equal to ("10.7")
Test Case '-[CartTests.CartTests testTaxTotal]' failed (0.002 seconds).
Test Case '-[CartTests.CartTests testAdds]' passed (0.001 seconds).
Test Suite 'CartTests' failed at 2026-12-01 10:00:00.010.
	 Executed 4 tests, with 1 test skipped and 1 failure (0 unexpected) in 0.010 (0.012) seconds
Test Suite 'All tests' failed at 2026-12-01 10:00:00.011.
	 Executed 4 tests, with 1 test skipped and 1 failure (0 unexpected) in 0.010 (0.013) seconds

** TEST FAILED **
`;
const SWIFT_TESTING_FAIL = `
◇ Test run started.
◇ Test taxTotal() started.
✘ Test taxTotal() recorded an issue at CartTests.swift:9:5: Expectation failed: 10.8 == 10.7
✘ Test taxTotal() failed after 0.001 seconds with 1 issue.
✔ Test adds() passed after 0.001 seconds.
✘ Test run with 3 tests failed after 0.002 seconds with 1 issue.
`;
const GO_VERBOSE = `
=== RUN   TestAdds
--- PASS: TestAdds (0.00s)
=== RUN   TestTaxTotal
    cart_test.go:12: got 10.8, want 10.7
--- FAIL: TestTaxTotal (0.00s)
=== RUN   TestEmpty
--- SKIP: TestEmpty (0.00s)
FAIL
FAIL	example.com/cart	0.004s
`;
const GO_QUIET_PASS = "ok  \texample.com/cart\t0.004s\n";

const run = (command: string, output: string | null, isError = false, background = false): CommandRun => ({ command, output, isError, startedAt: 100, endedAt: output === null ? null : 200, background });

describe("testRunner", () => {
  it.each([
    ["pnpm vitest run", "vitest"], ["SHELL=/bin/bash pnpm vitest run src/a.test.ts --maxWorkers=2", "vitest"], ["npx jest --ci", "jest"],
    ["cd app && pytest -q", "pytest"], ["python -m pytest tests", "pytest"], ["uv run pytest", "pytest"], ["go test ./...", "go test"],
    ["cargo test --workspace", "cargo test"], ["swift test", "swift test"], ["xcodebuild -scheme App -destination x test", "xcodebuild"],
    ["pnpm vitest run 2>&1 | tail -40", "vitest"], ["npm test", "npm test"], ["pnpm --filter app test", "pnpm test"], ["./node_modules/.bin/vitest run", "vitest"],
  ])("%s is a %s run", (command, runner) => expect(testRunner(command)).toBe(runner));

  it.each(["grep vitest package.json", "cat test.log", "rg pytest", "echo go test", "ls tests", "git log --grep test", "xcodebuild -scheme App build", "pnpm build", "cat log | grep jest"])(
    "%s is not a test run", (command) => expect(testRunner(command)).toBeNull());
});

describe("recorded outputs", () => {
  it("reads vitest 3.2.7 from CI, colour and project labels on", () => {
    expect(readTestOutput(recorded("vitest-3.2.7-fail.txt"))).toEqual({ runner: "vitest", passed: 3089, failed: 1, skipped: 53, filesFailed: true,
      failing: ["src/renderer/src/panes/browser/design/inspector.test.tsx > the design inspector > draws Text only for an element with no element children, since the page writes text to no other"] });
    expect(readTestOutput(recorded("vitest-3.2.7-pass.txt"))).toEqual({ runner: "vitest", passed: 3402, failed: 0, skipped: 11, filesFailed: false, failing: [] });
  });
  it("reads go test 1.24.1 with and without -v", () => {
    expect(readTestOutput(recorded("go-1.24.1-verbose.txt"))).toEqual({ runner: "go test", passed: 1, failed: 1, skipped: 1, failing: ["TestTaxTotal"], filesFailed: true });
    expect(readTestOutput(recorded("go-1.24.1-quiet.txt"))).toEqual({ runner: "go test", passed: null, failed: 1, skipped: null, failing: ["TestTaxTotal"], filesFailed: true });
  });
  it("reads cargo test 1.83.0", () => {
    expect(readTestOutput(recorded("cargo-1.83.0.txt"))).toEqual({ runner: "cargo test", passed: 1, failed: 1, skipped: 1, failing: ["cart::tax_total"] });
  });
  it("reads swift test 6.4, adding XCTest's summary to Swift Testing's", () => {
    expect(readTestOutput(recorded("swift-6.4.txt"))).toEqual({ passed: 2, failed: 2, skipped: 1, filesFailed: false,
      failing: ["CartTests.CartTests testTaxTotal", "taxTotal()"] });
  });
  it("calls each recorded run what it was", () => {
    expect(latestTestRun([run("pnpm vitest run | tail -60", recorded("vitest-3.2.7-fail.txt"))]).state).toBe("failed");
    expect(latestTestRun([run("pnpm vitest run | tail -60", recorded("vitest-3.2.7-pass.txt"))]).state).toBe("passed");
    expect(latestTestRun([run("go test ./... | cat", recorded("go-1.24.1-quiet.txt"))]).state).toBe("failed");
    expect(latestTestRun([run("cargo test 2>&1 | tail", recorded("cargo-1.83.0.txt"))]).state).toBe("failed");
    expect(latestTestRun([run("swift test | tail", recorded("swift-6.4.txt"))]).state).toBe("failed");
  });
});

describe("readTestOutput", () => {
  it("reads vitest", () => {
    expect(readTestOutput(VITEST_FAIL)).toMatchObject({ runner: "vitest", passed: 5, failed: 1, skipped: 1, failing: ["src/cart.test.ts > cart > totals with tax"] });
    expect(readTestOutput(VITEST_PASS)).toMatchObject({ passed: 7, failed: 0, skipped: 0, failing: [] });
  });
  it("reads vitest through colour codes", () => {
    expect(readTestOutput("\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[31m2 failed\u001b[39m\u001b[22m\u001b[2m | \u001b[22m\u001b[1m\u001b[32m3 passed\u001b[39m\u001b[22m\u001b[90m (5)\u001b[39m"))
      .toMatchObject({ passed: 3, failed: 2 });
  });
  it("reads jest", () => expect(readTestOutput(JEST_FAIL)).toMatchObject({ runner: "jest", passed: 5, failed: 1, skipped: 1, failing: ["cart › totals with tax"] }));
  it("reads pytest", () => expect(readTestOutput(PYTEST_FAIL)).toMatchObject({ runner: "pytest", passed: 4, failed: 1, skipped: 1, failing: ["tests/test_cart.py::test_tax_total"] }));
  it("reads cargo test, summed over its binaries", () => expect(readTestOutput(CARGO_FAIL)).toMatchObject({ runner: "cargo test", passed: 3, failed: 1, skipped: 1, failing: ["cart::tax_total"] }));
  it("reads XCTest from swift test or xcodebuild", () => expect(readTestOutput(XCTEST_FAIL)).toMatchObject({ passed: 2, failed: 1, skipped: 1, failing: ["CartTests.CartTests testTaxTotal"] }));
  it("reads Swift Testing", () => expect(readTestOutput(SWIFT_TESTING_FAIL)).toMatchObject({ passed: 2, failed: 1, skipped: null, failing: ["taxTotal()"] }));
  it("reads go test -v, and only failures without -v", () => {
    expect(readTestOutput(GO_VERBOSE)).toMatchObject({ runner: "go test", passed: 1, failed: 1, skipped: 1, failing: ["TestTaxTotal"] });
    expect(readTestOutput(GO_QUIET_PASS)).toMatchObject({ runner: "go test", passed: null, failed: 0, skipped: null, failing: [] });
  });
  it("reads nothing from an output it does not know", () => {
    expect(readTestOutput("Segmentation fault (core dumped)")).toBeNull();
    expect(readTestOutput("")).toBeNull();
  });
});

describe("latestTestRun", () => {
  it("is none without a test run, and skips commands that only name a runner", () => {
    expect(latestTestRun([run("grep vitest package.json", "vitest"), run("cat test.log", VITEST_FAIL)])).toEqual(
      { state: "none", passed: null, failed: null, skipped: null, command: null, startedAt: null, endedAt: null, failing: [] });
  });
  it("is running while the command runs", () => {
    expect(latestTestRun([run("pnpm vitest run", VITEST_FAIL, true), run("pnpm vitest run", null)])).toMatchObject({ state: "running", command: "vitest", passed: null, endedAt: null });
  });
  it("takes the latest run", () => {
    const value = latestTestRun([run("pnpm vitest run", VITEST_FAIL, true), run("ls", ""), run("pnpm vitest run", VITEST_PASS)]);
    expect(value).toEqual({ state: "passed", passed: 7, failed: 0, skipped: 0, command: "vitest", startedAt: 100, endedAt: 200, failing: [] });
  });
  it("gives the exit's verdict and null counts for an output it cannot read, never a guess", () => {
    expect(latestTestRun([run("pytest", "Killed", true)])).toMatchObject({ state: "failed", passed: null, failed: null, skipped: null, failing: [] });
    expect(latestTestRun([run("go test ./...", "nothing here")])).toMatchObject({ state: "passed", passed: null, failed: null });
  });
  it("names the runner, never the command line, which may hold a secret", () => {
    const value = latestTestRun([run("API_KEY=sk-secret-value pnpm vitest run --reporter=verbose /Users/someone/app", VITEST_PASS)]);
    expect(value.command).toBe("vitest");
    expect(JSON.stringify(value)).not.toMatch(/secret|Users/);
  });
  it("names the runner a package script ran, from its output", () => {
    expect(latestTestRun([run("npm test", JEST_FAIL, true)]).command).toBe("jest");
  });
  it("keeps at most 50 failing names, each cut to 200 characters with hidden characters taken out", () => {
    const many = Array.from({ length: 80 }, (_, i) => `FAILED tests/t.py::test_${i}${"x".repeat(300)}\u202E`).join("\n") + "\n=== 80 failed in 1.0s ===";
    const value = latestTestRun([run("pytest", many, true)]);
    expect(value.failing).toHaveLength(50);
    expect(value.failing.every((n) => n.length <= 200 && !n.includes("\u202E"))).toBe(true);
    expect(value.failed).toBe(80);
  });
});


describe("a run is called passed or failed only when something said so", () => {
  it("is unknown when the exit is not the test command's own and the output has no summary", () => {
    expect(latestTestRun([run("pnpm vitest run | tail -2", "   Start at  10:00:00\n   Duration  3.2s")]).state).toBe("unknown");
    expect(latestTestRun([run("pnpm vitest run; git status", "nonsense")]).state).toBe("unknown");
    expect(latestTestRun([run("pnpm vitest run || true", "nonsense")]).state).toBe("unknown");
    expect(latestTestRun([run("pnpm vitest run &", "")]).state).toBe("unknown");
  });
  it("takes the exit when the test command is alone or last in an && chain", () => {
    expect(latestTestRun([run("pnpm vitest run", "nonsense")]).state).toBe("passed");
    expect(latestTestRun([run("cd app && pnpm vitest run", "nonsense", true)]).state).toBe("failed");
    expect(latestTestRun([run("pnpm vitest run && echo ok", "nonsense")]).state).toBe("unknown");
  });
  it("is unknown when the run went to the background, or was refused, interrupted or timed out", () => {
    expect(latestTestRun([run("pnpm vitest run", "Command running in background with ID: b1.", false, true)]).state).toBe("unknown");
    expect(latestTestRun([run("pnpm vitest run", "The user doesn't want to proceed with this tool use.", true)]).state).toBe("unknown");
    expect(latestTestRun([run("pnpm vitest run", "[Request interrupted by user for tool use]", true)]).state).toBe("unknown");
    expect(latestTestRun([run("pnpm vitest run", "Command timed out after 2m 0s", true)]).state).toBe("unknown");
  });
  it("calls a run failed when a test file or suite failed to load, whatever the test counts say", () => {
    expect(latestTestRun([run("pnpm vitest run | tail -5", " Test Files  1 failed | 2 passed (3)\n      Tests  10 passed (10)")])).toMatchObject({ state: "failed", passed: 10, failed: 0 });
    expect(latestTestRun([run("npx jest | tail", "Test Suites: 1 failed, 2 passed, 3 total\nTests:       4 passed, 4 total")])).toMatchObject({ state: "failed" });
  });
  it("calls a piped run passed when its summary says so", () => {
    expect(latestTestRun([run("pnpm vitest run | tail -3", " Test Files  2 passed (2)\n      Tests  7 passed (7)")]).state).toBe("passed");
  });
});

describe("commands", () => {
  it("unwraps a shell's -c script, as Codex runs commands", () => {
    expect(testCommand("/bin/zsh -lc 'pnpm vitest run'")).toEqual({ runner: "vitest", ownExit: true });
    expect(testCommand("bash -c 'cd app && cargo test'")).toEqual({ runner: "cargo test", ownExit: true });
    expect(testCommand("bash -lc 'pnpm vitest run | tail'")).toEqual({ runner: "vitest", ownExit: false });
  });
  it("reads past launchers that take a value, and a subshell", () => {
    expect(testRunner("timeout 60 pnpm vitest run")).toBe("vitest");
    expect(testRunner("timeout -k 5 60 go test ./...")).toBe("go test");
    expect(testRunner("nice -n 5 pytest -q")).toBe("pytest");
    expect(testRunner("npx -y jest")).toBe("jest");
    expect(testRunner("env -u CI FOO=1 cargo test")).toBe("cargo test");
    expect(testCommand("(cd x && pnpm vitest run)")).toEqual({ runner: "vitest", ownExit: true });
  });
  it("does not read quoted text as a command", () => {
    expect(testRunner('git commit -m "x; pnpm test"')).toBeNull();
    expect(testRunner('echo "a && vitest"')).toBeNull();
    expect(testRunner("echo 'run | pytest'")).toBeNull();
    expect(testRunner("pnpm vitest run 2>&1")).toBe("vitest");
  });
  it("keeps a failing name with vitest's project label", () => {
    expect(readTestOutput(" FAIL  |desktop| src/a.test.ts > adds > one\n      Tests  1 failed | 2 passed (3)")?.failing).toEqual(["src/a.test.ts > adds > one"]);
  });
  it("cuts an absolute path in a failing name to the file's name", () => {
    expect(latestTestRun([run("pytest", "FAILED /home/runner/work/app/tests/test_a.py::test_b - x\n==== 1 failed in 0.1s ====", true)]).failing).toEqual(["test_a.py::test_b"]);
    expect(latestTestRun([run("pnpm vitest run", " FAIL  src/a.test.ts > adds\n      Tests  1 failed (1)", true)]).failing).toEqual(["src/a.test.ts > adds"]);
  });
});

describe("hostile output", () => {
  // A hostile output is read in well under a second; the bound is loose so a slow runner does not flake.
  const MB = 1_000_000;
  const outputs: [string, string][] = [
    ["one long pytest-like line", "= " + "passed in 1s ".repeat(MB / 13)],
    ["jest bullets and spaces", "● " + " ".repeat(MB / 2) + "x " + " ".repeat(MB / 2)],
    ["vitest brackets", "Tests  " + "(1".repeat(MB / 2)],
    ["many short pytest lines", ("= 1 passed passed passed in 1s " + "= ".repeat(400) + "\n").repeat(MB / 1_000)],
    ["many FAIL lines", (" FAIL  a.b > " + "x ".repeat(400) + "\n").repeat(MB / 1_000)],
    ["go lines", ("--- FAIL: " + "T".repeat(900) + "\n").repeat(MB / 1_000)],
  ];
  for (const [name, output] of outputs) {
    it(`reads 1 MB of ${name} quickly`, () => {
      const t = performance.now();
      latestTestRun([run("pnpm vitest run", output)]);
      expect(performance.now() - t).toBeLessThan(2_000);
    });
  }
});

describe("what a shell would not run", () => {
  it("does not read a heredoc's body as commands", () => {
    for (const open of ["<<EOF", "<<'EOF'", '<<"EOF"', "<< EOF"]) {
      const write = run(`cat > pr.md ${open}\nRun:\npnpm vitest run\nEOF`, "");
      expect(latestTestRun([run("pnpm vitest run", VITEST_PASS), write]).state).toBe("passed");
    }
    expect(testRunner("cat <<-EOF\n\tpnpm vitest run\n\tEOF\npytest -q")).toBe("pytest");
    expect(testRunner("cat <<'A' <<B\npnpm vitest run\nA\ngo test ./...\nB\n")).toBeNull();
    expect(testRunner("/bin/zsh -lc 'cat > a.md <<EOF\npnpm vitest run\nEOF'")).toBeNull();
    expect(testRunner("grep -c x <<< 'pnpm vitest run'")).toBeNull();
    expect(testRunner("cat <<<x\npnpm vitest run")).toBe("vitest");
  });
  it("keeps an escaped quote inside double quotes, and not inside single quotes", () => {
    expect(testRunner('git commit -m "a \\" b; pnpm test"')).toBeNull();
    expect(testRunner("echo 'a \\' ; pnpm test")).toBe("pnpm test");
  });
  it.each(["pnpm vitest --version", "pnpm vitest list", "npx vitest -h", "pytest --collect-only -q", "pytest --co", "cargo test --no-run",
    "go test -c ./x", "go test -list . ./...", "npx jest --listTests", "pytest --help", "swift test --help"])(
    "%s runs no tests", (command) => expect(testRunner(command)).toBeNull());
  it("lets a runner's summary win over a test named like a timeout, and reads only the harness's own first line", () => {
    const failed = " FAIL  src/a.test.ts > says it timed out after 5s\n Test Files  1 failed (1)\n      Tests  1 failed | 3 passed (4)";
    expect(latestTestRun([run("pnpm vitest run", failed, true)])).toMatchObject({ state: "failed", failed: 1, passed: 3 });
    expect(latestTestRun([run("pnpm vitest run", "it was aborted by a test\nnonsense", true)]).state).toBe("failed");
    expect(latestTestRun([run("pnpm vitest run", "interrupted", true)]).state).toBe("unknown");
    expect(latestTestRun([run("pnpm vitest run", "turn ended without a result (failed)", true)]).state).toBe("unknown");
  });
});

describe("commands inside loops, conditions and substitutions", () => {
  it.each([
    "for i in 1 2 3; do pnpm vitest run; done",
    "if pnpm vitest run; then echo ok; fi",
    "while true; do pnpm vitest run && break; done",
    "! pnpm vitest run",
    "{ pnpm vitest run; }",
    "if true; then echo; else pnpm vitest run; fi",
  ])("%s is a vitest run whose exit is not its own", (command) => expect(testCommand(command)).toEqual({ runner: "vitest", ownExit: false }));
  it("keeps $(...) and backticks inside one word", () => {
    expect(testCommand("X=$(mktemp -d) pnpm vitest run")).toEqual({ runner: "vitest", ownExit: true });
    expect(testCommand("X=`mktemp -d` pnpm vitest run")).toEqual({ runner: "vitest", ownExit: true });
    expect(testRunner('echo "$(cd a; pnpm build)" ok')).toBeNull();
    expect(testRunner("X=$(echo 'a)'; pnpm vitest run) ls")).toBeNull();
  });
});
