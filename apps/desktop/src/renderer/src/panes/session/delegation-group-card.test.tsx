import { act, cleanup, fireEvent, render as mount, screen, waitFor, within } from "@testing-library/react";
import type { DelegationGroup } from "@realm/contracts";
import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi } from "../../state/store.test-fakes";
import { DelegationGroupCard } from "./DelegationGroupCard";
import { memberTakeaway, shownTakeaway, withoutLabel } from "./delegation-takeaway";

afterEach(cleanup);

const render = (ui: ReactNode) => mount(<StoreContext.Provider value={createAppStore(fakeApi())}>{ui}</StoreContext.Provider>);

const REPORT = "Scrolling stalls because every message re-measures its height.\n\n## What I measured\n\n| Chat | Worst frame |\n| --- | --- |\n| 400 messages | 21 ms |\n\n- Keep each height.";
const one: DelegationGroup = {
  id: "g", status: "delivered", startedAt: 0, completedAt: 1, elapsedMs: 1_450_000,
  members: [{ sessionId: "scroll", title: "Long chat scroll research", outcome: "done", summary: REPORT,
    takeaway: "Scrolling stalls because every message re-measures its height.", files: ["/w/scroll-report.md"], elapsedMs: 1_450_000 }],
};
const mixed: DelegationGroup = {
  ...one, members: [
    one.members[0]!,
    { sessionId: "start", title: "Startup time profile", outcome: "failed", summary: "The session ended before it reported.", elapsedMs: 192_000 },
    { sessionId: "theme", title: "Theme contrast check", outcome: "stopped", summary: "Checked 3 of 8 themes.", elapsedMs: 362_000 },
    { sessionId: "gone", title: "Gone agent", outcome: "gone", summary: null },
  ],
};

it("leads with the takeaway, never the clipped summary, and drops a Done the label already says", () => {
  // THE MUTANTS: the summary preferred to the takeaway; the leading "Done." kept beside a Done label.
  expect(memberTakeaway({ ...one.members[0]!, summary: "Long preamble. Then the result." })).toBe("Scrolling stalls because every message re-measures its height.");
  expect(memberTakeaway({ ...one.members[0]!, takeaway: null, summary: "**Passed**\n\nThe guard passes. More." })).toBe("The guard passes.");
  expect(withoutLabel("Done. The guard passes", "Done")).toBe("The guard passes");
  // An older report's summary reads as the server reads it: the sentence after its Short answer label.
  expect(memberTakeaway({ ...one.members[0]!, takeaway: null, summary: "Context first.\n\n**Short answer:** it **ships** today. The rest is polish." })).toBe("it ships today.");
  expect(withoutLabel("Done: the guard passes", "Done")).toBe("the guard passes");
  expect(withoutLabel("Done - the guard passes", "Done")).toBe("the guard passes");
  expect(withoutLabel("Donegal is done.", "Done")).toBe("Donegal is done.");
  expect(withoutLabel("Done. The guard passes", null)).toBe("Done. The guard passes");
});

it("draws one agent as its name, its takeaway and its file, with no group head", () => {
  // THE MUTANT: the old head ("1 sub-agent finished") put back over a single agent.
  render(<DelegationGroupCard group={one} onOpen={() => {}} />);
  const card = screen.getByRole("region", { name: "Sub-agent reports" });
  expect(within(card).queryByText(/sub-agent finished/)).toBeNull();
  expect(within(card).getByText("· finished")).toBeVisible();
  expect(within(card).getByText("Scrolling stalls because every message re-measures its height.")).toBeVisible();
  expect(within(card).getByRole("button", { name: "Open scroll-report.md" })).toHaveTextContent("scroll-report.md");
  expect(within(card).getByText("24m 10s")).toBeVisible();
});

it("says Failed and Stopped in words beside their marks, offers Retry only on a failure, and keeps Unavailable", () => {
  // THE MUTANTS: Retry on every row; a failure's word dropped for its colour alone.
  const retry = vi.fn();
  render(<DelegationGroupCard group={mixed} onOpen={() => {}} onRetryMember={retry} onRetry={() => {}} />);
  const rows = screen.getAllByRole("listitem");
  expect(screen.getByText("4 sub-agents finished")).toBeVisible();
  expect(within(rows[1]!).getByText("Failed")).toHaveAttribute("data-state", "failed");
  expect(within(rows[2]!).getByText("Stopped")).toHaveAttribute("data-state", "stopped");
  expect(within(rows[3]!).getByText("Unavailable")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
  fireEvent.click(within(rows[1]!).getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledWith("Startup time profile");
  expect(within(rows[3]!).queryByRole("button", { name: /^Open Gone agent/ })).toBeNull();
  expect(within(rows[2]!).getByRole("button", { name: "Open Theme contrast check on the right" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry delivery" })).toBeVisible();
});

it("keeps every hover action in the tab order, so the keyboard reaches what the pointer reveals", () => {
  // THE MUTANT: the actions rendered only while hovered, out of the keyboard's reach.
  render(<DelegationGroupCard group={one} onOpen={() => {}} onReply={() => {}} loadReport={async () => null} />);
  const row = screen.getByRole("listitem");
  for (const name of ["Reply to this agent", "Copy report", "Read", "Open Long chat scroll research on the right"]) {
    const button = within(row).getByRole("button", { name });
    expect(button.tabIndex).toBe(0);
  }
});

it("opens the whole report in place as formatted Markdown, with Reply, Copy and Open under it, and folds back to where the transcript stood", async () => {
  // THE MUTANTS: Read drawing the clipped summary rather than the fetched report; the report flattened
  // to inline text; the fold leaving the transcript where the open report had scrolled it.
  const loadReport = vi.fn(async () => ({ text: `${REPORT}\n\n## Full\n\nOnly in the full report.`, takeaway: null, files: [] }));
  const reply = vi.fn();
  const { container } = render(<div className="transcript"><DelegationGroupCard group={one} onOpen={() => {}} onReply={reply} loadReport={loadReport} /></div>);
  const scroller = container.querySelector<HTMLElement>(".transcript")!;
  scroller.scrollTop = 120;
  fireEvent.click(screen.getByRole("button", { name: "Read" }));
  await waitFor(() => expect(screen.getByText("Only in the full report.")).toBeVisible());
  expect(loadReport).toHaveBeenCalledWith("g", "scroll");
  const drawer = container.querySelector(".delegation-group-drawer")!;
  expect(drawer.querySelector("h2")).toHaveTextContent("What I measured");
  expect(drawer.querySelector("table")).not.toBeNull();
  expect(drawer.querySelector("li")).toHaveTextContent("Keep each height.");
  expect(screen.getByRole("button", { name: "Read" })).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(within(drawer as HTMLElement).getByRole("button", { name: "Reply" }));
  expect(reply).toHaveBeenCalledWith("scroll");
  expect(within(drawer as HTMLElement).getByRole("button", { name: "Copy report" })).toBeVisible();
  expect(within(drawer as HTMLElement).getByRole("button", { name: "Open on the right" })).toBeVisible();

  scroller.scrollTop = 900;
  fireEvent.click(screen.getByRole("button", { name: "Read" }));
  await act(() => new Promise((done) => requestAnimationFrame(() => done(undefined))));
  expect(scroller.scrollTop).toBe(120);
  expect(container.querySelector(".delegation-group-drawer")).toBeNull();
});

it("opens the stored summary when the whole report cannot be fetched", async () => {
  // THE MUTANT: a rejected fetch left uncaught, so Read does nothing.
  render(<DelegationGroupCard group={one} loadReport={() => Promise.reject(new Error("delegation.report: gone"))} />);
  fireEvent.click(screen.getByRole("button", { name: "Read" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Read" })).toHaveAttribute("aria-expanded", "true"));
  expect(document.querySelector(".delegation-group-drawer h2")).toHaveTextContent("What I measured");
});

it("copies the whole report, not the clipped summary", async () => {
  // THE MUTANT: Copy writing `summary`.
  const writeText = vi.fn(async () => {});
  Object.assign(navigator, { clipboard: { writeText } });
  render(<DelegationGroupCard group={one} loadReport={async () => ({ text: "The whole report.", takeaway: null, files: [] })} />);
  fireEvent.click(screen.getByRole("button", { name: "Copy report" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("The whole report."));
});

it("redraws when a member's takeaway, files or time change on a new group", () => {
  // THE MUTANT: the memo given a comparator that ignores the group, so a re-sent group keeps the old card.
  const store = createAppStore(fakeApi());
  const { rerender } = mount(<StoreContext.Provider value={store}><DelegationGroupCard group={one} /></StoreContext.Provider>);
  const next: DelegationGroup = { ...one, members: [{ ...one.members[0]!, takeaway: "Caching the heights fixes it.", files: ["/w/fix.md"], elapsedMs: 60_000 }] };
  rerender(<StoreContext.Provider value={store}><DelegationGroupCard group={next} /></StoreContext.Provider>);
  expect(screen.getByText("Caching the heights fixes it.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Open fix.md" })).toBeVisible();
  expect(screen.getByText("1m 0s")).toBeVisible();
});

it("opens an older report's lowercase takeaway on a capital, and leaves a file name as written", () => {
  // THE MUTANT: the capital dropped, so "it ships today." starts the row in lowercase.
  expect(shownTakeaway({ ...one.members[0]!, takeaway: "it ships today." }, null)).toBe("It ships today.");
  expect(shownTakeaway({ ...one.members[0]!, takeaway: "config.ts holds the flag." }, null)).toBe("config.ts holds the flag.");
});

it("clips the line under the hover actions, measured as the pointer arrives, and drops file names at side-panel width", () => {
  // THE MUTANTS: the row never told how wide its actions are, so the line's clip covers nothing; the
  // narrow rules gone, so a chip's name runs under Reply and Copy at 420px.
  render(<DelegationGroupCard group={one} onOpen={() => {}} onReply={() => {}} loadReport={async () => null} />);
  const row = screen.getByRole("listitem");
  const acts = row.querySelector<HTMLElement>(".delegation-group-acts")!;
  Object.defineProperty(acts, "offsetWidth", { configurable: true, value: 170 });
  fireEvent.pointerEnter(row);
  expect(row.style.getPropertyValue("--acts-w")).toBe("170px");
  const css = readFileSync(join(__dirname, "../../styles/session.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(css).toMatch(/\.delegation-group-line \{\s*mask-image: linear-gradient\(to left, oklch\(0 0 0 \/ calc\(1 - var\(--acts-veil\)\)\) calc\(var\(--acts-w/);
  expect(css).toContain(".delegation-group-member:is(:hover, :focus-within) > .delegation-group-line { --acts-veil: 1; }");
  const narrow = /@container delegation-group \(max-width: 420px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  expect(narrow).toMatch(/\.delegation-group-out:not\(\[data-pr\]\) \.delegation-group-out-name \{ display: none; \}/);
  expect(narrow).toMatch(/\.delegation-group-name \{ flex-shrink: 0; max-width: 62%; \}/);
});
