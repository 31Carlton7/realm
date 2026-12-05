import { realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sessionEvent, type TurnDeliverable } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { namedPath, rankDeliverables, skipDeliverable, turnDeliverables } from "./turn-deliverables";

describe("turn deliverables", () => {
  it("ranks the files the reply names first, then by kind before size, then by path for equal sizes", () => {
    const files: TurnDeliverable[] = [
      { path: "big.ts", kind: "code", size: 10_000, change: "made", named: true },
      { path: "z.png", kind: "image", size: 20, change: "changed" },
      { path: "page.html", kind: "html", size: 200, change: "made" },
      { path: "clip.mov", kind: "video", size: 5, change: "made" },
      { path: "a.png", kind: "image", size: 20, change: "made" },
      { path: "deck.pdf", kind: "pdf", size: 10, change: "made" },
      { path: "notes.md", kind: "document", size: 1_000, change: "made" },
      { path: "hero.png", kind: "image", size: 21, change: "made" },
    ];
    expect(rankDeliverables(files).map((file) => file.path)).toEqual([
      "big.ts", "clip.mov", "hero.png", "a.png", "z.png", "deck.pdf", "page.html", "notes.md",
    ]);
  });

  it("reads a named path through the list markers, quotes and prefixes agents add", () => {
    expect([
      "  out/deck.pdf  ", "- out/deck.pdf", "* `out/deck.pdf`", "1. \"out/deck.pdf\"", "<out/deck.pdf>",
      "``out/deck.pdf``", "out/deck.pdf:42", "out/deck.pdf:42:7",
    ].map(namedPath)).toEqual(Array(8).fill("out/deck.pdf"));
    expect(namedPath("file:///Users/me/Launch%20Page.html")).toBe("/Users/me/Launch Page.html");
    expect(namedPath("- launch page.html")).toBe("launch page.html");
    expect(namedPath("   ")).toBe("");
  });

  it("uses successful writes and recent named outputs without a checkpoint", async () => {
    const cwd = realpathSync(tempDir("realm-deliverables-"));
    const from = Date.now();
    for (const name of ["edited.ts", "screen.png", "failed.pdf", "launch page.html", "old.md"]) {
      const path = join(cwd, name);
      writeFileSync(path, "file");
      const seconds = (from + (name === "old.md" ? -10_000 : 500)) / 1_000;
      utimesSync(path, seconds, seconds);
    }
    const call = (toolUseId: string, name: string, input: Record<string, unknown>, details = {}) =>
      sessionEvent("tool_call", { toolUseId, name, input, parentToolUseId: null, ...details });
    const done = (toolUseId: string, isError = false) =>
      sessionEvent("tool_result", { toolUseId, content: "", isError });
    const measured = await turnDeliverables({
      cwd, spaceFolder: null, home: "/home/test", from, to: from + 1_000, changes: null, media: [],
      events: [
        call("codex", "apply_patch", { changes: [{ path: "edited.ts", kind: { type: "update" } }] }), done("codex"),
        call("acp", "Edit screenshot", {}, { kind: "edit", paths: ["screen.png"] }), done("acp"),
        call("claude", "Write", { file_path: "failed.pdf" }), done("claude", true),
        call("missing", "Write", { file_path: "gone.mov" }), done("missing"),
        sessionEvent("assistant_text", { messageId: "reply", text: "```realm-file\n- `launch page.html`\nold.md\n```" }),
      ],
    });
    expect(measured.files.map(({ path, named }) => [path, named])).toEqual([
      [join(cwd, "launch page.html"), true],
      [join(cwd, "screen.png"), undefined],
      [join(cwd, "edited.ts"), undefined],
    ]);
  });

  it("skips dotfiles, hidden folders, dependency and build trees, and lockfiles", () => {
    const candidates = [
      ["node_modules", "dependency", "promo.mp4"], ["app", "dist", "cover.png"],
      ["out", "deck.pdf"], ["build", "index.html"], ["coverage", "index.html"], ["target", "main.rs"],
      [".cache", "fresh.png"], ["src", ".env"], ["src", "signing.pem"],
      ["pnpm-lock.yaml"], ["subproject", "package-lock.json"], ["yarn.lock"], ["go.sum"],
      ["src", "distances.ts"], ["build-notes.md"], ["media", "launch.mp4"],
    ];
    expect(candidates.filter((parts) => !skipDeliverable(join(...parts)))).toEqual([
      ["src", "distances.ts"], ["build-notes.md"], ["media", "launch.mp4"],
    ]);
  });
});
