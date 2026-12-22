import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { FileCard } from "./FileCard";
import { forgetThumbnails, resetThumbnailCache } from "./use-thumbnail";
import { allOnScreen } from "./on-screen.test-fakes";

beforeEach(() => { resetThumbnailCache(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** The bridge, holding one picture for anything asked of it. */
function bridge() {
  const attachmentThumbnail = vi.fn(async (_path: string, _size?: string) => "data:image/png;base64,AAAA");
  vi.stubGlobal("realm", { attachmentThumbnail });
  return attachmentThumbnail;
}

/** An observer the case answers by hand: `show()` is the card scrolling into view, and `watching`
 *  counts the observers still connected. */
function observerByHand() {
  let show: (() => void) | null = null;
  const connected = new Set<object>();
  vi.stubGlobal("IntersectionObserver", class {
    readonly cb: IntersectionObserverCallback;
    constructor(cb: IntersectionObserverCallback) { this.cb = cb; }
    observe(el: Element) {
      connected.add(this);
      show = () => this.cb([{ isIntersecting: true, target: el } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    unobserve() {}
    disconnect() { connected.delete(this); }
    takeRecords() { return []; }
  });
  return { show: () => act(() => { show?.(); }), watching: () => connected.size };
}

const card = (path: string) => (
  <FileCard path={path} name={path.split("/").pop()!} type="image" title={path} onOpen={() => {}} />
);

describe("a file card's picture", () => {
  it("is not asked for until the card has been on screen", async () => {
    /* A folder listing mounts every card the folder holds — up to four hundred — and a card that asked
       on mount queued a decode in main for each of them, or a QuickLook child process for each phone
       photo, the moment the grid opened. THE MUTANT: pass `ask` as true (or drop the observer), and
       the request goes out before anything has been seen. */
    const asked = bridge();
    const { show } = observerByHand();
    const { container } = render(card("/space/shot.png"));
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).not.toHaveBeenCalled();
    expect(container.querySelector(".library-tile-mark")).not.toBeNull();

    await show();
    await waitFor(() => expect(asked).toHaveBeenCalledWith("/space/shot.png", "card-top"));
    await waitFor(() => expect(container.querySelector(".library-tile[data-thumb] > img.library-tile-thumb")).not.toBeNull());
  });

  it("stops watching the moment it has been seen", async () => {
    /* Seen is for good, so the observer has nothing left to report — and a folder of four hundred
       cards that kept four hundred observers connected after every one had answered would be paying
       for a question already settled. THE MUTANT: let the effect subscribe again once `seen` flips. */
    bridge();
    const { show, watching } = observerByHand();
    render(card("/space/shot.png"));
    expect(watching()).toBe(1);
    await show();
    await waitFor(() => expect(document.querySelector("img.library-tile-thumb")).not.toBeNull());
    expect(watching()).toBe(0);
  });

  it("draws a picture it already has on the first frame, without waiting to be seen again", async () => {
    /* Closing the panel and opening it again remounts every card. The picture is in the cache by
       then, and costs nothing to draw — so a card that held it back until the observer answered
       flashed through its glyph on every reopen. THE MUTANT: gate the PATH on having been seen
       (`useThumbnail(seen ? path : null, …)`) instead of gating only the fetch. */
    const asked = bridge();
    allOnScreen();
    render(card("/space/shot.png"));
    await waitFor(() => expect(document.querySelector("img.library-tile-thumb")).not.toBeNull());
    cleanup();
    vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } });

    const { container } = render(card("/space/shot.png"));
    expect(container.querySelector("img.library-tile-thumb"), "on the very first render").not.toBeNull();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("goes from a card already showing it when its file is forgotten, and comes back when the file does", async () => {
    /* A file taken out of the Library is gone from every tile that showed it — a sent message's too —
       and the undo puts it back. THE MUTANT: forget the cache entry without telling the cards on
       screen, and a card keeps drawing a picture of a file that is no longer anywhere. */
    const asked = bridge();
    allOnScreen();
    const { container } = render(card("/realm-home/library/p1/hero.png"));
    await waitFor(() => expect(container.querySelector("img.library-tile-thumb")).not.toBeNull());
    asked.mockImplementation(async () => null as unknown as string);
    act(() => { forgetThumbnails(["/realm-home/library/p1/hero.png"]); });
    await waitFor(() => expect(container.querySelector("img.library-tile-thumb")).toBeNull());
    expect(container.querySelector(".library-tile-mark")).not.toBeNull();
    asked.mockImplementation(async () => "data:image/png;base64,BBBB");
    act(() => { forgetThumbnails(["/realm-home/library/p1/hero.png"]); });
    await waitFor(() => expect(container.querySelector("img.library-tile-thumb")?.getAttribute("src")).toBe("data:image/png;base64,BBBB"));
    expect(asked).toHaveBeenCalledTimes(3);
  });
});
