import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useLayoutEffect, useRef } from "react";
import { renderMarkdown } from "../panes/session/Markdown";
import { tableCsv, tableMarkdown, useTableTools } from "./table-tools";

const TABLE = [
  "| Engine | Plan | Used |",
  "| --- | --- | ---: |",
  "| Claude | Max, 5 h | 62% |",
  '| Codex | "Pro" | 41% |',
  "| a \\| b | x | 1 |",
].join("\n");

function tableFrom(md: string): HTMLTableElement {
  const host = document.createElement("div");
  host.innerHTML = renderMarkdown(md);
  return host.querySelector("table")!;
}

function Prose({ md }: { md: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { ref.current!.innerHTML = renderMarkdown(md); }, [md]);
  const tools = useTableTools(ref);
  return <div><div ref={ref} />{tools}</div>;
}

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("a table copied out", () => {
  it("as markdown keeps the head, the alignment and an escaped pipe", () => {
    expect(tableMarkdown(tableFrom(TABLE))).toBe([
      "| Engine | Plan | Used |",
      "| --- | --- | ---: |",
      "| Claude | Max, 5 h | 62% |",
      '| Codex | "Pro" | 41% |',
      "| a \\| b | x | 1 |",
    ].join("\n"));
  });

  it("as CSV quotes a field with a comma or a quote, and doubles its quotes", () => {
    expect(tableCsv(tableFrom(TABLE))).toBe([
      "Engine,Plan,Used",
      'Claude,"Max, 5 h",62%',
      'Codex,"""Pro""",41%',
      "a | b,x,1",
    ].join("\n"));
  });
});

describe("the table's toolbar", () => {
  it("sits on every table the markdown draws, outside its scroller", () => {
    render(<Prose md={TABLE} />);
    const card = document.querySelector(".md-table")!;
    expect(card.querySelector(":scope > .md-table-tools [data-table-tool=expand]")).not.toBeNull();
    expect(card.querySelector(":scope > .md-table-tools [data-table-tool=copy]")).not.toBeNull();
    expect(card.querySelector(".md-scroll .md-table-tools")).toBeNull();
  });

  it("Expand opens the table across a sheet, and Escape closes it", () => {
    render(<Prose md={TABLE} />);
    fireEvent.click(screen.getByRole("button", { name: "Expand table" }));
    const sheet = screen.getByRole("dialog");
    expect(sheet.querySelector(".md-table-expanded table")?.textContent).toContain("Claude");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Copy offers Markdown and CSV, and puts the one chosen on the clipboard with a tick", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<Prose md={TABLE} />);
    const copy = screen.getByRole("button", { name: "Copy table" });
    fireEvent.click(copy);
    await act(async () => { vi.runOnlyPendingTimers(); });
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy as CSV" }));
    expect(writeText).toHaveBeenCalledWith(tableCsv(document.querySelector(".md-table table")!));
    expect(copy.querySelector(".icon-swap")!.hasAttribute("data-on")).toBe(true);
    await act(async () => { vi.advanceTimersByTime(1500); });
    expect(copy.querySelector(".icon-swap")!.hasAttribute("data-on")).toBe(false);

    fireEvent.click(copy);
    await act(async () => { vi.runOnlyPendingTimers(); });
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy as Markdown" }));
    expect(writeText).toHaveBeenLastCalledWith(tableMarkdown(document.querySelector(".md-table table")!));
  });
});
