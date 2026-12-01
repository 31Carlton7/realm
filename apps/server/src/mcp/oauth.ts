import { randomBytes } from "node:crypto";
import { isSealed, open as openSealed, seal, SECRET_KEY_BYTES } from "@realm/contracts/src/secret-box";
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  refreshAuthorization,
  registerClient,
  startAuthorization,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { checkResourceAllowed, resourceUrlFromServerUrl } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import type {
  AuthorizationServerMetadata,
  OAuthClientInformationMixed,
  OAuthProtectedResourceMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CONNECTORS, OAUTH_RELAY_URL, connectorServerName, relayState } from "@realm/contracts";
import { NotFoundError, RpcError } from "../store/rows";
import { credentialValues, redactValues } from "./redact";
import { DeviceFlowError, pollDeviceToken, requestDeviceCode } from "./device-flow";
import { readGhToken, type GhToken } from "./gh-cli";
import { KNOWN_PROVIDERS, providerFor, type KnownProvider } from "./providers";
import type { McpOauthVia, McpSignInOptions } from "@realm/contracts";
import type { McpServerRow, McpServersStore } from "../store/mcp";

/**
 * Everything Realm persists about one server row's OAuth connection, serialized into
 * `McpServerRow.oauthJson`.
 *
 * **Encrypted at rest, when Electron main can offer a key** — the `safeStorage` follow-up this
 * comment used to name as unbuilt. Main owns a keyring sealed by the OS Keychain
 * (`apps/desktop/src/main/secret-store.ts`) and hands realm-server the `oauth` domain key over the
 * browser-host bridge at registration; `oauthSecretBox` below holds it, and this column then stores
 * an AES-256-GCM blob instead of a JSON object. `row.secrets` (stdio `env`, http `headers`) is a
 * SEPARATE question and is still plaintext — `MCP_SECRET_STORAGE_NOTE` is about those and remains
 * accurate word for word.
 *
 * Realm-server running without the desktop app — a headless test, the window not up yet — has no key
 * and writes plaintext, exactly as every build before this one did. That degradation is honest rather
 * than silent: it is the old behaviour, not a new failure, and a row written either way reads back.
 *
 * Deliberately **unversioned**: there is no migration path and there does not need to be one. A blob
 * this reader cannot make sense of degrades to "unconfigured" (see `readOauthState`), and the recovery
 * for that is the same single click as the very first connection — Connect. A version tag would buy
 * nothing that re-running a 20-second interactive flow does not already buy.
 *
 * Field shapes are the SDK's OWN snake_case types (`OAuthTokens`, `OAuthClientInformationMixed`,
 * `AuthorizationServerMetadata`) rather than a camelCase mirror, so a stored value is handed straight
 * back to `refreshAuthorization`/`exchangeAuthorization` with no translation layer that could drift out
 * of sync with the SDK's expectations after an upgrade.
 */
export type McpOauthState = {
  /**
   * The RFC 7591 dynamic client registration, REUSED across reconnects: an authorization server that
   * issues a fresh client on every Connect accumulates dead client records, and some rate-limit DCR
   * outright. Cleared only by `disconnect`.
   */
  client?: OAuthClientInformationMixed;
  /**
   * What RFC 9728 → RFC 8414 discovery found, cached so a token refresh (which happens on a timer the
   * user never sees) does not re-run two metadata round-trips first. Mirrors the SDK's own
   * `OAuthDiscoveryState` concept — see `OAuthClientProvider.saveDiscoveryState`'s doc comment for why
   * the SDK considers this worth persisting.
   */
  discovery?: {
    authorizationServerUrl: string;
    metadata?: AuthorizationServerMetadata;
    /** RFC 8707 resource indicator, when the server published protected-resource metadata. */
    resource?: string;
    /** Sent on both the DCR and authorization requests, per the SDK's scope-selection strategy. */
    scope?: string;
  };
  /** `expires_at` is absolute epoch ms, derived once from the response's relative `expires_in` — a
   *  stored relative TTL would be meaningless the moment the process restarts. */
  tokens?: OAuthTokens & { expires_at?: number };
  /**
   * The in-flight interactive flow: the PKCE verifier and the `state` nonce the callback must present.
   * **Single-use** — `handleCallback` burns it before it does anything that can fail, so a replayed
   * redirect finds nothing to match. At most one exists per row (a second `start` overwrites it), which
   * is also why there is no expiry sweep: an abandoned flow is one unusable 32-byte nonce sitting on a
   * row until the next Connect overwrites it, not a growing set of live credentials.
   */
  pending?: { state: string; codeVerifier: string; redirectUri: string; startedAt: number };
  /** The callback goes through the site's HTTPS relay (`OAUTH_RELAY_URL`), with the gateway port in
   *  the state — for a vendor that refuses a loopback redirect. Set with the client, by `setClient`. */
  relay?: boolean;
  /**
   * Set when a silent refresh failed. Read by `oauthStatusOf` (`service.ts`) to produce
   * `reconnect_needed`, and by `headers()` to fail fast instead of hammering a token endpoint that has
   * already said no. Cleared only by a completed `handleCallback` or by `disconnect`.
   */
  reconnectNeeded?: boolean;
  /**
   * How `tokens` were obtained when it was not the browser flow: the GitHub CLI's own sign-in, the
   * device flow, or a token the user pasted. Such tokens carry no refresh token; a 401 is what says
   * one has stopped working, and `reauthorize` then reads the CLI again (`cli`) or flags the row.
   */
  via?: Exclude<McpOauthVia, "browser">;
};

/** Refresh this long BEFORE the stored expiry rather than exactly at it: an access token that expires
 *  during the round-trip it was attached to fails the call for no reason. */
const EXPIRY_SKEW_MS = 30_000;

/**
 * Parse `McpServerRow.oauthJson`. **Never throws** — Realm writes this column itself, so anything
 * unreadable is corruption (a half-written row, a hand-edited DB), not input, and the graceful
 * degradation is "this server has no OAuth connection": `oauthStatusOf` reports `unconfigured`,
 * `headers()` sends nothing, and Connect starts a clean flow. Failing loudly would instead make one bad
 * row un-listable and un-fixable from the UI.
 *
 * Each branch is validated independently so partial corruption costs only the branch that is bad: a
 * mangled `pending` does not throw away working `tokens`. `discovery.metadata` is the one value kept
 * unvalidated — it is a large SDK-shaped document whose fields only ever flow back INTO SDK helpers,
 * which reject a malformed one with an ordinary error that `headers()` catches, sanitizes, and turns
 * into `reconnect_needed` (recoverable by Connect). Re-validating it here would duplicate the SDK's own
 * schemas for no behavior the user can tell apart.
 */
export function readOauthState(json: string): McpOauthState {
  if (!json) return {};
  let raw: unknown;
  const plain = oauthSecretBox.open(json);
  if (plain === null) return {};
  try { raw = JSON.parse(plain); } catch { return {}; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  const state: McpOauthState = {};
  const client = o.client;
  if (isObject(client) && typeof client.client_id === "string") state.client = client as unknown as OAuthClientInformationMixed;
  if (o.relay === true) state.relay = true;
  const discovery = o.discovery;
  if (isObject(discovery) && typeof discovery.authorizationServerUrl === "string") {
    state.discovery = {
      authorizationServerUrl: discovery.authorizationServerUrl,
      metadata: isObject(discovery.metadata) ? (discovery.metadata as unknown as AuthorizationServerMetadata) : undefined,
      resource: typeof discovery.resource === "string" ? discovery.resource : undefined,
      scope: typeof discovery.scope === "string" ? discovery.scope : undefined,
    };
  }
  const tokens = o.tokens;
  if (isObject(tokens) && typeof tokens.access_token === "string") state.tokens = tokens as unknown as McpOauthState["tokens"];
  const pending = o.pending;
  if (isObject(pending) && typeof pending.state === "string" && typeof pending.codeVerifier === "string" && typeof pending.redirectUri === "string") {
    state.pending = { state: pending.state, codeVerifier: pending.codeVerifier, redirectUri: pending.redirectUri, startedAt: typeof pending.startedAt === "number" ? pending.startedAt : 0 };
  }
  if (o.reconnectNeeded === true) state.reconnectNeeded = true;
  if (o.via === "cli" || o.via === "device" || o.via === "token") state.via = o.via;
  return state;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * The `oauth` domain key, and the seal/open pair every read and write of `oauthJson` goes through.
 *
 * Module-scoped rather than injected, deliberately: `readOauthState` is a free function called from
 * `service.ts`'s synchronous status mapping as well as from five places in `McpOauth`, and threading
 * a dependency through all of them to hold one process-wide fact — "did the desktop app give us a
 * key?" — would be ceremony without a second implementation to justify it.
 *
 * Realm-server never receives the `credential` key and there is no bridge op that would carry it; and
 * because `secret-box` mixes the domain byte in as AAD, this box could not open a credential blob
 * even if one were somehow handed to it.
 */
export const oauthSecretBox = {
  key: null as Buffer | null,

  /** Called once, when Electron main registers on the browser-host bridge. A null or malformed key
   *  leaves the box in plaintext mode rather than half-configured. */
  setKey(base64: string | null): void {
    if (!base64) { this.key = null; return; }
    let buf: Buffer;
    try { buf = Buffer.from(base64, "base64"); } catch { this.key = null; return; }
    this.key = buf.length === SECRET_KEY_BYTES ? buf : null;
  },

  /** Ciphertext when a key is available, the plain JSON otherwise. */
  seal(json: string): string {
    return this.key ? seal(this.key, "oauth", json) : json;
  },

  /**
   * The stored column back to JSON, or null when it cannot be recovered.
   *
   * Both shapes read: `isSealed` distinguishes a blob from the plaintext JSON older builds wrote, so
   * upgrading needs no migration and no backfill — a row keeps working, and re-seals as ciphertext
   * the next time anything writes it (a token refresh, at latest). A sealed row read WITHOUT a key
   * (the app not up yet) returns null, which `readOauthState` turns into `{}` → `unconfigured`; the
   * documented recovery for that is one click, and it resolves itself the moment main connects.
   */
  open(stored: string): string | null {
    if (!isSealed(stored)) return stored;
    return this.key ? openSealed(this.key, "oauth", stored) : null;
  },
};


/**
 * OAuth 2.1 + PKCE for remote (http/sse) MCP servers, per the MCP authorization spec: RFC 9728
 * protected-resource metadata → RFC 8414 authorization-server metadata → RFC 7591 dynamic client
 * registration where the server offers it → authorization code with an S256 challenge.
 *
 * **Tokens never leave realm-server.** They live in `row.oauthJson`, they are turned into an
 * `Authorization` header inside `headers()`, and nothing here logs, broadcasts, or returns one. The
 * contract surface carries `oauthStatus` (a three-state enum) and nothing else.
 *
 * **Every error this class throws or rejects with is sanitized.** That is not defensive habit, it is a
 * contract the hub depends on: `hub.ts` redacts `row.secrets` and the headers IT built, but a token that
 * only ever appears inside an error thrown by `authHeaders` — an authorization server quoting the
 * rejected refresh token back in a 400 body, which `parseErrorResponse` faithfully copies into
 * `Error.message` — is invisible to the hub's redaction list. See `Redactor` below.
 *
 * The discovery/registration/PKCE/exchange primitives are the SDK's (`client/auth.js`), used
 * individually rather than through its `auth()` orchestrator: `auth()` drives an
 * `OAuthClientProvider` that owns browser redirection and transport retry, whereas Realm's flow is
 * split across three processes (settings click → system browser → loopback callback) and its upstream
 * headers are built by the hub's `authHeaders` seam. Composing the same primitives keeps every wire
 * detail — S256, discovery fallback, client-auth method selection — identical to the SDK's while
 * leaving the orchestration where Realm's architecture already put it.
 */
export class McpOauth {
  /** serverId → the token refresh currently in flight for that row. See `refreshOnce`. */
  private readonly refreshing = new Map<string, Promise<Record<string, string>>>();
  /** serverId → the device-flow sign-in polling for that row. At most one; a second start replaces it. */
  private readonly devices = new Map<string, { done: Promise<void>; abort: AbortController }>();

  constructor(private readonly d: {
    servers: McpServersStore;
    /** The gateway's bound loopback port, or `null` before `McpGateway.listen()` has run — the redirect
     *  URI cannot exist until then, so `start()` refuses rather than minting a dead one. Late-bound (a
     *  function, not a number) because the gateway is constructed after the hub that needs this class. */
    gatewayPort: () => number | null;
    /**
     * One row's OAuth state changed in a way `oauthStatusOf` can see — connected after a callback,
     * `reconnect_needed` after a failed refresh, unconfigured after a disconnect. `app.ts` uses it to
     * broadcast `mcp.serverStatus` and to `hub.invalidate(id)`.
     *
     * Deliberately NOT fired on a successful silent refresh. A refresh only ever runs from inside
     * `headers()`, which the hub calls while it is building a transport — the fresh token is already
     * going into the client being constructed, and invalidating mid-connect would make the hub's own
     * post-resolve check reap the very client the refresh just served. The observable status
     * (`connected`) does not change either, so there would be nothing to broadcast.
     */
    onStatus?: (serverId: string) => void;
    /** Test seam: every SDK auth helper takes a `fetchFn`, so the whole flow can run against an
     *  in-process stub authorization server without patching global `fetch`. */
    fetchFn?: FetchLike;
    /** Test seams for the sign-ins that need no registered client: the GitHub CLI's token, the
     *  provider table (a test sets a device-flow client id), and the device flow's wait. */
    ghToken?: () => Promise<GhToken>;
    providers?: readonly KnownProvider[];
    sleep?: (ms: number) => Promise<void>;
  }) {}

  private readGh(): Promise<GhToken> { return (this.d.ghToken ?? readGhToken)(); }
  private provider(row: McpServerRow, authorizationServerUrl?: string): KnownProvider | null {
    return providerFor(row.url, authorizationServerUrl, this.d.providers ?? KNOWN_PROVIDERS);
  }

  /**
   * Begin an interactive connection and return the URL the RENDERER opens in the system browser (this
   * process never opens a browser). Discovery and — for a row connecting for the first time — dynamic
   * client registration happen here, so a server that cannot do OAuth at all says so before the user
   * ever sees a browser tab.
   *
   * Existing tokens are left alone: a user who starts Connect and abandons it keeps the connection they
   * already had. `reconnectNeeded` is likewise left set until a callback actually completes — starting
   * a flow is not the same as finishing one.
   */
  async start(serverId: string): Promise<{ authUrl: string | null }> {
    const row = this.d.servers.get(serverId);
    if (!row) throw new NotFoundError("mcp server", serverId);
    if (row.transport === "stdio") {
      throw new RpcError("MCP_OAUTH_UNSUPPORTED", `"${row.name}" is a stdio server — it authenticates through its own environment, not OAuth`);
    }
    const port = this.d.gatewayPort();
    if (port === null) throw new RpcError("MCP_OAUTH_UNAVAILABLE", "the MCP gateway is not listening yet — try again in a moment");
    const prev = readOauthState(row.oauthJson);
    // A provider the table knows issues no client: its CLI's existing sign-in, if the person has one,
    // is the connection, with no browser at all — and if not, the refusal comes without a discovery
    // round-trip whose answer the table already holds. A client of their own (`setClient`) says they
    // chose the browser instead, so it is never second-guessed. `authUrl: null` = connected already.
    const known = this.provider(row);
    if (!prev.client && known) {
      const gh = known.cli ? await this.readGh() : null;
      if (gh?.ok) { this.storeBearer(serverId, gh.token, "cli"); return { authUrl: null }; }
      throw new RpcError("MCP_OAUTH_NO_REGISTRATION", noRegistrationMessage(row.name, known, gh));
    }
    // Through the relay the redirect is the site's fixed HTTPS page and the port travels in the
    // state; the relay bounces to this loopback with code and state intact, and the callback below
    // is none the wiser. The vendor sees one stable URL, which is what a hand-registered app needs.
    const redirectUri = prev.relay ? OAUTH_RELAY_URL : `http://127.0.0.1:${port}/oauth/callback`;
    const redact = new Redactor();
    redact.add(prev.client?.client_secret, prev.tokens?.access_token, prev.tokens?.refresh_token);
    try {
      const info = await discoverOAuthServerInfo(row.url, { fetchFn: this.d.fetchFn });
      const metadata = info.authorizationServerMetadata;
      // Same scope-selection strategy the SDK's own `auth()` applies (SEP-835): the protected resource's
      // advertised scopes, used consistently for BOTH the registration and the authorization request so
      // the client is registered for exactly what it then asks for.
      const scope = info.resourceMetadata?.scopes_supported?.join(" ");
      const resource = selectResource(row.url, info.resourceMetadata);

      let client = prev.client;
      if (!client) {
        if (!metadata?.registration_endpoint) {
          // Matched again on the authorization server discovery found: a server on a host the table
          // does not list can still sign in through GitHub.
          const provider = this.provider(row, info.authorizationServerUrl);
          const gh = provider?.cli ? await this.readGh() : null;
          if (gh?.ok) { this.storeBearer(serverId, gh.token, "cli"); return { authUrl: null }; }
          throw new RpcError("MCP_OAUTH_NO_REGISTRATION", noRegistrationMessage(row.name, provider, gh));
        }
        // The SDK reads any refusal here as an OAuth JSON error, so a plain-text body (Figma's 403
        // "Forbidden" to a client name its catalog does not list) surfaces as a JSON parse failure.
        // The status is taken off the response itself instead.
        let refusedWith: number | undefined;
        const fetchFn = this.d.fetchFn ?? fetch;
        client = await registerClient(info.authorizationServerUrl, {
          metadata,
          scope,
          fetchFn: async (url, init) => {
            const response = await fetchFn(url, init);
            if (!response.ok) refusedWith = response.status;
            return response;
          },
          clientMetadata: {
            client_name: "Realm",
            redirect_uris: [redirectUri],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            // A desktop app cannot keep a client secret, so it registers as a public client and relies on
            // PKCE. An authorization server that issues one anyway is still honored: the SDK's
            // `selectClientAuthMethod` picks a secret-bearing method whenever a secret came back.
            token_endpoint_auth_method: "none",
            scope,
          },
        }).catch((err: unknown) => {
          if (refusedWith === undefined) throw err;
          throw new RpcError("MCP_OAUTH_REGISTRATION_REFUSED", registrationRefusedMessage(row.name, refusedWith));
        });
        redact.add(client.client_secret);
        // Persisted IMMEDIATELY, before the authorization URL is even built: a registration is a record
        // the authorization server has already created, so losing track of it here would leave a dead
        // client behind on every failed start and re-register on every retry.
        this.write(serverId, { ...prev, client });
      }

      // The `state` nonce IS the binding to this server row: `handleCallback` finds the row whose pending
      // flow carries this exact value. 32 random bytes, single-use, stored server-side — equivalent to
      // the plan's "signed serverId nonce" without a signing key to manage, and it cannot be forged
      // because a value that no row is holding matches nothing.
      const nonce = randomBytes(32).toString("base64url");
      const state = prev.relay ? relayState(port, nonce) : nonce;
      const { authorizationUrl, codeVerifier } = await startAuthorization(info.authorizationServerUrl, {
        metadata, clientInformation: client, redirectUrl: redirectUri, scope, state, resource,
      });

      this.write(serverId, {
        ...prev,
        client,
        discovery: {
          authorizationServerUrl: info.authorizationServerUrl,
          metadata,
          resource: resource?.href,
          scope,
        },
        pending: { state, codeVerifier, redirectUri, startedAt: Date.now() },
      });
      return { authUrl: authorizationUrl.toString() };
    } catch (err) {
      throw redact.wrap("MCP_OAUTH_FAILED", err, `could not start the OAuth flow for "${row.name}"`);
    }
  }

  /**
   * Handle the loopback redirect. Takes the FULL callback URL (the gateway hands it the request URL
   * resolved against its own origin) and returns which server row just connected, so the caller can
   * name it in a status broadcast.
   */
  async handleCallback(callbackUrl: string): Promise<{ serverId: string }> {
    let url: URL;
    try { url = new URL(callbackUrl); } catch { throw new RpcError("MCP_OAUTH_FAILED", "the OAuth callback URL could not be parsed"); }
    const state = url.searchParams.get("state");
    if (!state) throw new RpcError("MCP_OAUTH_STATE", "this OAuth callback carried no state — start Connect again from settings");

    // Scanning rows is the lookup: `state` is only ever meaningful as "the nonce some row is holding".
    // There is at most one pending flow per row, so at most one row can match.
    const row = this.d.servers.list().find((r) => readOauthState(r.oauthJson).pending?.state === state);
    if (!row) throw new RpcError("MCP_OAUTH_STATE", "this OAuth callback does not match any connection Realm is waiting on — start Connect again from settings");

    const prev = readOauthState(row.oauthJson);
    const pending = prev.pending!;
    // Burned FIRST, before the `error` check and before any await: the nonce is single-use whether the
    // exchange succeeds, fails, or is a replay of one that already ran. Doing this after the exchange
    // would leave a window in which the same redirect could be delivered twice.
    this.write(row.id, { ...prev, pending: undefined });

    const redact = new Redactor();
    redact.add(prev.client?.client_secret, prev.tokens?.access_token, prev.tokens?.refresh_token);
    // The authorization code is short-lived and single-use, but it is still a credential — an error
    // response that quotes the rejected code back must not carry it into a log or an error toast. The
    // PKCE verifier is the other half of that exchange and just as quotable: an authorization server
    // reporting a failed verification can echo `code_verifier` straight into its 400 body, and this
    // failure path renders onto the gateway's callback page.
    const code = url.searchParams.get("code");
    redact.add(code ?? undefined, pending.codeVerifier);
    try {
      const failure = url.searchParams.get("error");
      if (failure) {
        const description = url.searchParams.get("error_description");
        throw new Error(`the authorization server refused the connection: ${failure}${description ? ` — ${description}` : ""}`);
      }
      if (!code) throw new Error("the authorization server returned no code");
      if (!prev.discovery || !prev.client) throw new Error("this connection's discovery state is missing — start Connect again from settings");

      const tokens = await exchangeAuthorization(prev.discovery.authorizationServerUrl, {
        metadata: prev.discovery.metadata,
        clientInformation: prev.client,
        authorizationCode: code,
        codeVerifier: pending.codeVerifier,
        // The AS checks this for exact equality with the one sent to `/authorize`, so it comes from the
        // pending flow rather than being recomputed from the CURRENT gateway port — a restart between
        // start and callback would otherwise fail the exchange for a reason nothing could explain.
        redirectUri: pending.redirectUri,
        resource: prev.discovery.resource ? new URL(prev.discovery.resource) : undefined,
        fetchFn: this.d.fetchFn,
      });
      redact.add(tokens.access_token, tokens.refresh_token);
      this.write(row.id, {
        client: prev.client,
        discovery: prev.discovery,
        tokens: withExpiry(tokens),
        // A completed connection is what clears `reconnectNeeded` — this is the only path that does, and
        // `pending` is already gone from the burn above.
        reconnectNeeded: false,
      });
      this.d.onStatus?.(row.id);
      return { serverId: row.id };
    } catch (err) {
      throw redact.wrap("MCP_OAUTH_FAILED", err, `could not finish connecting "${row.name}"`);
    }
  }

  /**
   * The hub's `authHeaders` seam. Returns `{}` for a row with no OAuth connection (its `row.secrets`
   * still apply on their own), a Bearer header for a live one, and throws — sanitized — for a row that
   * needs the user's attention.
   *
   * `Bearer` is written literally rather than echoing the stored `token_type`: the MCP authorization
   * spec mandates bearer, and interpolating a server-supplied word into a header value is a needless
   * injection surface.
   */
  async headers(row: McpServerRow): Promise<Record<string, string>> {
    const state = readOauthState(row.oauthJson);
    // Checked FIRST, in the same order as `oauthStatusOf`, so what this seam does can never disagree
    // with what the badge says. Fail fast while flagged, WITHOUT touching the token endpoint: a refresh
    // that already failed will keep failing, and every hub reconnect attempt would otherwise be another
    // request at an authorization server that has said no — a refresh storm the user cannot see or stop.
    if (state.reconnectNeeded) throw reconnectError(row.name);
    if (!state.tokens) return {};
    if (!isExpired(state.tokens)) return bearer(state.tokens.access_token);
    return this.refreshOnce(row.id, row.name);
  }

  /**
   * Coalesce concurrent refreshes of ONE row onto a single token request.
   *
   * Without this, a `hub.invalidate` landing mid-refresh lets a second connect attempt start its own
   * refresh with the same not-yet-rotated refresh token. Against an authorization server that rotates
   * refresh tokens (the OAuth 2.1 recommendation, and what Linear and Vercel do) the second request
   * presents a token the first one just consumed: it comes back `invalid_grant`, and the loser latches a
   * spurious `reconnect_needed` on a row whose tokens the winner had already stored perfectly well.
   */
  private refreshOnce(serverId: string, name: string): Promise<Record<string, string>> {
    const inFlight = this.refreshing.get(serverId);
    if (inFlight) return inFlight;
    const refresh = this.refresh(serverId, name);
    this.refreshing.set(serverId, refresh);
    // Cleared on settle, success or failure — a rejected refresh must not pin a permanently-failing
    // promise in the map. `.catch` first so this bookkeeping chain never counts as an unhandled
    // rejection; the promise CALLERS get is `refresh` itself, which still rejects normally. The identity
    // check keeps a slow loser from evicting a newer entry that has already replaced it.
    void refresh.catch(() => {}).finally(() => {
      if (this.refreshing.get(serverId) === refresh) this.refreshing.delete(serverId);
    });
    return refresh;
  }

  private async refresh(serverId: string, name: string): Promise<Record<string, string>> {
    // Re-read rather than trusting the caller's `row` snapshot. A caller whose snapshot was taken before
    // a refresh that has since landed would otherwise refresh again with the stale (already-rotated)
    // token — the same `invalid_grant` the in-flight map exists to prevent, just arriving a tick later.
    const fresh = this.d.servers.get(serverId);
    const state = fresh ? readOauthState(fresh.oauthJson) : {};
    if (state.reconnectNeeded) throw reconnectError(name);
    if (!state.tokens) return {};
    if (!isExpired(state.tokens)) return bearer(state.tokens.access_token);

    const tokens = state.tokens;
    const redact = new Redactor();
    redact.add(state.client?.client_secret, tokens.access_token, tokens.refresh_token);
    if (!tokens.refresh_token || !state.discovery || !state.client) {
      // Nothing to refresh WITH — an access token that expired with no refresh token is simply over.
      this.markReconnectNeeded(serverId, state);
      throw reconnectError(name);
    }
    // What the token endpoint answered, if it answered at all: see the catch.
    const answer = { status: 0 };
    const fetchFn: FetchLike = async (url, init) => {
      const res = await (this.d.fetchFn ?? fetch)(url, init);
      answer.status = res.status;
      return res;
    };
    try {
      const next = await refreshAuthorization(state.discovery.authorizationServerUrl, {
        metadata: state.discovery.metadata,
        clientInformation: state.client,
        refreshToken: tokens.refresh_token,
        resource: state.discovery.resource ? new URL(state.discovery.resource) : undefined,
        fetchFn,
      });
      redact.add(next.access_token, next.refresh_token);
      this.write(serverId, { ...state, tokens: withExpiry(next) });
      return bearer(next.access_token);
    } catch (err) {
      // Nobody answering — offline after a sleep, a 5xx, a rate limit — leaves the refresh token as good
      // as it was, and the next call tries again. Only the endpoint refusing it needs the user.
      if (answer.status === 0 || answer.status >= 500 || answer.status === 429) {
        throw redact.wrap("MCP_OAUTH_REFRESH_FAILED", err, `could not refresh the sign-in for "${name}"`);
      }
      this.markReconnectNeeded(serverId, state);
      // The upstream reason is carried through (a 401 reads very differently from a DNS failure) but
      // scrubbed first — `parseErrorResponse` copies an unrecognized error body into the message
      // verbatim, and a token endpoint rejecting a refresh token is exactly the response most likely to
      // quote that token back.
      throw redact.wrap("MCP_OAUTH_RECONNECT", err, reconnectMessage(name));
    }
  }

  /** What the sign-in sheet offers for a server that issues no client on the fly. `cli.state` is read
   *  from the CLI itself, so the sheet can say why that route is not ready before anyone presses it. */
  async options(serverId: string): Promise<McpSignInOptions> {
    const row = this.d.servers.get(serverId);
    if (!row) throw new NotFoundError("mcp server", serverId);
    const provider = this.provider(row, readOauthState(row.oauthJson).discovery?.authorizationServerUrl);
    let cli: McpSignInOptions["cli"] = null;
    if (provider?.cli) {
      const gh = await this.readGh();
      cli = { name: provider.cli.name, state: gh.ok ? "ready" : gh.reason };
    }
    return {
      provider: provider?.name ?? null,
      cli,
      device: !!provider?.device?.clientId,
      token: provider ? { url: provider.token.url, scopes: provider.token.scopes } : null,
    };
  }

  /** Connect with the GitHub CLI's existing sign-in, or say why that is not possible right now. */
  async useCli(serverId: string): Promise<void> {
    const row = this.d.servers.get(serverId);
    if (!row) throw new NotFoundError("mcp server", serverId);
    const gh = await this.readGh();
    if (!gh.ok) throw new RpcError("MCP_OAUTH_CLI", cliMessage(gh.reason));
    this.storeBearer(serverId, gh.token, "cli");
  }

  /** A token the user pasted — a personal access token, or any bearer the server takes. */
  setToken(serverId: string, token: string): void {
    if (!this.d.servers.get(serverId)) throw new NotFoundError("mcp server", serverId);
    this.storeBearer(serverId, token.trim(), "token");
  }

  /**
   * Begin a device-flow sign-in (RFC 8628) and return the code the person types on the vendor's page.
   * Polling runs here, in realm-server, so it survives the sheet closing; `waitDevice` is how the
   * sheet learns how it ended.
   */
  async startDevice(serverId: string): Promise<{ userCode: string; verificationUri: string; expiresIn: number }> {
    const row = this.d.servers.get(serverId);
    if (!row) throw new NotFoundError("mcp server", serverId);
    const ep = this.provider(row, readOauthState(row.oauthJson).discovery?.authorizationServerUrl)?.device;
    if (!ep?.clientId) throw new RpcError("MCP_OAUTH_UNSUPPORTED", `Realm has no app registered for a device sign-in to "${row.name}"`);
    let code;
    try { code = await requestDeviceCode(ep, this.d.fetchFn); }
    catch (err) { throw new RpcError("MCP_OAUTH_FAILED", `could not start signing in to "${row.name}": ${describe(err)}`); }
    this.devices.get(serverId)?.abort.abort();
    const abort = new AbortController();
    const done = pollDeviceToken(ep, code, { fetchFn: this.d.fetchFn, sleep: this.d.sleep, signal: abort.signal })
      .then(({ accessToken }) => { if (!abort.signal.aborted) this.storeBearer(serverId, accessToken, "device"); });
    // Settled either way before anyone waits on it, so a sheet that was closed leaves no unhandled
    // rejection behind; `waitDevice` reads the same promise.
    done.catch(() => {}).finally(() => { if (this.devices.get(serverId)?.done === done) this.devices.delete(serverId); });
    this.devices.set(serverId, { done, abort });
    return { userCode: code.userCode, verificationUri: code.verificationUri, expiresIn: code.expiresIn };
  }

  /** Resolves when the device-flow sign-in for this row lands, and rejects with what stopped it. */
  async waitDevice(serverId: string): Promise<void> {
    const flow = this.devices.get(serverId);
    if (!flow) throw new RpcError("MCP_OAUTH_STATE", "no sign-in is waiting for this server — start again");
    try { await flow.done; } catch (err) {
      throw new RpcError(err instanceof DeviceFlowError && err.reason !== "failed" ? `MCP_OAUTH_${err.reason.toUpperCase()}` : "MCP_OAUTH_FAILED", describe(err));
    }
  }

  /**
   * The hub's answer to a 401. A token from the GitHub CLI is read again — `gh auth refresh` or a new
   * `gh auth login` changes it — and `true` means a different one is now stored, worth one more try.
   * A pasted or device-flow token has nothing to re-read, so the row is flagged instead and the badge
   * says so. A browser-flow row is left to its own refresh path.
   *
   * No status event on success, for the reason `onStatus`'s doc gives for a silent refresh: the hub
   * is mid-connect, and invalidating would reap the client the new token is about to serve.
   */
  async reauthorize(row: McpServerRow): Promise<boolean> {
    const state = readOauthState(this.d.servers.get(row.id)?.oauthJson ?? "");
    if (!state.via || !state.tokens || state.reconnectNeeded) return false;
    if (state.via === "cli") {
      const gh = await this.readGh();
      if (gh.ok && gh.token !== state.tokens.access_token) {
        this.write(row.id, { ...state, tokens: { access_token: gh.token, token_type: "bearer" } });
        return true;
      }
    }
    this.markReconnectNeeded(row.id, state);
    return false;
  }

  /** A bearer token from anywhere but the browser flow. Replaces the whole state — a registration or
   *  a half-finished flow belonged to the connection this one supersedes. */
  private storeBearer(serverId: string, token: string, via: NonNullable<McpOauthState["via"]>): void {
    this.write(serverId, { tokens: { access_token: token, token_type: "bearer" }, via });
    this.d.onStatus?.(serverId);
  }

  /** Forget this server's OAuth connection entirely — registration, tokens, any pending flow. The row
   *  itself survives; `oauthStatus` returns to `unconfigured` and the next Connect starts clean. */
  disconnect(serverId: string): void {
    if (!this.d.servers.get(serverId)) throw new NotFoundError("mcp server", serverId);
    this.devices.get(serverId)?.abort.abort();
    this.d.servers.setOauth(serverId, "");
    this.d.onStatus?.(serverId);
  }

  private markReconnectNeeded(serverId: string, state: McpOauthState): void {
    this.write(serverId, { ...state, reconnectNeeded: true });
    this.d.onStatus?.(serverId);
  }

  /**
   * A client the USER registered with the authorization server, for vendors that issue none on the
   * fly. Replaces any dynamic registration and any tokens — they belonged to the old client — and
   * the next `start` uses it as-is. `relay` rides with it because the two are one decision: a vendor
   * that makes you register an app is the vendor that wants an HTTPS redirect.
   */
  setClient(serverId: string, input: { clientId: string; clientSecret?: string; relay: boolean }): void {
    const row = this.d.servers.get(serverId);
    if (!row) throw new NotFoundError("mcp server", serverId);
    const client: OAuthClientInformationMixed = { client_id: input.clientId, ...(input.clientSecret ? { client_secret: input.clientSecret } : {}) };
    this.write(serverId, { client, relay: input.relay });
    this.d.onStatus?.(serverId);
  }

  /** Persist, tolerating a row deleted underneath an in-flight flow. `setOauth` throws `NotFoundError`
   *  for a missing row, and a refresh racing a `mcp.remove` must surface the OAuth problem the caller
   *  was actually asking about (or, for `handleCallback`, a clean failure page) rather than a confusing
   *  "not found" from a write nobody asked for. */
  private write(serverId: string, state: McpOauthState): void {
    try { this.d.servers.setOauth(serverId, oauthSecretBox.seal(JSON.stringify(state))); } catch { /* row deleted mid-flow; nothing to persist to */ }
  }
}

const bearer = (accessToken: string): Record<string, string> => ({ Authorization: `Bearer ${accessToken}` });

/** Absolute expiry from the response's relative `expires_in`. A response without one (some servers
 *  issue non-expiring tokens) stores no `expires_at` and is therefore never proactively refreshed. */
function withExpiry(tokens: OAuthTokens): McpOauthState["tokens"] {
  return tokens.expires_in === undefined ? { ...tokens } : { ...tokens, expires_at: Date.now() + tokens.expires_in * 1000 };
}

const isExpired = (tokens: NonNullable<McpOauthState["tokens"]>): boolean =>
  tokens.expires_at !== undefined && tokens.expires_at - EXPIRY_SKEW_MS <= Date.now();

/**
 * The RFC 8707 resource indicator to send, using the same rule as the SDK's `selectResourceURL`: only
 * when the server actually published protected-resource metadata, and only if what it published covers
 * the URL Realm is calling. Inlined rather than called through `selectResourceURL` because that helper
 * takes a whole `OAuthClientProvider` purely to check for an optional `validateResourceURL` override
 * this class does not have — passing a cast-to-satisfy stub would be less honest than the four lines it
 * saves.
 */
function selectResource(serverUrl: string, resourceMetadata: OAuthProtectedResourceMetadata | undefined): URL | undefined {
  if (!resourceMetadata) return undefined;
  const requested = resourceUrlFromServerUrl(serverUrl);
  if (!checkResourceAllowed({ requestedResource: requested, configuredResource: resourceMetadata.resource })) {
    throw new Error(`this server's protected-resource metadata claims ${resourceMetadata.resource}, which does not cover ${requested.href}`);
  }
  return new URL(resourceMetadata.resource);
}

/**
 * The most informative text an upstream failure carries. `Error.message` normally, but the SDK builds
 * `OAuthError`s from a response's `error_description` alone — and a spec-conforming `{"error":
 * "invalid_grant"}` has none, leaving the message EMPTY. `errorCode` is the machine reason that body
 * did carry, and "invalid_grant" tells a user infinitely more than a blank line does.
 */
function describe(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  if (err.message.trim()) return err.message;
  const code: unknown = (err as { errorCode?: unknown }).errorCode;
  return typeof code === "string" && code ? code : err.name;
}

function registrationRefusedMessage(name: string, status: number): string {
  const label = CONNECTORS.find((c) => connectorServerName(c) === name)?.name ?? name;
  return `${label} only accepts listed apps for sign-in, so Realm can't sign in to it this way yet (HTTP ${status}).`;
}

/**
 * The refusal for a server with no registration endpoint and no client of the user's, naming what
 * CAN be done instead of only what cannot. The sheet offers each of these as a button; this sentence
 * is what a caller without the sheet reads.
 */
function noRegistrationMessage(name: string, provider: KnownProvider | null, gh: GhToken | null): string {
  if (!provider) {
    return `"${name}" issues no client to apps it has not met, so there is no browser sign-in to start. Paste a token it accepts, or the client id and secret of an app you registered with it.`;
  }
  const cli = provider.cli && gh && !gh.ok ? ` ${cliMessage(gh.reason)}` : "";
  return `${provider.name} issues no client to apps it has not met. Sign in with the ${provider.cli?.name ?? `${provider.name} CLI`}, paste a personal access token, or paste the client id and secret of an OAuth app you registered with ${provider.name}.${cli}`;
}

function cliMessage(reason: "missing" | "signed-out"): string {
  return reason === "missing"
    ? "The GitHub CLI (gh) is not installed. Install it, run gh auth login, then try again."
    : "The GitHub CLI is not signed in. Run gh auth login in a terminal, then try again.";
}

const reconnectMessage = (name: string): string => `"${name}" needs reconnecting — Connect again in settings`;
const reconnectError = (name: string): RpcError => new RpcError("MCP_OAUTH_RECONNECT", reconnectMessage(name));

/**
 * Scrubs known credential values out of an error message before it becomes an `RpcError` — the
 * mechanism behind this class's "every error is sanitized" contract.
 *
 * Applies `redact.ts`'s shared rules, the same ones `hub.ts`'s `sanitize()` uses, so the two layers
 * cannot drift on what counts as a credential or on the length floor. Values are collected as they
 * become known (a token that only exists after a refresh response is added the moment it is parsed), so
 * a failure at any point in a flow scrubs everything that flow had actually seen by then.
 */
class Redactor {
  private readonly values = new Set<string>();

  add(...values: (string | undefined)[]): void {
    // Through `credentialValues` even though these are bare tokens today: if a full header value is ever
    // handed in, its bare credential gets covered too, exactly as on the hub side.
    for (const v of credentialValues(values.filter((v): v is string => !!v))) this.values.add(v);
  }

  wrap(code: string, err: unknown, prefix: string): RpcError {
    // An `RpcError` this class raised itself is already a sanitized, human-addressed sentence — a
    // deliberate refusal ("does not offer dynamic client registration"), not an upstream failure —
    // so it passes through with its own code instead of being wrapped into a vaguer one.
    if (err instanceof RpcError) return err;
    const reason = redactValues(describe(err), this.values).trim();
    // A reasonless failure gets the bare prefix, not a dangling `": "`. The prefix is already a complete
    // sentence ("... needs reconnecting — Connect again in settings"), and the gateway prints this text
    // on the OAuth callback page where a trailing colon reads like something went missing.
    return new RpcError(code, reason ? `${prefix}: ${reason}` : prefix);
  }
}
