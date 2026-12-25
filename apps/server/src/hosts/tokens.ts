import { chmodSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { SecretStore } from "../computers/secrets";
import { CtlError } from "../ctl/errors";

const FileSchema = z.object({ version: z.literal(1), tokens: z.record(z.string(), z.string()) });

export const hostTokenService = (hostId: string) => `realm-host-token-${hostId}`;

/**
 * `host-tokens.json`, the 0600 file beside `daemon.json` that kept host tokens before 3.2. A Mac moves
 * them into the Keychain (`HostTokens.load`) on every start, through 4.0 at least, so someone who
 * skips versions, or goes back to 3.1 and returns, keeps their sign-ins. A computer with no Keychain
 * keeps its tokens here. A file other users can read is refused rather than used, as `remotes.json` is.
 */
export class TokenFile {
  readonly file: string;
  constructor(home: string) { this.file = join(home, "host-tokens.json"); }

  all(): Record<string, string> {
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
    if (Object.keys(tokens).length === 0) {
      rmSync(this.file, { force: true });
      return;
    }
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, tokens }, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }

  get(hostId: string): string | null { return this.all()[hostId] ?? null; }

  set(hostId: string, token: string): void { this.write({ ...this.all(), [hostId]: token }); }

  /** Drops the host's token, and the file with its last one. */
  delete(hostId: string): void {
    const tokens = this.all();
    delete tokens[hostId];
    this.write(tokens);
  }
}

/**
 * The access token this Mac dials each computer's realm-server with (`realm token create` there).
 * On a Mac each is a Keychain item beside the computer's SSH key, so both secrets live in one place;
 * elsewhere, with `secrets` null, they stay in the 0600 file.
 */
export class HostTokens {
  /** The hosts with a token in `secrets`, so the hosts list can ask without reading the Keychain. */
  private readonly known = new Set<string>();
  private loaded: Promise<void> = Promise.resolve();

  constructor(readonly file: TokenFile, private readonly secrets: SecretStore | null) {}

  /** Moves every token in the old file into the Keychain, deleting the file once it is empty, and
   *  notes which of `hostIds` already have one there. */
  load(hostIds: string[]): Promise<void> {
    const secrets = this.secrets;
    if (!secrets) return this.loaded;
    this.loaded = (async () => {
      for (const [hostId, token] of Object.entries(this.file.all())) {
        await secrets.set(hostTokenService(hostId), token);
        this.known.add(hostId);
        this.file.delete(hostId);
      }
      for (const hostId of hostIds) if (await secrets.has(hostTokenService(hostId))) this.known.add(hostId);
    })();
    return this.loaded;
  }

  has(hostId: string): boolean {
    if (this.known.has(hostId)) return true;
    try { return this.file.get(hostId) !== null; } catch { return false; }
  }

  /** The Keychain first, then the old file, which still holds a token whose move failed. */
  async get(hostId: string): Promise<string | null> {
    if (!this.secrets) return this.file.get(hostId);
    await this.loaded.catch(() => {});
    return (await this.secrets.get(hostTokenService(hostId))) ?? this.file.get(hostId);
  }

  async set(hostId: string, token: string): Promise<void> {
    if (!this.secrets) return this.file.set(hostId, token);
    await this.secrets.set(hostTokenService(hostId), token);
    this.known.add(hostId);
  }

  /** Drops the token wherever it is kept, for a computer that is removed. */
  async delete(hostId: string): Promise<void> {
    this.known.delete(hostId);
    if (this.file.get(hostId) !== null) this.file.delete(hostId);
    await this.secrets?.delete(hostTokenService(hostId));
  }
}
