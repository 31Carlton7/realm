import { DEFAULT_CLOUD_HOST_SPECS, type CloudHost } from "@realm/contracts";
import { expect, it } from "vitest";
import { cloudHostTarget } from "./dial";

const host = (endpoint: CloudHost["endpoint"]): CloudHost => ({
  id: "h1", provider: "gcp", spaceId: null, name: "realm-h1", region: "us-central1", spec: DEFAULT_CLOUD_HOST_SPECS.gcp,
  providerRef: "ref", endpoint, realmVersion: null, lastState: "running", lastStateAt: null, createdAt: 1, updatedAt: 1, account: null, accountId: null,
});

it("dials a host on its tailnet name with its token, and says why when it cannot", () => {
  expect(cloudHostTarget(host({ kind: "tailnet", hostname: "realm-h1.tail.ts.net", port: 8787 }), "h1", "tok"))
    .toEqual({ kind: "url", url: "ws://realm-h1.tail.ts.net:8787", token: "tok", ca: null, allowPlaintext: true });
  expect(() => cloudHostTarget(null, "h1", "tok")).toThrow(/no computer h1/);
  expect(() => cloudHostTarget(host(null), "h1", "tok")).toThrow(/no address yet/);
  expect(() => cloudHostTarget(host({ kind: "preview", url: "https://x.preview.bl.run" }), "h1", "tok")).toThrow(/preview URL/);
  expect(() => cloudHostTarget(host({ kind: "tailnet", hostname: "h", port: 1 }), "h1", null)).toThrow(/no access token/);
});
