import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claimPorts, reapPort, until } from "./live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

/**
 * A desktop app's MCP server stood in for by the server tests' stub (`stub-server.ts`), on `port`.
 * Stateless Streamable HTTP: each POST gets a fresh transport on the stub's one `Server`, one request
 * at a time, and GET (a stream for server notifications) is declined with 405, which the spec allows.
 * `tools` are served as listed and `results` answer them by name. It prints `listening`, then
 * `rpc <method>` per message and `call <tool> <args>` per tool call. Run from the source tree with tsx,
 * so nothing of it is in the build.
 */
export async function startMcpStub(scratch, { name, port, tools, results = {} }) {
  if (!claimPorts([port]).length) throw new Error(`port ${port} is already in use: refusing to stand in for ${name}`);
  // The SDK's ESM build, found from the server package, where the stub's own imports resolve too.
  const sdk = createRequire(path.join(repoRoot, "apps/server/package.json"))
    .resolve("@modelcontextprotocol/sdk/server/streamableHttp.js").replace(`${path.sep}dist${path.sep}cjs${path.sep}`, `${path.sep}dist${path.sep}esm${path.sep}`);
  const answers = path.join(scratch, `${name}-stub.json`);
  fs.writeFileSync(answers, JSON.stringify({ tools, results }));
  const file = path.join(scratch, `${name}-stub.mts`);
  fs.writeFileSync(file, `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { makeStubServer } from ${JSON.stringify(path.join(repoRoot, "apps/server/src/mcp/fixtures/stub-server.ts"))};
import { StreamableHTTPServerTransport } from ${JSON.stringify(sdk)};
const { tools, results } = JSON.parse(readFileSync(${JSON.stringify(answers)}, "utf8"));
const stub = makeStubServer({ tools, results, onCall: (tool, args) => console.log("call " + tool + " " + JSON.stringify(args ?? {})) });
let queue: Promise<void> = Promise.resolve();
const serve = async (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => {
  const done = new Promise<void>((resolve) => res.on("close", () => resolve()));
  try {
    await stub.server.close().catch(() => {});
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await stub.server.connect(transport);
    const seen = transport.onmessage;
    transport.onmessage = (message, extra) => { if ("method" in message) console.log("rpc " + message.method); seen?.(message, extra); };
    await transport.handleRequest(req, res);
  } catch (e) {
    console.log("error " + (e as Error).message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
  await done;
};
createServer((req, res) => {
  if (!req.url?.startsWith("/mcp")) { res.writeHead(404).end(); return; }
  if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
  queue = queue.then(() => serve(req, res));
}).listen(${port}, "127.0.0.1", () => console.log("listening"));
`);
  const tsx = path.join(repoRoot, "apps/server/node_modules/.bin/tsx");
  const child = spawn(tsx, [file], { cwd: path.join(repoRoot, "apps/server"), stdio: ["ignore", "pipe", "pipe"] });
  const lines = [];
  createInterface({ input: child.stdout }).on("line", (line) => lines.push(line));
  child.stderr.on("data", (d) => process.stderr.write(`    [${name} stub] ${d}`));
  await until(async () => lines.includes("listening"), 30_000, `the ${name} stub to listen`);
  return { child, lines, port };
}

/** Stops a stub and frees its port. */
export function stopMcpStub(stub) {
  if (!stub) return;
  stub.child.kill("SIGKILL");
  reapPort(stub.port);
}
