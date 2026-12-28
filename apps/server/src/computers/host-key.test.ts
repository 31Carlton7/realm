import { describe, expect, it } from "vitest";
import { fingerprint } from "./existing";
import { HostKeyTrust, providerVerdict, type HostKeyDeps } from "./host-key";

const OLD = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOLDOLDOLDOLDOLDOLDOLDOLDOLDOLDOLDOLDOLDOLDO";
const NEW = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAINEWNEWNEWNEWNEWNEWNEWNEWNEWNEWNEWNEWNEWNEW";
const NEW_ECDSA = "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYNEWECDSA";
const THIRD = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITHIRDTHIRDTHIRDTHIRDTHIRDTHIRDTHIRDTHIRDTH";

/** A computer refused for its identity whose pinned key is OLD and which offers `offers`. Every call
 *  that reaches it is recorded in `calls`, in order. */
function computer(o: { refused?: boolean; offers?: string[][]; provider?: string[] | Error } = {}) {
  const calls: string[] = [];
  let pins = [OLD];
  const offers = o.offers ?? [[NEW]];
  let scans = 0;
  const deps: HostKeyDeps = {
    identityRefused: () => o.refused ?? true,
    pinned: () => pins,
    scan: async () => { calls.push("scan"); return offers[Math.min(scans++, offers.length - 1)]!; },
    providerKeys: async () => { calls.push("provider"); if (o.provider instanceof Error) throw o.provider; return o.provider ?? []; },
    pin: (_id, keys) => { calls.push(`pin ${keys.join(" | ")}`); pins = keys; },
    log: (_id, line) => calls.push(`log ${line}`),
    retry: () => calls.push("retry"),
  };
  return { trust: new HostKeyTrust(deps), calls, pins: () => pins };
}

describe("HostKeyTrust.check", () => {
  it("shows the key Realm trusted and the one offered now, by type and whole SHA256 fingerprint", async () => {
    const c = computer({ offers: [[NEW, NEW_ECDSA]] });
    expect(await c.trust.check("h1")).toEqual({
      trusted: [{ type: "ssh-ed25519", fingerprint: fingerprint(OLD), line: OLD }],
      offered: [{ type: "ssh-ed25519", fingerprint: fingerprint(NEW), line: NEW }, { type: "ecdsa-sha2-nistp256", fingerprint: fingerprint(NEW_ECDSA), line: NEW_ECDSA }],
      provider: null,
    });
    expect(fingerprint(NEW)).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
  });

  it("changes nothing: no pin, no retry", async () => {
    const c = computer({ provider: [NEW] });
    await c.trust.check("h1");
    expect(c.calls).toEqual(["scan", "provider"]);
    expect(c.pins()).toEqual([OLD]);
  });

  it("refuses a computer Realm is not refusing for its key, before reading anything from it", async () => {
    const c = computer({ refused: false });
    await expect(c.trust.check("h1")).rejects.toMatchObject({ code: "HOST_KEY_NOT_CHANGED" });
    expect(c.calls).toEqual([]);
  });

  it("says so when the computer shows no key", async () => {
    await expect(computer({ offers: [[]] }).trust.check("h1")).rejects.toMatchObject({ code: "HOST_UNREACHABLE" });
  });

  it("says whether the provider shows the offered key, and leaves it unsaid where it cannot be asked", async () => {
    expect((await computer({ provider: [NEW] }).trust.check("h1")).provider).toBe("match");
    expect((await computer({ provider: [THIRD] }).trust.check("h1")).provider).toBe("mismatch");
    expect((await computer({ provider: new Error("permission denied") }).trust.check("h1")).provider).toBeNull();
  });
});

describe("HostKeyTrust.trust", () => {
  it("scans again, pins exactly the keys shown in place of the old ones, logs both, then tries again", async () => {
    const c = computer();
    await c.trust.trust("h1", [`${NEW} root@rebuilt`]);
    expect(c.pins()).toEqual([NEW]);
    expect(c.calls).toEqual(["scan", `pin ${NEW}`, `log host key trusted again by you: was ${fingerprint(OLD)}, now ${fingerprint(NEW)}`, "retry"]);
  });

  it("refuses and pins nothing when the computer offers another key by then", async () => {
    const c = computer({ offers: [[THIRD]] });
    await expect(c.trust.trust("h1", [NEW])).rejects.toMatchObject({ code: "HOST_KEY_CHANGED_AGAIN", message: expect.stringMatching(/^The key changed again/) });
    expect(c.pins()).toEqual([OLD]);
    expect(c.calls).toEqual(["scan"]);
  });

  it("refuses keys that are only part of what the computer offers, or more than it", async () => {
    await expect(computer({ offers: [[NEW, NEW_ECDSA]] }).trust.trust("h1", [NEW])).rejects.toMatchObject({ code: "HOST_KEY_CHANGED_AGAIN" });
    await expect(computer({ offers: [[NEW]] }).trust.trust("h1", [NEW, NEW_ECDSA])).rejects.toMatchObject({ code: "HOST_KEY_CHANGED_AGAIN" });
  });

  it("is no general way to replace a computer's pins: one Realm is not refusing is left alone", async () => {
    const c = computer({ refused: false });
    await expect(c.trust.trust("h1", [NEW])).rejects.toMatchObject({ code: "HOST_KEY_NOT_CHANGED" });
    expect(c.pins()).toEqual([OLD]);
    expect(c.calls).toEqual([]);
  });

  it("never asks the provider, so what it shows is never pinned by itself", async () => {
    const c = computer({ provider: [NEW] });
    await c.trust.trust("h1", [NEW]);
    expect(c.calls).not.toContain("provider");
  });
});

describe("providerVerdict", () => {
  it("compares only the types the provider shows, and needs one of them to be offered", () => {
    expect(providerVerdict([NEW, NEW_ECDSA], [NEW])).toBe("match");
    expect(providerVerdict([NEW_ECDSA], [NEW])).toBe("mismatch");
    expect(providerVerdict([NEW, NEW_ECDSA], [NEW, THIRD.replace("ssh-ed25519", "ecdsa-sha2-nistp256")])).toBe("mismatch");
    expect(providerVerdict([NEW], [])).toBeNull();
  });
});
