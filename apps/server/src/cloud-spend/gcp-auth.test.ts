import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GcpTokenSource, readGcpKey } from "./gcp-auth";

const USER_KEY = { type: "authorized_user", client_id: "cid", client_secret: "cs", refresh_token: "rt" };

const homes: string[] = [];
afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }); });

/** A gcloud config dir as `gcloud auth login` leaves it, with no application-default file. */
function gcloudHome(): { home: string; dir: string } {
  const home = mkdtempSync(join(tmpdir(), "realm-gcloud-home-"));
  homes.push(home);
  const dir = join(home, ".config", "gcloud");
  mkdirSync(join(dir, "configurations"), { recursive: true });
  mkdirSync(join(dir, "legacy_credentials", "me@example.com"), { recursive: true });
  writeFileSync(join(dir, "active_config"), "work\n");
  writeFileSync(join(dir, "configurations", "config_work"), "[core]\naccount = me@example.com\nproject = proj-from-config\n");
  writeFileSync(join(dir, "configurations", "config_default"), "[core]\naccount = other@example.com\nproject = wrong\n");
  writeFileSync(join(dir, "legacy_credentials", "me@example.com", "adc.json"), JSON.stringify(USER_KEY));
  return { home, dir };
}

const tree = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).sort();

describe("readGcpKey", () => {
  it("falls back to the account gcloud is signed in as, with the active configuration's project, and writes nothing", () => {
    const { home, dir } = gcloudHome();
    const before = tree(dir);
    expect(readGcpKey({}, null, home)).toEqual({ key: USER_KEY, project: "proj-from-config" });
    expect(tree(dir)).toEqual(before);
  });

  it("prefers the application-default file, taking gcloud's project where the file names none", () => {
    const { home, dir } = gcloudHome();
    const adc = { ...USER_KEY, refresh_token: "adc-rt" };
    writeFileSync(join(dir, "application_default_credentials.json"), JSON.stringify(adc));
    expect(readGcpKey({}, null, home)).toEqual({ key: adc, project: "proj-from-config" });
  });

  it("is null when gcloud has no signed-in account", () => {
    const { home, dir } = gcloudHome();
    writeFileSync(join(dir, "configurations", "config_work"), "[core]\nproject = proj-from-config\n");
    expect(readGcpKey({}, null, home)).toBeNull();
  });
});

describe("GcpTokenSource", () => {
  it("asks for exactly the read scopes BigQuery, Cloud Billing and Compute accept", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
    let sent = "";
    const tokens = new GcpTokenSource({ type: "service_account", client_email: "sa@example.com", private_key: privateKey }, async (_url, init) => {
      sent = String(init?.body);
      return new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }));
    }, () => 0);
    await tokens.get();
    const claims = JSON.parse(Buffer.from(new URLSearchParams(sent).get("assertion")!.split(".")[1]!, "base64url").toString("utf8"));
    expect(claims.scope.split(" ")).toEqual([
      "https://www.googleapis.com/auth/cloud-platform.read-only",
      "https://www.googleapis.com/auth/cloud-billing.readonly",
      "https://www.googleapis.com/auth/compute.readonly",
    ]);
  });
});
