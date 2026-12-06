/**
 * Does a raw wss upgrade pass through a Blaxel private preview? (pnpm --filter @realm/server exec tsx scripts/blaxel-wss-spike.ts <sandbox>)
 *
 * On a sandbox that already exists, through the user's own `bl` sign-in: starts a tiny WebSocket echo
 * server in it (plain Node, no packages), puts a private preview in front of it with a 15-minute
 * token, then from this Mac opens wss through the preview without the token (it must be refused) and
 * with it (it must echo), and holds the socket for a minute. Makes no sandbox; removes the preview and
 * the process it made, and checks the sandbox's previews are back to what they were.
 */
import WebSocket from "ws";
import { bl, blaxelAuth } from "../src/cloud/blaxel";
import { finish, ok as check, sleep } from "./harness";

const ok = (cond: boolean, label: string) => check(label, cond);

const sandboxName = process.argv[2];
if (!sandboxName) throw new Error("usage: blaxel-wss-spike.ts <existing sandbox name>");
const API = "https://api.blaxel.ai/v0";
const PORT = 3999;
const PREVIEW = "realm-wss-spike";
const PROCESS = "realm-wss-spike";

const ECHO = `
const http = require("http"), crypto = require("crypto");
const s = http.createServer((q, r) => { r.end("realm wss spike"); });
s.on("upgrade", (req, sock) => {
  const key = req.headers["sec-websocket-key"];
  const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  sock.write("HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n");
  let buf = Buffer.alloc(0);
  sock.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      const op = buf[0] & 15; let len = buf[1] & 127, off = 2;
      if (len === 126) { len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { len = Number(buf.readBigUInt64BE(2)); off = 10; }
      const masked = buf[1] & 128; const total = off + (masked ? 4 : 0) + len;
      if (buf.length < total) return;
      const mask = masked ? buf.subarray(off, off + 4) : null; const body = Buffer.from(buf.subarray(total - len, total));
      if (mask) for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
      buf = buf.subarray(total);
      if (op === 8) { sock.end(); return; }
      if (op === 9) { sock.write(Buffer.concat([Buffer.from([0x8a, body.length]), body])); continue; }
      if (op === 1) { const out = Buffer.from("echo:" + body.toString()); sock.write(Buffer.concat([Buffer.from([0x81, out.length]), out])); }
    }
  });
});
s.listen(${PORT}, process.env.HOST || "0.0.0.0");
`;

const signIn = await blaxelAuth(bl)();
if (!signIn) throw new Error("not signed in to Blaxel: run bl login");
const headers = { authorization: `Bearer ${signIn.token}`, "x-blaxel-workspace": signIn.workspace, "content-type": "application/json" };
async function call(method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: unknown = text;
  try { json = JSON.parse(text); } catch { /* plain text */ }
  return { status: res.status, json };
}
const names = (list: unknown) => (Array.isArray(list) ? list : []).map((p: { metadata: { name: string } }) => p.metadata.name).sort();

const sandbox = await call("GET", `${API}/sandboxes/${sandboxName}`);
ok(sandbox.status === 200, `the sandbox exists (${sandbox.status})`);
const sandboxUrl = (sandbox.json as { metadata: { url: string } }).metadata.url;
const before = names((await call("GET", `${API}/sandboxes/${sandboxName}/previews`)).json);
ok(!before.includes(PREVIEW), `no ${PREVIEW} preview there before (${before.length} previews)`);

let made = false;
try {
  const started = await call("POST", `${sandboxUrl}/process`, {
    name: PROCESS, command: `node -e "eval(Buffer.from('${Buffer.from(ECHO).toString("base64")}','base64').toString())"`,
  });
  ok(started.status < 300, `echo server started in the sandbox (${started.status})`);
  await sleep(1500);

  const preview = await call("POST", `${API}/sandboxes/${sandboxName}/previews`, { metadata: { name: PREVIEW }, spec: { port: PORT, public: false } });
  made = preview.status < 300;
  ok(made, `private preview made (${preview.status})`);
  const url = (preview.json as { spec: { url: string } }).spec.url;
  const token = await call("POST", `${API}/sandboxes/${sandboxName}/previews/${PREVIEW}/tokens`, {
    metadata: { name: `spike-${Date.now()}` }, spec: { expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() },
  });
  const value = (token.json as { spec: { token: string } }).spec.token;
  ok(typeof value === "string" && value.length > 0, "preview token made");

  const wss = url.replace(/^https:/, "wss:");
  const refused = await new Promise<string>((resolve) => {
    const ws = new WebSocket(wss);
    ws.on("open", () => { ws.close(); resolve("opened"); });
    ws.on("unexpected-response", (_q, res) => resolve(`HTTP ${res.statusCode}`));
    ws.on("error", (e) => resolve(`error ${e.message}`));
  });
  ok(refused !== "opened", `without the token the upgrade is refused (${refused})`);

  const ws = new WebSocket(wss, { headers: { "X-Blaxel-Preview-Token": value } });
  const opened = await new Promise<string>((resolve) => {
    ws.on("open", () => resolve("open"));
    ws.on("unexpected-response", (_q, res) => resolve(`HTTP ${res.statusCode}`));
    ws.on("error", (e) => resolve(`error ${e.message}`));
  });
  ok(opened === "open", `with the token the wss upgrade goes through (${opened})`);
  if (opened === "open") {
    const echo = (msg: string) => new Promise<string>((resolve) => { ws.once("message", (d) => resolve(String(d))); ws.send(msg); });
    ok(await echo("hello") === "echo:hello", "a text frame comes back echoed");
    const t0 = Date.now();
    let alive = 0;
    for (let i = 0; i < 6; i++) {
      await sleep(10_000);
      if (await echo(`tick-${i}`) === `echo:tick-${i}`) alive++;
    }
    ok(alive === 6, `the socket stays up and echoes for ${Math.round((Date.now() - t0) / 1000)} s (${alive}/6 ticks)`);
    ws.close();
  }
} finally {
  if (made) ok((await call("DELETE", `${API}/sandboxes/${sandboxName}/previews/${PREVIEW}`)).status < 300, "the spike's preview is deleted");
  await call("DELETE", `${sandboxUrl}/process/${PROCESS}/kill`);
  await call("DELETE", `${sandboxUrl}/process/${PROCESS}`);
  const after = names((await call("GET", `${API}/sandboxes/${sandboxName}/previews`)).json);
  ok(JSON.stringify(after) === JSON.stringify(before), `the sandbox's previews are as they were (${after.length})`);
}
finish();
