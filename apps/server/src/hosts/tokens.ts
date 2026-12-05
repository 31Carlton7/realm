import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { CtlError } from "../ctl/errors";

const FileSchema = z.object({ version: z.literal(1), tokens: z.record(z.string(), z.string()) });

/**
 * The access token this Mac dials each cloud host's realm-server with (`realm token create` there).
 * Kept beside `daemon.json` in a 0600 file rather than in `realm.db`, which is copied and backed up
 * with far less care; a file other users can read is refused rather than used, as `remotes.json` is.
 */
export class HostTokens {
  readonly file: string;
  constructor(home: string) { this.file = join(home, "host-tokens.json"); }

  private read(): Record<string, string> {
    let raw: string;
    try { raw = readFileSync(this.file, "utf8"); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw e;
    }
    if (process.platform !== "win32" && (statSync(this.file).mode & 0o077) !== 0) {
      throw new CtlError("INSECURE_FILE", `${this.file} holds access tokens and other users can read it; run \`chmod 600 ${this.file}\``);
    }
    let data: unknown = null;
    try { data = JSON.parse(raw); } catch { /* judged below */ }
    const parsed = FileSchema.safeParse(data);
    if (!parsed.success) throw new CtlError("BAD_HOST_TOKENS_FILE", `${this.file} is not a host tokens file Realm wrote`);
    return parsed.data.tokens;
  }

  private write(tokens: Record<string, string>): void {
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, tokens }, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }

  get(hostId: string): string | null { return this.read()[hostId] ?? null; }

  set(hostId: string, token: string): void { this.write({ ...this.read(), [hostId]: token }); }
}
