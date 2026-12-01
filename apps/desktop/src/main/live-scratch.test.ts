import { describe, expect, it } from "vitest";
import { liveScratch, SCRATCH_TITLE } from "./live-scratch";

const harness = { REALM_ENABLE_FAKE_AGENT: "1", REALM_LIVE_SCRATCH: "1" };

describe("liveScratch", () => {
  it("opens a harness window hidden, unfocusable and titled as scratch", () => {
    const s = liveScratch({ packaged: false, env: harness });
    expect(s?.windowOptions).toEqual({ show: false, focusable: false, title: SCRATCH_TITLE });
    expect(s?.bannerScript).toContain("NOT YOUR REALM");
  });

  it("is ignored by a packaged build, whatever the environment says", () => {
    expect(liveScratch({ packaged: true, env: harness })).toBeNull();
  });

  it("needs both the harness flag and the scratch flag", () => {
    expect(liveScratch({ packaged: false, env: { REALM_LIVE_SCRATCH: "1" } })).toBeNull();
    expect(liveScratch({ packaged: false, env: { REALM_ENABLE_FAKE_AGENT: "1" } })).toBeNull();
  });

  it("shortens the hidden pane age limit only when asked, with a positive number", () => {
    expect(liveScratch({ packaged: false, env: harness })?.hiddenKeepMs).toBeNull();
    expect(liveScratch({ packaged: false, env: { ...harness, REALM_LIVE_HIDDEN_KEEP_MS: "5000" } })?.hiddenKeepMs).toBe(5000);
    expect(liveScratch({ packaged: false, env: { ...harness, REALM_LIVE_HIDDEN_KEEP_MS: "soon" } })?.hiddenKeepMs).toBeNull();
    expect(liveScratch({ packaged: false, env: { ...harness, REALM_LIVE_WINDOW_IDLE_MS: "3000" } })?.windowIdleMs).toBe(3000);
    expect(liveScratch({ packaged: false, env: harness })?.windowIdleMs).toBeNull();
    expect(liveScratch({ packaged: true, env: { ...harness, REALM_LIVE_WINDOW_IDLE_MS: "3000" } })).toBeNull();
  });

  it("takes stand-in sign-in providers only from a harness", () => {
    expect(liveScratch({ packaged: false, env: { ...harness, REALM_LIVE_IDENTITY_PROVIDERS: "http://127.0.0.1:18822, http://127.0.0.1:18823" } })?.identityProviders).toEqual(["http://127.0.0.1:18822", "http://127.0.0.1:18823"]);
    expect(liveScratch({ packaged: false, env: harness })?.identityProviders).toEqual([]);
    expect(liveScratch({ packaged: true, env: { ...harness, REALM_LIVE_IDENTITY_PROVIDERS: "http://127.0.0.1:18822" } })).toBeNull();
  });
});
