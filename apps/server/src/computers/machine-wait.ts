import { connect } from "node:net";
import type { SshTarget } from "@realm/contracts";
import type { CloudProvider } from "../cloud/provider";
import { SetupError, sleep } from "./setup";

/** How long Wait gives the provider to show host keys before it falls back to the ones SSH offers. */
export const HOST_KEYS_WITHIN_MS = 90_000;
/** Wait ends itself a little before the runner's three minutes, so it can say what did not answer. */
export const WAIT_DEADLINE_MS = 170_000;

export const NO_SSH = "The computer started but SSH does not answer. Check the firewall allows port 22.";

export interface MachineWaitDeps {
  provider: Pick<CloudProvider, "state" | "target" | "hostKeys">;
  ref: string;
  signal: AbortSignal;
  /** The keys SSH there offers, unchecked, empty when it does not answer. */
  scan(target: SshTarget): Promise<string[]>;
  /** Whether anything answers on the target's port. */
  answers?(target: SshTarget): Promise<boolean>;
  pollMs?: number;
  keysWithinMs?: number;
  deadlineMs?: number;
  now?(): number;
}

/** Where Realm logs in to a made machine and the host keys to pin before it does. `scanned` is true
 *  when the provider showed none in time and the keys are the ones SSH offered (trust on first connect). */
export type MachineUp = { target: SshTarget; hostKeys: string[]; scanned: boolean };

/**
 * Wait (SPEC 2): polls the machine until it runs and has an address, then reads its host keys from the
 * provider, which on Google Cloud the guest agent writes to guest attributes once it boots. If none show
 * within `keysWithinMs`, the keys SSH offers are taken instead (SPEC 5.2's fallback). Either way it ends
 * once port 22 answers.
 */
export async function waitForMachine(d: MachineWaitDeps): Promise<MachineUp> {
  const now = d.now ?? Date.now;
  const pollMs = d.pollMs ?? 5_000;
  const started = now();
  const late = () => now() - started >= (d.deadlineMs ?? WAIT_DEADLINE_MS);
  const answers = d.answers ?? tcpAnswers;
  const { provider, ref, signal } = d;

  for (;;) {
    const state = await provider.state(ref);
    if (state === null) throw new SetupError("The provider has no such machine any more", "Remove it and add a new one.");
    if (state === "running") break;
    if (late()) throw new SetupError(`The computer did not start: it is ${state}`, "Try again from Wait.");
    await sleep(pollMs, signal);
  }
  let target: SshTarget | null = null;
  while ((target = (await provider.target?.(ref)) ?? null) === null) {
    if (late()) throw new SetupError("The computer has no address to log in to", "Check that it has an external IP, then Try again from Wait.");
    await sleep(pollMs, signal);
  }
  let hostKeys: string[] = [];
  while ((hostKeys = (await provider.hostKeys?.(ref)) ?? []).length === 0 && now() - started < (d.keysWithinMs ?? HOST_KEYS_WITHIN_MS)) {
    await sleep(pollMs, signal);
  }
  const scanned = hostKeys.length === 0;
  for (;;) {
    if (scanned) hostKeys = await d.scan(target);
    if (scanned ? hostKeys.length > 0 : await answers(target)) return { target, hostKeys, scanned };
    if (late()) throw new SetupError(NO_SSH);
    await sleep(pollMs, signal);
  }
}

/** Whether a TCP connection to the target's port opens within five seconds. */
export function tcpAnswers(target: SshTarget): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: target.host, port: target.port, timeout: 5_000 });
    const done = (ok: boolean) => { socket.destroy(); resolve(ok); };
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}
