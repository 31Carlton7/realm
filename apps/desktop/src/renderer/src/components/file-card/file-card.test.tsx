import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TurnDeliverables } from "@realm/contracts";
import { DeliverableCard, SpaceLabel } from "./DeliverableCard";
import { MadeInTurn } from "./MadeInTurn";
import { cardKindOf, kindLabel, sizeLabel } from "./file-card-model";
import { fileCardFence } from "../../panes/session/rich/file-card-md";

const onDisk = new Set<string>();
const stat = vi.fn(async (path: string) => (onDisk.has(path) ? { path, size: 7, mtimeMs: 0 } : null));
beforeEach(() => { onDisk.clear(); (window as unknown as { realm: unknown }).realm = { files: { stat } }; });
afterEach(cleanup);

const turn = (files: TurnDeliverables["files"], totalFiles = files.length): TurnDeliverables => ({ settledAt: 1, startedAfterSeq: null, files, totalFiles });
const f = (path: string, kind: TurnDeliverables["files"][number]["kind"], size = 2000) => ({ path, kind, size, change: "made" as const });

describe("card model", () => {
  it("says what a file is and how big", () => {
    expect(cardKindOf("/a/b.csv", "data")).toBe("xls");
    expect(cardKindOf("/a/b.mp4", "video")).toBe("vid");
    expect(cardKindOf("/a/p95.png")).toBe("img");
    expect(cardKindOf("/a/t.mp4")).toBe("vid");
    expect(kindLabel("/a/b.html", "html")).toBe("Web page");
    expect(kindLabel("/a/b.png", "img")).toBe("PNG");
    expect(sizeLabel(538_000)).toBe("538 KB");
    expect(sizeLabel(1_700_000)).toBe("1.7 MB");
  });
});

describe("DeliverableCard", () => {
  it("opens the file on a click and names the pane in its title", () => {
    const onOpen = vi.fn();
    render(<DeliverableCard path="/w/launch.mp4" size={538_000} onOpen={onOpen} />);
    const card = screen.getByRole("button", { name: "Open launch.mp4 in the right pane" });
    expect(card.title).toBe("Open in the right pane");
    expect(card.textContent).toContain("Video · 538 KB");
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith("/w/launch.mp4");
  });
  it("sends a page to the browser pane", () => {
    render(<DeliverableCard path="/w/index.html" size={12_000} onOpen={() => {}} />);
    expect(screen.getByRole("button").title).toBe("Open in the browser pane");
  });
  it("a missing file keeps its name and says so, with nothing to open", () => {
    const { container } = render(<DeliverableCard path="/w/p95.png" state="missing" onOpen={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Moved or deleted")).toBeTruthy();
    expect(container.querySelector(".nm")?.textContent).toBe("p95.png");
  });
  it("a file being written says Writing… and shows no size", () => {
    const { container } = render(<DeliverableCard path="/w/t.mp4" size={9} state="writing" />);
    expect(container.textContent).toContain("Writing…");
    expect(container.textContent).not.toContain("9 B");
  });
  it("takes the open tint while its file is open", () => {
    const { container } = render(<DeliverableCard path="/w/t.mp4" open onOpen={() => {}} />);
    expect(container.querySelector(".fc.open .open-label")?.textContent).toBe("Open");
  });
});

describe("SpaceLabel", () => {
  it("holds its solid cube at 9 in the 14px tile, the size every 14px space tile uses", () => {
    const { container } = render(<SpaceLabel space={{ name: "Atlas", icon: "rocket", color: "#4cc9f0" }} />);
    const glyph = container.querySelector(".space-tile svg")!;
    expect(glyph.getAttribute("width")).toBe("9");
    expect(glyph.getAttribute("height")).toBe("9");
  });
});

describe("MadeInTurn", () => {
  const forty = [f("/w/teaser.mp4", "video", 1_700_000), f("/w/kit.pdf", "pdf"), f("/w/index.html", "html"),
    ...Array.from({ length: 37 }, (_, i) => f(`/w/a${i}.js`, "code", 100))];

  it("shows three files and folds the rest under +N, which opens them in place", () => {
    for (const x of forty) onDisk.add(x.path);
    const { container } = render(<MadeInTurn deliverables={turn(forty)} onOpen={() => {}} />);
    expect(container.querySelectorAll(".made-row:not(.extra) .fc")).toHaveLength(3);
    expect(container.querySelector(".made-h .cnt")?.textContent).toBe("40 files");
    const more = screen.getByRole("button", { name: "Show 37 more files" });
    expect(more.textContent).toBe("+37");
    expect((container.querySelector(".made-row.extra") as HTMLElement).hidden).toBe(true);
    fireEvent.click(more);
    expect((container.querySelector(".made-row.extra") as HTMLElement).hidden).toBe(false);
    expect(container.querySelectorAll(".made-row.extra .fc")).toHaveLength(37);
    expect(more.textContent).toBe("Show less");
  });
  it("puts a file the reply named ahead of a larger one", () => {
    const { container } = render(<MadeInTurn deliverables={turn([f("/w/big.mp4", "video"), { ...f("/w/named.pdf", "pdf"), named: true }])} onOpen={() => {}} />);
    expect(container.querySelector(".fc .nm")?.textContent).toBe("named.pdf");
  });
  it("opens a card's file", () => {
    onDisk.add("/w/a.pdf");
    const onOpen = vi.fn();
    render(<MadeInTurn deliverables={turn([f("/w/a.pdf", "pdf")])} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: /Open a.pdf/ }));
    expect(onOpen).toHaveBeenCalledWith("/w/a.pdf");
  });
  it("marks a card whose file has since gone", async () => {
    render(<MadeInTurn deliverables={turn([f("/w/gone.pdf", "pdf")])} onOpen={() => {}} />);
    await waitFor(() => expect(screen.getByText("Moved or deleted")).toBeTruthy());
  });
});

describe("realm-file fence", () => {
  it("is cards once closed and code while it is open", () => {
    expect(fileCardFence("realm-file", "```realm-file\na.pdf\n```\n", "a.pdf\n")).toContain("md-filecards");
    expect(fileCardFence("realm-file", "```realm-file\na.pdf\n", "a.pdf\n")).toBeNull();
    expect(fileCardFence("ts", "```ts\nx\n```\n", "x")).toBeNull();
  });
  it("escapes what it parks", () => {
    expect(fileCardFence("realm-file", '```realm-file\n"><b>\n```\n', '"><b>\n')).not.toContain("<b>");
  });
});
