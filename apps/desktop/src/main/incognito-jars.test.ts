import { describe, expect, it } from "vitest";
import { IncognitoJars, isIncognitoPartition, type IncognitoSession } from "./incognito-jars";
import { ProfileDirectory, isBrowserPartition } from "./profile-directory";

function jars() {
  const cleared: string[] = [];
  const sessionFor = (partition: string): IncognitoSession => ({
    clearStorageData: async () => { cleared.push(`${partition} storage`); },
    clearCache: async () => { cleared.push(`${partition} cache`); },
    clearAuthCache: async () => { cleared.push(`${partition} auth`); },
  });
  return { jars: new IncognitoJars(sessionFor), cleared };
}

const work = { profileId: "pWork", partition: "persist:browser-pWork", incognito: true };
const home = { profileId: "pHome", partition: "persist:browser", incognito: true };

describe("IncognitoJars", () => {
  it("names an in-memory jar that is no profile's", async () => {
    const { jars: j } = jars();
    const partition = j.viewPartition("b1", work);
    expect(partition.startsWith("persist:")).toBe(false);
    expect(isIncognitoPartition(partition)).toBe(true);
    expect(isBrowserPartition(partition)).toBe(false);
    expect(isIncognitoPartition("persist:browser-pWork")).toBe(false);
    // So `profileOfPane` finds no profile for it, and no passkey, saved password or cookie share
    // reaches one from an incognito pane.
    const directory = new ProfileDirectory({ fetch: async () => [{ id: "pWork", name: "Work", browserPartition: "persist:browser-pWork" }] });
    await directory.refresh();
    expect(directory.byPartition(partition)).toBeNull();
  });

  it("gives a normal pane its profile's own jar and counts it as no incognito tab", () => {
    const { jars: j } = jars();
    expect(j.viewPartition("b1", { ...work, incognito: false })).toBe("persist:browser-pWork");
    expect(j.all()).toEqual([]);
  });

  it("shares one jar between a profile's incognito tabs, and not with another profile's", () => {
    const { jars: j } = jars();
    const a = j.viewPartition("b1", work);
    expect(j.viewPartition("b2", work)).toBe(a);
    expect(j.viewPartition("b3", home)).not.toBe(a);
    expect(j.ownerOf(a)).toBe("pWork");
    expect(j.all()).toHaveLength(2);
  });

  it("keeps the jar while one tab is open, and empties it when the last one closes", async () => {
    const { jars: j, cleared } = jars();
    const a = j.viewPartition("b1", work);
    j.viewPartition("b2", work);
    await j.closed("b1");
    expect(cleared).toEqual([]);
    expect(j.partitionFor("pWork")).toBe(a);
    await j.closed("b2");
    expect(cleared.sort()).toEqual([`${a} auth`, `${a} cache`, `${a} storage`]);
    expect(j.ownerOf(a)).toBeNull();
  });

  it("starts the next tab in a new jar once the last one has closed", async () => {
    const { jars: j } = jars();
    const a = j.viewPartition("b1", work);
    await j.closed("b1");
    const next = j.viewPartition("b2", work);
    expect(next).not.toBe(a);
    expect(isIncognitoPartition(next)).toBe(true);
  });

  it("closing a normal tab clears nothing", async () => {
    const { jars: j, cleared } = jars();
    j.viewPartition("b1", work);
    j.viewPartition("n1", { ...work, incognito: false });
    await j.closed("n1");
    await j.closed("never-opened");
    expect(cleared).toEqual([]);
  });

  it("empties every open jar at quit, and no tab after it lands in one", async () => {
    const { jars: j, cleared } = jars();
    const a = j.viewPartition("b1", work);
    const b = j.viewPartition("b2", home);
    await j.clearAll();
    expect(new Set(cleared.map((c) => c.split(" ")[0]))).toEqual(new Set([a, b]));
    expect(j.all()).toEqual([]);
    expect(j.viewPartition("b3", work)).not.toBe(a);
  });
});
