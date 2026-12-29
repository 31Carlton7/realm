/** A failure the CLI reports as one line and an exit code, never as a stack trace. `code` is the
 *  server's own error code when the server refused, so a script can branch on it. */
export class CtlError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

/** A CtlError a CtlClient raised: the dial or the link failed, or the Realm at the other end refused
 *  with its own code. That code is the other Realm's or the link's, not this server's answer, so the
 *  RPC layer sends it on as INTERNAL unless a caller rethrows it as an RpcError. */
export class LinkError extends CtlError {}
