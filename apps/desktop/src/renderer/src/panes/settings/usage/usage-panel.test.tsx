import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { UsageSummary } from "@realm/contracts";
import { UsagePanel } from "./UsagePanel";
import { StoreContext, createAppStore } from "../../../state/store";
import { emptyUsageSummary, fakeApi, usageTotals, type FakeData } from "../../../state/store.test-fakes";

const day = (d: number) => new Date(2026, 8, d).getTime();

/** A realistic answer: one Claude session with stated dollars, one Codex session priced from the
 *  catalog, and a Cursor session that reports nothing at all — the three cases the page exists to
 *  keep apart. */
const summary = (extra: Partial<UsageSummary> = {}): UsageSummary => emptyUsageSummary({
  from: day(1), to: day(3), bucket: "day", buckets: [day(1), day(2), day(3)],
  totals: usageTotals({ costUsd: 12.5, reportedUsd: 10, estimatedUsd: 2.5, inputTokens: 900_000, outputTokens: 100_000, turns: 14, sessions: 3, unmeasuredSessions: 1 }),
  series: [
    { bucket: day(1), totals: usageTotals({ costUsd: 4, inputTokens: 300_000 }) },
    { bucket: day(2), totals: usageTotals({ costUsd: 0, inputTokens: 0 }) },
    { bucket: day(3), totals: usageTotals({ costUsd: 8.5, inputTokens: 700_000 }) },
  ],
  breakdowns: {
    agent: [
      { key: "claude", label: "Claude", colorIndex: 0, totals: usageTotals({ costUsd: 10, reportedUsd: 10, inputTokens: 600_000, outputTokens: 60_000, sessions: 1 }), buckets: [{ costUsd: 4, tokens: 200_000 }, { costUsd: 0, tokens: 0 }, { costUsd: 6, tokens: 460_000 }] },
      { key: "codex", label: "Codex", colorIndex: 1, totals: usageTotals({ costUsd: 2.5, estimatedUsd: 2.5, inputTokens: 300_000, outputTokens: 40_000, sessions: 1 }), buckets: [{ costUsd: 0, tokens: 100_000 }, { costUsd: 0, tokens: 0 }, { costUsd: 2.5, tokens: 240_000 }] },
      { key: "acp:cursor", label: "Cursor", colorIndex: 2, totals: usageTotals({ sessions: 1, unmeasuredSessions: 1 }), buckets: [{ costUsd: 0, tokens: 0 }, { costUsd: 0, tokens: 0 }, { costUsd: 0, tokens: 0 }] },
    ],
    model: [], space: [], environment: [],
    host: [
      { key: "local", label: "This Mac", colorIndex: 0, totals: usageTotals({ costUsd: 10, reportedUsd: 10, sessions: 2, runtimeMs: 2 * 3_600_000 + 5 * 60_000 }), buckets: [] },
      { key: "h1", label: "build-box (GCP)", colorIndex: 1, totals: usageTotals({ costUsd: 2.5, estimatedUsd: 2.5, sessions: 1, runtimeMs: 40 * 60_000 }), buckets: [], computeUsd: null },
    ],
  },
  sessions: [
    { id: "sess-1", title: "Refactor the pane host", spaceId: "s1", spaceName: "Realm", agentKind: "claude", model: "claude-opus-5",
      totals: usageTotals({ costUsd: 10, reportedUsd: 10, inputTokens: 600_000, outputTokens: 60_000, turns: 9, sessions: 1 }), createdAt: day(1), updatedAt: day(3) },
  ],
  activity: { toolCalls: 240, userMessages: 31, errors: 2, mcpCalls: 18, mcpFailures: 3, mcpMedianMs: 42,
    topTools: [{ name: "Bash", calls: 120 }], topMcpServers: [{ name: "realm-browser", calls: 12, failures: 3 }] },
  unmeasuredKinds: ["acp:cursor"],
  unpricedModels: ["some-private-model"],
  ...extra,
});

async function mount(overrides: FakeData = {}) {
  const api = fakeApi({ usageSummary: summary(), ...overrides });
  const store = createAppStore(api);
  await store.getState().boot();
  const ui = <StoreContext.Provider value={store}><UsagePanel /></StoreContext.Provider>;
  const r = render(ui);
  await waitFor(() => expect(r.container.querySelector("[data-usage-ready]")).not.toBeNull());
  // The figures arrive in a render outside act (the fake answers on a timer), whose effects (the rows'
  // store subscriptions, BudgetCard's draft sync) can still be pending on a loaded runner. React flushes
  // pending effects before any render, so render once more before the test acts.
  r.rerender(ui);
  return { store, api, ...r };
}

describe("the Usage panel", () => {
  it("reads on mount, and again when the range changes — the filter row scopes everything below it", async () => {
    const { api } = await mount();
    await waitFor(() => expect(api.calls.filter((c) => c.startsWith("usageSummary:"))).toHaveLength(1));
    // 90 days is too many columns to draw daily, so the bucket widens with the range.
    fireEvent.click(screen.getByRole("radio", { name: "Last 90 days" }));
    await waitFor(() => expect(api.calls).toContain("usageSummary:week:*"));
  });

  it("estimates water from the tokens in range, as a range with its sources", async () => {
    const { container } = await mount();
    // 900K uncached input and 100K output weigh as 325K output tokens: 211 mL to 37 L.
    const water = container.querySelector('[data-setting="usage-water"]')!;
    expect(water.querySelector("summary")!.textContent).toBe("Water, about 210 mL to 37 L (estimate)");
    expect(water.querySelector("p")!.textContent).toContain("Google gives no length, so 400 is assumed");
    expect([...water.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
      "https://arxiv.org/abs/2508.15734", "https://mistral.ai/news/our-contribution-to-a-global-environmental-standard-for-ai",
    ]);
  });

  it("draws no water line, not 0 mL, when no tokens are in range", async () => {
    const { container } = await mount({ usageSummary: summary({ totals: usageTotals({ costUsd: 0, sessions: 1, unmeasuredSessions: 1 }) }) });
    expect(container.querySelector('[data-setting="usage-water"]')).toBeNull();
  });

  it("scopes to a single space when one is picked", async () => {
    const { api } = await mount();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "s1" } });
    await waitFor(() => expect(api.calls.some((c) => c.endsWith(":s1"))).toBe(true));
  });

  it("labels every step of a small spend's axis differently", async () => {
    // A cent's worth of spend makes the steps 0.005, 0.01 and 0.015, and the axis printed the top two
    // as "$0.01" each, beside a "$0.0050". THE mutant: cents for every figure under ten dollars.
    const tiny = summary();
    tiny.breakdowns.agent = [{ key: "claude", label: "Claude", colorIndex: 0, totals: usageTotals({ costUsd: 0.012, reportedUsd: 0.012, sessions: 1 }),
      buckets: [{ costUsd: 0, tokens: 0 }, { costUsd: 0, tokens: 0 }, { costUsd: 0.012, tokens: 100 }] }];
    const { container } = await mount({ usageSummary: tiny });
    const axis = [...container.querySelectorAll('text.chart-tick[text-anchor="end"]')].map((t) => t.textContent);
    expect(axis).toEqual(["$0", "$0.005", "$0.01", "$0.015"]);
  });

  it("splits reported dollars from estimated ones, because they are different kinds of fact", async () => {
    await mount();
    expect(screen.getByText("$12.50")).toBeInTheDocument();
    // Said in the figure's info tip: the strip itself is four numbers.
    const tip = screen.getByTitle(/reported/);
    expect(tip.getAttribute("title")).toMatch(/\$10\.00 reported/);
    expect(tip.getAttribute("title")).toMatch(/\$2\.50 estimated/);
  });

  it("splits by host with each host's runtime, and a cloud host with no known rate says runtime only", async () => {
    await mount();
    fireEvent.click(screen.getByRole("radio", { name: "Host" }));
    expect(screen.getByText("$2.50 · 40m 0s")).toBeInTheDocument();
    const cloud = screen.getByRole("row", { name: /build-box \(GCP\)/ });
    expect(within(cloud).getByText("40m 0s")).toBeInTheDocument();
    expect(within(cloud).getByText("runtime only")).toBeInTheDocument();
    const mac = screen.getByRole("row", { name: /This Mac/ });
    expect(within(mac).getByText("2h 5m")).toBeInTheDocument();
    expect(within(mac).queryByText("runtime only")).toBeNull();
  });

  it("offers Host only once something ran off this Mac", async () => {
    await mount({ usageSummary: summary({ breakdowns: { ...summary().breakdowns, host: [summary().breakdowns.host![0]!] } }) });
    expect(screen.queryByRole("radio", { name: "Host" })).toBeNull();
  });

  it("says an engine that reports nothing reports NOTHING — never $0.00", async () => {
    // The page's central honesty rule. A zero here would be a claim about Cursor's spend, and a
    // false one; the table has to say the question cannot be answered.
    await mount();
    const row = screen.getByRole("row", { name: /Cursor/ });
    expect(within(row).getByText("not reported")).toBeInTheDocument();
    expect(within(row).queryByText("$0.00")).toBeNull();
    expect(within(row).getByText("engine reports none")).toBeInTheDocument();
  });

  it("names the engines behind the gap, and the models it could not price", async () => {
    await mount();
    const caveats = screen.getByLabelText("Why some numbers are missing");
    expect(within(caveats).getByText("Cursor")).toBeInTheDocument();
    expect(within(caveats).getByText(/ACP protocol/)).toBeInTheDocument();
    expect(within(caveats).getByText("some-private-model")).toBeInTheDocument();
  });

  it("ships a table twin of the chart, which is what makes the light palette legal", async () => {
    // Three light-mode slots sit below 3:1 on white (tokens.css). The relief obligation is a table
    // view or visible labels — remove this table and the palette stops being compliant, so the
    // table is load-bearing rather than a convenience.
    await mount();
    const table = screen.getByRole("table", { name: /Engine breakdown, as a table/ });
    expect(within(table).getByRole("row", { name: /Claude/ })).toBeInTheDocument();
    expect(within(table).getByText("reported")).toBeInTheDocument();
    expect(within(table).getByText("estimated")).toBeInTheDocument();
  });

  it("uses engine identity in the engine breakdown", async () => {
    await mount();
    const codexCell = within(screen.getByRole("table", { name: /Engine breakdown/ })).getByRole("rowheader", { name: /Codex/ });
    expect(codexCell.querySelector(".usage-swatch")?.getAttribute("style")).toContain("--codex");
    const claudeCell = within(screen.getByRole("table", { name: /Engine breakdown/ })).getByRole("rowheader", { name: /Claude/ });
    expect(claudeCell.querySelector(".usage-swatch")?.getAttribute("style")).toContain("--claude");
    const chart = screen.getByRole("img", { name: /Spend by engine over time/ });
    expect(chart.querySelector('.chart-bar[fill="var(--codex)"]')).toBeInTheDocument();
    expect(chart.querySelector('.chart-bar[fill="var(--claude)"]')).toBeInTheDocument();
    const cursorCell = within(screen.getByRole("table", { name: /Engine breakdown/ })).getByRole("rowheader", { name: /Cursor/ });
    expect(cursorCell.querySelector(".usage-swatch")?.getAttribute("style")).toContain("--series-3");
  });

  it("still rounds a column's top when Codex is a sliver on it", async () => {
    // A cent of Codex over ten dollars of Claude is under a pixel, so the Codex segment folds into
    // Claude's and Claude's becomes the column's top. Picking the top before dropping the sliver
    // left this column square beside its round neighbours.
    const sliver = summary();
    sliver.breakdowns.agent = [
      { key: "claude", label: "Claude", colorIndex: 0, totals: usageTotals({ costUsd: 10, sessions: 1 }),
        buckets: [{ costUsd: 0, tokens: 0 }, { costUsd: 0, tokens: 0 }, { costUsd: 10, tokens: 100 }] },
      { key: "codex", label: "Codex", colorIndex: 1, totals: usageTotals({ costUsd: 0.05, sessions: 1 }),
        buckets: [{ costUsd: 0, tokens: 0 }, { costUsd: 0, tokens: 0 }, { costUsd: 0.05, tokens: 1 }] },
    ];
    await mount({ usageSummary: sliver });
    const chart = screen.getByRole("img", { name: /Spend by engine over time/ });
    const bars = [...chart.querySelectorAll(".chart-bar")];
    expect(bars.map((b) => b.getAttribute("fill"))).toEqual(["var(--claude)"]);
    const radii = [...bars[0]!.getAttribute("d")!.matchAll(/A([\d.]+),/g)].map((m) => Number(m[1]));
    expect(radii).toHaveLength(2);
    expect(radii.every((r) => r > 0)).toBe(true);
  });

  it("switches the single axis between spend and tokens rather than growing a second one", async () => {
    await mount();
    expect(screen.getByRole("heading", { name: "Spend over time" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Tokens" }));
    expect(screen.getByRole("heading", { name: "Tokens over time" })).toBeInTheDocument();
  });

  it("re-cuts the breakdown without another round trip — the buckets carry both metrics", async () => {
    const { api } = await mount();
    const before = api.calls.filter((c) => c.startsWith("usageSummary:")).length;
    fireEvent.click(screen.getByRole("radio", { name: "Model" }));
    fireEvent.click(screen.getByRole("radio", { name: "Tokens" }));
    expect(api.calls.filter((c) => c.startsWith("usageSummary:")).length).toBe(before);
  });

  it("gives keyboard readers the same readout the pointer gets", async () => {
    await mount();
    const stepper = screen.getByRole("slider", { name: /step through buckets/ });
    fireEvent.focus(stepper);
    // Focus lands on the newest bucket, which is where a reader looks first.
    await waitFor(() => expect(stepper).toHaveAttribute("aria-valuenow", "2"));
    fireEvent.keyDown(stepper, { key: "ArrowLeft" });
    expect(stepper).toHaveAttribute("aria-valuenow", "1");
    fireEvent.keyDown(stepper, { key: "Home" });
    expect(stepper.getAttribute("aria-valuetext")).toMatch(/\$4\.00/);
  });

  it("keeps the tooltip inside the plot when the chart has a single column", async () => {
    // One bucket (a week grouped by month) has no room left of its column, and the card used to
    // land past the plot's right edge, pushing the whole page sideways while it was up.
    const one = summary({ buckets: [day(1)], series: [{ bucket: day(1), totals: usageTotals({ costUsd: 4 }) }] });
    one.breakdowns.agent = [{ key: "claude", label: "Claude", colorIndex: 0, totals: usageTotals({ costUsd: 4, sessions: 1 }), buckets: [{ costUsd: 4, tokens: 100 }] }];
    const { container } = await mount({ usageSummary: one });
    fireEvent.focus(screen.getByRole("slider", { name: /step through buckets/ }));
    const tip = await waitFor(() => container.querySelector<HTMLElement>(".plot .tipc")!);
    const plotWidth = Number(container.querySelector(".plot svg")!.getAttribute("width"));
    expect(parseFloat(tip.style.left)).toBeGreaterThanOrEqual(0);
    expect(parseFloat(tip.style.left) + 148).toBeLessThanOrEqual(plotWidth);
  });

  it("lets the reader group by day, week or month whatever the range defaulted to", async () => {
    const { api } = await mount();
    await waitFor(() => expect(api.calls).toContain("usageSummary:day:*"));
    fireEvent.click(screen.getByRole("radio", { name: "Week" }));
    await waitFor(() => expect(api.calls).toContain("usageSummary:week:*"));
    // A new range drops the choice and takes that range's own default again.
    fireEvent.click(screen.getByRole("radio", { name: "All time" }));
    await waitFor(() => expect(api.calls).toContain("usageSummary:month:*"));
  });

  it("opens a heaviest session from its row", async () => {
    const { store } = await mount();
    const reveal = vi.fn(async () => true);
    act(() => { store.setState({ revealSession: reveal }); });
    fireEvent.click(screen.getByRole("button", { name: /^Open Refactor the pane host/ }));
    await waitFor(() => expect(reveal).toHaveBeenCalledWith("sess-1", "s1"));
  });

  it("counts cache reads as tokens, and says how much of the input they were", async () => {
    const { container } = await mount({ usageSummary: summary({ totals: usageTotals({ costUsd: 5, reportedUsd: 5, inputTokens: 10_000, cacheReadTokens: 950_000, cacheWriteTokens: 30_000, outputTokens: 10_000, sessions: 1 }) }) });
    expect(container.querySelectorAll(".sp-stat .v")[1]!.textContent).toBe("1M");
    expect(screen.getByTitle(/98% served from cache/)).toBeInTheDocument();
  });

  it("says a reported dollar on a subscription is API value, not what the plan bills", async () => {
    const api = fakeApi({ usageSummary: summary() });
    api.planLimitRows.push({ agentKind: "claude", subscriptionType: "max", organization: null, windows: [], alert: "none", alertWindow: null, unavailable: null, detail: null, ts: Date.now() });
    const store = createAppStore(api);
    await store.getState().boot();
    render(<StoreContext.Provider value={store}><UsagePanel /></StoreContext.Provider>);
    expect(await screen.findByText(/On Claude Max that is what the work would have cost, not what you pay/)).toBeInTheDocument();
  });

  it("says when usage could not be read, and offers to try again", async () => {
    const api = fakeApi({ usageSummary: summary() });
    const real = api.usageSummary;
    api.usageSummary = async () => { throw new Error("socket closed"); };
    const store = createAppStore(api);
    await store.getState().boot();
    render(<StoreContext.Provider value={store}><UsagePanel /></StoreContext.Provider>);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Usage could not be read: socket closed/);
    api.usageSummary = real;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("$12.50")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names the token counts it cannot vouch for", async () => {
    await mount({ usageSummary: summary({ unsplitTokens: 1_900_000_000, mainLoopOnlySessions: 12 }) });
    const caveats = screen.getByLabelText("Why some numbers are missing");
    expect(within(caveats).getByText("1.9B Codex tokens")).toBeInTheDocument();
    expect(within(caveats).getByText("12 Claude sessions")).toBeInTheDocument();
  });

  it("holds the previous render while refetching instead of flashing a skeleton", async () => {
    const { container } = await mount();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(container.querySelector(".usage-panel")).toHaveAttribute("data-loading"));
    // The numbers stay on screen throughout — no layout jump, nothing to lose your place in.
    expect(screen.getByText("$12.50")).toBeInTheDocument();
  });
});

describe("the budget", () => {
  const withBudget = (monthlyUsd: number | null, monthSpendUsd = 60, projectedUsd: number | null = 120) =>
    summary({ budget: { budget: { monthlyUsd, thresholds: [0.5, 0.8, 1], includeEstimated: true }, monthSpendUsd, monthStart: day(1), projectedUsd } });

  it("draws no meter until a budget exists, but still reports the month's spend", async () => {
    await mount({ usageSummary: withBudget(null) });
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.getByText("September so far")).toBeInTheDocument();
    expect(screen.getByText("$60.00")).toBeInTheDocument();
  });

  it("measures the meter against the budget, and says where the pace is heading", async () => {
    await mount({ usageSummary: withBudget(100) });
    const meter = screen.getByRole("meter", { name: /spend against budget/i });
    expect(meter).toHaveAttribute("aria-valuenow", "60");
    expect(meter).toHaveAttribute("aria-valuemax", "100");
    expect(meter).toHaveAttribute("title", expect.stringMatching(/On this pace, \$120\.00 by month end/));
  });

  it("turns the meter orange near the ceiling and red past it, and marks the projection while under it", async () => {
    const { container, unmount } = await mount({ usageSummary: withBudget(100, 60, 120) });
    expect(screen.getByRole("meter", { name: /spend against budget/i })).toHaveAttribute("data-state", "ok");
    expect(container.querySelector(".sp-projection")).toHaveStyle({ left: "100%" });
    unmount();
    const near = await mount({ usageSummary: withBudget(100, 85, 120) });
    expect(screen.getByRole("meter", { name: /spend against budget/i })).toHaveAttribute("data-state", "warn");
    near.unmount();
    const over = await mount({ usageSummary: withBudget(100, 130, 200) });
    expect(screen.getByRole("meter", { name: /spend against budget/i })).toHaveAttribute("data-state", "over");
    expect(over.container.querySelector(".sp-projection")).toBeNull();
  });

  it("saves a ceiling and its thresholds, then re-reads so the page shows what actually stored", async () => {
    const { api } = await mount({ usageSummary: withBudget(null) });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Monthly ceiling/ }), { target: { value: "250" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "125%" }));
    fireEvent.click(screen.getByRole("button", { name: "Save budget" }));
    await waitFor(() => expect(api.calls).toContain("setUsageBudget:250"));
    await waitFor(() => expect(api.calls.filter((c) => c.startsWith("usageSummary:")).length).toBeGreaterThan(1));
  });

  it("says plainly that this is not a bill", async () => {
    await mount({ usageSummary: withBudget(100) });
    expect(screen.getByText(/not a bill/)).toBeInTheDocument();
  });
});

describe("activity — the half that covers every engine", () => {
  it("reports what Realm counted itself, including MCP failures", async () => {
    await mount();
    const activity = screen.getByRole("region", { name: "Activity" });
    expect(within(activity).getByText("240 tool calls")).toBeInTheDocument();
    expect(within(activity).getByText(/17% failed · 42ms median/)).toBeInTheDocument();
    expect(within(activity).getByText("realm-browser")).toBeInTheDocument();
    expect(within(activity).getByText("3 failed")).toBeInTheDocument();
  });
});

describe("the empty state", () => {
  it("says nothing has run rather than drawing an axis around no data", async () => {
    const api = fakeApi({ usageSummary: emptyUsageSummary() });
    const store = createAppStore(api);
    await store.getState().boot();
    render(<StoreContext.Provider value={store}><UsagePanel /></StoreContext.Provider>);
    expect(await screen.findByText("Nothing ran in this range.")).toBeInTheDocument();
    expect(screen.getByTitle(/No engine in range reported or priced any spend/)).toBeInTheDocument();
  });

  it("draws Codex run outside Realm as its own labelled series and row, and leaves Realm's figures alone", async () => {
    const outside: UsageSummary["outside"] = {
      totals: usageTotals({ costUsd: 1.5, estimatedUsd: 1.5, inputTokens: 200_000, cacheReadTokens: 800_000, outputTokens: 10_000, sessions: 2 }),
      buckets: [{ costUsd: 0, tokens: 0 }, { costUsd: 1.5, tokens: 1_010_000 }, { costUsd: 0, tokens: 0 }],
      sources: [{ key: "Codex Desktop", label: "Codex app", sessions: 2, costUsd: 1.5, tokens: 1_010_000 }],
    };
    const { container } = await mount({ usageSummary: summary({ outside }) });
    // Realm's own spend figure is unchanged.
    expect(container.querySelector(".sp-stat .v")?.textContent).toBe("$12.50");
    expect(screen.getByTitle(/Not counted: \$1\.50 of Codex outside Realm/)).toBeInTheDocument();
    const legend = container.querySelector(".sp-chead .legend");
    expect(legend?.textContent).toContain("Codex outside Realm");
    const row = screen.getByTitle(/Codex app \(2 sessions\)/);
    expect(row).toHaveClass("keyrow");
    expect(row.textContent).toBe("Codex outside Realm$1.50");
  });

  it("draws nothing for outside Realm when there was none", async () => {
    const { container } = await mount();
    expect(container.textContent).not.toContain("outside Realm");
  });
});
