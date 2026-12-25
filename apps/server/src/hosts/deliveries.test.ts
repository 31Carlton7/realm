import { afterEach, expect, it } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { openDatabase, type Db } from "../db/database";
import { HostDeliveries, recordWithMessage, STALE_CLIENT_MS } from "./deliveries";

let db: Db;
afterEach(() => db?.close());

function open(): HostDeliveries {
  db = openDatabase(join(tempDir("realm-deliveries-"), "realm.db"));
  return new HostDeliveries(db);
}

const rows = () => db.prepare("SELECT client, delivery_id AS id, method FROM host_deliveries ORDER BY client, delivery_id").all();

it("acts once per client and id, and a resend gets the first result back", async () => {
  const deliveries = open();
  let runs = 0;
  const act = () => ({ session: { id: `made-${++runs}` } });
  expect(await deliveries.once("token:a", "session:1", "sessions.create", act)).toEqual({ session: { id: "made-1" } });
  expect(await deliveries.once("token:a", "session:1", "sessions.create", act)).toEqual({ session: { id: "made-1" } });
  // Another Mac's id of the same name is its own.
  expect(await deliveries.once("token:b", "session:1", "sessions.create", act)).toEqual({ session: { id: "made-2" } });
  expect(runs).toBe(2);
});

it("hands a resend that arrives while the first is still running the first one's result", async () => {
  const deliveries = open();
  let runs = 0;
  let finish!: () => void;
  const act = () => new Promise<{ n: number }>((resolve) => { const n = ++runs; finish = () => resolve({ n }); });
  const first = deliveries.once("token:a", "d1", "sessions.send", act);
  const again = deliveries.once("token:a", "d1", "sessions.send", act);
  finish();
  expect(await Promise.all([first, again])).toEqual([{ n: 1 }, { n: 1 }]);
  expect(runs).toBe(1);
});

it("writes a send's id with its message, so a send that stored its message and then failed is not sent again", async () => {
  const deliveries = open();
  const act = async () => {
    await Promise.resolve();
    db.exec("BEGIN");
    recordWithMessage("other-session");
    expect(rows()).toEqual([]);
    recordWithMessage("s1");
    db.exec("COMMIT");
    throw new Error("the agent did not start");
  };
  await expect(deliveries.once("token:a", "d1", "sessions.send", act, "s1")).rejects.toThrow(/did not start/);
  expect(rows()).toEqual([{ client: "token:a", id: "d1", method: "sessions.send" }]);
  expect(await deliveries.once("token:a", "d1", "sessions.send", () => { throw new Error("ran twice"); }, "s1")).toEqual({ ok: true });
  // A call that failed before it did anything keeps no id, so it can be sent again.
  await expect(deliveries.once("token:a", "d2", "sessions.interrupt", () => Promise.reject(new Error("not live")))).rejects.toThrow();
  expect(rows()).toHaveLength(1);
});

it("forgets ids the Mac confirms, a revoked token's, and a client's gone quiet for 30 days", async () => {
  const deliveries = open();
  for (const [client, id] of [["token:a", "1"], ["token:a", "2"], ["token:b", "1"], ["phone:p", "1"]] as const) await deliveries.once(client, id, "sessions.send", () => ({ ok: true }));
  deliveries.confirm("token:a", ["1", "unknown"]);
  expect(rows()).toEqual([{ client: "phone:p", id: "1", method: "sessions.send" }, { client: "token:a", id: "2", method: "sessions.send" }, { client: "token:b", id: "1", method: "sessions.send" }]);
  // Only token clients are held to the token file.
  expect(deliveries.forgetRevoked(new Set(["a"]))).toBe(1);
  expect(rows()).toEqual([{ client: "phone:p", id: "1", method: "sessions.send" }, { client: "token:a", id: "2", method: "sessions.send" }]);
  db.prepare("UPDATE host_deliveries SET created_at = ? WHERE client = 'phone:p'").run(Date.now() - STALE_CLIENT_MS - 1);
  expect(deliveries.forgetStale()).toBe(1);
  expect(rows()).toEqual([{ client: "token:a", id: "2", method: "sessions.send" }]);
});
