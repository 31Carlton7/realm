import { DEFAULT_CLOUD_HOST_SPECS, type CloudHostSpec } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { AZURE_DRIVER } from "../computers/drivers";
import { CtlError } from "../ctl/errors";
import { AzureProvider, type Az } from "./azure";
import { AZURE_DISK_TIERS_GB, AZURE_PRICED_REGIONS, azureEstimate } from "./azure-prices";

const SUBSCRIPTION = "00000000-0000-0000-0000-00000000000a";
const spec: CloudHostSpec = { ...DEFAULT_CLOUD_HOST_SPECS.azure };

/** One `vm list-skus` row per region, as az lists a size across every region it has. */
const skuIn = (location: string, restrictions: object[] = []) => ({ name: "Standard_D4ps_v6", family: "standardDPSv6Family", locations: [location], restrictions });

/** A signed-in az whose `vm list-skus` gives `skus`, or throws it. */
function provider(skus: object[] | Error) {
  const calls: string[][] = [];
  const run: Az = async (args) => {
    calls.push(args);
    const said = args.join(" ");
    if (said.startsWith("account show")) return { user: { name: "you@example.com" } };
    if (said.startsWith("account list")) return [{ id: SUBSCRIPTION, name: "Pay-As-You-Go", state: "Enabled" }];
    if (said.startsWith("vm list-skus")) {
      if (skus instanceof Error) throw skus;
      return skus;
    }
    throw new Error(`unexpected az ${said}`);
  };
  return { p: new AzureProvider(run, () => SUBSCRIPTION), calls };
}

const listSkus = (calls: string[][]) => calls.filter((a) => a[0] === "vm" && a[1] === "list-skus");

describe("Azure presets and sizes", () => {
  it("offers Small, Medium and Large, each priced in every region Realm offers", () => {
    expect(AZURE_DRIVER.presets.map((p) => [p.id, p.options.size])).toEqual([
      ["small", "Standard_D2ps_v6"], ["medium", "Standard_D4ps_v6"], ["large", "Standard_D8ps_v6"],
    ]);
    expect(AZURE_PRICED_REGIONS).toContain("eastus");
    for (const region of AZURE_PRICED_REGIONS) {
      for (const p of AZURE_DRIVER.presets) expect(azureEstimate({ ...spec, ...p.options, region }).runningPerHour).toBeGreaterThan(0);
    }
  });

  it("offers the size as a choice, x64 ones included, priced in eastus", () => {
    const sizes = AZURE_DRIVER.options.find((o) => o.key === "size")!;
    expect(sizes.type).toBe("choice");
    const values = sizes.choices!.map((c) => c.value);
    expect(values).toEqual(expect.arrayContaining(["Standard_D2s_v5", "Standard_D4s_v5"]));
    expect(values.map((size) => azureEstimate({ ...spec, size }).runningPerHour)).toEqual([0.0752, 0.145, 0.286, 0.0386, 0.101, 0.197]);
  });

  it("offers the disk only at the tiers Azure bills by", () => {
    const disk = AZURE_DRIVER.options.find((o) => o.key === "diskGb")!;
    expect(disk.choices!.map((c) => c.value)).toEqual(["32", "64", "128", "256"]);
    expect(AZURE_DRIVER.presets.every((p) => AZURE_DISK_TIERS_GB.some((gb) => gb === p.options.diskGb))).toBe(true);
  });
});

describe("Azure list prices", () => {
  it("counts the public address running and deallocated", () => {
    expect(azureEstimate(spec)).toEqual({ runningPerHour: 0.145, pausedPerMonth: 8.45, source: "Azure pay-as-you-go list price, eastus, Dec 2026" });
  });

  it("prices a disk at the tier it bills as, not by the GB", () => {
    const paused = (diskGb: number) => azureEstimate({ ...spec, diskGb }).pausedPerMonth;
    expect([1, 32, 33, 50, 64, 65, 100, 128, 200, 256].map(paused)).toEqual([6.05, 6.05, 8.45, 8.45, 8.45, 13.25, 13.25, 13.25, 22.85, 22.85]);
  });

  it("prices by the spec's region", () => {
    expect(azureEstimate({ ...spec, region: "brazilsouth" })).toEqual({ runningPerHour: 0.228, pausedPerMonth: 12.61, source: "Azure pay-as-you-go list price, brazilsouth, Dec 2026" });
  });

  it("gives no price for a region, size or disk it has none for", () => {
    const noPrice = (changed: Partial<CloudHostSpec>) => {
      try {
        azureEstimate({ ...spec, ...changed });
      } catch (e) {
        return e instanceof CtlError ? e.code : e;
      }
      return "priced";
    };
    expect(noPrice({ region: "usgovvirginia" })).toBe("CLOUD_NO_PRICE");
    expect(noPrice({ size: "Standard_D16ps_v6" })).toBe("CLOUD_NO_PRICE");
    expect(noPrice({ size: "Standard_B2pls_v2", region: "brazilsouth" })).toBe("CLOUD_NO_PRICE");
    expect(noPrice({ diskGb: 257 })).toBe("CLOUD_NO_PRICE");
  });

  it("is what the provider estimates", () => {
    expect(provider([]).p.estimate({ ...spec, region: "westus2" })).toEqual(azureEstimate({ ...spec, region: "westus2" }));
  });
});

describe("Azure regions", () => {
  it("offers only priced regions where list-skus offers the size to this subscription", async () => {
    const { p, calls } = provider([
      skuIn("eastus"), skuIn("WestUS2"), skuIn("northeurope", [{ type: "Location", values: ["northeurope"], reasonCode: "NotAvailableForSubscription" }]),
      skuIn("uksouth", [{ type: "Zone", values: ["uksouth"] }]), skuIn("usgovvirginia"),
    ]);
    expect(await p.connect()).toEqual({ provider: "azure", label: SUBSCRIPTION, regions: ["eastus", "uksouth", "westus2"] });
    expect(listSkus(calls)).toEqual([["vm", "list-skus", "--resource-type", "virtualMachines", "--size", "Standard_D4ps_v6", "--subscription", SUBSCRIPTION]]);
  });

  it("reads them once, and again after a failed read", async () => {
    const offered = provider([skuIn("eastus")]);
    await offered.p.connect();
    await offered.p.connect();
    expect(listSkus(offered.calls)).toHaveLength(1);

    const failing = provider(new CtlError("CLOUD_PROVIDER_FAILED", "throttled"));
    await expect(failing.p.connect()).rejects.toThrow();
    await expect(failing.p.connect()).rejects.toThrow();
    expect(listSkus(failing.calls)).toHaveLength(2);
  });

  it("says so when list-skus fails or offers none, rather than listing no regions", async () => {
    await expect(provider(new CtlError("CLOUD_PROVIDER_FAILED", "throttled")).p.connect()).rejects.toMatchObject({
      code: "CLOUD_PROVIDER_FAILED", message: "Azure did not say which regions this subscription can use: throttled",
    });
    await expect(provider([]).p.connect()).rejects.toMatchObject({ code: "CLOUD_PROVIDER_FAILED", message: expect.stringMatching(/offered Standard_D4ps_v6 in none/) });
    await expect(provider(new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Azure. Run az login.")).p.connect()).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT" });
  });
});
