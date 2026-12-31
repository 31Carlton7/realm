import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRef, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TurnDeliverables } from "@realm/contracts";
import { DeliverableCard, SpaceLabel } from "./DeliverableCard";
import { MadeInTurn } from "./MadeInTurn";
import { cardKindOf, groupReplyFiles, kindLabel, shelfCols, shelfShown, sizeLabel } from "./file-card-model";
import { resetThumbnailCache } from "../use-thumbnail";

vi.mock("./file-card-model", async (real) => {
  const model = await real<typeof import("./file-card-model")>();
  return { ...model, shelfShown: vi.fn(model.shelfShown) };
});
import { fileCardFence, useFileCardPortals } from "../../panes/session/rich/file-card-md";
import { Icon } from "@realm/ui";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, iconAsset } from "../../state/store.test-fakes";
import { CHAT_PICTURES_KEY, chatPictures } from "@realm/contracts";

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
    expect(cardKindOf("/a/churn.ipynb")).toBe("code");
    expect(cardKindOf("/a/churn.ipynb", "code")).toBe("code");
    expect(kindLabel("/a/churn.ipynb", "code")).toBe("Jupyter notebook");
    expect(sizeLabel(538_000)).toBe("538 KB");
    expect(sizeLabel(1_700_000)).toBe("1.7 MB");
  });
});

describe("DeliverableCard", () => {
  it("opens the file on a click", () => {
    const onOpen = vi.fn();
    render(<DeliverableCard path="/w/launch.mp4" size={538_000} onOpen={onOpen} />);
    const card = screen.getByRole("button", { name: "Open launch.mp4 in the right pane" });
    expect(card.textContent).toContain("Video · 538 KB");
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledWith("/w/launch.mp4");
  });
  it("ends in Open, part of the row's own button, which says where it opens", () => {
    // THE MUTANT: Open as a second button that does what the row already does, or no Open at all.
    const onOpen = vi.fn();
    const { container } = render(<DeliverableCard path="/w/index.html" size={12_000} onOpen={onOpen} />);
    const open = screen.getByRole("button", { name: "Open index.html in the right pane" });
    const word = container.querySelector<HTMLElement>(".fc-open-word")!;
    expect(word.parentElement).toBe(open);
    expect(word.textContent).toBe("Open");
    expect(word.title).toBe("Open on the right");
    fireEvent.click(word);
    expect(onOpen).toHaveBeenCalledWith("/w/index.html");
  });
  it("crops a picture into its tile from the sharp thumbnail", async () => {
    resetThumbnailCache();
    const thumb = vi.fn(async (_path: string, size?: string) => `data:image/png;base64,${size ?? "tile"}`);
    (window as unknown as { realm: unknown }).realm = { attachmentThumbnail: thumb };
    const { container } = render(<DeliverableCard path="/w/shot.png" size={9} onOpen={() => {}} />);
    await waitFor(() => expect(container.querySelector<HTMLImageElement>(".fc .ft.thumb img")?.src).toContain("shelf"));
    expect(thumb).toHaveBeenCalledWith("/w/shot.png", "shelf");
  });
  it("is two buttons side by side, never one inside the other", () => {
    const { container } = render(<DeliverableCard path="/w/kit.pdf" onOpen={() => {}} />);
    const buttons = Array.from(container.querySelectorAll("button"));
    expect(buttons.map((b) => b.className)).toEqual(["fc-open", "icon-btn fc-open-more"]);
    expect(buttons.every((b) => b.parentElement === container.querySelector(".fc"))).toBe(true);
    expect(container.querySelector("button button")).toBeNull();
  });
  it("opens the file's menu from Open's chevron, with the default app and Reveal in it, and does not open the file", async () => {
    // THE MUTANTS: the chevron also opening the file (a press for the menu pulls the pane over), and
    // the menu without the way to the file's own app.
    const reveal = vi.fn(async () => true);
    const openAttachment = vi.fn(async () => undefined);
    (window as unknown as { realm: unknown }).realm = { files: { stat, reveal }, openAttachment };
    const onOpen = vi.fn();
    render(<DeliverableCard path="/w/kit.pdf" onOpen={onOpen} />);
    const more = screen.getByRole("button", { name: "More ways to open kit.pdf" });
    fireEvent.click(more);
    expect(onOpen).not.toHaveBeenCalled();
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("menuitem").slice(0, 2).map((m) => m.textContent)).toEqual(["Open", "Open with the default app"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open with the default app" }));
    expect(openAttachment).toHaveBeenCalledWith("/w/kit.pdf");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
    expect(reveal).toHaveBeenCalledWith("/w/kit.pdf");
    expect(onOpen).not.toHaveBeenCalled();
  });
  it("opens the file's menu, Reveal in it, on a right-click and on the menu key", async () => {
    const reveal = vi.fn(async () => true);
    (window as unknown as { realm: unknown }).realm = { files: { stat, reveal } };
    const { container } = render(<DeliverableCard path="/w/kit.pdf" onOpen={() => {}} />);
    fireEvent.contextMenu(container.querySelector(".fc")!, { clientX: 10, clientY: 10 });
    expect(screen.getByRole("menuitem", { name: "Open" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Copy path" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
    expect(reveal).toHaveBeenCalledWith("/w/kit.pdf");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.keyDown(screen.getByRole("button", { name: /Open kit.pdf/ }), { key: "F10", shiftKey: true });
    expect(screen.getByRole("menuitem", { name: "Reveal in Finder" })).toBeTruthy();
  });
  it("a missing file keeps its name and says so, with nothing to open or reveal", () => {
    // THE MUTANT: the open cue on a card with nothing behind it.
    const { container } = render(<DeliverableCard path="/w/p95.png" state="missing" onOpen={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector(".fc-open-word")).toBeNull();
    expect(screen.getByText("Moved or deleted")).toBeTruthy();
    expect(container.querySelector(".nm")?.textContent).toBe("p95.png");
  });
  it("a missing file's menu reveals and copies, and Reveal says nothing is there", async () => {
    const reveal = vi.fn(async () => false);
    (window as unknown as { realm: unknown }).realm = { files: { stat, reveal } };
    const store = createAppStore(fakeApi());
    const { container } = render(<StoreContext.Provider value={store}><DeliverableCard path="/w/p95.png" state="missing" onOpen={() => {}} /></StoreContext.Provider>);
    fireEvent.contextMenu(container.querySelector(".fc")!, { clientX: 10, clientY: 10 });
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Reveal in Finder", "Copy path"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
    await waitFor(() => expect(store.getState().toasts.at(-1)?.text).toBe("Nothing is at /w/p95.png. It may have been moved or deleted."));
  });
  it("a file being written says Writing… and shows no size, no cue and no reveal", () => {
    const { container } = render(<DeliverableCard path="/w/t.mp4" size={9} state="writing" onOpen={() => {}} />);
    expect(container.textContent).toContain("Writing…");
    expect(container.textContent).not.toContain("9 B");
    expect(container.querySelector(".fc-open-word, button")).toBeNull();
  });
  it("takes the open tint while its file is open", () => {
    const { container } = render(<DeliverableCard path="/w/t.mp4" open onOpen={() => {}} />);
    expect(container.querySelector(".fc.open .fc-open-word")).not.toBeNull();
  });
});

describe("SpaceLabel", () => {
  const picture = iconAsset("pic", "p1", { kind: "image", mime: "image/png", dataText: "data:image/png;base64,iVBORw0KGgo=" });
  const label = (space: { name: string; icon: string; color: string }) => {
    const store = createAppStore(fakeApi());
    store.setState({ iconAssets: { p1: [picture] } });
    return render(<StoreContext.Provider value={store}><SpaceLabel space={space} /></StoreContext.Provider>).container;
  };

  it("wears the space's own glyph, solid at 9 in the 14px tile on its colour, not a cube", () => {
    // THE MUTANT: the cube every space's label drew, whatever its icon (the owner, 12-20).
    const tile = label({ name: "Atlas", icon: "rocket", color: "#4cc9f0" }).querySelector<HTMLElement>(".spc .space-tile-mark")!;
    const glyph = tile.querySelector("svg")!;
    expect(glyph.getAttribute("width")).toBe("9");
    expect(glyph.innerHTML).toBe(render(<Icon name="rocket" size={9} solid />).container.querySelector("svg")!.innerHTML);
    expect(glyph.innerHTML).not.toBe(render(<Icon name="cube" size={9} solid />).container.querySelector("svg")!.innerHTML);
    expect(tile.style.backgroundColor).toBe("rgb(76, 201, 240)");
  });

  it("wears a picture space's picture, edge to edge with no colour under it", () => {
    const tile = label({ name: "Orbit", icon: "asset:pic", color: "#ffffff" }).querySelector<HTMLElement>(".spc .space-tile-mark")!;
    expect(tile.querySelector("img.space-picture")).toHaveAttribute("src", picture.dataText);
    expect(tile.style.backgroundColor).toBe("");
  });
});

describe("MadeInTurn", () => {
  const forty = [f("/w/teaser.mp4", "video", 1_700_000), f("/w/kit.pdf", "pdf"), f("/w/index.html", "html"),
    ...Array.from({ length: 37 }, (_, i) => f(`/w/a${i}.js`, "code", 100))];
  /** The row as the ResizeObserver reports it, `px` wide. */
  const rowWidth = (px: number) => {
    vi.stubGlobal("ResizeObserver", class {
      constructor(private fn: ResizeObserverCallback) {}
      observe() { this.fn([{ contentRect: { width: px } } as ResizeObserverEntry], this as unknown as ResizeObserver); }
      unobserve() {} disconnect() {}
    });
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it("fits as many files as the column holds on one row, with +N in the last cell", () => {
    expect(shelfCols(720)).toBe(8);
    expect(shelfShown(8, 8)).toBe(8);
    expect(shelfShown(8, 12)).toBe(7);
    expect(shelfShown(8, 3)).toBe(3);
    expect(shelfCols(300)).toBe(3);
    expect(shelfShown(3, 12)).toBe(2);
    expect(shelfCols(0)).toBe(8);
  });

  it("re-renders on a resize only when the column count changes", async () => {
    let report: (px: number) => void = () => {};
    vi.stubGlobal("ResizeObserver", class {
      constructor(private fn: ResizeObserverCallback) {}
      observe() { report = (px) => this.fn([{ contentRect: { width: px } } as ResizeObserverEntry], this as unknown as ResizeObserver); report(720); }
      unobserve() {} disconnect() {}
    });
    const { container } = render(<MadeInTurn deliverables={turn(forty)} onOpen={() => {}} />);
    await waitFor(() => expect(container.querySelector(".fc.missing")).not.toBeNull());
    // `shelfShown` runs once per render of the shelf.
    const renders = () => vi.mocked(shelfShown).mock.calls.length;
    const settled = renders();
    for (let px = 700; px < 732; px += 1) act(() => report(px));
    // Thirty-two resizes inside one column count (8). React may render once more before it bails out
    // of an unchanged state; a shelf that stored the width renders on every one.
    expect(renders() - settled).toBeLessThanOrEqual(1);
    act(() => report(300));
    expect(vi.mocked(shelfShown).mock.calls.at(-1)).toEqual([3, 40]);
  });

  it("lays a turn's files on one shelf row and folds the rest under +N, which opens them in place", () => {
    rowWidth(720);
    for (const x of forty) onDisk.add(x.path);
    const { container } = render(<MadeInTurn deliverables={turn(forty)} onOpen={() => {}} />);
    expect((container.querySelector(".made") as HTMLElement).style.getPropertyValue("--made-cols")).toBe("8");
    expect(container.querySelectorAll(".made-row:not(.extra) .fc")).toHaveLength(7);
    expect(container.querySelector(".made-h .cnt")?.textContent).toBe("40 files");
    const more = screen.getByRole("button", { name: "Show 33 more files" });
    expect(more.textContent).toBe("+33");
    expect((container.querySelector(".made-row.extra") as HTMLElement).hidden).toBe(true);
    fireEvent.click(more);
    expect((container.querySelector(".made-row.extra") as HTMLElement).hidden).toBe(false);
    expect(container.querySelectorAll(".made-row.extra .fc")).toHaveLength(33);
    expect(more.textContent).toBe("Show less");
  });
  it("draws no +N when every file fits", () => {
    rowWidth(720);
    const { container } = render(<MadeInTurn deliverables={turn(forty.slice(0, 8))} onOpen={() => {}} />);
    expect(container.querySelectorAll(".made-row .fc")).toHaveLength(8);
    expect(container.querySelector(".fc-more")).toBeNull();
  });
  it("draws the shelf only under a turn: a reply's own card keeps its row", () => {
    const { container } = render(<MadeInTurn deliverables={turn([f("/w/a.pdf", "pdf")])} onOpen={() => {}} />);
    expect(container.querySelector(".made-row .fc")?.classList.contains("icon")).toBe(true);
    const reply = render(<DeliverableCard path="/w/b.pdf" onOpen={() => {}} />).container;
    expect(reply.querySelector(".fc")?.classList.contains("icon")).toBe(false);
    expect(reply.querySelector(".fc .meta")).not.toBeNull();
  });
  it("shows a file with no picture as its own mark and its whole name, nothing else", () => {
    const { container } = render(<MadeInTurn deliverables={turn([f("/w/plan.md", "document")])} onOpen={() => {}} />);
    const item = container.querySelector(".fc.icon")!;
    expect(item.querySelector(".sq .file-mark img")?.getAttribute("width")).toBe("48");
    expect(item.querySelector(".nm")?.textContent).toBe("plan.md");
    expect(item.querySelector(".meta, .fc-open-more, .fc-open-word")).toBeNull();
  });
  it("crops a picture into the square from a thumbnail minted for it, and rings it when it is open", async () => {
    resetThumbnailCache();
    const thumb = vi.fn(async (_path: string, size?: string) => `data:image/png;base64,${size ?? "tile"}`);
    (window as unknown as { realm: unknown }).realm = { files: { stat }, attachmentThumbnail: thumb };
    onDisk.add("/w/shot.png");
    const onOpen = vi.fn();
    const { container } = render(<MadeInTurn deliverables={turn([f("/w/shot.png", "image"), f("/w/plan.md", "document")])} onOpen={onOpen} />);
    await waitFor(() => expect(container.querySelector<HTMLElement>(".fc.icon[data-picture] .sq")?.style.backgroundImage).toContain("shelf"));
    expect(thumb).toHaveBeenCalledWith("/w/shot.png", "shelf");
    const [picture, mark] = container.querySelectorAll(".fc.icon");
    expect(picture!.classList.contains("open")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Open shot.png/ }));
    expect(onOpen).toHaveBeenCalledWith("/w/shot.png");
    expect(picture!.classList.contains("open")).toBe(true);
    expect(mark!.classList.contains("open")).toBe(false);
    expect(mark!.hasAttribute("data-picture")).toBe(false);
  });
  it("marks a video's picture with the play badge, and a still with none", async () => {
    resetThumbnailCache();
    (window as unknown as { realm: unknown }).realm = { files: { stat }, attachmentThumbnail: vi.fn(async () => "data:image/png;base64,AAAA") };
    onDisk.add("/w/teaser.mp4").add("/w/shot.png");
    const { container } = render(<MadeInTurn deliverables={turn([f("/w/teaser.mp4", "video"), f("/w/shot.png", "image")])} onOpen={() => {}} />);
    await waitFor(() => expect(container.querySelectorAll(".fc.icon[data-picture]")).toHaveLength(2));
    const [video, still] = container.querySelectorAll(".fc.icon");
    expect(video!.querySelector(".sq .play svg")).not.toBeNull();
    expect(still!.querySelector(".play")).toBeNull();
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
  it("gives a shelf item the file's menu, without the Open control it has no room for", async () => {
    onDisk.add("/w/a.pdf");
    const { container } = render(<MadeInTurn deliverables={turn([f("/w/a.pdf", "pdf")])} onOpen={() => {}} />);
    expect(container.querySelector(".fc-open-more")).toBeNull();
    fireEvent.contextMenu(container.querySelector(".made-row .fc")!, { clientX: 10, clientY: 10 });
    expect(screen.getByRole("menuitem", { name: "Reveal in Finder" })).toBeTruthy();
  });
  it("marks a card whose file has since gone", async () => {
    const { container } = render(<MadeInTurn deliverables={turn([f("/w/gone.pdf", "pdf")])} onOpen={() => {}} />);
    await waitFor(() => expect(container.querySelector(".fc.icon.missing")?.getAttribute("title")).toBe("Moved or deleted"));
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
  it("names no space on its cards, and the folder of a file outside the checkout", async () => {
    // THE MUTANT: the session's own space on every card of the reply, which says nothing about the file.
    const html = fileCardFence("realm-file", "```realm-file\nplan.md\n/Users/ada/Downloads/hero-dusk.pdf\n```\n", "plan.md\n/Users/ada/Downloads/hero-dusk.pdf\n")!;
    const files = { cwd: "/w", root: "/w", known: new Set<string>(), onOpen: () => {} };
    const inner = { __html: html };
    onDisk.add("/w/plan.md").add("/Users/ada/Downloads/hero-dusk.pdf");
    function Reply() {
      const body = useRef<HTMLDivElement>(null);
      const portals = useFileCardPortals(body, html, files);
      return <><div ref={body} dangerouslySetInnerHTML={inner} />{portals}</>;
    }
    const { container } = render(<Reply />);
    await waitFor(() => expect(container.querySelectorAll(".fcs > .fc")).toHaveLength(2));
    const [inside, outside] = [...container.querySelectorAll(".fcs > .fc")];
    await waitFor(() => expect(inside!.querySelector(".meta")?.textContent).toBe("Markdown · 7 B"));
    expect(inside!.querySelector(".where, .spc")).toBeNull();
    expect(outside!.querySelector(".meta .where")?.textContent).toBe("~/Downloads");
  });
});

describe("a reply's files share one card", () => {
  it("splits the pictures from the rest, in the order named, and takes a file named twice once", () => {
    // THE MUTANTS: a set that keeps a duplicate as a second row, and one that sorts the rows.
    const pictured = (p: string) => p.endsWith(".png");
    expect(groupReplyFiles(["/w/b.pdf", "/w/a.png", "/w/a.pdf", "/w/b.pdf", "/w/a.png"], pictured))
      .toEqual({ pictures: ["/w/a.png"], rows: ["/w/b.pdf", "/w/a.pdf"] });
    expect(groupReplyFiles([], pictured)).toEqual({ pictures: [], rows: [] });
  });

  it("draws every file of the reply as a row of ONE card, a second fence's files included", async () => {
    // THE MUTANT: a card per fence, so two PDFs named in two fences stand in two cards.
    const one = fileCardFence("realm-file", "```realm-file\nwhy.pdf\n```\n", "why.pdf\n")!;
    const two = fileCardFence("realm-file", "```realm-file\nmary.pdf\nwhy.pdf\n```\n", "mary.pdf\nwhy.pdf\n")!;
    const html = `${one}<p>And another.</p>${two}`;
    const files = { cwd: "/w", root: "/w", known: new Set<string>(), onOpen: () => {} };
    const inner = { __html: html };
    onDisk.add("/w/why.pdf").add("/w/mary.pdf");
    function Reply() {
      const body = useRef<HTMLDivElement>(null);
      const portals = useFileCardPortals(body, html, files);
      return <><div ref={body} dangerouslySetInnerHTML={inner} />{portals}</>;
    }
    const { container } = render(<Reply />);
    await waitFor(() => expect(container.querySelectorAll(".fcs > .fc")).toHaveLength(2));
    expect(container.querySelectorAll(".fcs")).toHaveLength(1);
    expect([...container.querySelectorAll(".fcs .nm")].map((n) => n.textContent)).toEqual(["why.pdf", "mary.pdf"]);
    expect(container.querySelector(".fcs")?.getAttribute("aria-label")).toBe("2 files");
  });
});

describe("a reply's pictures", () => {
  const lines = ["wide.png", "tall.jpg", "square.webp", "kit.pdf"];
  const files = (onOpen = vi.fn()) => ({ cwd: "/w", root: "/w", known: new Set<string>(), onOpen });
  const thumb = vi.fn(async (path: string, size?: string) => `data:image/png;base64,${size}:${path}`);
  beforeEach(() => {
    resetThumbnailCache();
    for (const l of lines) onDisk.add(`/w/${l}`);
    (window as unknown as { realm: unknown }).realm = { files: { stat, reveal: vi.fn(async () => true) }, attachmentThumbnail: thumb };
  });
  const text = `${lines.join("\n")}\n`;
  const html = fileCardFence("realm-file", `\`\`\`realm-file\n${text}\`\`\`\n`, text)!;
  const inner = { __html: html };
  function Reply({ ctx = files(), store = createAppStore(fakeApi()) }: { ctx?: ReturnType<typeof files>; store?: ReturnType<typeof createAppStore> }) {
    const body = useRef<HTMLDivElement>(null);
    const [held] = useState(() => ({ ctx, store }));
    const portals = useFileCardPortals(body, html, held.ctx);
    return <StoreContext.Provider value={held.store}><div ref={body} dangerouslySetInnerHTML={inner} />{portals}</StoreContext.Provider>;
  }

  it("are one strip of thumbnails with no name or size, and every other kind keeps its card", async () => {
    // THE MUTANT: pictures sent back through the card.
    const { container } = render(<Reply />);
    await waitFor(() => expect(container.querySelectorAll(".fc-strip img")).toHaveLength(3));
    const strip = container.querySelector<HTMLElement>(".fc-strip")!;
    expect(strip.textContent).toBe("");
    expect([...strip.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["wide.png", "tall.jpg", "square.webp"]);
    expect([...container.querySelectorAll(".fcs > .fc")].map((c) => c.querySelector(".nm")?.textContent)).toEqual(["kit.pdf"]);
    expect(strip.querySelector(".fc, .meta, .nm")).toBeNull();
  });
  it("draws each from a thumbnail, never the file itself", async () => {
    const { container } = render(<Reply />);
    await waitFor(() => expect(container.querySelector<HTMLImageElement>(".fc-strip img")?.src).toContain("card-top:/w/wide.png"));
    expect(thumb).toHaveBeenCalledWith("/w/wide.png", "card-top");
  });
  it("leaves a picture that is not there yet, or has gone, on today's row", async () => {
    onDisk.delete("/w/tall.jpg");
    const { container } = render(<Reply />);
    await waitFor(() => expect(container.querySelectorAll(".fcs > .fc")).toHaveLength(2));
    expect(container.querySelector(".fcs .fc.missing .nm")?.textContent).toBe("tall.jpg");
    expect([...container.querySelectorAll(".fc-strip button")].map((b) => b.getAttribute("aria-label"))).toEqual(["wide.png", "square.webp"]);
  });
  it("brings back today's cards under the Cards setting", async () => {
    // THE MUTANT: the setting not consulted.
    const store = createAppStore(fakeApi());
    await act(async () => { await store.getState().setChatPictures("cards"); });
    const { container } = render(<Reply store={store} />);
    await waitFor(() => expect(container.querySelectorAll(".fcs > .fc")).toHaveLength(4));
    expect(container.querySelector(".fc-strip")).toBeNull();
    await act(async () => { await store.getState().setChatPictures("thumbnails"); });
    await waitFor(() => expect(container.querySelectorAll(".fc-strip button")).toHaveLength(3));
  });
  it("opens a picture where its card would, from a real button that Enter and Space press too", async () => {
    const onOpen = vi.fn();
    render(<Reply ctx={files(onOpen)} />);
    const pic = await screen.findByRole("button", { name: "tall.jpg" });
    fireEvent.click(pic);
    expect(onOpen).toHaveBeenCalledWith("/w/tall.jpg", null);
    expect(pic.tagName).toBe("BUTTON");
  });
  it("keeps the file's menu, Reveal in it, on a right-click and on the menu key", async () => {
    render(<Reply />);
    const pic = await screen.findByRole("button", { name: "wide.png" });
    fireEvent.contextMenu(pic, { clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Reveal in Finder" }));
    expect((window as unknown as { realm: { files: { reveal: ReturnType<typeof vi.fn> } } }).realm.files.reveal).toHaveBeenCalledWith("/w/wide.png");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.keyDown(pic, { key: "F10", shiftKey: true });
    expect(screen.getByRole("menuitem", { name: "Copy path" })).toBeTruthy();
  });
  it("is stored under its key, thumbnails until a home says otherwise", async () => {
    expect(chatPictures("bogus")).toBe("thumbnails");
    const fresh = createAppStore(fakeApi({}));
    await fresh.getState().boot();
    expect(fresh.getState().chatPictures).toBe("thumbnails");
    const api = fakeApi({ settings: { [CHAT_PICTURES_KEY]: "cards" } });
    const store = createAppStore(api);
    await store.getState().boot();
    expect(store.getState().chatPictures).toBe("cards");
    await store.getState().setChatPictures("thumbnails");
    expect(api.calls).toContain(`setSetting:${CHAT_PICTURES_KEY}=thumbnails`);
  });
});
