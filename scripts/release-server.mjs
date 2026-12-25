#!/usr/bin/env node
/**
 * `pnpm release:server`: publishes the files a computer installs Realm from (cloud computers, SPEC 2.2) to
 * <base>/server/<version>/: both realm-server tarballs and claude.json, then SHA256SUMS last, so the sums
 * never name a file that is not there yet. Each object gets `Cache-Control: public, max-age=300`, so when
 * downloads are turned off, copies cached at the edge stop within about 5 minutes.
 *
 *   pnpm release:server [--run <CI run id>] [--from <dir>] [--upload --bucket gs://<bucket>]
 *
 * --run downloads that Server tarball run's realm-server-linux artifact into the folder first (default
 * apps/desktop/release/server, where the app's build reads the SHA-256s it bundles). Every file is checked
 * against SHA256SUMS and the app's version before anything else. Without --upload it prints what it would
 * upload and touches nothing. It uploads nothing while the base in downloads.json is a .invalid placeholder.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CACHE_CONTROL = "public, max-age=300";
const ARCHES = ["x64", "arm64"];

export function parseArgs(argv) {
  const opts = { run: null, from: null, upload: false, bucket: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--upload") opts.upload = true;
    else if (flag === "--run" || flag === "--from" || flag === "--bucket") {
      const value = argv[++i];
      if (!value) throw new Error(`${flag} needs a value`);
      opts[flag.slice(2)] = value;
    } else throw new Error(`unknown flag ${flag}: pnpm release:server [--run <id>] [--from <dir>] [--upload --bucket gs://<bucket>]`);
  }
  if (opts.upload && !opts.bucket?.startsWith("gs://")) throw new Error("--upload needs --bucket gs://<bucket>");
  return opts;
}

/** The hashes the app's build bundles, read from the CI artifact's SHA256SUMS and claude.json. Throws, naming
 *  what is wrong, unless both arches of this version are there. `pnpm dist` runs this first so no build
 *  ships without them. Only REALM_DIST_WITHOUT_SERVER_HASHES=1 skips it, for local unsigned builds. */
export function requireServerHashes(dir, version, env = process.env) {
  if (env.REALM_DIST_WITHOUT_SERVER_HASHES === "1") return;
  const fix = `run \`pnpm release:server --run <Server tarball run id>\` for this commit, or set REALM_DIST_WITHOUT_SERVER_HASHES=1 for a local unsigned build`;
  const sumsPath = join(dir, "SHA256SUMS");
  const claudePath = join(dir, "claude.json");
  if (!existsSync(sumsPath)) throw new Error(`${sumsPath} is missing: ${fix}`);
  if (!existsSync(claudePath)) throw new Error(`${claudePath} is missing: ${fix}`);
  const lines = readFileSync(sumsPath, "utf8").split("\n").filter(Boolean);
  if (!lines.length) throw new Error(`${sumsPath} is empty: ${fix}`);
  const badHash = lines.find((line) => !/^[0-9a-f]{64}\s+\S+$/.test(line));
  if (badHash) throw new Error(`${sumsPath} has a line that is not a 64-character hash and a file name (${badHash}): ${fix}`);
  const files = lines.map((line) => line.split(/\s+/)[1]);
  const other = files.filter((file) => !ARCHES.some((arch) => file === `realm-server-${version}-linux-${arch}.tar.gz`));
  if (other.length) throw new Error(`${sumsPath} is for another version than ${version} (it lists ${other.join(", ")}): ${fix}`);
  const absent = ARCHES.filter((arch) => !files.includes(`realm-server-${version}-linux-${arch}.tar.gz`));
  if (absent.length) throw new Error(`${sumsPath} has no ${absent.join(", ")} tarball for ${version}: ${fix}`);
  const claude = JSON.parse(readFileSync(claudePath, "utf8"));
  if (!claude || !Object.keys(claude).length) throw new Error(`${claudePath} is empty: ${fix}`);
  const noClaude = ARCHES.filter((arch) => !claude[`linux-${arch}`]);
  if (noClaude.length) throw new Error(`${claudePath} has no ${noClaude.map((arch) => `linux-${arch}`).join(", ")}: ${fix}`);
}

/** The objects to put, in order, after checking the folder holds exactly this version's files. */
export function planUpload(dir, version, base) {
  const sumsPath = join(dir, "SHA256SUMS");
  if (!existsSync(sumsPath)) throw new Error(`${dir} has no SHA256SUMS: pass --run <id> of a Server tarball run`);
  const sums = new Map(readFileSync(sumsPath, "utf8").split("\n").filter(Boolean).map((line) => {
    const [hash, file] = line.split(/\s+/);
    return [file, hash];
  }));
  const tarballs = ARCHES.map((arch) => `realm-server-${version}-linux-${arch}.tar.gz`);
  for (const file of sums.keys()) {
    if (!tarballs.includes(file)) throw new Error(`SHA256SUMS lists ${file}, which is not a ${version} tarball: is the artifact from another version?`);
  }
  for (const file of tarballs) {
    const expected = sums.get(file);
    if (!expected) throw new Error(`SHA256SUMS has no line for ${file}`);
    if (!existsSync(join(dir, file))) throw new Error(`${file} is not in ${dir}`);
    const actual = createHash("sha256").update(readFileSync(join(dir, file))).digest("hex");
    if (actual !== expected) throw new Error(`${file}: SHA-256 ${actual}, SHA256SUMS says ${expected}`);
  }
  const claude = JSON.parse(readFileSync(join(dir, "claude.json"), "utf8"));
  const missing = ARCHES.filter((arch) => !claude[`linux-${arch}`]);
  if (missing.length) throw new Error(`claude.json has no ${missing.map((arch) => `linux-${arch}`).join(", ")}`);
  return [...tarballs, "claude.json", "SHA256SUMS"].map((file) => ({
    file,
    path: join(dir, file),
    key: `server/${version}/${file}`,
    url: `${base}/server/${version}/${file}`,
    bytes: statSync(join(dir, file)).size,
  }));
}

export function releaseServer({ root, argv, exec, log }) {
  const opts = parseArgs(argv);
  const version = JSON.parse(readFileSync(join(root, "apps", "desktop", "package.json"), "utf8")).version;
  const { base } = JSON.parse(readFileSync(join(root, "apps", "server", "src", "computers", "downloads.json"), "utf8"));
  const dir = opts.from ?? join(root, "apps", "desktop", "release", "server");

  if (opts.run) {
    log(`[release-server] downloading realm-server-linux from run ${opts.run} into ${dir}`);
    exec("gh", ["run", "download", opts.run, "--name", "realm-server-linux", "--dir", dir], { cwd: root });
  }
  const plan = planUpload(dir, version, base);
  if (new URL(base).hostname.endsWith(".invalid") && opts.upload) {
    throw new Error(`the download address ${base} is a placeholder (apps/server/src/computers/downloads.json): nothing uploaded`);
  }

  log(`[release-server] Realm ${version}, ${opts.upload ? `uploading to ${opts.bucket}` : "DRY RUN, nothing uploaded"}. Cache-Control: ${CACHE_CONTROL}`);
  for (const { file, path, key, url, bytes } of plan) {
    log(`  ${url}  (${(bytes / 1e6).toFixed(1)} MB, ${file})`);
    if (opts.upload) exec("gcloud", ["storage", "cp", `--cache-control=${CACHE_CONTROL}`, path, `${opts.bucket}/${key}`], { cwd: root, stdio: "inherit" });
  }
  if (!opts.upload) log("[release-server] run again with --upload --bucket gs://<bucket> to publish them.");
  return { version, base, plan, uploaded: opts.upload };
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const exec = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", cwd: opts.cwd, stdio: opts.stdio ?? ["ignore", "pipe", "inherit"] });
  try {
    releaseServer({ root, argv: process.argv.slice(2), exec, log: console.log });
  } catch (e) {
    console.error(`[release-server] ${e?.message ?? e}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
