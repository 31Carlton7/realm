import { describe, expect, it } from "vitest";
import { AWS_DRIVER, BLAXEL_DRIVER, GCP_DRIVER, refuseUnlisted } from "./drivers";

describe("driver choices", () => {
  it("says a sandbox's memory as the Add sheet does, and sends it in MB", () => {
    const memory = BLAXEL_DRIVER.options.find((o) => o.key === "size")!;
    expect(memory.choices).toEqual([
      { value: "2048", label: "2 GB" }, { value: "4096", label: "4 GB" }, { value: "8192", label: "8 GB, 4 CPUs" },
      { value: "16384", label: "16 GB, 6 CPUs" }, { value: "32768", label: "32 GB" },
    ]);
  });

  it("names a refused memory's choices as the sheet does, and a machine type's by its own name", () => {
    expect(() => refuseUnlisted(BLAXEL_DRIVER, { size: "8192" }, { size: "3000" }))
      .toThrow("Blaxel offers 2 GB; 4 GB; 8 GB, 4 CPUs; 16 GB, 6 CPUs; 32 GB as its memory, not 3000");
    expect(() => refuseUnlisted(GCP_DRIVER, { size: "e2-micro" }, { size: "n2-standard-2" }))
      .toThrow("Google Cloud offers e2-micro, e2-small, e2-standard-2, e2-standard-4, e2-standard-8 as its machine type, not n2-standard-2");
  });

  it("offers a choice of sizes on both clouds and allows resizing only on Google Cloud", () => {
    const shape = (d: typeof GCP_DRIVER) => d.options.map((o) => `${o.key}:${o.type}:${o.mutable}`);
    const vm = ["region:string:no", "diskGb:size:no", "idleStopMinutes:duration:live", "spot:boolean:no", "labels:labels:live"];
    expect(shape(GCP_DRIVER)).toEqual([vm[0], "size:choice:restart", ...vm.slice(1)]);
    expect(shape(AWS_DRIVER)).toEqual([vm[0], "size:choice:no", ...vm.slice(1)]);
  });

  it("offers a sandbox's external id and record retention in Edit, and shows the other create options as fixed", () => {
    const mutable = (key: string) => BLAXEL_DRIVER.options.find((o) => o.key === key)?.mutable;
    expect(["externalId", "terminatedRetention"].map(mutable)).toEqual(["live", "live"]);
    expect(["diskPercent", "kernel", "volumeTemplate", "scratchGb", "scratchPath"].map(mutable)).toEqual(["no", "no", "no", "no", "no"]);
    expect(BLAXEL_DRIVER.options.find((o) => o.key === "region")!.choices!.at(-1)).toEqual({ value: "auto", label: "Closest to you" });
  });
});
