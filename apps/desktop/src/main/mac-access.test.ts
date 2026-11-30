import { describe, expect, it } from "vitest";
import {
  MAC_CAPABILITIES, MAC_SETTINGS_URLS, appBundlePath, isMacCapabilityId,
  macAccessRows, macGrantArgv, macHostName, macSettingsUrl, parseMacDoctor, parseMacVersion, resolveMacBin,
  type MacDoctorEntry,
} from "./mac-access";

const entry = (capability: string, status: string, fix: string | null = null): MacDoctorEntry => ({ capability, status, fix });
const row = (rows: ReturnType<typeof macAccessRows>, id: string) => rows.find((r) => r.id === id)!;
/** What Settings ▸ Permissions reads off the rows: the ids "Grant all" attempts, the rows left for
 *  System Settings after it, and how many are granted. */
const grantPlan = (rows: ReturnType<typeof macAccessRows>) => rows.filter((r) => r.canPrompt).map((r) => r.id);
const settingsOnlyRows = (rows: ReturnType<typeof macAccessRows>) => rows.filter((r) => r.needsSettings && !r.canPrompt);
const grantedCount = (rows: ReturnType<typeof macAccessRows>) => rows.filter((r) => r.state === "granted").length;

/** A doctor report where everything is granted; tests override only the capability under scrutiny. */
const allGranted = (over: Record<string, string> = {}): MacDoctorEntry[] =>
  Object.keys(MAC_CAPABILITIES).map((c) => entry(c, over[c] ?? "granted"));

describe("parseMacDoctor", () => {
  it("reads the documented shape, carrying each fix string through", () => {
    const parsed = parseMacDoctor('[{"capability":"calendar","status":"notRequested","fix":"Run any `mac calendar` command."}]');
    expect(parsed).toEqual([{ capability: "calendar", status: "notRequested", fix: "Run any `mac calendar` command." }]);
  });

  it("answers null — never [] — for output that is not a capability array (the named mutant: a broken CLI reading as “nothing needs anything”)", () => {
    expect(parseMacDoctor("not json")).toBeNull();
    expect(parseMacDoctor("")).toBeNull();
    expect(parseMacDoctor('{"capability":"calendar"}')).toBeNull();       // object, not array
    expect(parseMacDoctor('[{"capability":"calendar"}]')).toBeNull();      // no status
    expect(parseMacDoctor('[{"status":"granted"}]')).toBeNull();           // no capability
    expect(parseMacDoctor("[null]")).toBeNull();
    // An empty audit IS a valid answer and must survive as one.
    expect(parseMacDoctor("[]")).toEqual([]);
  });

  it("a missing fix is null, not an invented instruction", () => {
    expect(parseMacDoctor('[{"capability":"calendar","status":"granted"}]')).toEqual([{ capability: "calendar", status: "granted", fix: null }]);
  });
});

describe("macAccessRows — state", () => {
  it("keeps mac doctor's five states apart, and quotes its fix verbatim rather than paraphrasing", () => {
    const rows = macAccessRows([entry("calendar", "writeOnly", "Switch Calendar to Full Access."), entry("contacts", "denied", "Enable Realm under Contacts.")]);
    expect(row(rows, "calendar").state).toBe("writeOnly");
    expect(row(rows, "calendar").detail).toBe("Switch Calendar to Full Access.");
    expect(row(rows, "contacts").detail).toBe("Enable Realm under Contacts.");
  });

  it("a status this build has never seen degrades to unknown — not to either claim", () => {
    expect(row(macAccessRows([entry("calendar", "someFutureState")]), "calendar").state).toBe("unknown");
  });

  it("entries: null makes EVERY row unknown (the named mutant: doctor failing to run rendering as all-granted)", () => {
    const rows = macAccessRows(null);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.state === "unknown")).toBe(true);
    expect(grantedCount(rows)).toBe(0);
  });

  it("a capability doctor didn't mention reads unknown, and says so rather than going silent", () => {
    const rows = macAccessRows([entry("calendar", "granted")]);
    expect(row(rows, "automation:Mail").state).toBe("unknown");
    expect(row(rows, "automation:Mail").detail).toMatch(/didn't report on it/);
  });

  it("a capability THIS build doesn't know is still listed — read-only, never dropped", () => {
    const rows = macAccessRows([...allGranted(), entry("photos", "notRequested", "Run any `mac photos` command.")]);
    const extra = row(rows, "photos");
    expect(extra.group).toBe("other");
    expect(extra.canPrompt).toBe(false);
    expect(extra.grantCommand).toBeNull();
    expect(extra.detail).toBe("Run any `mac photos` command.");
    // Known rows keep their table order; the stranger lands after them.
    expect(rows.at(-1)!.id).toBe("photos");
  });

  it("names mailEnvelopeIndex as Mail's message index, not by its raw key", () => {
    const rows = macAccessRows([...allGranted(), entry("mailEnvelopeIndex", "denied")]);
    expect(row(rows, "mailEnvelopeIndex").label).toBe("Mail's message index");
  });

  it("puts a key it has no label for into words", () => {
    const rows = macAccessRows([...allGranted(), entry("photoLibraryAccess", "granted"), entry("automation:Safari", "notRequested")]);
    expect(row(rows, "photoLibraryAccess").label).toBe("Photo library access");
    expect(row(rows, "automation:Safari").label).toBe("Safari");
  });
});

describe("macAccessRows — what each row is allowed to offer", () => {

  it("notRequested and unknown DO offer the prompt — this is the whole point of the page", () => {
    for (const status of ["notRequested", "unknown"]) {
      const r = row(macAccessRows(allGranted({ calendar: status })), "calendar");
      expect(r.canPrompt).toBe(true);
      expect(r.needsSettings).toBe(false);
    }
  });

  it("writeOnly offers BOTH — the re-prompt may not come, so System Settings is named too (the named mutant: writeOnly folded into granted)", () => {
    const wo = row(macAccessRows(allGranted({ calendar: "writeOnly" })), "calendar");
    expect(wo.state).toBe("writeOnly");
    expect(wo.canPrompt).toBe(true);
    expect(wo.needsSettings).toBe(true);
    expect(grantedCount(macAccessRows(allGranted({ calendar: "writeOnly" })))).toBe(Object.keys(MAC_CAPABILITIES).length - 1);
  });

  it("Full Disk Access can never be prompted — macOS has no dialog for it — so it is Settings-only unless already granted", () => {
    const fda = row(macAccessRows(allGranted({ fullDiskAccess: "denied" })), "fullDiskAccess");
    expect(fda.grantCommand).toBeNull();
    expect(fda.canPrompt).toBe(false);
    expect(fda.needsSettings).toBe(true);
    // Granted, it stops nagging.
    expect(row(macAccessRows(allGranted()), "fullDiskAccess").needsSettings).toBe(false);
    // Even "notRequested" cannot conjure a prompt that does not exist.
    expect(row(macAccessRows(allGranted({ fullDiskAccess: "notRequested" })), "fullDiskAccess").canPrompt).toBe(false);
  });

  it("every automation row warns that raising its prompt opens the app; the EventKit rows don't, because they don't", () => {
    const rows = macAccessRows(allGranted());
    expect(row(rows, "automation:Music").launchesApp).toBe(true);
    expect(row(rows, "calendar").launchesApp).toBe(false);
    expect(row(rows, "fullDiskAccess").launchesApp).toBe(false);
  });
});

describe("grantPlan / settingsOnlyRows", () => {
  it("attempts exactly the promptable rows — skipping granted, denied, and the prompt-less Full Disk row", () => {
    const rows = macAccessRows(allGranted({ calendar: "notRequested", reminders: "denied", "automation:Mail": "notRequested", fullDiskAccess: "denied" }));
    expect(grantPlan(rows)).toEqual(["calendar", "automation:Mail"]);
  });

  it("names what a full run will NOT have fixed — so a short run can't read as full coverage", () => {
    const rows = macAccessRows(allGranted({ reminders: "denied", fullDiskAccess: "denied" }));
    expect(settingsOnlyRows(rows).map((r) => r.id)).toEqual(["reminders", "fullDiskAccess"]);
  });

  it("everything granted means nothing to attempt and nothing left to hand-fix", () => {
    const rows = macAccessRows(allGranted());
    expect(grantPlan(rows)).toEqual([]);
    expect(settingsOnlyRows(rows)).toEqual([]);
  });
});

describe("the grant commands themselves", () => {
  it("every prompt-raising command only LISTS — the user didn't ask to send mail to find out whether Realm may", () => {
    const mutating = /^(add|send|delete|edit|complete|set-|new|trash|play|pause|run|export|append|mark-read|archive|eject|open|reveal)/;
    for (const [id, spec] of Object.entries(MAC_CAPABILITIES)) {
      if (!spec.argv) continue;
      const verb = spec.argv[1]!;
      expect(verb, `${id} runs a mutating verb`).not.toMatch(mutating);
      // `--json` keeps the output parseable and, per the CLI's contract, prints even under --quiet.
      expect(spec.argv).toContain("--json");
    }
  });

  it("argv comes from the closed table, so the renderer can name a row but never a command", () => {
    expect(macGrantArgv("automation:Mail")).toEqual(["mail", "accounts", "--json"]);
    expect(macGrantArgv("fullDiskAccess")).toBeNull();
    expect(isMacCapabilityId("automation:Mail")).toBe(true);
    expect(isMacCapabilityId("mail; rm -rf /")).toBe(false);
    expect(isMacCapabilityId("toString")).toBe(false);   // Object.prototype, not the table
    expect(isMacCapabilityId(null)).toBe(false);
  });

  it("every capability deep-links a real privacy pane, and an unrecognised id falls back to the Privacy root instead of anywhere else", () => {
    for (const id of Object.keys(MAC_CAPABILITIES)) {
      expect(macSettingsUrl(id)).toMatch(/^x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy/);
    }
    expect(macSettingsUrl("https://evil.example")).toBe(MAC_SETTINGS_URLS.privacy);
    expect(macSettingsUrl("automation:Mail")).toBe(MAC_SETTINGS_URLS.automation);
    expect(macSettingsUrl("fullDiskAccess")).toBe(MAC_SETTINGS_URLS.fullDisk);
    expect(macSettingsUrl("calendar")).toBe(MAC_SETTINGS_URLS.calendars);
  });
});

describe("resolveMacBin", () => {
  const exists = (...found: string[]) => (p: string) => found.includes(p);

  it("prefers PATH order, then falls back to the Homebrew/local dirs a Finder launch would miss", () => {
    expect(resolveMacBin({ pathEnv: "/a:/b", exists: exists("/b/mac") })).toBe("/b/mac");
    expect(resolveMacBin({ pathEnv: "/a:/b", exists: exists("/a/mac", "/b/mac") })).toBe("/a/mac");
    // launchd's minimal PATH: nothing on it, but Homebrew has the binary.
    expect(resolveMacBin({ pathEnv: "/usr/bin:/bin", exists: exists("/opt/homebrew/bin/mac") })).toBe("/opt/homebrew/bin/mac");
    expect(resolveMacBin({ pathEnv: undefined, exists: exists("/usr/local/bin/mac") })).toBe("/usr/local/bin/mac");
  });

  it("answers null when the binary is genuinely absent — never a path it hasn't seen", () => {
    expect(resolveMacBin({ pathEnv: "/a:/b", exists: () => false })).toBeNull();
  });

  it("tolerates trailing slashes and empty PATH segments without probing a malformed path", () => {
    const probed: string[] = [];
    resolveMacBin({ pathEnv: "/a/:", exists: (p) => { probed.push(p); return false; } });
    expect(probed).toContain("/a/mac");
    expect(probed.every((p) => !p.includes("//"))).toBe(true);
  });
});

describe("parseMacVersion / appBundlePath", () => {
  it("takes a bare version and refuses anything else", () => {
    expect(parseMacVersion("0.6.0\n")).toBe("0.6.0");
    expect(parseMacVersion("  1.2.3  \nextra\n")).toBe("1.2.3");
    expect(parseMacVersion("mac version unknown")).toBeNull();
    expect(parseMacVersion("")).toBeNull();
  });

  it("resolves the .app the user can actually drag, not the binary buried inside it", () => {
    expect(appBundlePath("/Applications/Realm.app/Contents/MacOS/Realm")).toBe("/Applications/Realm.app");
    // A dev run of the raw Electron binary has no .app component — reveal it rather than nothing.
    expect(appBundlePath("/repo/node_modules/electron/dist/electron")).toBe("/repo/node_modules/electron/dist/electron");
  });
});

describe("macHostName — the app macOS will actually name", () => {
  it("packaged: the app's own name, which is what the bundle is called too", () => {
    expect(macHostName({ appName: "Realm", bundlePath: "/Applications/Realm.app", packaged: true })).toBe("Realm");
  });

  it("dev: the BUNDLE's name — macOS says “Electron”, not the package name the app answers with (the named mutant: sending the user hunting for a “@realm/desktop” row that will never exist)", () => {
    expect(macHostName({
      appName: "@realm/desktop",
      bundlePath: "/repo/node_modules/.pnpm/electron@45.0.0/node_modules/electron/dist/Electron.app",
      packaged: false,
    })).toBe("Electron");
  });

  it("dev with no .app to read: falls back to the app name rather than to an empty label", () => {
    expect(macHostName({ appName: "@realm/desktop", bundlePath: "/repo/node_modules/electron/dist/electron", packaged: false })).toBe("@realm/desktop");
  });
});

describe("the Full Disk Access row's wording", () => {
  it("names the app that is actually in the list, instead of quoting doctor's “your terminal app”", () => {
    const detail = row(macAccessRows(allGranted({ fullDiskAccess: "denied" }), { hostName: "Realm" }), "fullDiskAccess").detail;
    expect(detail).toContain("switch Realm on");
    // The mutant this exists to kill: sending the user hunting for a Terminal entry.
    expect(detail).not.toMatch(/terminal/i);
    expect(detail).toContain("Full Disk Access");
  });

  it("uses the dev host's name too — the row has to match whatever System Settings will show", () => {
    expect(row(macAccessRows(allGranted(), { hostName: "Electron" }), "fullDiskAccess").detail).toContain("switch Electron on");
  });

  it("defaults to Realm when no host name is supplied, never to an empty name", () => {
    expect(row(macAccessRows(allGranted()), "fullDiskAccess").detail).toContain("switch Realm on");
  });

  it("overrides ONLY that row — every other row still quotes mac doctor verbatim", () => {
    const rows = macAccessRows([entry("automation:Mail", "notRequested", "Run any `mac mail` command.")], { hostName: "Realm" });
    expect(row(rows, "automation:Mail").detail).toBe("Run any `mac mail` command.");
  });
});
