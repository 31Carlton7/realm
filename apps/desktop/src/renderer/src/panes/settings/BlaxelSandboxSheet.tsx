import {
  BLAXEL_IDLE_CHOICES, BLAXEL_IMAGES, BLAXEL_LOGGING_VARIABLE, BLAXEL_MAX_AGE_CHOICES, BLAXEL_MEMORY_MB, BLAXEL_REGIONS,
  BlaxelSandboxOptionsSchema, blaxelEstimate, isRealmVariable,
  type BlaxelSandboxOptions, type CloudHost, type CloudHostSpec,
} from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useState } from "react";
import { Sheet } from "../../components/Sheet";

const usd = (n: number) => `$${n.toFixed(2)}`;

/** CPU counts Blaxel's docs give for a memory size (docs.blaxel.ai/Sandboxes/Overview). The other sizes are shown by memory alone. */
const DOCUMENTED_CPUS: Record<number, number> = { 8192: 4, 16384: 6 };

const memoryWord = (mb: number) => {
  const cpus = DOCUMENTED_CPUS[mb];
  return `${mb / 1024} GB${cpus ? `, ${cpus} CPUs` : ""}`;
};

const OTHER_IMAGE = "other";

type Port = { target: string; protocol: BlaxelSandboxOptions["ports"][number]["protocol"] };
type Env = { name: string; value: string; secret: boolean };

/** The sheet's fields as typed, before they are a spec. */
type Draft = {
  region: string; memory: string; volumeGb: string;
  image: string; customImage: string; displayName: string; labels: string;
  ports: Port[]; envs: Env[];
  maxAge: string; idleDelete: string; deleteOn: string; standbyGrace: string;
};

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
    standbyGrace: String(o.standbyGraceSeconds),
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
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const where = { image: "Image", displayName: "Name in Blaxel", ports: "Port", envs: "Variable", standbyGraceSeconds: "Standby grace" }[String(issue.path[0])];
    return { problem: issue.code === "custom" ? `${issue.message}.` : `${where ?? "A field"}: ${issue.message}.` };
  }
  return { spec: { ...base, region: d.region, size: d.memory, diskGb: volumeGb, blaxel: parsed.data } };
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
        {!(BLAXEL_MEMORY_MB as readonly number[]).includes(Number(d.memory)) && <option value={d.memory}>{memoryWord(Number(d.memory))}</option>}
        {BLAXEL_MEMORY_MB.map((mb) => <option key={mb} value={String(mb)}>{memoryWord(mb)}</option>)}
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
                {expiry}
                <label className="field"><span>Standby grace, seconds</span>
                  <input type="number" aria-label="Standby grace, seconds" min={0} step={1} value={d.standbyGrace}
                    title="How long the sandbox keeps running after Blaxel signals standby, before it is frozen."
                    onChange={(e) => set({ standbyGrace: e.target.value })} /></label>
              </div>
            </details>
          </>
        )}
        {"problem" in result
          ? <p className="blaxel-note" role="alert" data-tone="danger">{result.problem}</p>
          : estimate && <p className="confirm-body">About {usd(estimate.runningPerHour)} an hour while busy. Paused, about {usd(estimate.pausedPerMonth)} a month until you remove it. Realm can't run sessions on it yet.</p>}
      </div>
    </Sheet>
  );
}
