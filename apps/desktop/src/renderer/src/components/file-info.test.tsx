import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef } from "react";

const readPixels = vi.fn(async (_path: string) => ({ w: 1200, h: 800 }));
vi.mock("./file-pixels", () => ({ readPixels: (path: string) => readPixels(path) }));

import { FileInfo } from "./FileInfo";
import { folderOf, formatDate, formatSize, typeLabel } from "./file-info";

const CREATED = Date.UTC(2026, 11, 27, 18, 5);
const MODIFIED = Date.UTC(2026, 11, 28, 9, 41);

function stub(answer: (path: string) => { size: number } | null) {
  const stat = vi.fn(async (path: string) => {
    const a = answer(path);
    return a && { path, size: a.size, mtimeMs: MODIFIED, birthtimeMs: CREATED };
  });
  const reveal = vi.fn(async () => true);
  vi.stubGlobal("realm", { files: { stat, reveal } });
  return { stat, reveal };
}

/** The ⋯ the popover hangs from, with Get info open under it. */
function Harness({ path, onClose }: { path: string; onClose: () => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchor} type="button">More</button>
      <FileInfo path={path} anchorRef={anchor} onClose={onClose} />
    </>
  );
}

const rows = (dialog: HTMLElement) =>
  Object.fromEntries([...dialog.querySelectorAll(".file-info-row")].map((r) => [r.querySelector("dt")!.textContent, r.querySelector("dd span")!.textContent]));

beforeEach(() => { readPixels.mockClear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("Get info's words", () => {
  it("names a file's type in words", () => {
    expect(typeLabel("/a/shot.png")).toBe("PNG image");
    expect(typeLabel("/a/photo.JPG")).toBe("JPEG image");
    expect(typeLabel("/a/clip.mp4")).toBe("MPEG-4 video");
    expect(typeLabel("/a/brief.pdf")).toBe("PDF document");
    expect(typeLabel("/a/notes.md")).toBe("Markdown document");
    expect(typeLabel("/a/server.ts")).toBe("TypeScript file");
    expect(typeLabel("/a/Makefile")).toBe("File");
  });

  it("counts bytes in decimal units, as the Finder does", () => {
    expect(formatSize(1, "en-US")).toBe("1 byte");
    expect(formatSize(512, "en-US")).toBe("512 bytes");
    expect(formatSize(12_345, "en-US")).toBe("12 KB");
    expect(formatSize(1_412_345, "en-US")).toBe("1.4 MB");
    expect(formatSize(2_000_000, "en-US")).toBe("2 MB");
    expect(formatSize(2_054_000_000, "en-US")).toBe("2.05 GB");
  });

  it("dates in the person's locale, with the time", () => {
    const said = formatDate(MODIFIED, "en-US");
    expect(said).toMatch(/Dec 28, 2026/);
    expect(said).toMatch(/\d{1,2}:\d{2}/);
  });

  it("shortens the folder under the home folder", () => {
    expect(folderOf("/Users/u/realm-scratch/cards/docs-still.png")).toBe("~/realm-scratch/cards");
    expect(folderOf("/tmp/a.md")).toBe("/tmp");
  });
});

describe("Get info", () => {
  it("shows a picture's dimensions with its size, folder and dates", async () => {
    stub(() => ({ size: 1_412_345 }));
    render(<Harness path="/Users/u/shots/docs-still.png" onClose={() => {}} />);
    const dialog = await screen.findByRole("dialog", { name: "Info for docs-still.png" });
    await waitFor(() => expect(rows(dialog)["Dimensions"]).toBe("1200 × 800"));
    expect(rows(dialog)).toMatchObject({
      Kind: "PNG image", Size: "1.4 MB (1,412,345 bytes)", Where: "~/shots",
      Created: formatDate(CREATED), Modified: formatDate(MODIFIED),
    });
    expect(within(dialog).getByRole("heading", { name: "docs-still.png" })).toBeInTheDocument();
  });

  /* THE mutant: drop the dimensions guard, and a Markdown file or a PDF grows a Dimensions row. */
  it("leaves out the rows a file does not have", async () => {
    stub(() => ({ size: 2048 }));
    for (const path of ["/Users/u/notes/plan.md", "/Users/u/notes/brief.pdf"]) {
      const { unmount } = render(<Harness path={path} onClose={() => {}} />);
      const dialog = await screen.findByRole("dialog");
      await waitFor(() => expect(rows(dialog)["Size"]).toBe("2 KB (2,048 bytes)"));
      expect(Object.keys(rows(dialog))).toEqual(["Kind", "Size", "Where", "Created", "Modified"]);
      expect(dialog.querySelector(".file-info-row dd span:empty")).toBeNull();
      unmount();
    }
    expect(readPixels).not.toHaveBeenCalled();
  });

  it("gives the exact bytes only where the size was rounded", async () => {
    stub(() => ({ size: 23 }));
    render(<Harness path="/Users/u/a.md" onClose={() => {}} />);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(rows(dialog)["Size"]).toBe("23 bytes"));
  });

  it("closes on Escape and gives the keyboard back to the ⋯", async () => {
    stub(() => ({ size: 10 }));
    const onClose = vi.fn();
    render(<Harness path="/Users/u/a.md" onClose={onClose} />);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More" }));
  });

  it("closes from its own close button and on a press outside", async () => {
    stub(() => ({ size: 10 }));
    const onClose = vi.fn();
    const { unmount } = render(<Harness path="/Users/u/a.md" onClose={onClose} />);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    unmount();
    render(<Harness path="/Users/u/a.md" onClose={onClose} />);
    await screen.findByRole("dialog");
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });

  it("reveals the file from its folder's row", async () => {
    const { reveal } = stub(() => ({ size: 10 }));
    render(<Harness path="/Users/u/a.md" onClose={() => {}} />);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Show in Finder" }));
    expect(reveal).toHaveBeenCalledWith("/Users/u/a.md");
  });

  it("keeps what it knew and says so when the file goes while it is open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let there = true;
    stub(() => (there ? { size: 5000 } : null));
    render(<Harness path="/Users/u/a.md" onClose={() => {}} />);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(rows(dialog)["Size"]).toBe("5 KB (5,000 bytes)"));
    there = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect(await within(dialog).findByRole("status")).toHaveTextContent("No longer on disk");
    expect(rows(dialog)["Size"]).toBe("5 KB (5,000 bytes)");
    expect(within(dialog).queryByRole("button", { name: "Show in Finder" })).toBeNull();
  });
});
