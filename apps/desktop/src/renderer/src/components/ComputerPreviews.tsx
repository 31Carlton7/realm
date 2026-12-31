import { useEffect, useState } from "react";
import { Icon } from "@realm/ui";
import { BLAXEL_RESERVED_PORTS, CloudPreviewPrefixSchema, type CloudPreview, type CloudPreviewInput, type ComputerState } from "@realm/contracts";
import { useApp } from "../state/store";
import { Status } from "./AddComputerSheet";
import { Spinner } from "./Spinner";

type Header = { name: string; value: string };
type Draft = { port: string; public: boolean; prefixUrl: string; customDomain: string; request: Header[]; response: Header[]; expiry: "never" | "ttl" | "date"; ttl: string; date: string };

const EMPTY: Draft = { port: "", public: false, prefixUrl: "", customDomain: "", request: [], response: [], expiry: "never", ttl: "24h", date: "" };

/** What is wrong with a port before it is sent. The server refuses the same ports whatever it is sent. */
export function portProblem(text: string, listed: CloudPreview[], provider: string): string | null {
  const port = Number(text);
  if (text.trim() === "" || !Number.isInteger(port) || port < 1 || port > 65_535) return "A port is a whole number from 1 to 65535.";
  if (port === 8787) return "8787 is realm serve's port. Only Realm's own private preview reaches it.";
  if ((BLAXEL_RESERVED_PORTS as readonly number[]).includes(port)) return `${port} is ${provider}'s own port.`;
  if (listed.some((p) => p.port === port)) return `${port} already has a preview.`;
  return null;
}

/** Whether two headers share a name, which HTTP reads without case. Sent as a map, one would be lost. */
const repeated = (list: Header[]) => new Set(list.map((h) => h.name.trim().toLowerCase())).size < list.length;

const headersOf = (list: Header[]) => (list.length === 0 ? undefined : Object.fromEntries(list.map((h) => [h.name.trim(), h.value])));

function inputOf(d: Draft): CloudPreviewInput {
  return {
    port: Number(d.port), public: d.public,
    ...(d.prefixUrl.trim() !== "" && { prefixUrl: d.prefixUrl.trim() }),
    ...(d.customDomain.trim() !== "" && { customDomain: d.customDomain.trim() }),
    ...(d.request.length > 0 && { requestHeaders: headersOf(d.request) }),
    ...(d.response.length > 0 && { responseHeaders: headersOf(d.response) }),
    ...(d.expiry === "ttl" && { ttl: d.ttl.trim() }),
    ...(d.expiry === "date" && d.date !== "" && { expires: new Date(`${d.date}T23:59:59`).toISOString() }),
  };
}

function ends(p: CloudPreview): string {
  if (p.expires) return `until ${new Date(p.expires).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
  if (p.ttl) return `for ${p.ttl}`;
  return "no expiry";
}

/**
 * A sandbox's previews of its own ports, as its provider lists them now. Each change applies at once,
 * outside Save. Realm's own preview shows as Realm's and has no Remove. The list is read after Edit
 * opens, so a provider that does not answer leaves the rest of Edit working.
 */
export function ComputerPreviews({ computer }: { computer: ComputerState }) {
  const computerPreviews = useApp((s) => s.computerPreviews);
  const addComputerPreview = useApp((s) => s.addComputerPreview);
  const removeComputerPreview = useApp((s) => s.removeComputerPreview);
  const [listed, setListed] = useState<CloudPreview[] | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<CloudPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const read = () => {
    setUnread(null);
    computerPreviews(computer.id).then(setListed, (e: unknown) => setUnread(e instanceof Error ? e.message : String(e)));
  };
  useEffect(read, [computer.id, computerPreviews]);

  const apply = (fn: () => Promise<CloudPreview[]>, done: () => void) => {
    setBusy(true);
    setFailure(null);
    fn().then((next) => { setListed(next); done(); }, (e: unknown) => setFailure(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };

  const head = <span className="cc-lb">Previews</span>;
  if (unread !== null) {
    return <div className="cc-fld" role="group" aria-label="Previews">{head}
      <Status tone="bad" glyph={<Icon name="alert" size={18} />} title="Realm couldn't read this sandbox's previews" line={unread}
        act={<button type="button" className="btn sm" onClick={read}>Try again</button>} />
    </div>;
  }
  if (listed === null) return <div className="cc-fld" role="group" aria-label="Previews">{head}<p className="cc-quiet"><Spinner size={12} /> Asking {computer.driver.name} for its previews…</p></div>;

  if (removing) {
    return <div className="cc-fld" role="group" aria-label="Previews">{head}
      <Status tone="bad" glyph={<Icon name="trash" size={18} />} title={`Remove the preview of port ${removing.port ?? "?"}?`}
        line={`${removing.url ?? removing.name} stops answering. What listens on the port keeps running.`}
        act={<>
          <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { setRemoving(null); setFailure(null); }}>Cancel</button>
          <button type="button" className="btn sm danger" disabled={busy} onClick={() => apply(() => removeComputerPreview(computer.id, removing.name), () => setRemoving(null))}>
            {busy && <Spinner size={12} />}Remove</button>
        </>} />
      {failure !== null && <p className="cc-quiet" data-tone="bad" role="alert">{failure}</p>}
    </div>;
  }

  const own = listed.filter((p) => !p.realm);
  return (
    <div className="cc-fld" role="group" aria-label="Previews">{head}
      <div className="cc-gone">
        {listed.map((p) => (
          <div key={p.name}>
            <Icon name={p.realm ? "lock" : p.public ? "external" : "lock"} size={16} />
            <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
              Port {p.port ?? "?"} · {p.realm ? "Realm's own, private" : p.public ? "public" : "private"}
              {!p.realm && <> · {ends(p)}</>}
              {p.headerNames.length > 0 && <> · headers {p.headerNames.join(", ")}</>}
              {p.url && <><br /><span className="cc-k">{p.url}</span></>}
            </span>
            {p.url && !p.realm && <>
              <button type="button" className="icon-btn" aria-label={`Copy the address of port ${p.port}`} title={copied === p.name ? "Copied" : "Copy"}
                onClick={() => { void navigator.clipboard.writeText(p.url!); setCopied(p.name); }}><Icon name={copied === p.name ? "check" : "copy"} size={14} /></button>
              {p.public && <a className="icon-btn" href={p.url} target="_blank" rel="noreferrer" aria-label={`Open port ${p.port}'s preview`} title="Open"><Icon name="external" size={14} /></a>}
            </>}
            {!p.realm && <button type="button" className="icon-btn" aria-label={`Remove the preview of port ${p.port}`} title="Remove"
              onClick={() => { setFailure(null); setRemoving(p); }}><Icon name="close" size={12} /></button>}
          </div>
        ))}
      </div>
      {own.length === 0 && draft === null && <p className="cc-quiet">No previews of your own ports yet.</p>}
      {draft === null
        ? <p className="cc-linkline"><button type="button" className="cc-link" onClick={() => { setFailure(null); setDraft(EMPTY); }}>Add a preview</button></p>
        : <AddPreview provider={computer.driver.name} draft={draft} setDraft={setDraft} listed={listed} busy={busy} failure={failure}
          onCancel={() => { setDraft(null); setFailure(null); }} onAdd={() => apply(() => addComputerPreview(computer.id, inputOf(draft)), () => setDraft(null))} />}
    </div>
  );
}

function AddPreview({ provider, draft, setDraft, listed, busy, failure, onCancel, onAdd }: {
  provider: string; draft: Draft; setDraft: (d: Draft) => void; listed: CloudPreview[]; busy: boolean; failure: string | null; onCancel: () => void; onAdd: () => void;
}) {
  const problem = draft.port === "" ? null : portProblem(draft.port, listed, provider);
  const headerProblem = [...draft.request, ...draft.response].some((h) => h.name.trim() === "") ? "A header needs a name."
    : draft.request.some((h) => /^x-blaxel-/i.test(h.name.trim())) ? `X-${provider}- request headers are ${provider}'s own.`
    : repeated(draft.request) || repeated(draft.response) ? "Two headers have the same name." : null;
  const prefixProblem = draft.prefixUrl.trim() === "" || CloudPreviewPrefixSchema.safeParse(draft.prefixUrl.trim()).success ? null
    : "A prefix is lowercase letters, digits and dashes, up to 40.";
  const ttlProblem = draft.expiry === "ttl" && !/^[1-9]\d*[smhd]$/.test(draft.ttl.trim()) ? "A duration such as 30m, 24h or 7d." : null;
  const ready = draft.port !== "" && problem === null && headerProblem === null && prefixProblem === null && ttlProblem === null && !(draft.expiry === "date" && draft.date === "");
  const headers = (key: "request" | "response", label: string) => (
    <div className="cc-fld" role="group" aria-label={label}><span className="cc-lb">{label}</span>
      {draft[key].map((h, i) => (
        <div key={i} className="blaxel-pair">
          <input className="cc-inp" aria-label={`${label} ${i + 1} name`} value={h.name} placeholder="Name" spellCheck={false}
            onChange={(e) => setDraft({ ...draft, [key]: draft[key].map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
          <input className="cc-inp" aria-label={`${label} ${i + 1} value`} type="password" value={h.value} placeholder="value" spellCheck={false} autoComplete="off"
            onChange={(e) => setDraft({ ...draft, [key]: draft[key].map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
          <button type="button" className="icon-btn" aria-label={`Remove ${label.toLowerCase()} ${i + 1}`} title="Remove"
            onClick={() => setDraft({ ...draft, [key]: draft[key].filter((_, j) => j !== i) })}><Icon name="close" size={12} /></button>
        </div>
      ))}
      <p className="cc-linkline"><button type="button" className="cc-link" onClick={() => setDraft({ ...draft, [key]: [...draft[key], { name: "", value: "" }] })}>Add a header</button></p>
    </div>
  );
  return (
    <div className="cc-fld" role="group" aria-label="New preview">
      <div className="cc-two">
        <label className="cc-fld"><span className="cc-lb">Port</span>
          <input className="cc-inp" type="number" min={1} max={65_535} value={draft.port} placeholder="3000" aria-invalid={problem !== null || undefined}
            onChange={(e) => setDraft({ ...draft, port: e.target.value })} /></label>
        <label className="cc-fld"><span className="cc-lb">Who can open it</span>
          <span className="cc-selwrap">
            <select className="cc-inp" value={draft.public ? "public" : "private"} onChange={(e) => setDraft({ ...draft, public: e.target.value === "public" })}>
              <option value="private">Private, with a token</option>
              <option value="public">Public</option>
            </select>
            <Icon name="chevronDown" size={16} />
          </span></label>
      </div>
      {problem !== null && <p className="cc-quiet" data-tone="bad" role="alert">{problem}</p>}
      {!draft.public && <p className="cc-quiet">Opening it takes a {provider} preview token, which Realm doesn't make yet.</p>}
      {draft.public && <Status tone="you" glyph={<Icon name="alert" size={18} />} title="Anyone with the address can reach this port."
        line={`${provider} asks for no sign-in or token on a public preview.`} />}
      <div className="cc-two">
        <label className="cc-fld"><span className="cc-lb">Address prefix</span>
          <input className="cc-inp" value={draft.prefixUrl} placeholder="Optional" spellCheck={false} aria-invalid={prefixProblem !== null || undefined} onChange={(e) => setDraft({ ...draft, prefixUrl: e.target.value })} /></label>
        <label className="cc-fld"><span className="cc-lb">Custom domain</span>
          <input className="cc-inp" value={draft.customDomain} placeholder={`Optional, verified on ${provider}`} spellCheck={false} onChange={(e) => setDraft({ ...draft, customDomain: e.target.value })} /></label>
      </div>
      {prefixProblem !== null && <p className="cc-quiet" data-tone="bad" role="alert">{prefixProblem}</p>}
      {headers("request", "Request headers")}
      {headers("response", "Response headers")}
      {headerProblem !== null && <p className="cc-quiet" data-tone="bad" role="alert">{headerProblem}</p>}
      <div className="cc-two">
        <label className="cc-fld"><span className="cc-lb">Expires</span>
          <span className="cc-selwrap">
            <select className="cc-inp" value={draft.expiry} onChange={(e) => setDraft({ ...draft, expiry: e.target.value as Draft["expiry"] })}>
              <option value="never">Never</option>
              <option value="ttl">After a time</option>
              <option value="date">On a date</option>
            </select>
            <Icon name="chevronDown" size={16} />
          </span></label>
        {draft.expiry === "ttl" && <label className="cc-fld"><span className="cc-lb">After</span>
          <input className="cc-inp" value={draft.ttl} placeholder="24h" spellCheck={false} aria-invalid={ttlProblem !== null || undefined} onChange={(e) => setDraft({ ...draft, ttl: e.target.value })} /></label>}
        {draft.expiry === "date" && <label className="cc-fld"><span className="cc-lb">On</span>
          <input className="cc-inp" type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} /></label>}
      </div>
      {ttlProblem !== null && <p className="cc-quiet" data-tone="bad" role="alert">{ttlProblem}</p>}
      {failure !== null && <Status tone="bad" glyph={<Icon name="alert" size={18} />} title={`${provider} didn't make the preview`} line={failure} />}
      <div className="cc-acts-row">
        <span className="cc-sp" />
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="btn" disabled={!ready || busy} onClick={onAdd}>{busy && <Spinner size={14} />}Add preview</button>
      </div>
    </div>
  );
}
