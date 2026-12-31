import type { CloudEstimate, CloudHostSpec } from "@realm/contracts";
import { CtlError } from "../ctl/errors";

/** The Standard SSD tiers a disk can sit on, E4 to E15. A managed disk bills as the smallest tier it
 *  fits in, so a 50 GB disk costs what a 64 GB one does. */
export const AZURE_DISK_TIERS_GB = [32, 64, 128, 256] as const;

/**
 * Linux pay-as-you-go list prices, USD: each size an hour, the Standard SSD tiers of
 * `AZURE_DISK_TIERS_GB` a month, and a Standard static public IPv4 address an hour. Read Dec 29 2026
 * from Microsoft's Retail Prices API (prices.azure.com/api/retail/prices, filtered by `armSkuName` for
 * the sizes, `meterName` 'E4 LRS Disk' to 'E15 LRS Disk' for the disks and 'Standard IPv4 Static
 * Public IP' for the address). These are the regions with a price for every Dpsv6 preset, the disk and
 * the address, Azure Government left out; a size missing from a region has no price there. Spot is
 * billed at most the on-demand price, since Realm never sets a lower cap.
 */
const PRICES: Record<string, { hourly: Record<string, number>; disk: readonly [number, number, number, number]; ipHourly: number }> = {
  australiaeast: { hourly: { Standard_B2pls_v2: 0.0424, Standard_D2ps_v6: 0.0874, Standard_D4ps_v6: 0.175, Standard_D8ps_v6: 0.35, Standard_D2s_v5: 0.12, Standard_D4s_v5: 0.24 }, disk: [3.264, 6.528, 13.056, 26.112], ipHourly: 0.005 },
  australiasoutheast: { hourly: { Standard_D2ps_v6: 0.0912, Standard_D4ps_v6: 0.182, Standard_D8ps_v6: 0.365, Standard_D2s_v5: 0.125, Standard_D4s_v5: 0.25 }, disk: [3.264, 6.528, 13.056, 26.112], ipHourly: 0.005 },
  austriaeast: { hourly: { Standard_D2ps_v6: 0.0913, Standard_D4ps_v6: 0.183, Standard_D8ps_v6: 0.365, Standard_D2s_v5: 0.115, Standard_D4s_v5: 0.23 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  belgiumcentral: { hourly: { Standard_D2ps_v6: 0.0913, Standard_D4ps_v6: 0.183, Standard_D8ps_v6: 0.365, Standard_D2s_v5: 0.115, Standard_D4s_v5: 0.23 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  brazilsouth: { hourly: { Standard_D2ps_v6: 0.112, Standard_D4ps_v6: 0.223, Standard_D8ps_v6: 0.446, Standard_D2s_v5: 0.153, Standard_D4s_v5: 0.306 }, disk: [4.48, 8.96, 17.92, 35.84], ipHourly: 0.005 },
  canadacentral: { hourly: { Standard_B2pls_v2: 0.0368, Standard_D2ps_v6: 0.078, Standard_D4ps_v6: 0.156, Standard_D8ps_v6: 0.312, Standard_D2s_v5: 0.107, Standard_D4s_v5: 0.214 }, disk: [2.64, 5.28, 10.56, 21.12], ipHourly: 0.005 },
  canadaeast: { hourly: { Standard_D2ps_v6: 0.078, Standard_D4ps_v6: 0.156, Standard_D8ps_v6: 0.312, Standard_D2s_v5: 0.107, Standard_D4s_v5: 0.214 }, disk: [2.64, 5.28, 10.56, 21.12], ipHourly: 0.005 },
  centralindia: { hourly: { Standard_B2pls_v2: 0.0224, Standard_D2ps_v6: 0.0462, Standard_D4ps_v6: 0.0924, Standard_D8ps_v6: 0.185, Standard_D2s_v5: 0.101, Standard_D4s_v5: 0.202 }, disk: [2.64, 5.28, 10.56, 21.12], ipHourly: 0.005 },
  centralus: { hourly: { Standard_B2pls_v2: 0.038, Standard_D2ps_v6: 0.0792, Standard_D4ps_v6: 0.158, Standard_D8ps_v6: 0.317, Standard_D2s_v5: 0.108, Standard_D4s_v5: 0.217 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  denmarkeast: { hourly: { Standard_D2ps_v6: 0.0913, Standard_D4ps_v6: 0.183, Standard_D8ps_v6: 0.365, Standard_D2s_v5: 0.115, Standard_D4s_v5: 0.23 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  eastasia: { hourly: { Standard_B2pls_v2: 0.0464, Standard_D2ps_v6: 0.0966, Standard_D4ps_v6: 0.193, Standard_D8ps_v6: 0.386, Standard_D2s_v5: 0.132, Standard_D4s_v5: 0.264 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  eastus: { hourly: { Standard_B2pls_v2: 0.0336, Standard_D2ps_v6: 0.0702, Standard_D4ps_v6: 0.14, Standard_D8ps_v6: 0.281, Standard_D2s_v5: 0.096, Standard_D4s_v5: 0.192 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  eastus2: { hourly: { Standard_B2pls_v2: 0.0336, Standard_D2ps_v6: 0.0702, Standard_D4ps_v6: 0.14, Standard_D8ps_v6: 0.281, Standard_D2s_v5: 0.096, Standard_D4s_v5: 0.192 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  eastus3: { hourly: { Standard_D2ps_v6: 0.0702, Standard_D4ps_v6: 0.14, Standard_D8ps_v6: 0.281, Standard_D2s_v5: 0.096, Standard_D4s_v5: 0.192 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  francecentral: { hourly: { Standard_B2pls_v2: 0.0376, Standard_D2ps_v6: 0.082, Standard_D4ps_v6: 0.164, Standard_D8ps_v6: 0.328, Standard_D2s_v5: 0.112, Standard_D4s_v5: 0.224 }, disk: [2.64, 5.28, 10.56, 21.12], ipHourly: 0.005 },
  germanywestcentral: { hourly: { Standard_B2pls_v2: 0.0384, Standard_D2ps_v6: 0.0838, Standard_D4ps_v6: 0.168, Standard_D8ps_v6: 0.335, Standard_D2s_v5: 0.115, Standard_D4s_v5: 0.23 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  indonesiacentral: { hourly: { Standard_D2ps_v6: 0.0821, Standard_D4ps_v6: 0.164, Standard_D8ps_v6: 0.329, Standard_D2s_v5: 0.108, Standard_D4s_v5: 0.216 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  israelnorthwest: { hourly: { Standard_D2ps_v6: 0.1, Standard_D4ps_v6: 0.201, Standard_D8ps_v6: 0.402, Standard_D2s_v5: 0.112, Standard_D4s_v5: 0.224 }, disk: [2.88, 5.76, 11.52, 23.04], ipHourly: 0.005 },
  italynorth: { hourly: { Standard_D2ps_v6: 0.0816, Standard_D4ps_v6: 0.163, Standard_D8ps_v6: 0.326, Standard_D2s_v5: 0.112, Standard_D4s_v5: 0.224 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  japaneast: { hourly: { Standard_B2pls_v2: 0.0432, Standard_D2ps_v6: 0.0902, Standard_D4ps_v6: 0.18, Standard_D8ps_v6: 0.361, Standard_D2s_v5: 0.124, Standard_D4s_v5: 0.248 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  japanwest: { hourly: { Standard_D2ps_v6: 0.0904, Standard_D4ps_v6: 0.181, Standard_D8ps_v6: 0.362, Standard_D2s_v5: 0.124, Standard_D4s_v5: 0.248 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  koreacentral: { hourly: { Standard_D2ps_v6: 0.0914, Standard_D4ps_v6: 0.183, Standard_D8ps_v6: 0.366, Standard_D2s_v5: 0.118, Standard_D4s_v5: 0.236 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  mexicocentral: { hourly: { Standard_D2ps_v6: 0.0772, Standard_D4ps_v6: 0.154, Standard_D8ps_v6: 0.309, Standard_D2s_v5: 0.106, Standard_D4s_v5: 0.211 }, disk: [2.64, 5.28, 10.56, 21.12], ipHourly: 0.005 },
  newzealandnorth: { hourly: { Standard_D2ps_v6: 0.0918, Standard_D4ps_v6: 0.184, Standard_D8ps_v6: 0.367, Standard_D2s_v5: 0.126, Standard_D4s_v5: 0.252 }, disk: [3.4272, 6.8544, 13.7088, 27.4176], ipHourly: 0.005 },
  northcentralus: { hourly: { Standard_B2pls_v2: 0.0336, Standard_D2ps_v6: 0.0702, Standard_D4ps_v6: 0.14, Standard_D8ps_v6: 0.281, Standard_D2s_v5: 0.096, Standard_D4s_v5: 0.192 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  northeurope: { hourly: { Standard_B2pls_v2: 0.0368, Standard_D2ps_v6: 0.0784, Standard_D4ps_v6: 0.157, Standard_D8ps_v6: 0.314, Standard_D2s_v5: 0.107, Standard_D4s_v5: 0.214 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  norwayeast: { hourly: { Standard_D2ps_v6: 0.1, Standard_D4ps_v6: 0.201, Standard_D8ps_v6: 0.402, Standard_D2s_v5: 0.127, Standard_D4s_v5: 0.253 }, disk: [2.64, 5.28, 10.56, 21.12], ipHourly: 0.005 },
  polandcentral: { hourly: { Standard_D2ps_v6: 0.0838, Standard_D4ps_v6: 0.168, Standard_D8ps_v6: 0.335, Standard_D2s_v5: 0.115, Standard_D4s_v5: 0.23 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  southafricanorth: { hourly: { Standard_D2ps_v6: 0.0984, Standard_D4ps_v6: 0.197, Standard_D8ps_v6: 0.394, Standard_D2s_v5: 0.127, Standard_D4s_v5: 0.254 }, disk: [3.504, 7.008, 14.016, 28.032], ipHourly: 0.005 },
  southafricawest: { hourly: { Standard_D2ps_v6: 0.128, Standard_D4ps_v6: 0.256, Standard_D8ps_v6: 0.511, Standard_D2s_v5: 0.165, Standard_D4s_v5: 0.33 }, disk: [4.032, 8.064, 16.128, 32.256], ipHourly: 0.005 },
  southcentralus: { hourly: { Standard_B2pls_v2: 0.0403, Standard_D2ps_v6: 0.0842, Standard_D4ps_v6: 0.168, Standard_D8ps_v6: 0.337, Standard_D2s_v5: 0.115, Standard_D4s_v5: 0.23 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  southeastasia: { hourly: { Standard_B2pls_v2: 0.0424, Standard_D2ps_v6: 0.0874, Standard_D4ps_v6: 0.175, Standard_D8ps_v6: 0.35, Standard_D2s_v5: 0.12, Standard_D4s_v5: 0.24 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  southindia: { hourly: { Standard_D2ps_v6: 0.106, Standard_D4ps_v6: 0.212, Standard_D8ps_v6: 0.424, Standard_D2s_v5: 0.135, Standard_D4s_v5: 0.271 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  spaincentral: { hourly: { Standard_D2ps_v6: 0.0784, Standard_D4ps_v6: 0.157, Standard_D8ps_v6: 0.314, Standard_D2s_v5: 0.107, Standard_D4s_v5: 0.214 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  swedencentral: { hourly: { Standard_B2pls_v2: 0.0344, Standard_D2ps_v6: 0.0748, Standard_D4ps_v6: 0.15, Standard_D8ps_v6: 0.299, Standard_D2s_v5: 0.102, Standard_D4s_v5: 0.204 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  swedensouth: { hourly: { Standard_D2ps_v6: 0.119, Standard_D4ps_v6: 0.237, Standard_D8ps_v6: 0.475, Standard_D2s_v5: 0.133, Standard_D4s_v5: 0.265 }, disk: [3.12, 6.24, 12.48, 24.96], ipHourly: 0.005 },
  switzerlandnorth: { hourly: { Standard_B2pls_v2: 0.0422, Standard_D2ps_v6: 0.109, Standard_D4ps_v6: 0.219, Standard_D8ps_v6: 0.438, Standard_D2s_v5: 0.127, Standard_D4s_v5: 0.253 }, disk: [2.88, 5.76, 11.52, 23.04], ipHourly: 0.005 },
  switzerlandwest: { hourly: { Standard_D2ps_v6: 0.131, Standard_D4ps_v6: 0.261, Standard_D8ps_v6: 0.522, Standard_D2s_v5: 0.164, Standard_D4s_v5: 0.329 }, disk: [3.432, 6.864, 13.728, 27.456], ipHourly: 0.005 },
  uaecentral: { hourly: { Standard_D2ps_v6: 0.131, Standard_D4ps_v6: 0.261, Standard_D8ps_v6: 0.522, Standard_D2s_v5: 0.153, Standard_D4s_v5: 0.306 }, disk: [3.12, 6.24, 12.48, 24.96], ipHourly: 0.005 },
  uaenorth: { hourly: { Standard_D2ps_v6: 0.0856, Standard_D4ps_v6: 0.171, Standard_D8ps_v6: 0.342, Standard_D2s_v5: 0.118, Standard_D4s_v5: 0.235 }, disk: [2.88, 5.76, 11.52, 23.04], ipHourly: 0.005 },
  uksouth: { hourly: { Standard_B2pls_v2: 0.0376, Standard_D2ps_v6: 0.081, Standard_D4ps_v6: 0.162, Standard_D8ps_v6: 0.324, Standard_D2s_v5: 0.111, Standard_D4s_v5: 0.222 }, disk: [2.64, 5.28, 10.56, 21.12], ipHourly: 0.005 },
  ukwest: { hourly: { Standard_D2ps_v6: 0.0848, Standard_D4ps_v6: 0.17, Standard_D8ps_v6: 0.339, Standard_D2s_v5: 0.116, Standard_D4s_v5: 0.232 }, disk: [2.64, 5.28, 10.56, 21.12], ipHourly: 0.005 },
  westcentralus: { hourly: { Standard_B2pls_v2: 0.0403, Standard_D2ps_v6: 0.0842, Standard_D4ps_v6: 0.168, Standard_D8ps_v6: 0.337, Standard_D2s_v5: 0.115, Standard_D4s_v5: 0.23 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  westeurope: { hourly: { Standard_B2pls_v2: 0.0384, Standard_D2ps_v6: 0.0838, Standard_D4ps_v6: 0.168, Standard_D8ps_v6: 0.335, Standard_D2s_v5: 0.115, Standard_D4s_v5: 0.23 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  westus: { hourly: { Standard_B2pls_v2: 0.04, Standard_D2ps_v6: 0.082, Standard_D4ps_v6: 0.164, Standard_D8ps_v6: 0.328, Standard_D2s_v5: 0.112, Standard_D4s_v5: 0.224 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  westus2: { hourly: { Standard_B2pls_v2: 0.0336, Standard_D2ps_v6: 0.0702, Standard_D4ps_v6: 0.14, Standard_D8ps_v6: 0.281, Standard_D2s_v5: 0.096, Standard_D4s_v5: 0.192 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
  westus3: { hourly: { Standard_B2pls_v2: 0.03, Standard_D2ps_v6: 0.0702, Standard_D4ps_v6: 0.14, Standard_D8ps_v6: 0.281, Standard_D2s_v5: 0.096, Standard_D4s_v5: 0.192 }, disk: [2.4, 4.8, 9.6, 19.2], ipHourly: 0.005 },
};

const HOURS_A_MONTH = 730;

/** The regions Realm has prices for, the only ones it makes machines in. */
export const AZURE_PRICED_REGIONS = Object.keys(PRICES);

/** What a machine of `spec` costs running, its size and address, and deallocated, its disk at the tier
 *  it bills as and the address it keeps. CLOUD_NO_PRICE where Realm has no price for the size or the
 *  region, or the disk is bigger than the largest tier. */
export function azureEstimate(spec: CloudHostSpec): CloudEstimate {
  const prices = PRICES[spec.region];
  const hourly = prices?.hourly[spec.size];
  const tier = AZURE_DISK_TIERS_GB.findIndex((gb) => spec.diskGb <= gb);
  if (prices === undefined || hourly === undefined || tier === -1) {
    throw new CtlError("CLOUD_NO_PRICE", `Realm has no list price for ${spec.size} with a ${spec.diskGb} GB disk in ${spec.region}`);
  }
  return {
    runningPerHour: Math.round((hourly + prices.ipHourly) * 10_000) / 10_000,
    pausedPerMonth: Math.round((prices.disk[tier]! + prices.ipHourly * HOURS_A_MONTH) * 100) / 100,
    source: `Azure pay-as-you-go list price, ${spec.region}, Dec 2026`,
  };
}
