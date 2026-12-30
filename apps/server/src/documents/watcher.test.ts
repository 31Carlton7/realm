import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { waitFor } from "../test-utils";
import { hashText, writeAtomic } from "./files";
import { DocumentWatcher } from "./watcher";

// A switch for the tests of a write the FSEvents stream dropped: while `deaf`, a new watch hears nothing.
const fsWatch = vi.hoisted(() => ({ deaf: false }));
vi.mock("node:fs", async (actual) => {
  const fs = await actual<typeof import("node:fs")>();
  const watch = (...args: Parameters<typeof fs.watch>) =>
    fsWatch.deaf ? Object.assign(new EventEmitter(), { close() {} }) : fs.watch(...args);
  return { ...fs, watch };
});

/** While set, a read hands back what it read only once this lets it. */
const reads = vi.hoisted(() => ({ held: null as Promise<void> | null, waiting: 0 }));
vi.mock("./files", async (actual) => {
  const real = await actual<typeof import("./files")>();
  return {
    ...real,
    readIfExists: async (abs: string) => {
      const out = await real.readIfExists(abs);
      if (reads.held) { reads.waiting++; await reads.held; }
      return out;
    },
  };
});

let dir: string;
let events: { path: string; hash: string | null }[];
let w: DocumentWatcher;
const p = (name: string) => join(dir, name);

beforeEach(async () => {
  dir = tempDir("realm-watch-");
  events = [];
  // 5ms debounce: the coalescing behaviour is the same, the test just does not have to wait for it.
  w = new DocumentWatcher((path, hash) => { events.push({ path, hash }); }, 5);
});
afterEach(async () => { w.close(); await rm(dir, { recursive: true, force: true }); });

const settled = async (n: number) => { await waitFor(() => events.length >= n); };
/** Give the watcher a chance to (not) fire, for the assertions that something stays silent. */
const quiet = () => new Promise((r) => setTimeout(r, 120));

describe("DocumentWatcher", () => {

  /** Atomic rename is how agent tools and most editors save. A file-bound `fs.watch` goes deaf on the
   *  first one; this test is what pins the watch to the directory instead. */
  it("survives an atomic-rename save by another writer", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    await writeAtomic(p("a.md"), "written by rename");
    await settled(1);
    expect(events).toEqual([{ path: p("a.md"), hash: hashText("written by rename") }]);
  });

  it("stays silent for content Realm wrote itself", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    await writeAtomic(p("a.md"), "our own save");
    w.noteWrite(p("a.md"), hashText("our own save"));
    await quiet();
    expect(events).toEqual([]);
  });

  it("stays silent when Realm saves while the old text is being read", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    let release!: () => void;
    reads.held = new Promise<void>((r) => { release = r; });
    reads.waiting = 0;
    await writeFile(p("a.md"), "v1"); // touched, the same text
    await waitFor(() => reads.waiting === 1);
    await writeAtomic(p("a.md"), "our own save");
    w.noteWrite(p("a.md"), hashText("our own save"));
    reads.held = null;
    release();
    await quiet();
    expect(events).toEqual([]);
  });

  /**
   * The mutant this design exists to kill: track the last WRITTEN hash instead of the last KNOWN one
   * and this sequence silently desynchronises the pane from disk forever.
   */
  it("reports a change back to content Realm previously wrote", async () => {
    await writeFile(p("a.md"), "H");
    await w.watch(p("a.md"));
    w.noteWrite(p("a.md"), hashText("H"));      // Realm saved H

    await writeFile(p("a.md"), "X");            // an agent edits it away
    await settled(1);
    expect(events.map((e) => e.hash)).toEqual([hashText("X")]);

    await writeFile(p("a.md"), "H");            // and puts it back
    await settled(2);
    // The second event must NOT be suppressed, even though Realm itself wrote H earlier.
    expect(events.map((e) => e.hash)).toEqual([hashText("X"), hashText("H")]);
  });

  /**
   * The mutant a file-bound `fs.watch` would survive on macOS: atomic-rename saves still report, so
   * only this sequence separates the two implementations. A watcher bound to the file path goes deaf
   * the moment the path is unlinked and never recovers — which is what `git checkout`, `git stash`,
   * and any agent that rewrites rather than edits in place all do to a document.
   */
  it("keeps reporting after the file is deleted and recreated", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));

    await unlink(p("a.md"));
    await settled(1);
    expect(events.map((e) => e.hash)).toEqual([null]);

    await writeFile(p("a.md"), "reborn");
    await settled(2);
    expect(events.map((e) => e.hash)).toEqual([null, hashText("reborn")]);

    // And still hears the NEXT edit — the case a deaf watcher would also miss.
    await writeFile(p("a.md"), "after rebirth");
    await settled(3);
    expect(events.map((e) => e.hash)).toEqual([null, hashText("reborn"), hashText("after rebirth")]);
  });

  it("says nothing when a file is touched without its content changing", async () => {
    await writeFile(p("a.md"), "same");
    await w.watch(p("a.md"));
    await writeFile(p("a.md"), "same");
    await quiet();
    expect(events).toEqual([]);
  });

  it("ignores other files in a watched directory", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    await writeFile(p("unrelated.md"), "noise");
    await quiet();
    expect(events).toEqual([]);
  });

  it("stops reporting after unwatch", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    w.unwatch(p("a.md"));
    await writeFile(p("a.md"), "v2");
    await quiet();
    expect(events).toEqual([]);
  });

  it("watches two files in one directory independently", async () => {
    await writeFile(p("a.md"), "a1");
    await writeFile(p("b.md"), "b1");
    await w.watch(p("a.md"));
    await w.watch(p("b.md"));
    await writeFile(p("b.md"), "b2");
    await settled(1);
    expect(events).toEqual([{ path: p("b.md"), hash: hashText("b2") }]);
  });

  it("is idempotent on repeated watch calls", { timeout: 20_000 }, async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    await w.watch(p("a.md"));
    await writeFile(p("a.md"), "v2");
    await settled(1);
    await quiet();
    expect(events).toHaveLength(1); // not one event per watch() call
  });

  it("does not throw when asked to watch inside a directory that does not exist", async () => {
    await expect(w.watch(join(dir, "gone", "a.md"))).resolves.toBeUndefined();
  });

  it("keeps watching a file when its neighbour is closed while both are still being opened", async () => {
    await writeFile(p("a.md"), "a");
    await writeFile(p("b.md"), "v1");
    const opening = [w.watch(p("a.md")), w.watch(p("b.md"))];
    w.unwatch(p("a.md"));
    await Promise.all(opening);
    await writeFile(p("b.md"), "v2");
    await settled(1);
    expect(events).toEqual([{ path: p("b.md"), hash: hashText("v2") }]);
  });
});

/**
 * On macOS a write that lands just before any watch in the process opens or closes can go unreported,
 * at random. Here every watch is deaf, so each write is one of those, and only the look the watcher
 * takes after a watch opens or closes can find it.
 */
describe("DocumentWatcher after a write no event reported", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeEach(() => {
    fsWatch.deaf = true;
    w.close();
    // A 5 ms wait before the look and a 30 ms debounce after it, so a test can act in between.
    w = new DocumentWatcher((path, hash) => { events.push({ path, hash }); }, 30, 5);
  });
  afterEach(() => { fsWatch.deaf = false; });

  it("reports it once another folder's watch opens", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    await writeFile(p("a.md"), "v2");
    await w.watch(join(dir, "other", "b.md"));
    await settled(1);
    expect(events).toEqual([{ path: p("a.md"), hash: hashText("v2") }]);
  });

  it("reports it once another folder's watch closes", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    await w.watch(join(dir, "other", "b.md"));
    await quiet();
    await writeFile(p("a.md"), "v2");
    w.unwatch(join(dir, "other", "b.md"));
    await settled(1);
    expect(events).toEqual([{ path: p("a.md"), hash: hashText("v2") }]);
  });

  /* Realm records its own save after the write lands. The look can fall between the two, so what it
     finds has to wait out the debounce like an event does, not be reported on the spot. */
  it("stays silent for Realm's own save recorded after the look", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    await w.watch(join(dir, "other", "b.md"));
    await quiet();
    await writeAtomic(p("a.md"), "our own save");
    w.unwatch(join(dir, "other", "b.md")); // the look is due in 5 ms, and what it finds settles 30 ms later
    await sleep(15);
    w.noteWrite(p("a.md"), hashText("our own save"));
    await quiet();
    expect(events).toEqual([]);
  });

  it("stays silent for a file touched without its content changing", async () => {
    await writeFile(p("a.md"), "same");
    await w.watch(p("a.md"));
    await writeFile(p("a.md"), "same");
    await w.watch(join(dir, "other", "b.md"));
    await quiet();
    expect(events).toEqual([]);
  });

  it("stays silent for a file closed before the look", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    await writeFile(p("a.md"), "v2");
    await w.watch(join(dir, "other", "b.md"));
    w.unwatch(p("a.md"));
    await quiet();
    expect(events).toEqual([]);
  });

  it("says nothing after close", async () => {
    await writeFile(p("a.md"), "v1");
    await w.watch(p("a.md"));
    await writeFile(p("a.md"), "v2");
    await w.watch(join(dir, "other", "b.md"));
    w.close();
    await quiet();
    expect(events).toEqual([]);
  });
});
