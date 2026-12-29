import type { CloudHost } from "@realm/contracts";
import type { CloudProviders } from "../cloud/provider";
import type { Target } from "../ctl/client";
import { CtlError, LinkError } from "../ctl/errors";
import type { HostReach } from "../store/cloud-hosts";

/** The lock a provider puts in front of a host's preview URL, asked of that host's own provider and
 *  account on each dial. Null for a host that is not reached through a preview. */
export async function previewHeaders(host: HostReach | null, providers: Pick<CloudProviders, "get">, renew = false): Promise<Record<string, string> | null> {
  if (host?.endpoint?.kind !== "preview" || !host.providerRef) return null;
  return await providers.get(host.provider, host.accountId).accessHeaders?.(host.providerRef, renew) ?? null;
}

/**
 * Dials a host behind a preview, trying once more after either of two failures. A refusal (401 or
 * 403) may be the preview turning away a kept token that was revoked or belongs to a preview made
 * again, which it would keep doing until the token's day ends, so the lock is made again first. Any
 * other failure asks whether realm serve is still running there and starts it again when it is not
 * (SPEC 2.4). Either way the first error is the one thrown when the second dial is not tried.
 */
export async function dialPreview<C>(
  dial: (headers: Record<string, string> | null) => Promise<C>,
  p: { headers(renew: boolean): Promise<Record<string, string> | null>; revive(): Promise<boolean> },
): Promise<C> {
  try {
    return await dial(await p.headers(false));
  } catch (e) {
    if (e instanceof LinkError && (e.code === "UNAUTHORIZED" || e.code === "FORBIDDEN")) return dial(await p.headers(true));
    if (!(e instanceof LinkError) || !(await p.revive().catch(() => false))) throw e;
    return dial(await p.headers(false));
  }
}

/**
 * Where a cloud host's realm-server answers, and the token to offer it. A tailnet name is dialled in
 * plaintext ws:// because the tailnet encrypts on its own (`realm serve --tailscale`). An `ssh-tunnel`
 * host is dialled on `tunnelPort`, the loopback end of the tunnel manager's `ssh -L`, which the client
 * allows in plaintext as it does any port on this machine. A `preview` host is dialled over wss:// on
 * the preview URL its provider gave, with `previewHeaders`, the provider's own lock in front of it.
 */
export function cloudHostTarget(
  host: Pick<CloudHost, "name" | "provider" | "endpoint"> | null, hostId: string, token: string | null, tunnelPort: number | null = null,
  previewHeaders: Record<string, string> | null = null,
): Target {
  if (!host) throw new CtlError("HOST_NOT_FOUND", `no computer ${hostId} is recorded on this Mac`);
  if (!host.endpoint) throw new CtlError("HOST_UNREACHABLE", `${host.name} has no address yet`);
  if (!token) throw new CtlError("HOST_NO_TOKEN", `Realm has no access token for ${host.name}`);
  if (host.endpoint.kind === "preview") {
    if (!previewHeaders || !Object.values(previewHeaders).some((v) => v !== "")) {
      throw new CtlError("HOST_NO_PREVIEW_TOKEN", `${host.provider} gave Realm no preview token for ${host.name}`);
    }
    return { kind: "url", url: previewUrl(host.endpoint.url, host.name), token, ca: null, allowPlaintext: false, headers: previewHeaders };
  }
  if (host.endpoint.kind === "ssh-tunnel") {
    if (tunnelPort === null) throw new CtlError("HOST_UNREACHABLE", `${host.name} has no SSH tunnel open`);
    return { kind: "url", url: `ws://127.0.0.1:${tunnelPort}`, token, ca: null, allowPlaintext: false };
  }
  return { kind: "url", url: `ws://${host.endpoint.hostname}:${host.endpoint.port}`, token, ca: null, allowPlaintext: true };
}

/** The preview's wss:// address. Only an https or wss URL is dialled, so the preview token is never
 *  sent in the clear. */
function previewUrl(raw: string, name: string): string {
  let url: URL;
  try { url = new URL(raw); } catch { throw new CtlError("HOST_UNREACHABLE", `${name} has a preview address Realm cannot read`); }
  if ((url.protocol !== "https:" && url.protocol !== "wss:") || url.username || url.password) {
    throw new CtlError("HOST_UNREACHABLE", `${name}'s preview address is not https, so Realm will not send it a token`);
  }
  url.protocol = "wss:";
  return url.href;
}
