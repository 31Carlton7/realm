import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(new URL(`../Realm/Views/${file}.swift`, import.meta.url), "utf8");
const settings = read("SettingsView");
const pair = read("PairView");
const settingsList = settings.slice(settings.indexOf("struct SettingsView: View"), settings.indexOf("private struct PairedMacPage: View"));
const devicePage = settings.slice(settings.indexOf("private struct PairedMacPage: View"), settings.indexOf("private struct ForgetMacSheet: View"));

describe("the paired device in Settings", () => {
  it("shows one linked Mac and opens Add a device from its group", () => {
    expect(settingsList).toMatch(/if let mac = model\.store\.pairedMac \{\s*Section \{\s*NavigationLink\(value: SettingsRoute\.pairedMac\) \{\s*MacHeader\(name: mac\.macName,/);
    expect(settingsList).toContain('Label("Add a device", systemImage: "plus")');
    expect(settingsList).toContain('Text("This Mac")');
    expect(settingsList).toContain("PairView(presentation: .settings)");
    expect(settingsList).not.toMatch(/RelayHost|pairedAt|confirmingForget/);
  });

  it("puts connection details and the Forget decision on the Mac's page", () => {
    expect(settings).toContain("PairedMacPage(mac: mac)");
    expect(devicePage).toContain("RelayHost(host: relayAddress)");
    expect(devicePage).toContain("mac.pairedAt.formatted");
    expect(devicePage).toContain("NavigationLink(value: SettingsRoute.diagnostics)");
    expect(devicePage).toContain("ForgetMacSheet(name: mac.macName");
    expect(devicePage).toContain("model.forgetMac()");
  });

  it("names the Mac being replaced beside the scan and paste options", () => {
    expect(pair).toContain('Label("Scan a pairing code"');
    expect(pair).toContain('Label("Paste the link"');
    expect(pair).toContain('Text("This will replace \\(name) on this iPhone.")');
    expect(pair).toMatch(/let name = model\.store\.pairedMac\?\.macName/);
  });
});
