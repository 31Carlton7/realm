import type { CloudHost } from "@realm/contracts";
import type { Target } from "../ctl/client";
import { CtlError } from "../ctl/errors";

/**
 * Where a cloud host's realm-server answers, and the token to offer it. A tailnet name is dialled in
 * plaintext ws:// because the tailnet encrypts on its own (`realm serve --tailscale`). An `ssh-tunnel`
 * host is dialled on `tunnelPort`, the loopback end of the tunnel manager's `ssh -L`, which the client
 * allows in plaintext as it does any port on this machine.
 */
export function cloudHostTarget(host: Pick<CloudHost, "name" | "provider" | "endpoint"> | null, hostId: string, token: string | null, tunnelPort: number | null = null): Target {
  if (!host) throw new CtlError("HOST_NOT_FOUND", `no computer ${hostId} is recorded on this Mac`);
  if (!host.endpoint) throw new CtlError("HOST_UNREACHABLE", `${host.name} has no address yet`);
  if (host.endpoint.kind === "preview") throw new CtlError("HOST_UNREACHABLE", `Realm cannot reach a ${host.provider} host through its preview URL yet`);
  if (!token) throw new CtlError("HOST_NO_TOKEN", `Realm has no access token for ${host.name}`);
  if (host.endpoint.kind === "ssh-tunnel") {
    if (tunnelPort === null) throw new CtlError("HOST_UNREACHABLE", `${host.name} has no SSH tunnel open`);
    return { kind: "url", url: `ws://127.0.0.1:${tunnelPort}`, token, ca: null, allowPlaintext: false };
  }
  return { kind: "url", url: `ws://${host.endpoint.hostname}:${host.endpoint.port}`, token, ca: null, allowPlaintext: true };
}
