import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { ToolImages, type ToolImageFs } from "./tool-images";

/** Every disk call recorded, nothing touched. */
function fakeFs(fail?: "write" | "remove") {
  const calls: string[] = [];
  const fs: ToolImageFs = {
    mkdir: (dir) => { calls.push(`mkdir ${dir}`); },
    write: (path, data) => { if (fail === "write") throw new Error("disk full"); calls.push(`write ${path} ${data.toString("base64")}`); },
    remove: (dir) => { if (fail === "remove") throw new Error("busy"); calls.push(`remove ${dir}`); },
  };
  return { fs, calls };
}

describe("ToolImages", () => {
  it("saves a picture as <root>/<session>/<toolUseId>-<n>.<ext>, its bytes decoded", () => {
    const { fs, calls } = fakeFs();
    const save = new ToolImages("/home/tool-images", fs).saver("01SESSION");
    expect(save({ toolUseId: "toolu_1", index: 0, mime: "image/png", data: "iVBORw0K" })).toBe("/home/tool-images/01SESSION/toolu_1-0.png");
    expect(save({ toolUseId: "toolu_1", index: 1, mime: "image/jpeg", data: "/9j/" })).toBe("/home/tool-images/01SESSION/toolu_1-1.jpg");
    expect(calls).toEqual([
      "mkdir /home/tool-images/01SESSION", "write /home/tool-images/01SESSION/toolu_1-0.png iVBORw0K",
      "mkdir /home/tool-images/01SESSION", "write /home/tool-images/01SESSION/toolu_1-1.jpg /9j/",
    ]);
  });

  it("saves nothing for an id that could leave the folder, or a type no reader decodes", () => {
    const { fs, calls } = fakeFs();
    const images = new ToolImages("/home/tool-images", fs);
    expect(images.saver("../other")({ toolUseId: "t", index: 0, mime: "image/png", data: "" })).toBeNull();
    expect(images.saver("s")({ toolUseId: "../../x", index: 0, mime: "image/png", data: "" })).toBeNull();
    expect(images.saver("s")({ toolUseId: "t", index: 0, mime: "image/svg+xml", data: "" })).toBeNull();
    images.forget("..");
    images.forget("");
    expect(calls).toEqual([]);
  });

  it("removes only the session's own folder, and a failure to write or remove is not the turn's failure", () => {
    const { fs, calls } = fakeFs();
    new ToolImages("/home/tool-images", fs).forget("01SESSION");
    expect(calls).toEqual(["remove /home/tool-images/01SESSION"]);
    expect(new ToolImages("/r", fakeFs("write").fs).saver("s")({ toolUseId: "t", index: 0, mime: "image/png", data: "" })).toBeNull();
    expect(() => new ToolImages("/r", fakeFs("remove").fs).forget("s")).not.toThrow();
  });

  // Real files, written and deleted: on a GitHub runner only, never on a developer's Mac.
  it.runIf(process.env.GITHUB_ACTIONS === "true")("writes the file and removes the folder on a real disk", () => {
    const root = join(tempDir("realm-tool-images-"), "tool-images");
    const images = new ToolImages(root);
    const path = images.saver("s1")({ toolUseId: "t", index: 0, mime: "image/png", data: Buffer.from("png").toString("base64") })!;
    const other = images.saver("s2")({ toolUseId: "t", index: 0, mime: "image/png", data: "" })!;
    expect(readFileSync(path, "utf8")).toBe("png");
    images.forget("s1");
    expect(existsSync(join(root, "s1"))).toBe(false);
    expect(existsSync(other)).toBe(true);
  });
});
