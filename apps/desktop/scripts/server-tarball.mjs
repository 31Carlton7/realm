// Packs realm-server-<version>-linux-<arch>.tar.gz into apps/desktop/release/: the staged server
// (lib/stage-server.mjs), the command line's bin/realm, and the official Node build the app's own
// Electron runs, so a Linux computer with no Realm and no Node can run `realm serve`. For the Linux
// machine it runs on, glibc only, like the deb and the AppImage. Assumes the server's dist is built.
// The Agent SDK's `claude` is left out: setup installs its npm package on the computer instead, at the
// version and integrity this writes to claude-linux-<arch>.json. Prints the tarball's size packed and
// unpacked and what takes the room, and adds them to the job summary when GitHub Actions runs it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prunePackages } from "./lib/prune-musl.mjs";
import { stageServer } from "./lib/stage-server.mjs";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(desktop, "..", "..");
const release = join(desktop, "release");
const log = (...args) => console.log("[server-tarball]", ...args);

if (process.platform !== "linux") {
  console.error("[server-tarball] packs the Linux machine it runs on; run it on Linux");
  process.exit(1);
}
if (!existsSync(join(root, "apps", "server", "dist", "realm.js"))) {
  console.error("[server-tarball] apps/server/dist/realm.js missing; run `pnpm --filter @realm/server build` first");
  process.exit(1);
}

const arch = process.arch;
const version = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")).version;
const name = `realm-server-${version}-linux-${arch}`;
// The server is tested as the app runs it, on Electron's Node, so the tarball carries that same version,
// as Electron's own release index lists it for the Electron the app is built with.
const electron = createRequire(join(desktop, "package.json"))("electron/package.json").version;
const releases = await (await fetch("https://releases.electronjs.org/releases.json")).json();
const node = releases.find((r) => r.version === electron)?.node;
if (!node) throw new Error(`releases.electronjs.org lists no Electron ${electron}`);
log(`Realm ${version}, Node ${node} (Electron ${electron}'s), linux-${arch}`);

const stage = join(release, "server-stage");
const top = join(stage, name);
rmSync(stage, { recursive: true, force: true });
mkdirSync(join(top, "bin"), { recursive: true });

stageServer(root, join(top, "server"), log);

// `claude` is its own download, pinned by the npm integrity the lockfile recorded for the version staged.
const claudePackage = `@anthropic-ai/claude-agent-sdk-linux-${arch}`;
const pnpmDir = join(top, "server", "node_modules", ".pnpm");
const claudeDir = readdirSync(pnpmDir).find((pkg) => pkg.startsWith(`${claudePackage.replace("/", "+")}@`));
if (!claudeDir) throw new Error(`the staged server has no ${claudePackage}`);
const claudeVersion = claudeDir.split("@").pop();
const lock = readFileSync(join(root, "pnpm-lock.yaml"), "utf8");
const integrity = lock.match(new RegExp(`'${claudePackage}@${claudeVersion}':\\n\\s+resolution: \\{integrity: (sha512-[^}]+)\\}`))?.[1];
if (!integrity) throw new Error(`pnpm-lock.yaml records no integrity for ${claudePackage}@${claudeVersion}`);
prunePackages(pnpmDir, (pkg) => pkg === claudeDir);
const claudeManifest = join(release, `claude-linux-${arch}.json`);
writeFileSync(claudeManifest, `${JSON.stringify({ [`linux-${arch}`]: { package: claudePackage, version: claudeVersion, integrity } }, null, 2)}\n`);
log(`left out ${claudePackage}@${claudeVersion} (${integrity}), written to ${claudeManifest}`);

// bin/realm finds server/ and node/ beside it.
copyFileSync(join(root, "apps", "server", "bin", "realm"), join(top, "bin", "realm"));
chmodSync(join(top, "bin", "realm"), 0o755);

// Node's own build, checked against the SHASUMS256.txt it is published with. Only the binary and its
// licence go in: npm, corepack and the headers are for building, not for running the server.
const dist = `https://nodejs.org/dist/v${node}`;
const archive = `node-v${node}-linux-${arch}.tar.xz`;
const download = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`);
  return Buffer.from(await res.arrayBuffer());
};
const sums = (await download(`${dist}/SHASUMS256.txt`)).toString("utf8");
const expected = sums.split("\n").find((line) => line.endsWith(`  ${archive}`))?.split(" ")[0];
if (!expected) throw new Error(`${dist}/SHASUMS256.txt lists no ${archive}`);
const bytes = await download(`${dist}/${archive}`);
const actual = createHash("sha256").update(bytes).digest("hex");
if (actual !== expected) throw new Error(`${archive}: SHA-256 ${actual}, SHASUMS256.txt says ${expected}`);
writeFileSync(join(stage, archive), bytes);
execFileSync("tar", ["-xJf", join(stage, archive), "-C", stage, `node-v${node}-linux-${arch}/bin/node`, `node-v${node}-linux-${arch}/LICENSE`]);
mkdirSync(join(top, "node", "bin"), { recursive: true });
copyFileSync(join(stage, `node-v${node}-linux-${arch}`, "bin", "node"), join(top, "node", "bin", "node"));
chmodSync(join(top, "node", "bin", "node"), 0o755);
copyFileSync(join(stage, `node-v${node}-linux-${arch}`, "LICENSE"), join(top, "node", "LICENSE"));

const tarball = join(release, `${name}.tar.gz`);
execFileSync("tar", ["--sort=name", "--owner=0", "--group=0", "--numeric-owner", "-czf", tarball, "-C", stage, name]);
const sha256 = createHash("sha256").update(readFileSync(tarball)).digest("hex");

/** Bytes on disk under a path, links counted as links: pnpm's point back into the same tree. */
const size = (path) => {
  const st = lstatSync(path);
  return st.isDirectory() ? readdirSync(path).reduce((sum, entry) => sum + size(join(path, entry)), 0) : st.size;
};
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
const packages = readdirSync(pnpmDir).filter((pkg) => pkg !== "node_modules")
  .map((pkg) => ({ part: `node_modules: ${pkg.replace(/_.*$/, "")}`, bytes: size(join(pnpmDir, pkg)) }))
  .sort((a, b) => b.bytes - a.bytes);
const parts = [
  { part: `Node ${node} (node/bin/node)`, bytes: size(join(top, "node")) },
  { part: "server/node_modules, all of it", bytes: size(join(top, "server", "node_modules")) },
  ...packages.slice(0, 6),
  { part: "server/dist", bytes: size(join(top, "server", "dist")) },
];
const packed = statSync(tarball).size;
const unpacked = size(top);

log(`${name}.tar.gz: ${mb(packed)} compressed, ${mb(unpacked)} unpacked (MB = 10^6 bytes)`);
for (const { part, bytes } of parts) log(`  ${mb(bytes).padStart(9)}  ${part}`);
log(`sha256 ${sha256}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
    `### ${name}.tar.gz`, "",
    `**${mb(packed)} compressed, ${mb(unpacked)} unpacked** (MB = 10^6 bytes). SHA-256 \`${sha256}\`.`, "",
    "| Part | Unpacked |", "|---|---:|",
    ...parts.map(({ part, bytes }) => `| ${part} | ${mb(bytes)} |`), "", "",
  ].join("\n"));
}
rmSync(stage, { recursive: true, force: true });
