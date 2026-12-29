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

/** What a command run on a computer printed, and how it ended. */
export interface ShellResult { code: number; stdout: string; stderr: string }

/** One way to run commands on a computer during setup: over SSH, or a provider's own exec API (Blaxel).
 *  `signal` stops a command or a copy that is still going. */
export interface Shell {
  run(cmd: string, o?: { stdin?: string; signal?: AbortSignal }): Promise<ShellResult>;
  /** Copies a file on this Mac to `remotePath`, streamed, replacing it only once all of it is there. */
  put(localPath: string, remotePath: string, o?: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void }): Promise<void>;
  /** A provider's exec API only. Starts `cmd` as the named process `name` and does not wait for it,
   *  stopping one of that name first. */
  spawn?(name: string, cmd: string, o?: { signal?: AbortSignal }): Promise<void>;
  /** A provider's exec API only. Whether the named process is running. */
  running?(name: string, o?: { signal?: AbortSignal }): Promise<boolean>;
  /** A provider's exec API only. A file's content, read without a process, so it is in no process's output. */
  read?(remotePath: string, o?: { signal?: AbortSignal }): Promise<string>;
  close(): Promise<void>;
}
