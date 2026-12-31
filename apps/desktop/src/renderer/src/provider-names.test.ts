import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { DEFAULT_CLOUD_HOST_SPECS } from "@realm/contracts";
import { describe, expect, it } from "vitest";

/**
 * SPEC.md section 1: the renderer draws computers from `DriverMeta`, so no provider is named in its
 * code. The files below keep their own provider list: the logos, cloud spend, and the cloud accounts
 * (each provider's own sign-in, which a driver's meta does not describe yet). Blaxel's sandbox sheet
 * stays for 3.2.x, while Add does not offer Blaxel. A new file that names a provider fails here.
 */
const KEEPS_ITS_OWN_LIST = [
  "packages/ui/src/brand-icons.ts",
  "apps/desktop/src/renderer/src/panes/settings/usage/CloudSpendCard.tsx",
  "apps/desktop/src/renderer/src/panes/settings/CloudAccountsSection.tsx",
  "apps/desktop/src/renderer/src/panes/settings/CloudAccountSheet.tsx",
  "apps/desktop/src/renderer/src/panes/settings/CloudDisconnect.tsx",
  "apps/desktop/src/renderer/src/panes/settings/cloud-add.ts",
  "apps/desktop/src/renderer/src/panes/settings/BlaxelSandboxSheet.tsx",
];

const repo = join(import.meta.dirname, "../../../../..");
const ids = Object.keys(DEFAULT_CLOUD_HOST_SPECS);
const NAMED = new RegExp(`\\b(Google Cloud|AWS|Blaxel|Azure)\\b|["'\`](${ids.join("|")})["'\`]`, "g");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.|test-fakes|\.d\.ts$/.test(e.name) ? [path] : [];
  });
}

/** The code alone: a comment may say which provider it is about. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("provider names in the renderer", () => {
  it("appear only in the logos, cloud spend and the cloud accounts", () => {
    const found = ["apps/desktop/src/renderer/src", "packages/ui/src"]
      .flatMap((dir) => sources(join(repo, dir)))
      .map((path) => relative(repo, path).split(sep).join("/"))
      .filter((file) => !KEEPS_ITS_OWN_LIST.includes(file))
      .flatMap((file) => [...code(readFileSync(join(repo, file), "utf8")).matchAll(NAMED)].map((m) => `${file}: ${m[0]}`));
    expect(found).toEqual([]);
  });

  it("knows every provider a driver can make", () => {
    expect(ids).toEqual(["gcp", "aws", "blaxel", "azure"]);
  });
});
