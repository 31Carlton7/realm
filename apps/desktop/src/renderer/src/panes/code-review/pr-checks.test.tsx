import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { PrCheck } from "@realm/contracts";
import { PrChecks, useCheckClock } from "./PrChecks";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.documentElement.removeAttribute("data-quiet");
});

const T0 = 1_700_000_000_000;
function check(name: string, over: Partial<PrCheck> = {}): PrCheck {
  return { name, state: "success", url: `https://github.com/acme/widgets/runs/${name}`, phase: "done", workflow: null,
    startedAt: T0, completedAt: T0 + 30_000, required: false, ...over };
}
const failed = (name: string) => check(name, { state: "failure" });
const running = (name: string, startedAt = T0) => check(name, { state: "pending", phase: "running", startedAt, completedAt: null });
const queued = (name: string) => check(name, { state: "pending", phase: "queued", startedAt: null, completedAt: null });
const skipped = (name: string) => check(name, { state: "skipped" });

/** The names of the rows a reader can see, in order: the folded rows are `inert` until opened. */
const shownNames = () => screen.getAllByRole("listitem").filter((li) => !li.closest("[inert]"))
  .map((li) => li.querySelector(".cr-check-name")!.firstChild!.textContent);
const timeOf = (name: string) => screen.getByText(name).closest("li")!.querySelector(".cr-check-time")!.textContent;

describe("PrChecks", () => {
  it("reads failed, then running, then queued, then passed, then skipped, whatever order GitHub answers in", () => {
    // Names run against the order, so a sort by name puts every row in the wrong place.
    render(<PrChecks now={T0} onLog={() => {}} checks={[skipped("alpha"), check("beta"), queued("gamma"), running("omega"), failed("zeta")]} />);
    expect(shownNames()).toEqual(["zeta", "omega", "gamma", "beta", "alpha"]);
    // Each state is a word as well as a glyph.
    expect(screen.getAllByRole("img").map((m) => m.getAttribute("aria-label"))).toEqual(["Failed", "Running", "Queued", "Passed", "Skipped"]);
  });

  it("keeps GitHub's order within a state, so a row moves only when its state does", () => {
    render(<PrChecks now={T0} onLog={() => {}} checks={[check("lint"), check("build"), failed("test")]} />);
    expect(shownNames()).toEqual(["test", "lint", "build"]);
  });

  it("folds passed and skipped rows past three behind Show all, and never folds a failed or running one", () => {
    const checks = [check("p1"), check("p2"), failed("f1"), check("p3"), skipped("s1"), running("r1"), check("p4"), failed("f2"), running("r2")];
    render(<PrChecks now={T0} onLog={() => {}} checks={checks} />);
    expect(shownNames()).toEqual(["f1", "f2", "r1", "r2", "p1", "p2", "p3"]);
    const more = screen.getByRole("button", { name: "Show all 9" });
    fireEvent.click(more);
    expect(shownNames()).toEqual(["f1", "f2", "r1", "r2", "p1", "p2", "p3", "p4", "s1"]);
    expect(more.textContent).toBe("Show fewer");
  });

  it("has nothing to fold at three settled rows", () => {
    render(<PrChecks now={T0} onLog={() => {}} checks={[check("a"), check("b"), skipped("c"), failed("d")]} />);
    expect(shownNames()).toEqual(["d", "a", "b", "c"]);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("times a running check from its start, a finished one from start to finish, and says Queued for one waiting", () => {
    const { rerender } = render(<PrChecks now={T0 + 72_000} onLog={() => {}}
      checks={[running("build"), check("lint", { startedAt: T0 - 600_000, completedAt: T0 - 554_000 }), queued("e2e")]} />);
    expect(timeOf("build")).toBe("1m 12s");
    // A finished check's time is its own, whatever the clock says now.
    expect(timeOf("lint")).toBe("46s");
    expect(timeOf("e2e")).toBe("Queued");
    rerender(<PrChecks now={T0 + 73_000} onLog={() => {}}
      checks={[running("build"), check("lint", { startedAt: T0 - 600_000, completedAt: T0 - 554_000 }), queued("e2e")]} />);
    expect(timeOf("build")).toBe("1m 13s");
    expect(timeOf("lint")).toBe("46s");
  });

  it("gives a skipped check no time, since it never ran", () => {
    render(<PrChecks now={T0} onLog={() => {}} checks={[skipped("docs")]} />);
    expect(timeOf("docs")).toBe("");
  });

  it("marks a required check with the quiet word, and only that one", () => {
    render(<PrChecks now={T0} onLog={() => {}} checks={[check("build", { required: true, workflow: "CI" }), check("lint")]} />);
    const build = screen.getByText("build").closest("li")!;
    expect(within(build).getByText("Required")).toBeTruthy();
    expect(build.querySelector(".cr-check-workflow")!.textContent).toBe(" · CI");
    expect(within(screen.getByText("lint").closest("li")!).queryByText("Required")).toBeNull();
  });

  it("opens a check's log through onLog, and offers no Log for a check with nowhere to go", () => {
    const onLog = vi.fn();
    render(<PrChecks now={T0} onLog={onLog} checks={[failed("test"), check("local", { url: null })]} />);
    const logs = screen.getAllByRole("button", { name: "Log" });
    expect(logs).toHaveLength(1);
    fireEvent.click(logs[0]!);
    expect(onLog).toHaveBeenCalledWith("https://github.com/acme/widgets/runs/test");
  });
});

describe("useCheckClock", () => {
  function Clock({ ticking, readAt = 0 }: { ticking: boolean; readAt?: number }) {
    return <PrChecks now={useCheckClock(ticking, readAt)} onLog={() => {}} checks={[running("build")]} />;
  }

  it("ticks once a second while a check runs", () => {
    vi.useFakeTimers({ now: T0 + 5_000 });
    render(<Clock ticking />);
    expect(timeOf("build")).toBe("5s");
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(timeOf("build")).toBe("7s");
  });

  it("holds still while the window is quiet, and catches up when it wakes", async () => {
    vi.useFakeTimers({ now: T0 + 5_000 });
    render(<Clock ticking />);
    await act(async () => { document.documentElement.setAttribute("data-quiet", "idle"); await Promise.resolve(); });
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(timeOf("build")).toBe("5s");
    await act(async () => { document.documentElement.removeAttribute("data-quiet"); await Promise.resolve(); });
    expect(timeOf("build")).toBe("8s");
  });

  it("times a reading that lands while the window is quiet against the clock read with it", async () => {
    vi.useFakeTimers({ now: T0 + 5_000 });
    const { rerender } = render(<Clock ticking readAt={1} />);
    await act(async () => { document.documentElement.setAttribute("data-quiet", "idle"); await Promise.resolve(); });
    act(() => { vi.advanceTimersByTime(40_000); });
    expect(timeOf("build")).toBe("5s");
    rerender(<Clock ticking readAt={2} />);
    expect(timeOf("build")).toBe("45s");
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(timeOf("build")).toBe("45s");
  });

  it("does not tick when nothing runs", () => {
    vi.useFakeTimers({ now: T0 + 5_000 });
    render(<Clock ticking={false} />);
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(timeOf("build")).toBe("5s");
  });
});
