import { describe, expect, it } from "vitest";
import { ArrivalChain, handoffAllows, isIdentityProvider, sentBy } from "./identity-providers";

describe("isIdentityProvider", () => {
  it("knows the listed providers and their customers' subdomains, over https only", () => {
    expect(isIdentityProvider("https://login.microsoftonline.com")).toBe(true);
    expect(isIdentityProvider("https://accounts.google.com/o/saml2")).toBe(true);
    expect(isIdentityProvider("https://example.okta.com")).toBe(true);
    expect(isIdentityProvider("https://api-1234.duosecurity.com")).toBe(true);
    expect(isIdentityProvider("http://login.microsoftonline.com")).toBe(false);
    expect(isIdentityProvider("https://login.microsoftonline.com:8443")).toBe(false);
  });

  it("does not take a lookalike for one", () => {
    // THE MUTANT: a suffix match without the dot, or a match anywhere in the host.
    expect(isIdentityProvider("https://okta.com")).toBe(false);
    expect(isIdentityProvider("https://notokta.com")).toBe(false);
    expect(isIdentityProvider("https://okta.com.evil.example")).toBe(false);
    expect(isIdentityProvider("https://login.microsoftonline.com.evil.example")).toBe(false);
    expect(isIdentityProvider("https://idp.example.edu")).toBe(false);
  });

  it("does not count a host where a customer can publish its own script", () => {
    // Auth0 Classic Login serves a tenant's own HTML and script on <tenant>.auth0.com.
    expect(isIdentityProvider("https://acme.auth0.com")).toBe(false);
    expect(isIdentityProvider("https://acme.us.auth0.com")).toBe(false);
    // A PingOne DaVinci flow runs a tenant's own script on auth.pingone.com.
    expect(isIdentityProvider("https://auth.pingone.com")).toBe(false);
    expect(isIdentityProvider("https://auth.pingone.eu")).toBe(false);
    // Ping's own sites, not a sign-in host.
    expect(isIdentityProvider("https://docs.pingidentity.com")).toBe(false);
  });

  it("takes a stand-in by its exact origin", () => {
    expect(isIdentityProvider("http://127.0.0.1:4802", ["http://127.0.0.1:4802"])).toBe(true);
    expect(isIdentityProvider("http://127.0.0.1:4803", ["http://127.0.0.1:4802"])).toBe(false);
  });
});

describe("ArrivalChain", () => {
  it("carries a server redirect on from the address that was typed", () => {
    const chain = new ArrivalChain();
    chain.started("https://www.example.edu/login", false);
    chain.redirected("https://login.microsoftonline.com/saml");
    chain.committed("https://login.microsoftonline.com/saml");
    expect(chain.origins).toEqual(["https://www.example.edu", "https://login.microsoftonline.com"]);
  });

  it("carries a navigation the page started on from the page before it", () => {
    const chain = new ArrivalChain();
    chain.started("https://www.example.edu/", false);
    chain.committed("https://www.example.edu/");
    chain.started("https://login.microsoftonline.com/saml", true);
    chain.committed("https://login.microsoftonline.com/saml");
    expect(chain.origins).toEqual(["https://www.example.edu", "https://login.microsoftonline.com"]);
  });

  it("starts over at a navigation Realm started — a typed address, an agent's navigate, Back", () => {
    // THE MUTANT: every navigation carried on, so an agent's browser_navigate inherits the page before.
    const chain = new ArrivalChain();
    chain.started("https://www.example.edu/", false);
    chain.committed("https://www.example.edu/");
    chain.started("https://login.microsoftonline.com/", false);
    chain.committed("https://login.microsoftonline.com/");
    expect(chain.origins).toEqual(["https://login.microsoftonline.com"]);
  });

  it("starts over at a commit nothing led to", () => {
    const chain = new ArrivalChain();
    chain.started("https://www.example.edu/", false);
    chain.redirected("https://login.microsoftonline.com/");
    chain.committed("https://accounts.google.com/");
    expect(chain.origins).toEqual(["https://accounts.google.com"]);
  });
});

describe("sentBy / handoffAllows", () => {
  const listed = (origin: string) => isIdentityProvider(origin);
  const microsoft = "https://login.microsoftonline.com";

  it("is the site before the provider hops", () => {
    expect(sentBy(["https://www.example.edu", microsoft, "https://login.live.com", microsoft], listed)).toBe("https://www.example.edu");
    expect(handoffAllows("https://my.example.edu", ["https://www.example.edu", microsoft], listed)).toBe(true);
  });

  it("is nobody on a page that is not a provider, or one reached directly", () => {
    expect(sentBy(["https://www.example.edu", "https://idp.example-sso.net"], listed)).toBeNull();
    expect(sentBy([microsoft], listed)).toBeNull();
    expect(sentBy([], listed)).toBeNull();
  });

  it("refuses another site's password, and a sender that is not the password's site", () => {
    expect(handoffAllows("https://bank.example.com", ["https://www.example.edu", microsoft], listed)).toBe(false);
    expect(handoffAllows("https://www.example.edu", ["https://www.example.edu", "https://evil.example.net", microsoft], listed)).toBe(false);
  });
});
