import { normalizeOrigin } from "@realm/contracts";
import { credentialSiteMatch } from "./password-match";

/**
 * The sign-in providers a site may hand its login to, which is the one place a saved sign-in may be
 * filled into a page of another site (`sentBy`). Reviewed by hand: a host here is somewhere a
 * school's or a company's password is expected to be typed, run by a provider whose tenants cannot
 * publish arbitrary pages on it. A school's own Shibboleth IdP (idp.example.edu) is on the school's
 * own site, which the same-site fill covers already, so no `idp.*` pattern is needed or wanted.
 */
const PROVIDER_HOSTS: readonly string[] = [
  // Microsoft Entra ID's sign-in; tenants brand it with images, text and CSS, never script.
  "login.microsoftonline.com",
  // Entra ID's other sign-in endpoint, the same service as login.microsoftonline.com.
  "login.microsoft.com",
  // Microsoft personal accounts' sign-in, which Entra hands a personal address to.
  "login.live.com",
  // Google's sign-in, Google Workspace's included; customers publish nothing on it.
  "accounts.google.com",
  // Sign in with Apple; only Apple's own pages.
  "appleid.apple.com",
  // JumpCloud's SAML sign-in (sso.jumpcloud.com/saml2/<app>); customers set a logo, not pages.
  "sso.jumpcloud.com",
];

/**
 * Providers that give each customer a subdomain of their own (acme.okta.com). Not Auth0: Classic
 * Login serves a tenant's own HTML and script on <tenant>.auth0.com, and a free signup gets one. Not
 * Ping: a PingOne DaVinci flow runs a tenant's own script on auth.pingone.com.
 */
const PROVIDER_DOMAINS: readonly string[] = [
  // Okta's org subdomains: custom sign-in code needs a custom domain, never <org>.okta.com.
  "okta.com",
  // Okta's preview orgs (<org>.oktapreview.com), under the same rule as okta.com.
  "oktapreview.com",
  // Okta's EMEA cell (<org>.okta-emea.com), under the same rule as okta.com.
  "okta-emea.com",
  // Duo SSO (sso-<id>.sso.duosecurity.com, <name>.login.duosecurity.com); branding is logo and colours.
  "duosecurity.com",
  // OneLogin's sign-in (<company>.onelogin.com); branding is logo, colours and links.
  "onelogin.com",
];

/**
 * Whether `origin` is a known sign-in provider's. Only over https. `standIns` are exact origins
 * added for a test or a live check's local stand-in provider; nothing a person sets reaches it.
 */
export function isIdentityProvider(origin: string, standIns: readonly string[] = []): boolean {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  if (standIns.includes(normalized)) return true;
  const url = new URL(normalized);
  if (url.protocol !== "https:" || url.port !== "") return false;
  const host = url.hostname;
  return PROVIDER_HOSTS.includes(host) || PROVIDER_DOMAINS.some((domain) => host.endsWith(`.${domain}`));
}

/**
 * The origins a pane's page was reached through, oldest first, ending with its own. A navigation
 * Realm started — an address typed in the bar, an agent's browser_navigate or browser_open, Back and
 * Forward — begins a new chain; a server redirect, and a navigation the page itself started (a link,
 * a form, a script), carry it on. Fed from the main frame's navigation events (browser-pane.ts).
 */
export class ArrivalChain {
  private current: string[] = [];
  private pending: string[] | null = null;

  /** `did-start-navigation`, main frame, a new document. `byPage`: the event named an initiator. */
  started(url: string, byPage: boolean): void {
    const origin = normalizeOrigin(url);
    if (!origin) { this.pending = []; return; }
    this.pending = byPage ? [...this.current, origin] : [origin];
  }

  /** `did-redirect-navigation`, main frame: the server sent the load somewhere else. */
  redirected(url: string): void {
    const origin = normalizeOrigin(url);
    if (this.pending === null) return;
    this.pending = origin ? [...this.pending, origin] : [];
  }

  /** `did-navigate`: the document committed. A commit the events above did not lead to starts over. */
  committed(url: string): void {
    const origin = normalizeOrigin(url);
    const chain = this.pending;
    this.pending = null;
    this.current = origin && chain !== null && chain.at(-1) === origin ? chain : origin ? [origin] : [];
  }

  get origins(): readonly string[] {
    return this.current;
  }
}

/**
 * The site that sent the pane to the sign-in provider it is on now, or null when it is not on a
 * listed provider or no site sent it there. Hops between providers (Microsoft to Live and back) are
 * passed over; the first origin before them that is not a provider is the sender, so a page of
 * another site in between is the sender, not the site before it.
 */
export function sentBy(chain: readonly string[], isProvider: (origin: string) => boolean): string | null {
  const here = chain.at(-1);
  if (!here || !isProvider(here)) return null;
  for (let i = chain.length - 2; i >= 0; i--) {
    if (!isProvider(chain[i]!)) return chain[i]!;
  }
  return null;
}

/** Whether a saved sign-in for `credentialOrigin` may be filled on the provider page at the end of
 *  `chain`: that sign-in's own site sent the pane there. */
export function handoffAllows(credentialOrigin: string, chain: readonly string[], isProvider: (origin: string) => boolean): boolean {
  const sender = sentBy(chain, isProvider);
  return sender !== null && credentialSiteMatch(credentialOrigin, sender) !== null;
}
