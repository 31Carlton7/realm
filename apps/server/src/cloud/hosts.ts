import { DEFAULT_CLOUD_HOST_SPECS, newId, type CloudHost } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { NotFoundError } from "../store/rows";
import type { CloudHostsStore } from "../store/cloud-hosts";
import type { CloudProviders } from "./provider";

/**
 * Adding and removing cloud machines, each only because the user asked. Nothing in Realm calls
 * `remove` on its own — not a deleted space, not an idle host, not a failed create — because a
 * machine Realm deletes unasked may be holding work nobody brought back.
 */
export class CloudHostService {
  constructor(private store: CloudHostsStore, private providers: CloudProviders, private clock: () => number = Date.now) {}

  list(): CloudHost[] { return this.store.list(); }

  get(id: string): CloudHost | null { return this.store.get(id); }

  account(id: string): string | null { return this.store.account(id); }

  claimUnowned(provider: string, account: string): void { this.store.claimUnowned(provider, account); }

  /** Makes a machine of the default shape on `account`, the CLI account signed in. The row is written
   *  first, so a create that fails or never returns still leaves a record of what may be billing. */
  async add(provider: keyof typeof DEFAULT_CLOUD_HOST_SPECS, spaceId: string | null, account: string | null = null): Promise<CloudHost> {
    const p = this.providers.get(provider);
    await p.connect();
    const id = newId();
    // Compute Engine and Blaxel names are lowercase letters, digits and hyphens, starting with a letter.
    const name = `realm-${id.slice(-10).toLowerCase()}`;
    this.store.insert({ id, spaceId, name, spec: DEFAULT_CLOUD_HOST_SPECS[provider], account });
    this.store.setState(id, "creating", this.clock());
    try {
      const made = await p.create(name, DEFAULT_CLOUD_HOST_SPECS[provider]);
      this.store.setCreated(id, made.providerRef, made.endpoint, null);
      this.store.setState(id, "running", this.clock());
    } catch (e) {
      this.store.setState(id, "failed", this.clock());
      throw e;
    }
    return this.store.get(id)!;
  }

  /** Deletes the machine and its disk. The row goes only once the provider says the machine is gone. */
  async remove(id: string): Promise<void> {
    const host = this.store.get(id);
    if (!host) throw new NotFoundError("cloud host", id);
    if (host.providerRef === null) {
      this.store.delete(id);
      return;
    }
    const p = this.providers.get(host.provider);
    this.store.setState(id, "destroying", this.clock());
    try {
      await p.destroy(host.providerRef);
    } catch (e) {
      this.store.setState(id, "unknown", this.clock());
      throw e;
    }
    if (await p.state(host.providerRef) !== null) {
      this.store.setState(id, "unknown", this.clock());
      throw new CtlError("CLOUD_HOST_STILL_THERE", `${host.name} is still on ${host.provider} after the delete`);
    }
    this.store.delete(id);
  }
}
