import { CONNECTORS, connectorServerName } from "@realm/contracts";

/**
 * The sentence for a desktop app's server that nothing is answering at, or null for any other
 * failure. Node's fetch says only "fetch failed" and keeps the refused connect on its `cause`.
 */
export function offlineMessage(serverName: string, err: unknown): string | null {
  const offline = CONNECTORS.find((c) => connectorServerName(c) === serverName)?.offline;
  if (!offline) return null;
  for (let e = err; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === "ECONNREFUSED") return offline;
  }
  return null;
}
