import type { CloudHost } from "@realm/contracts";
import type { Target } from "../ctl/client";
import { CtlError } from "../ctl/errors";

/**
 * Where a cloud host's realm-server answers, and the token to offer it. A tailnet name is dialled in
 * plaintext ws:// because the tailnet encrypts on its own (`realm serve --tailscale`).
 */
export function cloudHostTarget(host: CloudHost | null, hostId: string, token: string | null): Target {
  if (!host) throw new CtlError("HOST_NOT_FOUND", `no computer ${hostId} is recorded on this Mac`);
  if (!host.endpoint) throw new CtlError("HOST_UNREACHABLE", `${host.name} has no address yet`);
  if (host.endpoint.kind === "preview") throw new CtlError("HOST_UNREACHABLE", `Realm cannot reach a ${host.provider} host through its preview URL yet`);
  if (!token) throw new CtlError("HOST_NO_TOKEN", `Realm has no access token for ${host.name}`);
  return { kind: "url", url: `ws://${host.endpoint.hostname}:${host.endpoint.port}`, token, ca: null, allowPlaintext: true };
}
