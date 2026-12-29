import type { HostKey, HostKeyCheck } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { fingerprint } from "./existing";

export interface HostKeyDeps {
  /** Whether Realm refuses the computer now because the key it offers is not the pinned one. */
  identityRefused(hostId: string): boolean;
  /** Its pinned keys, each `type key`. */
  pinned(hostId: string): string[];
  /** The keys it offers now, each `type key`, read without logging in. */
  scan(hostId: string): Promise<string[]>;
  /** The keys its provider shows for the machine; empty where it shows none. */
  providerKeys(hostId: string): Promise<string[]>;
  pin(hostId: string, keys: string[]): void;
  log(hostId: string, line: string): void;
  /** Forgets the refusal and tries the computer again. */
  retry(hostId: string): void;
}

const keyLine = (line: string) => line.trim().split(/\s+/).slice(0, 2).join(" ");

function hostKey(line: string): HostKey {
  const l = keyLine(line);
  return { type: l.split(" ")[0]!, fingerprint: fingerprint(l), line: l };
}

const sameKeys = (a: string[], b: string[]) => {
  const x = new Set(a.map(keyLine));
  const y = new Set(b.map(keyLine));
  return x.size === y.size && [...x].every((k) => y.has(k));
};

/** Whether the keys the provider shows are the ones offered: each offered key of a type it shows must
 *  be its key of that type, and at least one must be. */
export function providerVerdict(offered: string[], shown: string[]): HostKeyCheck["provider"] {
  if (shown.length === 0) return null;
  const byType = new Map(shown.map((k) => [keyLine(k).split(" ")[0]!, keyLine(k)]));
  const compared = offered.map(keyLine).filter((k) => byType.has(k.split(" ")[0]!));
  return compared.length > 0 && compared.every((k) => byType.get(k.split(" ")[0]!) === k) ? "match" : "mismatch";
}

/**
 * Trusting a computer's new host key again, after Realm refused it for its identity: the key it trusted
 * and the one offered now are shown to the person, and only the keys they were shown are pinned. Nothing
 * here logs in or sends a token; the computer is logged in to again only once the new key is pinned.
 */
export class HostKeyTrust {
  constructor(private readonly d: HostKeyDeps) {}

  refused(hostId: string): boolean {
    return this.d.identityRefused(hostId);
  }

  async check(hostId: string): Promise<HostKeyCheck> {
    this.mustBeRefused(hostId);
    const offered = await this.offered(hostId);
    const shown = await this.d.providerKeys(hostId).catch(() => []);
    return { trusted: this.d.pinned(hostId).map(hostKey), offered: offered.map(hostKey), provider: providerVerdict(offered, shown) };
  }

  async trust(hostId: string, keys: string[]): Promise<void> {
    this.mustBeRefused(hostId);
    if (!sameKeys(await this.offered(hostId), keys)) {
      throw new CtlError("HOST_KEY_CHANGED_AGAIN", "The key changed again. Check the new key once more before you trust it.");
    }
    const was = this.d.pinned(hostId);
    const now = keys.map(keyLine);
    this.d.pin(hostId, now);
    this.d.log(hostId, `host key trusted again by you: was ${was.map(fingerprint).join(", ") || "none"}, now ${now.map(fingerprint).join(", ")}`);
    this.d.retry(hostId);
  }

  private mustBeRefused(hostId: string): void {
    if (!this.refused(hostId)) throw new CtlError("HOST_KEY_NOT_CHANGED", "Realm is not refusing this computer for its host key");
  }

  private async offered(hostId: string): Promise<string[]> {
    const keys = await this.d.scan(hostId);
    if (keys.length === 0) throw new CtlError("HOST_UNREACHABLE", "The computer did not show its host key. Check that it is on, then try again.");
    return keys;
  }
}
