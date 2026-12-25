import { EventEmitter } from "node:events";

/**
 * A stand-in for a `ChildProcess`: `kill` only records the signal, and the child exits when the test
 * says so, or on a signal it was told to obey. No real process is started or signalled.
 */
export class FakeChild extends EventEmitter {
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  readonly signals: NodeJS.Signals[] = [];
  constructor(readonly pid: number | undefined = 1000, private readonly obeys: NodeJS.Signals[] = ["SIGTERM", "SIGKILL"]) { super(); }
  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.signals.push(signal);
    if (this.obeys.includes(signal)) queueMicrotask(() => this.exit(null, signal));
    return true;
  }
  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.exitCode !== null || this.signalCode !== null) return;
    this.exitCode = code;
    this.signalCode = signal;
    this.emit("exit", code, signal);
  }
}
