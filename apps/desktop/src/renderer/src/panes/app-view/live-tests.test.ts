import { describe, expect, it } from "vitest";
import { latestTestRun, readTestOutput, testRunner, type CommandRun } from "./live-tests";

// Outputs written by hand from each runner's documented summary format (vitest's default reporter, jest's
// summary, pytest's short test summary, cargo's libtest harness, XCTest's console log, Swift Testing's
// console output, go test with and without -v). Not from anyone's sessions.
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

const run = (command: string, output: string | null, isError = false): CommandRun => ({ command, output, isError, startedAt: 100, endedAt: output === null ? null : 200 });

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

describe("readTestOutput", () => {
  it("reads vitest", () => {
    expect(readTestOutput(VITEST_FAIL)).toEqual({ runner: "vitest", passed: 5, failed: 1, skipped: 1, failing: ["src/cart.test.ts > cart > totals with tax"] });
    expect(readTestOutput(VITEST_PASS)).toMatchObject({ passed: 7, failed: 0, skipped: 0, failing: [] });
  });
  it("reads vitest through colour codes", () => {
    expect(readTestOutput("\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[31m2 failed\u001b[39m\u001b[22m\u001b[2m | \u001b[22m\u001b[1m\u001b[32m3 passed\u001b[39m\u001b[22m\u001b[90m (5)\u001b[39m"))
      .toMatchObject({ passed: 3, failed: 2 });
  });
  it("reads jest", () => expect(readTestOutput(JEST_FAIL)).toEqual({ runner: "jest", passed: 5, failed: 1, skipped: 1, failing: ["cart › totals with tax"] }));
  it("reads pytest", () => expect(readTestOutput(PYTEST_FAIL)).toEqual({ runner: "pytest", passed: 4, failed: 1, skipped: 1, failing: ["tests/test_cart.py::test_tax_total"] }));
  it("reads cargo test, summed over its binaries", () => expect(readTestOutput(CARGO_FAIL)).toEqual({ runner: "cargo test", passed: 3, failed: 1, skipped: 1, failing: ["cart::tax_total"] }));
  it("reads XCTest from swift test or xcodebuild", () => expect(readTestOutput(XCTEST_FAIL)).toEqual({ passed: 2, failed: 1, skipped: 1, failing: ["CartTests.CartTests testTaxTotal"] }));
  it("reads Swift Testing", () => expect(readTestOutput(SWIFT_TESTING_FAIL)).toEqual({ passed: 2, failed: 1, skipped: null, failing: ["taxTotal()"] }));
  it("reads go test -v, and only failures without -v", () => {
    expect(readTestOutput(GO_VERBOSE)).toEqual({ runner: "go test", passed: 1, failed: 1, skipped: 1, failing: ["TestTaxTotal"] });
    expect(readTestOutput(GO_QUIET_PASS)).toEqual({ runner: "go test", passed: null, failed: 0, skipped: null, failing: [] });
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
