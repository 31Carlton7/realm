import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { shippedLibrariesDir } from "../library";

const run = promisify(execFile);

/** A font Realm carries itself, written into an import that uses it so the page draws it on any computer. */
export type CarriedFont = { family: string; file: string; name: string };

/** Inter, from the web kit Realm ships. Open (SIL OFL), so it may travel with a board. */
export function carriedFonts(shipped = shippedLibrariesDir()): CarriedFont[] {
  const file = shipped ? join(shipped, "web", "assets", "InterVariable.woff2") : null;
  return file && existsSync(file) ? [{ family: "Inter", file, name: "InterVariable.woff2" }] : [];
}

/** The `@font-face` for a carried font, at `url` relative to the stylesheet or page that holds it. */
export const fontFace = (font: CarriedFont, url: string): string =>
  `@font-face { font-family: '${font.family}'; font-style: normal; font-weight: 100 900; font-display: block; src: url(${url}) format("woff2"); }`;

/**
 * The font families this computer can draw a page in, by the names Figma gives: the ones Realm carries,
 * and the ones installed. A Mac is asked once (`system_profiler` takes seconds) and the answer kept for
 * as long as the server runs; Linux asks fontconfig. Windows has no quick list, so there only Realm's
 * own fonts count, and text in any other comes in as Figma's picture of it: it looks right, but its
 * words cannot be edited.
 */
export class Fonts {
  private known: Promise<ReadonlySet<string>> | null = null;
  /** Whether the answer is in, so an import can say it is waiting for it. */
  ready = false;

  constructor(private readonly installed: () => Promise<string[]> = installedFamilies, private readonly carried = carriedFonts) {}

  /** Starts the question, if it was not asked yet, so the answer is ready by the time an import needs it. */
  families(): Promise<ReadonlySet<string>> {
    this.known ??= this.installed()
      .catch(() => [] as string[])
      .then((names) => {
        this.ready = true;
        return new Set([...this.carried().map((f) => f.family), ...names]);
      });
    return this.known;
  }
}

async function installedFamilies(): Promise<string[]> {
  if (process.platform === "darwin") {
    const { stdout } = await run("/usr/sbin/system_profiler", ["SPFontsDataType", "-json"], { maxBuffer: 256 * 1024 * 1024, timeout: 120_000 });
    return macFamilies(stdout);
  }
  if (process.platform === "linux") {
    const { stdout } = await run("fc-list", ["--format", "%{family}\\n"], { maxBuffer: 64 * 1024 * 1024, timeout: 30_000 });
    return stdout.split("\n").flatMap((line) => line.split(",")).map((f) => f.trim()).filter(Boolean);
  }
  return [];
}

/** The families in `system_profiler SPFontsDataType -json`. */
export function macFamilies(json: string): string[] {
  const data = JSON.parse(json) as { SPFontsDataType?: { typefaces?: { family?: unknown }[] }[] };
  const out = new Set<string>();
  for (const file of data.SPFontsDataType ?? []) {
    for (const face of file.typefaces ?? []) if (typeof face.family === "string" && face.family) out.add(face.family);
  }
  return [...out];
}
