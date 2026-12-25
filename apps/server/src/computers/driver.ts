import type { DriverMeta } from "@realm/contracts";
import type { CloudProvider } from "../cloud/provider";

/**
 * A kind of computer Realm can make, as one entry in the registry (`drivers.ts`): what it says about
 * itself, and a driver for each account it makes computers on, so two accounts of one provider never
 * share a sign-in. Each per-account driver is still a `CloudProvider` until its provider moves onto
 * the whole standard (SPEC.md section 1).
 */
export interface MachineDriverFactory extends DriverMeta {
  kind: "machine";
  /** The driver for `accountId`, null being the provider CLI's own sign-in. Undefined for an account
   *  it does not have. */
  forAccount(accountId: string | null): CloudProvider | undefined;
  /** Whether a new computer can be made with it in this run. Absent is always. */
  offered?(): boolean;
}
