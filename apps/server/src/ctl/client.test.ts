import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { hasOpenssl, selfSignedCert } from "../access/cert.test-fakes";
import { connect, type Target } from "./client";

const servers: Server[] = [];
afterEach(async () => { for (const s of servers.splice(0)) await new Promise((r) => { s.closeAllConnections(); s.close(r); }); });

const LOCK = { "X-Blaxel-Preview-Token": "pv-secret" };

/** A wss server on loopback that keeps every request's headers. `answer` may refuse the upgrade with
 *  an HTTP reply of its own; otherwise it upgrades. */
async function wssServer(cert: ReturnType<typeof selfSignedCert>, answer?: (req: IncomingMessage) => { status: number; headers?: Record<string, string> } | null) {
  const seen: IncomingMessage["headers"][] = [];
  const server = createServer({ cert: readFileSync(cert.cert), key: readFileSync(cert.key) });
  const wss = new WebSocketServer({ noServer: true, handleProtocols: (p) => [...p][0] ?? false });
  server.on("upgrade", (req, socket, head) => {
    seen.push(req.headers);
    const refuse = answer?.(req);
    if (refuse) {
      const extra = Object.entries(refuse.headers ?? {}).map(([k, v]) => `${k}: ${v}\r\n`).join("");
      socket.end(`HTTP/1.1 ${refuse.status} No\r\n${extra}Content-Length: 0\r\n\r\n`);
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => ws.on("message", (d) => { const m = JSON.parse(d.toString()); ws.send(JSON.stringify({ id: m.id, ok: true, result: "pong" })); }));
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { seen, url: `wss://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const target = (url: string, ca: string, headers?: Record<string, string>): Target => ({ kind: "url", url, token: "realm-secret", ca, allowPlaintext: false, ...(headers && { headers }) });

it.skipIf(!hasOpenssl)("sends the provider's lock with Realm's token, and a preview that wants it refuses a dial without", async () => {
  const cert = selfSignedCert();
  const preview = await wssServer(cert, (req) => (req.headers["x-blaxel-preview-token"] === "pv-secret" ? null : { status: 401 }));
  const c = await connect(target(preview.url, cert.ca, LOCK));
  expect(await c.call("ping")).toBe("pong");
  c.close();
  expect(preview.seen[0]).toMatchObject({ "x-blaxel-preview-token": "pv-secret", "sec-websocket-protocol": "realm.realm-secret" });
  await expect(connect(target(preview.url, cert.ca))).rejects.toMatchObject({ code: "UNAUTHORIZED" });
});

it.skipIf(!hasOpenssl)("follows no redirect, so neither token reaches the host it points at, and the refusal names neither", async () => {
  const cert = selfSignedCert();
  const elsewhere = await wssServer(cert);
  const preview = await wssServer(cert, () => ({ status: 302, headers: { Location: elsewhere.url } }));
  let thrown: Error | null = null;
  try { await connect(target(preview.url, cert.ca, LOCK)); } catch (e) { thrown = e as Error; }
  expect(thrown).toMatchObject({ code: "NOT_REALM" });
  expect(thrown!.message).not.toMatch(/realm-secret|pv-secret/);
  expect(preview.seen).toHaveLength(1);
  expect(elsewhere.seen).toHaveLength(0);
});
