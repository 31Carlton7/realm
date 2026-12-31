import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { dismissed, FRESH_START, hasNewer, readFile, refreshed, took, useFreshFile, type ReadDisk, type Reading } from "./fresh-version";

/**
 * "Refresh for latest": the open file never changes under the person, and a newer version on disk is
 * offered by the pill. A fake disk stands in for the bridge; every test names the mutant it catches.
 */

const at = (size: number, mtimeMs: number, digest: string | null): Reading => ({ size, mtimeMs, digest });

describe("which version is shown", () => {
  it("shows the first reading, and a later one only as the newer version", () => {
    // THE MUTANT: `took` moving `shown` along with every reading (the file changes under the person).
    const f = took(took(FRESH_START, at(10, 1, "a")), at(12, 2, "b"));
    expect(f.shown).toEqual(at(10, 1, "a"));
    expect(f.latest).toEqual(at(12, 2, "b"));
    expect(hasNewer(f)).toBe(true);
  });

  it("offers nothing for a rewrite with the same bytes", () => {
    // THE MUTANT: comparing the stat instead of the content.
    expect(hasNewer(took(took(FRESH_START, at(10, 1, "a")), at(10, 5, "a")))).toBe(false);
  });

  it("compares the size and the time where the file was too big to digest", () => {
    expect(hasNewer(took(took(FRESH_START, at(10, 1, null)), at(10, 1, null)))).toBe(false);
    expect(hasNewer(took(took(FRESH_START, at(10, 1, null)), at(10, 2, null)))).toBe(true);
  });

  it("shows the newer version when the pill is pressed", () => {
    // THE MUTANT: `refreshed` putting the pill away without moving the stage.
    const f = refreshed(took(took(FRESH_START, at(10, 1, "a")), at(12, 2, "b")));
    expect(f.shown).toEqual(at(12, 2, "b"));
    expect(hasNewer(f)).toBe(false);
  });

  it("puts the pill away on its ×, until the file changes again", () => {
    // THE MUTANTS: `dismissed` moving the stage; a dismissal that outlives the next change.
    let f = dismissed(took(took(FRESH_START, at(10, 1, "a")), at(12, 2, "b")));
    expect(f.shown).toEqual(at(10, 1, "a"));
    expect(hasNewer(f)).toBe(false);
    f = took(f, at(14, 3, "c"));
    expect(hasNewer(f)).toBe(true);
  });

  it("withdraws a pending refresh when the changed file is deleted", () => {
    const original = at(10, 1, "a");
    const pending = took(took(FRESH_START, original), at(12, 2, "b"));
    expect(hasNewer(pending)).toBe(true);

    const deleted = took(pending, null);
    expect(hasNewer(deleted)).toBe(false);
    expect(deleted.shown).toEqual(original);
    expect(refreshed(deleted).shown).toEqual(original);
  });

  it("keeps what it shows when the file goes, and offers nothing", () => {
    const f = took(took(FRESH_START, at(10, 1, "a")), null);
    expect(f.shown).toEqual(at(10, 1, "a"));
    expect(hasNewer(f)).toBe(false);
  });
});

/** A disk with one file whose stat and bytes a test sets. */
function fakeDisk(first: { size: number; mtimeMs: number; bytes: string }) {
  let file: { size: number; mtimeMs: number; bytes: string } | null = first;
  const disk: ReadDisk = {
    stat: vi.fn(async () => (file ? { size: file.size, mtimeMs: file.mtimeMs } : null)),
    digest: vi.fn(async () => file?.bytes ?? null),
  };
  return { disk, write: (next: typeof first | null) => { file = next; } };
}

describe("reading the file", () => {
  it("reads the bytes only when the stat has moved", async () => {
    // THE MUTANT: digesting on every look, a whole file read once a second.
    const { disk, write } = fakeDisk({ size: 3, mtimeMs: 1, bytes: "abc" });
    const first = await readFile("/w/a.pdf", null, disk);
    expect(await readFile("/w/a.pdf", first, disk)).toBe(first);
    expect(disk.digest).toHaveBeenCalledTimes(1);
    write({ size: 3, mtimeMs: 2, bytes: "abd" });
    expect(await readFile("/w/a.pdf", first, disk)).toEqual(at(3, 2, "abd"));
    expect(disk.digest).toHaveBeenCalledTimes(2);
  });

  it("reads a renderer with no bridge as a file that is there", async () => {
    const disk: ReadDisk = { stat: async () => undefined, digest: async () => null };
    expect(await readFile("/w/a.pdf", null, disk)).toEqual({ size: null, mtimeMs: null, digest: null });
  });
});

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("the viewer's hook", () => {
  it("offers a changed file, shows it on the press, and offers nothing for the same bytes", async () => {
    const { disk, write } = fakeDisk({ size: 3, mtimeMs: 1, bytes: "v1" });
    const { result } = renderHook(({ beat }) => useFreshFile("/w/a.pdf", beat, disk, 60_000), { initialProps: { beat: 0 } });
    await waitFor(() => expect(result.current.shown?.mtimeMs).toBe(1));
    expect(result.current.newer).toBe(false);

    // Touched, same bytes: no pill.
    write({ size: 3, mtimeMs: 2, bytes: "v1" });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(disk.digest).toHaveBeenCalledTimes(2));
    expect(result.current.newer).toBe(false);

    // Rewritten: the pill, and the stage still on the first version.
    write({ size: 4, mtimeMs: 3, bytes: "v2" });
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(result.current.newer).toBe(true));
    expect(result.current.shown?.mtimeMs).toBe(1);

    act(() => result.current.refresh());
    expect(result.current.shown?.mtimeMs).toBe(3);
    expect(result.current.newer).toBe(false);
  });

  it("looks again on its own while the page is visible", async () => {
    // THE MUTANT: the interval dropped, so an agent's edit is never noticed while the viewer sits open.
    vi.useFakeTimers();
    const { disk, write } = fakeDisk({ size: 3, mtimeMs: 1, bytes: "v1" });
    const { result } = renderHook(() => useFreshFile("/w/a.pdf", 0, disk, 1000));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    write({ size: 4, mtimeMs: 2, bytes: "v2" });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(result.current.newer).toBe(true);
  });

  it("reads the next file immediately and ignores a late read after going back", async () => {
    let finish!: (bytes: string) => void;
    const pending = new Promise<string>((resolve) => { finish = resolve; });
    const disk: ReadDisk = {
      stat: async () => ({ size: 3, mtimeMs: 1 }),
      digest: vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce("bbb").mockResolvedValue("new"),
    };
    const { result, rerender } = renderHook(({ path }) => useFreshFile(path, 0, disk, 60_000), { initialProps: { path: "a" } });
    await waitFor(() => expect(disk.digest).toHaveBeenCalledOnce());
    rerender({ path: "b" });
    await waitFor(() => expect(result.current.shown?.digest).toBe("bbb"));
    rerender({ path: "a" });
    await waitFor(() => expect(result.current.shown?.digest).toBe("new"));
    await act(async () => { finish("old"); });
    expect(result.current.shown?.digest).toBe("new");
    expect(result.current.newer).toBe(false);
  });

  it("starts over on another file", async () => {
    const { disk } = fakeDisk({ size: 3, mtimeMs: 1, bytes: "v1" });
    const { result, rerender } = renderHook(({ path }) => useFreshFile(path, 0, disk, 60_000), { initialProps: { path: "/w/a.pdf" } });
    await waitFor(() => expect(result.current.shown).toBeTruthy());
    rerender({ path: "/w/b.pdf" });
    expect(result.current.newer).toBe(false);
  });
});
