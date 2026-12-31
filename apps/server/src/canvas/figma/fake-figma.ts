import { join } from "node:path";
import { fileSecrets, type SecretStore } from "../../computers/secrets";
import type { PictureOptions } from "./client";

/** What a live check's fake Figma swaps in: the API's address, its pictures' host, and a token kept in the scratch home. */
export type FakeFigma = { api: string; secrets: SecretStore; pictures: Pick<PictureOptions, "protocols" | "allowAddress"> };

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * For live checks only: `REALM_FAKE_FIGMA` names a fake Figma on this Mac, which the server then calls
 * instead of api.figma.com, fetching its pictures over http from the same loopback host and keeping
 * the token in the scratch home's own file rather than the Keychain.
 *
 * Honoured ONLY with `REALM_ENABLE_FAKE_AGENT=1`, the flag every live check boots with, and only for a
 * loopback address. A packaged Realm never passes the variable on to its server (`inheritedEnv`).
 */
export function fakeFigma(env: NodeJS.ProcessEnv, home: string): FakeFigma | null {
  const raw = env.REALM_FAKE_FIGMA?.trim();
  if (env.REALM_ENABLE_FAKE_AGENT !== "1" || !raw) return null;
  const at = new URL(raw);
  const host = at.hostname.replace(/^\[|\]$/g, "");
  if (at.protocol !== "http:" || !LOOPBACK.has(host)) throw new Error(`REALM_FAKE_FIGMA (${raw}) is not an http address on this Mac`);
  return {
    api: at.origin,
    secrets: fileSecrets(join(home, "figma-token.json")),
    pictures: { protocols: ["http:"], allowAddress: (address) => LOOPBACK.has(address) },
  };
}
