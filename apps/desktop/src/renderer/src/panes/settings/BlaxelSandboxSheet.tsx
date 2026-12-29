import {
  BLAXEL_AUTO_REGION, BLAXEL_IDLE_CHOICES, BLAXEL_IMAGES, BLAXEL_KERNEL_GENERATION, BLAXEL_KERNEL_OPTIONS, BLAXEL_KERNEL_WORDS,
  BLAXEL_LOGGING_VARIABLE, BLAXEL_MAX_AGE_CHOICES, BLAXEL_MEMORY_MB, BLAXEL_REGIONS, BLAXEL_RETENTION_CHOICES,
  BLAXEL_FIREWALL_RULESETS, BLAXEL_FIREWALL_WORDS, BlaxelNetworkSchema, BlaxelSandboxOptionsSchema, blaxelEstimate, blaxelHostsLeftOut,
  blaxelKernelProblem, blaxelMemoryWord, blaxelNetworkProblem, isRealmVariable,
  type BlaxelFirewallRuleset, type BlaxelKernelOption, type BlaxelNetwork, type BlaxelSandboxOptions, type CloudHost, type CloudHostSpec,
} from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useState } from "react";
import { Sheet } from "../../components/Sheet";

const usd = (n: number) => `$${n.toFixed(2)}`;

const OTHER_IMAGE = "other";
/** What Blaxel gives a sandbox's files when it is not told: 80% of its memory. */
const DISK_PERCENT_DEFAULT = "80";
const SCRATCH_PATH = "/scratch";

type Port = { target: string; protocol: BlaxelSandboxOptions["ports"][number]["protocol"] };
type Env = { name: string; value: string; secret: boolean };

/** The sheet's fields as typed, before they are a spec. */
type Draft = {
  region: string; memory: string; volumeGb: string;
  image: string; customImage: string; displayName: string; labels: string;
  ports: Port[]; envs: Env[];
  maxAge: string; idleDelete: string; deleteOn: string; standbyGrace: string; terminationGrace: string;
  externalId: string; retention: string; diskPercent: string; kernel: BlaxelKernelOption[];
  template: string; scratchGb: string; scratchPath: string;
  vpc: string; subnet: string; egressGateway: string; egressMode: string;
  allowed: string; forbidden: string; bypass: string; rules: Rule[]; firewall: BlaxelFirewallRuleset[];
};

/** A proxy routing rule as typed: where it applies, one header to add (`Name: value`), and one secret
 *  the header can name as {{SECRET:name}}. */
type Rule = { destinations: string; header: string; secretName: string; secretValue: string };

const words = (list: readonly string[]) => list.join(", ");
const listOf = (text: string) => text.split(",").map((p) => p.trim()).filter(Boolean);

/** A typed rule as Blaxel takes it, or null when every field is empty. A value with no name keeps its
 *  empty name, for the schema to refuse. */
function ruleOf(r: Rule): BlaxelNetwork["routing"][number] | null {
  if (!r.destinations.trim() && !r.header.trim() && !r.secretName.trim() && !r.secretValue) return null;
  const colon = r.header.indexOf(":");
  const headers = r.header.trim() === "" ? {} : colon < 0 ? { [r.header.trim()]: "" } : { [r.header.slice(0, colon).trim()]: r.header.slice(colon + 1).trim() };
  return { destinations: listOf(r.destinations), headers, body: {}, secrets: r.secretName.trim() || r.secretValue ? [{ name: r.secretName.trim(), value: r.secretValue }] : [] };
}

function draftOf(spec: CloudHostSpec): Draft {
  const o = BlaxelSandboxOptionsSchema.parse(spec.blaxel ?? {});
  const listed = (BLAXEL_IMAGES as readonly string[]).includes(o.image);
  return {
    region: spec.region, memory: spec.size, volumeGb: String(spec.diskGb),
    image: listed ? o.image : OTHER_IMAGE, customImage: listed ? "" : o.image,
    displayName: o.displayName ?? "",
    labels: Object.entries(o.labels).map(([k, v]) => `${k}=${v}`).join(", "),
    ports: o.ports.map((p) => ({ target: String(p.target), protocol: p.protocol })),
    envs: o.envs.map((e) => ({ name: e.name, value: e.value ?? "", secret: e.secret })),
    maxAge: o.maxAge ?? "", idleDelete: o.idleDelete ?? "",
    deleteOn: o.deleteAt === null ? "" : localDate(new Date(o.deleteAt)),
    standbyGrace: String(o.standbyGraceSeconds), terminationGrace: String(o.terminationGraceSeconds),
    externalId: o.externalId ?? "", retention: o.terminatedRetention ?? "",
    diskPercent: o.diskPercent === null ? DISK_PERCENT_DEFAULT : String(o.diskPercent), kernel: o.kernel,
    template: o.volumeTemplate ?? "", scratchGb: o.scratchGb === null ? "" : String(o.scratchGb), scratchPath: o.scratchPath ?? SCRATCH_PATH,
    vpc: o.network.vpc ?? "", subnet: o.network.subnet ?? "", egressGateway: o.network.egressGateway ?? "", egressMode: o.network.egressMode ?? "",
    allowed: words(o.network.allowedDomains), forbidden: words(o.network.forbiddenDomains), bypass: words(o.network.bypass),
    rules: o.network.routing.map((r) => {
      const [name, value] = Object.entries(r.headers)[0] ?? [];
      return { destinations: words(r.destinations), header: name === undefined ? "" : `${name}: ${value}`, secretName: r.secrets[0]?.name ?? "", secretValue: r.secrets[0]?.value ?? "" };
    }),
    firewall: o.network.firewall,
  };
}

/** The spec the draft describes, or the first thing wrong with it in words. */
export function specOf(base: CloudHostSpec, d: Draft): { spec: CloudHostSpec } | { problem: string } {
  const labels: Record<string, string> = {};
  for (const pair of d.labels.split(",").map((p) => p.trim()).filter(Boolean)) {
    const [key, value, extra] = pair.split("=").map((p) => p.trim());
    if (!key || value === undefined || extra !== undefined) return { problem: "Write labels as name=value, separated by commas." };
    labels[key] = value;
  }
  if (d.envs.some((e) => isRealmVariable(e.name))) return { problem: `Realm sets ${BLAXEL_LOGGING_VARIABLE} itself, so Blaxel keeps no log of what runs there.` };
  const volumeGb = Number(d.volumeGb);
  if (!Number.isInteger(volumeGb) || volumeGb < 1) return { problem: "The volume is a whole number of GB." };
  const parsed = BlaxelSandboxOptionsSchema.safeParse({
    image: d.image === OTHER_IMAGE ? d.customImage : d.image,
    displayName: d.displayName.trim() || null,
    labels,
    ports: d.ports.map((p) => ({ target: Number(p.target), protocol: p.protocol })),
    envs: d.envs.map((e) => ({ name: e.name.trim(), value: e.value, secret: e.secret })),
    maxAge: d.maxAge || null,
    idleDelete: d.idleDelete || null,
    deleteAt: d.deleteOn === "" ? null : new Date(`${d.deleteOn}T00:00`).toISOString(),
    standbyGraceSeconds: Number(d.standbyGrace),
    terminationGraceSeconds: Number(d.terminationGrace),
    externalId: d.externalId.trim() || null,
    terminatedRetention: d.retention || null,
    diskPercent: d.diskPercent.trim() === DISK_PERCENT_DEFAULT ? null : Number(d.diskPercent),
    kernel: d.kernel,
    volumeTemplate: d.template.trim() || null,
    scratchGb: d.scratchGb.trim() === "" ? null : Number(d.scratchGb),
    scratchPath: d.scratchGb.trim() === "" ? null : d.scratchPath.trim(),
    network: networkOf(d),
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const where = {
      image: "Image", displayName: "Name in Blaxel", ports: "Port", envs: "Variable", standbyGraceSeconds: "Standby grace",
      terminationGraceSeconds: "Termination grace", externalId: "External id", diskPercent: "Memory for files",
      volumeTemplate: "Volume template", scratchGb: "Scratch disk", scratchPath: "Scratch disk path", network: "Network",
    }[String(issue.path[0])];
    return { problem: issue.code === "custom" ? `${issue.message}.` : `${where ?? "A field"}: ${issue.message}.` };
  }
  return { spec: { ...base, region: d.region, size: d.memory, diskGb: volumeGb, blaxel: parsed.data } };
}

/** The draft's network as the schema takes it, every empty field at its default. */
function networkOf(d: Draft) {
  return {
    vpc: d.vpc.trim() || null, subnet: d.subnet.trim() || null, egressGateway: d.egressGateway.trim() || null, egressMode: d.egressMode || null,
    allowedDomains: listOf(d.allowed), forbiddenDomains: listOf(d.forbidden), bypass: listOf(d.bypass),
    routing: d.rules.map(ruleOf).filter((r) => r !== null), firewall: d.firewall,
  };
}

function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A select of preset durations, plus the stored one when it is not a preset. */
function DurationSelect({ label, value, presets, onChange }: {
  label: string; value: string; presets: readonly (readonly [string, string])[]; onChange: (v: string) => void;
}) {
  const options = presets.some(([v]) => v === value) || value === "" ? presets : [...presets, [value, value] as const];
  return (
    <label className="field"><span>{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Never</option>
        {options.map(([v, word]) => <option key={v} value={v}>{word}</option>)}
      </select>
    </label>
  );
}

/**
 * A Blaxel sandbox's options: making one (`host` absent) or changing one already made. Region, memory
 * and volume are in view; the rest of what Blaxel takes is under More options. A made sandbox offers
 * only what Blaxel lets change after create, and says what it was made with.
 */
export function BlaxelSandboxSheet({ base, workspace, host, onClose, onConfirm, cancelLabel = "Cancel" }: {
  /** The spec the fields start from: the default shape, or the made sandbox's own. */
  base: CloudHostSpec;
  workspace: string;
  host?: CloudHost;
  onClose: () => void;
  onConfirm: (spec: CloudHostSpec) => void;
  cancelLabel?: string;
}) {
  const [d, setD] = useState(() => draftOf(base));
  const set = (patch: Partial<Draft>) => setD((was) => ({ ...was, ...patch }));
  const result = specOf(base, d);
  const estimate = blaxelEstimate({ size: d.memory, diskGb: Number(d.volumeGb) || base.diskGb });
  const made = host !== undefined;
  const expiring = d.maxAge !== "" || d.idleDelete !== "" || d.deleteOn !== "";
  const kernelProblem = blaxelKernelProblem(d.kernel);
  const network = BlaxelNetworkSchema.safeParse(networkOf(d));
  const networkProblem = network.success ? blaxelNetworkProblem(network.data, d.kernel, d.diskPercent.trim() === DISK_PERCENT_DEFAULT ? null : Number(d.diskPercent)) : null;
  const leftOut = blaxelHostsLeftOut(listOf(d.allowed));
  const setRule = (i: number, patch: Partial<Rule>) => set({ rules: d.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const text = (label: string, value: string, placeholder: string, title: string, onChange: (v: string) => void) => (
    <label className="field"><span>{label}</span>
      <input aria-label={label} value={value} placeholder={placeholder} title={title} spellCheck={false} onChange={(e) => onChange(e.target.value)} /></label>
  );
  const grace = (label: string, value: string, title: string, onChange: (v: string) => void) => (
    <label className="field"><span>{label}</span>
      <input type="number" aria-label={label} min={0} step={1} value={value} title={title} onChange={(e) => onChange(e.target.value)} /></label>
  );

  const expiry = (
    <>
      <DurationSelect label="Delete after" value={d.maxAge} presets={BLAXEL_MAX_AGE_CHOICES} onChange={(maxAge) => set({ maxAge })} />
      <DurationSelect label="Delete when idle for" value={d.idleDelete} presets={BLAXEL_IDLE_CHOICES} onChange={(idleDelete) => set({ idleDelete })} />
      <label className="field"><span>Delete on</span>
        <input type="date" aria-label="Delete on" value={d.deleteOn} onChange={(e) => set({ deleteOn: e.target.value })} /></label>
      {expiring && <p className="blaxel-note">Blaxel deletes the sandbox when the first of these comes due. Its volume stays until you remove the machine here.</p>}
    </>
  );
  const naming = (
    <>
      <label className="field"><span>Name in Blaxel</span>
        <input aria-label="Name in Blaxel" value={d.displayName} placeholder={host?.name ?? "Its Realm name"} maxLength={63}
          onChange={(e) => set({ displayName: e.target.value })} /></label>
      <label className="field"><span>Labels</span>
        <input aria-label="Labels" value={d.labels} placeholder="team=web, stage=dev" spellCheck={false}
          onChange={(e) => set({ labels: e.target.value })} /></label>
    </>
  );
  const memory = (
    <label className="field"><span>{made ? "Memory · Restarts the sandbox" : "Memory"}</span>
      <select aria-label="Memory" value={d.memory} onChange={(e) => set({ memory: e.target.value })}>
        {!(BLAXEL_MEMORY_MB as readonly number[]).includes(Number(d.memory)) && <option value={d.memory}>{blaxelMemoryWord(Number(d.memory))}</option>}
        {BLAXEL_MEMORY_MB.map((mb) => <option key={mb} value={String(mb)}>{blaxelMemoryWord(mb)}</option>)}
      </select>
    </label>
  );

  return (
    <Sheet title={made ? `${host.name} settings` : "Add a Blaxel sandbox"} onClose={onClose} width={480}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>{cancelLabel}</button>
        <button type="button" className="btn primary" disabled={"problem" in result}
          onClick={() => { if ("spec" in result) onConfirm(result.spec); }}>{made ? "Save" : "Add sandbox"}</button>
      </>}>
      <div className="form blaxel-sheet">
        {made ? (
          <>
            <p className="sheet-lede">Made with {d.image === OTHER_IMAGE ? d.customImage : d.image} in {base.region}, with a {base.diskGb} GB volume. Those, its ports and its variables are chosen only when a sandbox is made.</p>
            {memory}
            {d.memory !== base.size && <p className="blaxel-note">Running processes stop, a turn included. Files on its volume stay.</p>}
            {naming}
            {expiry}
          </>
        ) : (
          <>
            <p className="sheet-lede">In {workspace}. It stays until you remove it in Settings ▸ Devices.</p>
            <label className="field"><span>Region</span>
              <select aria-label="Region" value={d.region} onChange={(e) => set({ region: e.target.value })}>
                {BLAXEL_REGIONS.map((r) => <option key={r} value={r}>{r}</option>)}
                <option value={BLAXEL_AUTO_REGION}>Closest to you</option>
              </select>
            </label>
            {memory}
            <label className="field"><span>Volume size, GB</span>
              <input type="number" aria-label="Volume size, GB" min={1} step={1} value={d.volumeGb} onChange={(e) => set({ volumeGb: e.target.value })} /></label>
            <details className="blaxel-more">
              <summary><Icon name="chevronRight" size={12} className="disclosure-mark" />More options</summary>
              <div className="form">
                <label className="field"><span>Image</span>
                  <select aria-label="Image" value={d.image} onChange={(e) => set({ image: e.target.value })}>
                    {BLAXEL_IMAGES.map((i) => <option key={i} value={i}>{i}</option>)}
                    <option value={OTHER_IMAGE}>Another image…</option>
                  </select>
                </label>
                {d.image === OTHER_IMAGE && (
                  <label className="field"><span>Image name</span>
                    <input aria-label="Image name" value={d.customImage} placeholder="my-workspace/my-image:latest" spellCheck={false}
                      onChange={(e) => set({ customImage: e.target.value })} /></label>
                )}
                {naming}
                <label className="field"><span>External id</span>
                  <input aria-label="External id" value={d.externalId} placeholder="session-123" maxLength={64} spellCheck={false}
                    title="Your own id for it, to find it by in Blaxel. Letters, digits and dashes."
                    onChange={(e) => set({ externalId: e.target.value })} /></label>
                <div className="field" role="group" aria-label="Ports"><span>Ports</span>
                  {d.ports.map((p, i) => (
                    <div key={i} className="blaxel-pair">
                      <input type="number" aria-label={`Port ${i + 1}`} min={1} max={65535} value={p.target} placeholder="3000"
                        onChange={(e) => set({ ports: d.ports.map((q, j) => (j === i ? { ...q, target: e.target.value } : q)) })} />
                      <select aria-label={`Port ${i + 1} protocol`} value={p.protocol}
                        onChange={(e) => set({ ports: d.ports.map((q, j) => (j === i ? { ...q, protocol: e.target.value as Port["protocol"] } : q)) })}>
                        {(["HTTP", "TCP", "UDP", "TLS"] as const).map((v) => <option key={v} value={v}>{v}</option>)}
                      </select>
                      <button type="button" className="icon-btn" aria-label={`Remove port ${i + 1}`} title="Remove"
                        onClick={() => set({ ports: d.ports.filter((_, j) => j !== i) })}><Icon name="close" size={12} /></button>
                    </div>
                  ))}
                  <button type="button" className="profile-add-link" onClick={() => set({ ports: [...d.ports, { target: "", protocol: "HTTP" }] })}>Add a port</button>
                </div>
                <div className="field" role="group" aria-label="Environment variables"><span>Environment variables</span>
                  {d.envs.map((v, i) => (
                    <div key={i} className="blaxel-pair">
                      <input aria-label={`Variable ${i + 1} name`} value={v.name} placeholder="NAME" spellCheck={false}
                        onChange={(e) => set({ envs: d.envs.map((w, j) => (j === i ? { ...w, name: e.target.value } : w)) })} />
                      <input aria-label={`Variable ${i + 1} value`} type={v.secret ? "password" : "text"} value={v.value} placeholder="value" spellCheck={false}
                        onChange={(e) => set({ envs: d.envs.map((w, j) => (j === i ? { ...w, value: e.target.value } : w)) })} />
                      <label className="blaxel-secret" title="Blaxel keeps the value as a secret">
                        <input type="checkbox" className="checkbox" checked={v.secret}
                          onChange={(e) => set({ envs: d.envs.map((w, j) => (j === i ? { ...w, secret: e.target.checked } : w)) })} />Secret
                      </label>
                      <button type="button" className="icon-btn" aria-label={`Remove variable ${i + 1}`} title="Remove"
                        onClick={() => set({ envs: d.envs.filter((_, j) => j !== i) })}><Icon name="close" size={12} /></button>
                    </div>
                  ))}
                  <button type="button" className="profile-add-link" onClick={() => set({ envs: [...d.envs, { name: "", value: "", secret: false }] })}>Add a variable</button>
                  {d.envs.length > 0 && <p className="blaxel-note">Values go to Blaxel when the sandbox is made. Realm keeps only the names.</p>}
                </div>
                <div className="field" role="group" aria-label="Lifecycle"><span>Lifecycle</span>
                  <div className="form">
                    {expiry}
                    {grace("Standby grace, seconds", d.standbyGrace, "How long the sandbox keeps running after Blaxel signals standby, before it is frozen.",
                      (standbyGrace) => set({ standbyGrace }))}
                    {grace("Termination grace, seconds", d.terminationGrace, "How long the sandbox keeps running after Blaxel signals it is deleted.",
                      (terminationGrace) => set({ terminationGrace }))}
                    <label className="field"><span>Keep its record after deletion</span>
                      <select aria-label="Keep its record after deletion" value={d.retention} onChange={(e) => set({ retention: e.target.value })}
                        title="How long Blaxel keeps its record and logs once it is deleted.">
                        <option value="">5 minutes</option>
                        {BLAXEL_RETENTION_CHOICES.map(([v, word]) => <option key={v} value={v}>{word}</option>)}
                      </select>
                    </label>
                  </div>
                </div>
                <div className="field" role="group" aria-label="Kernel"><span>Kernel</span>
                  {BLAXEL_KERNEL_OPTIONS.map((k) => (
                    <label key={k} className="blaxel-secret">
                      <input type="checkbox" className="checkbox" checked={d.kernel.includes(k)} aria-invalid={kernelProblem !== null && d.kernel.includes(k) || undefined}
                        onChange={(e) => set({ kernel: e.target.checked ? [...d.kernel, k] : d.kernel.filter((x) => x !== k) })} />
                      {BLAXEL_KERNEL_WORDS[k]}{BLAXEL_KERNEL_GENERATION[k] && ` · ${BLAXEL_KERNEL_GENERATION[k]}`}
                    </label>
                  ))}
                  {kernelProblem && <p className="blaxel-note" role="alert" data-tone="danger">{kernelProblem}</p>}
                </div>
                <div className="field" role="group" aria-label="Disk"><span>Disk</span>
                  <div className="form">
                    <label className="field"><span>Memory for files, % · Carbon only</span>
                      <input type="number" aria-label="Memory for files, %" min={10} max={95} step={1} value={d.diskPercent}
                        title="The share of its memory its files can use. Its files are held in memory."
                        onChange={(e) => set({ diskPercent: e.target.value })} /></label>
                    <label className="field"><span>Volume template</span>
                      <input aria-label="Volume template" value={d.template} placeholder="my-template:latest" spellCheck={false}
                        title="A volume template from your workspace the volume starts with. The volume must be larger than it."
                        onChange={(e) => set({ template: e.target.value })} /></label>
                    <label className="field"><span>Scratch disk, GB</span>
                      <input type="number" aria-label="Scratch disk, GB" min={1} step={1} value={d.scratchGb} placeholder="None"
                        title="A disk made with the sandbox and gone when it stops."
                        onChange={(e) => set({ scratchGb: e.target.value })} /></label>
                    {d.scratchGb.trim() !== "" && (
                      <label className="field"><span>Scratch disk path</span>
                        <input aria-label="Scratch disk path" value={d.scratchPath} spellCheck={false} onChange={(e) => set({ scratchPath: e.target.value })} /></label>
                    )}
                  </div>
                </div>
                <div className="field" role="group" aria-label="Network"><span>Network</span>
                  <div className="form">
                    {text("VPC", d.vpc, "default", "A VPC in your workspace. Blaxel uses its default VPC when this is empty.", (vpc) => set({ vpc }))}
                    {text("Subnet", d.subnet, "default", "A subnet of that VPC. Blaxel uses the default subnet when this is empty.", (subnet) => set({ subnet }))}
                    {text("Egress gateway", d.egressGateway, "None", "A gateway in your workspace's default VPC, for a dedicated outbound IP. Blaxel offers these in private preview.",
                      (egressGateway) => set({ egressGateway }))}
                    <label className="field"><span>Egress mode</span>
                      <select aria-label="Egress mode" value={d.egressMode} onChange={(e) => set({ egressMode: e.target.value })}>
                        <option value="">Shared</option>
                        <option value="dedicated">Dedicated</option>
                      </select>
                    </label>
                    {text("Allowed domains", d.allowed, "Every domain", "Only these domains can be reached, through Blaxel's proxy. Separate them with commas; *.example.com covers its subdomains.",
                      (allowed) => set({ allowed }))}
                    {text("Forbidden domains", d.forbidden, "None", "These domains cannot be reached. Separate them with commas.", (forbidden) => set({ forbidden }))}
                    {text("Skip the proxy for", d.bypass, "None", "Domains reached directly, not through the proxy. Separate them with commas.", (bypass) => set({ bypass }))}
                  </div>
                  {leftOut.length > 0 && (
                    <p className="blaxel-note" role="status">
                      The allowed domains leave out {words(leftOut)}, which Realm and its agents use. Without them setup is slower, and agents may not work.
                    </p>
                  )}
                  {d.rules.map((r, i) => (
                    <div key={i} className="form" role="group" aria-label={`Proxy rule ${i + 1}`}>
                      <div className="blaxel-pair">
                        <input aria-label={`Proxy rule ${i + 1} domains`} value={r.destinations} placeholder="api.example.com" spellCheck={false}
                          onChange={(e) => setRule(i, { destinations: e.target.value })} />
                        <input aria-label={`Proxy rule ${i + 1} header`} value={r.header} placeholder="Authorization: Bearer {{SECRET:key}}" spellCheck={false}
                          onChange={(e) => setRule(i, { header: e.target.value })} />
                      </div>
                      <div className="blaxel-pair">
                        <input aria-label={`Proxy rule ${i + 1} secret name`} value={r.secretName} placeholder="Secret name" spellCheck={false}
                          onChange={(e) => setRule(i, { secretName: e.target.value })} />
                        <input aria-label={`Proxy rule ${i + 1} secret value`} type="password" value={r.secretValue} placeholder="Secret value" spellCheck={false}
                          onChange={(e) => setRule(i, { secretValue: e.target.value })} />
                        <button type="button" className="icon-btn" aria-label={`Remove proxy rule ${i + 1}`} title="Remove"
                          onClick={() => set({ rules: d.rules.filter((_, j) => j !== i) })}><Icon name="close" size={12} /></button>
                      </div>
                    </div>
                  ))}
                  <button type="button" className="profile-add-link"
                    onClick={() => set({ rules: [...d.rules, { destinations: "", header: "", secretName: "", secretValue: "" }] })}>Add a proxy rule</button>
                  {d.rules.length > 0 && (
                    <p className="blaxel-note">{"Realm keeps a rule's domains and header as typed. Put a key in the secret, and name it in the header as {{SECRET:name}}."}</p>
                  )}
                  {d.rules.some((r) => r.secretName.trim() !== "") && (
                    <p className="blaxel-note">Secret values go to Blaxel when the sandbox is made. Realm keeps only the names, so a sandbox with secrets cannot be changed in Edit, only grown.</p>
                  )}
                  {BLAXEL_FIREWALL_RULESETS.map((f) => (
                    <label key={f} className="blaxel-secret">
                      <input type="checkbox" className="checkbox" checked={d.firewall.includes(f)} aria-invalid={networkProblem !== null && d.firewall.includes(f) || undefined}
                        onChange={(e) => set({ firewall: e.target.checked ? [...d.firewall, f] : d.firewall.filter((x) => x !== f) })} />
                      Firewall: {BLAXEL_FIREWALL_WORDS[f].toLowerCase()} · Mark 3.0 only
                    </label>
                  ))}
                  {networkProblem && <p className="blaxel-note" role="alert" data-tone="danger">{networkProblem}</p>}
                </div>
              </div>
            </details>
          </>
        )}
        {"problem" in result
          ? result.problem !== kernelProblem && result.problem !== networkProblem && <p className="blaxel-note" role="alert" data-tone="danger">{result.problem}</p>
          : estimate && <p className="confirm-body">About {usd(estimate.runningPerHour)} an hour while busy. Paused, about {usd(estimate.pausedPerMonth)} a month until you remove it. Realm can't run sessions on it yet.</p>}
      </div>
    </Sheet>
  );
}
