import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = new URL("../", import.meta.url);
const sources = ["Realm/", "RealmActivity/", "RealmShare/", "RealmNotificationService/"].flatMap((dir) =>
  readdirSync(new URL(dir, app), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".swift"))
    .map((path) => ({ path: dir + path, text: readFileSync(new URL(dir + path, app), "utf8") })),
);
const surfaces = sources.find(({ path }) => path === "Realm/Theme/Surfaces.swift")!.text;
const outsideTheme = sources.filter(({ path }) => path !== "Realm/Theme/Surfaces.swift" && path !== "Realm/Theme/Palette.swift");
const lines = (pattern: RegExp, files = outsideTheme) =>
  files.flatMap(({ path, text }) => text.split("\n").flatMap((line, i) => (pattern.test(line) ? [`${path}:${i + 1}: ${line.trim()}`] : [])));

describe("a state's colour on the phone", () => {
  it("draws failures in red and waiting states in orange", () => {
    const tone = surfaces.match(/\nenum Tone \{[\s\S]*?\n}\n/)![0];
    expect([...tone.matchAll(/var (\w+): Color/g)].map((m) => m[1])).toEqual(["agentColor"]);
    expect(tone).toMatch(/case \.waiting:\s*Palette\.orange\b/);
    expect(tone).toMatch(/case \.failed:\s*Palette\.red\b/);
    expect(tone).toMatch(/case \.quiet, \.working, \.done:\s*Theme\.secondary\b/);
  });

  it("comes only through Tone.agentColor: no view names a state hue of its own", () => {
    expect(lines(/Palette\.(orange|orangeTint|green|greenTint|red|redTint)\b/)).toEqual([]);
    expect(lines(/\b(Color|UIColor)\.(red|green|orange|yellow|blue|mint|teal|cyan|purple|pink|indigo|system\w+)\b/)).toEqual([]);
    expect(lines(/(foregroundStyle|foregroundColor|fill|stroke|strokeBorder|background)\(\s*\.(red|green|orange|yellow|blue|mint|teal|cyan|purple|pink|indigo)\b/)).toEqual([]);
  });

  it("uses DiffInk only for diffs", () => {
    const diffs = ["Realm/Views/ChangesViews.swift", "Realm/Views/TranscriptRows.swift"];
    expect(lines(/\bDiffInk\./).filter((line) => !diffs.some((path) => line.startsWith(`${path}:`)))).toEqual([]);
  });
});
