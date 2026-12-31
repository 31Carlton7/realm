import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { FILE_MARK_IDS, FenceMark, FileMark, fenceMark, fileIconFor, fileMarkId } from "./file-icon";

const VENDORED = import.meta.glob<string>("../assets/file-icons/*.svg", { query: "?raw", import: "default", eager: true });

describe("fileMarkId", () => {
  it("reads the whole name before the extension", () => {
    expect(fileMarkId("/x/package.json")).toBe("nodejs");
    expect(fileMarkId("/x/data.json")).toBe("json");
    expect(fileMarkId("/x/README.md")).toBe("readme");
    expect(fileMarkId("/x/notes.md")).toBe("markdown");
    expect(fileMarkId("/x/Dockerfile")).toBe("docker");
    expect(fileMarkId("/x/tsconfig.node.json")).toBe("tsconfig");
    expect(fileMarkId("/x/vite.config.mts")).toBe("vite");
    expect(fileMarkId("/x/vitest.config.ts")).toBe("vitest");
    expect(fileMarkId("/x/.env.local")).toBe("tune");
    expect(fileMarkId("/x/pnpm-lock.yaml")).toBe("pnpm");
  });

  it("then the extension, a .ts the TS square and a .tsx React's", () => {
    expect(fileMarkId("a/b/server.ts")).toBe("typescript");
    expect(fileMarkId("App.tsx")).toBe("react_ts");
    expect(fileMarkId("main.PY")).toBe("python");
    expect(fileMarkId("deck.key")).toBeNull(); // Keynote on a Mac, not a key — no mark beats a wrong one
    expect(fileMarkId("mystery.qqq")).toBeNull();
  });

  it("tells each kind of file a documents tab can hold by its own mark", () => {
    const marks = Object.fromEntries(["shot.png", "clip.mov", "paper.pdf", "take.mp3", "server.ts", "main.rs",
      "budget.csv", "bundle.zip", "notes.md", "log.txt"].map((p) => [p, fileMarkId(p)]));
    expect(marks).toEqual({
      "shot.png": "image", "clip.mov": "video", "paper.pdf": "pdf", "take.mp3": "audio", "server.ts": "typescript",
      "main.rs": "rust", "budget.csv": "table", "bundle.zip": "zip", "notes.md": "markdown", "log.txt": "document",
    });
  });

  it("every mark the tables can name is a file in the vendored set", () => {
    const have = new Set(Object.keys(VENDORED).map((p) => p.split("/").pop()!.replace(/\.svg$/, "")));
    expect(FILE_MARK_IDS.filter((id) => !have.has(id))).toEqual([]);
  });
});

describe("FileMark", () => {
  it("draws the logo as a picture with no name of its own", () => {
    const { container } = render(<FileMark path="server.ts" size={20} />);
    const mark = container.querySelector(".file-mark")!;
    expect(mark.getAttribute("data-mark")).toBe("typescript");
    const img = mark.querySelector("img")!;
    expect(img.getAttribute("alt")).toBe("");
    expect(img.getAttribute("width")).toBe("20");
  });

  it("carries the light-ground drawing beside the dark one where the set has one", () => {
    const { container } = render(<FileMark path="next.config.js" size={20} />);
    expect(container.querySelector(".file-mark")!.hasAttribute("data-has-light")).toBe(true);
    expect(container.querySelectorAll(".file-mark img")).toHaveLength(2);
  });

  it("is a folder when told so, whatever the name says", () => {
    const { container } = render(<FileMark path="photos.png" folder size={20} />);
    expect(container.querySelector(".file-mark")!.getAttribute("data-mark")).toBe("folder");
  });

  it("falls back to Realm's glyph for its type where the set has nothing", () => {
    const { container } = render(<FileMark path="mystery.qqq" size={16} />);
    expect(container.querySelector(".file-mark")!.hasAttribute("data-glyph")).toBe(true);
    expect(container.querySelector(".file-mark svg")).not.toBeNull();
  });

  it("draws a board as a board, not as the file it falls back to", () => {
    const glyph = (path: string) => render(<FileMark path={path} size={16} />).container.querySelector("[data-glyph] svg")?.innerHTML;
    expect(glyph("boards/launch.board")).toBeTruthy();
    expect(glyph("boards/launch.board")).not.toBe(glyph("mystery.qqq"));
    expect(fileIconFor("boards/launch.board")).toBe("board");
  });
});

describe("fenceMark", () => {
  it("finds a fence's logo by the language's name or by its extension", () => {
    // THE mutants: the word read only as a file name (```python finds nothing), or only as a grammar.
    for (const [fence, id] of [["python", "python"], ["py", "python"], ["typescript", "typescript"], ["ts", "typescript"],
      ["json", "json"], ["sh", "console"], ["bash", "console"], ["shell", "console"], ["Dockerfile", "docker"], ["graphql", "graphql"]] as const) {
      expect(fenceMark(fence)?.id, fence).toBe(id);
      expect(fenceMark(fence)?.src, fence).toBeTruthy();
    }
  });
  it("has none for a word the set does not draw, nor for no word", () => {
    expect(fenceMark("mermaidish")).toBeNull();
    expect(fenceMark("objectivec")).toBeNull();
    expect(fenceMark("")).toBeNull();
    expect(fenceMark("constructor")).toBeNull();
  });
  it("draws the logo with no name of its own, and the </> glyph where there is no logo", () => {
    const { container } = render(<><FenceMark fence="py" /><FenceMark fence="mermaidish" /></>);
    const [logo, glyph] = [...container.children];
    expect(logo).toHaveAttribute("data-mark", "python");
    expect(logo?.querySelector("img")).toHaveAttribute("alt", "");
    expect(glyph?.matches("svg.md-code-mark")).toBe(true);
  });
});
