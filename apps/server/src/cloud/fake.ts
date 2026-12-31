import { BLAXEL_AUTO_REGION, BLAXEL_REALM_PREVIEW, DEFAULT_CLOUD_HOST_SPECS, type CloudPreviewInput, type CloudAccount, type CloudEstimate, type CloudHostEndpoint, type CloudHostSpec, type CloudHostState, type CloudPauseKind } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import type { CloudProvider, CreatedHost, FoundHost, ListedPreview, MadeThing } from "./provider";

type FakeMachine = { name: string; spec: CloudHostSpec; state: CloudHostState; endpoint: CloudHostEndpoint };

/** What can go wrong at a fake provider, for a test or a live check: a create that makes the machine
 *  and then throws, a change it refuses, a delete that fails or never answers, previews it cannot list,
 *  and a preview it refuses with the words given. */
export type FakeTrouble = { createThrows?: boolean; update?: "fails"; destroy?: "fails" | "hangs"; previewsUnreadable?: boolean; previewRefused?: string };

/**
 * A provider that makes nothing and bills nothing: machines are entries in a map. It takes the id of
 * the provider it stands in for and behaves the way that one does — a `blaxel` fake is on standby by
 * itself and is reached by a preview URL; a `gcp` or `aws` one stops and starts and is reached over
 * the tailnet. `calls` is every request it was asked, in order, for a test to read back.
 */
export class FakeCloudProvider implements CloudProvider {
  readonly pauseKind: CloudPauseKind;
  readonly machines = new Map<string, FakeMachine>();
  readonly calls: string[] = [];
  /** Changed by a test to make the provider fail, or recover, between calls. */
  trouble: FakeTrouble;
  private next = 1;

  constructor(
    readonly id: string,
    private opts: { signedIn?: boolean; rates?: { runningPerHour: number; diskPerGbMonth: number }; trouble?: FakeTrouble } = {},
  ) {
    this.pauseKind = id === "blaxel" ? "standby" : "stop";
    this.trouble = opts.trouble ?? {};
    if (id === "blaxel") {
      this.listPreviews = async (ref) => {
        this.calls.push(`previews ${ref}`);
        if (this.trouble.previewsUnreadable) throw new CtlError("CLOUD_PROVIDER_FAILED", "Blaxel refused GET previews: 503");
        return this.previewsOf(ref).map((p) => ({ ...p, headerNames: [...p.headerNames] }));
      };
      this.addPreview = async (ref, name, p) => {
        this.calls.push(`preview+ ${ref} ${name} ${p.port}${p.public ? " public" : ""}`);
        if (this.trouble.previewRefused) throw new CtlError("CLOUD_PROVIDER_FAILED", this.trouble.previewRefused);
        const prefix = p.prefixUrl ? `${p.prefixUrl}-fake` : `${ref}-${p.port}`;
        this.previewsOf(ref).push({
          name, port: p.port, url: p.customDomain ? `https://${p.customDomain}` : `https://${prefix}.preview.fake.invalid`, public: p.public,
          expires: p.expires ?? null, ttl: p.ttl ?? null, headerNames: [...Object.keys(p.requestHeaders ?? {}), ...Object.keys(p.responseHeaders ?? {})],
        });
      };
      this.removePreview = async (ref, name) => {
        this.calls.push(`preview- ${ref} ${name}`);
        this.previews.set(ref, this.previewsOf(ref).filter((p) => p.name !== name));
      };
    }
  }

  async connect(): Promise<CloudAccount> {
    this.calls.push("connect");
    if (this.opts.signedIn === false) throw new CtlError("CLOUD_SIGNED_OUT", `not signed in to ${this.id}`);
    return { provider: this.id, label: `fake-${this.id}`, regions: ["fake-region-1"] };
  }

  async create(name: string, spec: CloudHostSpec): Promise<CreatedHost> {
    this.calls.push(`create ${name}`);
    const ref = `${this.id}-${this.next++}`;
    const endpoint: CloudHostEndpoint = this.pauseKind === "standby"
      ? { kind: "preview", url: `https://${ref}.preview.fake.invalid` }
      : { kind: "tailnet", hostname: `${name}.fake.ts.net`, port: 443 };
    this.machines.set(ref, { name, spec, state: "running", endpoint });
    if (this.trouble.createThrows) throw new CtlError("CLOUD_CREATE_FAILED", `${this.id} timed out making ${name}`);
    // Blaxel's automatic region answers as the region it picked.
    const placed = this.id === "blaxel" && spec.region === BLAXEL_AUTO_REGION ? { region: "us-was-1" } : {};
    return { providerRef: ref, endpoint: this.pauseKind === "standby" ? endpoint : null, ...placed };
  }

  /** A machine Realm made and then lost track of: on the account with its label, and in no row. */
  leave(name: string, spec: CloudHostSpec): string {
    const ref = `${this.id}-${this.next++}`;
    this.machines.set(ref, { name, spec, state: "running", endpoint: { kind: "tailnet", hostname: `${name}.fake.ts.net`, port: 443 } });
    return ref;
  }

  async findByName(name: string): Promise<FoundHost | null> {
    this.calls.push(`find ${name}`);
    const found = [...this.machines].find(([, m]) => m.name === name);
    if (!found) return null;
    const [ref, m] = found;
    return { providerRef: ref, state: m.state, endpoint: this.pauseKind === "standby" ? m.endpoint : null };
  }

  async listMade(): Promise<MadeThing[]> {
    this.calls.push("list made");
    return [...this.machines].map(([ref, m]) => {
      const price = this.estimate(m.spec);
      return { kind: "machine", name: m.name, ref, of: null, perHour: price.runningPerHour, perMonth: price.pausedPerMonth, consoleUrl: this.consoleUrl(ref) };
    });
  }

  consoleUrl(ref: string): string {
    return `https://console.fake.invalid/${this.id}/${ref}`;
  }

  async update(ref: string, spec: CloudHostSpec): Promise<void> {
    this.calls.push(`update ${ref}`);
    if (this.trouble.update === "fails") throw new CtlError("CLOUD_PROVIDER_FAILED", `${this.id} refused the change to ${ref}`);
    this.machine(ref).spec = spec;
  }

  /** A blaxel fake's previews, by sandbox: Realm's own made with it, and any a test or live check adds. */
  readonly previews = new Map<string, ListedPreview[]>();
  listPreviews?: (ref: string) => Promise<ListedPreview[]>;
  addPreview?: (ref: string, name: string, preview: CloudPreviewInput) => Promise<void>;
  removePreview?: (ref: string, name: string) => Promise<void>;

  private previewsOf(ref: string): ListedPreview[] {
    this.machine(ref);
    if (!this.previews.has(ref)) {
      this.previews.set(ref, [{ name: BLAXEL_REALM_PREVIEW, port: 8787, url: `https://${ref}.preview.fake.invalid`, public: false, expires: null, ttl: null, headerNames: [] }]);
    }
    return this.previews.get(ref)!;
  }

  async growDisk(ref: string, spec: CloudHostSpec): Promise<void> {
    this.calls.push(`grow ${ref} ${spec.diskGb}`);
    const m = this.machine(ref);
    m.spec = { ...m.spec, diskGb: spec.diskGb };
  }

  async start(ref: string): Promise<void> {
    this.calls.push(`start ${ref}`);
    if (this.pauseKind === "stop") this.machine(ref).state = "running";
  }

  async pause(ref: string): Promise<void> {
    this.calls.push(`pause ${ref}`);
    if (this.pauseKind === "stop") this.machine(ref).state = "paused";
  }

  async destroy(ref: string): Promise<void> {
    this.calls.push(`destroy ${ref}`);
    if (this.trouble.destroy === "hangs") return new Promise(() => {});
    if (this.trouble.destroy === "fails") throw new CtlError("CLOUD_DESTROY_FAILED", `${this.id} did not finish deleting ${ref}`);
    this.machine(ref);
    this.machines.delete(ref);
  }

  async state(ref: string): Promise<CloudHostState | null> {
    this.calls.push(`state ${ref}`);
    return this.machines.get(ref)?.state ?? null;
  }

  async endpoint(ref: string): Promise<CloudHostEndpoint | null> {
    this.calls.push(`endpoint ${ref}`);
    return this.machines.get(ref)?.endpoint ?? null;
  }

  estimate(spec: CloudHostSpec): CloudEstimate {
    const rates = this.opts.rates ?? { runningPerHour: 0.1, diskPerGbMonth: 0.1 };
    return { runningPerHour: rates.runningPerHour, pausedPerMonth: rates.diskPerGbMonth * spec.diskGb, source: "fake" };
  }

  /** What the provider would do on its own: Blaxel's standby when traffic stops, or a VM's idle stop. */
  idle(ref: string): void {
    this.machine(ref).state = "paused";
  }

  /** A request reached it: a standby sandbox wakes. */
  touch(ref: string): void {
    const m = this.machine(ref);
    if (this.pauseKind === "standby") m.state = "running";
  }

  private machine(ref: string): FakeMachine {
    const m = this.machines.get(ref);
    if (!m) throw new CtlError("CLOUD_HOST_GONE", `${this.id} has no machine ${ref}`);
    return m;
  }
}

/**
 * The providers REALM_FAKE_CLOUD names, honoured only by a server booted as a harness
 * (`REALM_ENABLE_FAKE_AGENT=1`, as every live check that sets it is). An installed `realm serve` has
 * no packaged flag to check, and a stood-in provider says a real machine is already gone, so Remove
 * would forget a machine that keeps billing.
 */
export function fakeCloudProviders(env: NodeJS.ProcessEnv): Set<string> {
  if (env.REALM_ENABLE_FAKE_AGENT !== "1") return new Set();
  return new Set((env.REALM_FAKE_CLOUD ?? "").split(",").map((p) => p.trim()).filter(Boolean));
}

/**
 * A fake for `id` as REALM_FAKE_CLOUD stands it in, with the trouble `spec` names for it: a comma list
 * of `<provider>:<trouble>`, where trouble is `orphan` (a machine Realm made and has no row for),
 * `create-throws` (it makes the machine, then throws), `update-fails` (it refuses every change but a
 * disk's growth) or `remove-fails` (its delete errors).
 */
export function fakeProvider(id: string, spec = ""): FakeCloudProvider {
  const wanted = new Set(spec.split(",").map((t) => t.trim()).filter((t) => t.startsWith(`${id}:`)).map((t) => t.slice(id.length + 1)));
  const fake = new FakeCloudProvider(id, { trouble: {
    createThrows: wanted.has("create-throws"), ...(wanted.has("update-fails") ? { update: "fails" } : {}), ...(wanted.has("remove-fails") ? { destroy: "fails" } : {}),
    ...(wanted.has("previews-unreadable") ? { previewsUnreadable: true } : {}),
  } });
  if (wanted.has("orphan")) fake.leave("realm-left-behind", DEFAULT_CLOUD_HOST_SPECS[id as keyof typeof DEFAULT_CLOUD_HOST_SPECS] ?? DEFAULT_CLOUD_HOST_SPECS.gcp);
  return fake;
}
