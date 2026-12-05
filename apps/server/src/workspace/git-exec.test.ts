import { describe, expect, it } from "vitest";
import { homedir } from "node:os";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { gitCapture } from "./git-exec";

describe("gitCapture when git cannot be spawned", () => {
  it("says the folder is missing when cwd does not exist", async () => {
    const gone = join(tempDir("realm-git-exec-"), "gone");
    await expect(gitCapture(gone, ["status"])).rejects.toThrow(new Error(`This space's folder is missing: ${gone}`));
  });

  it("shows the home directory as ~ in the missing folder's path", async () => {
    const gone = join(homedir(), "realm-no-such-folder-1017", "project");
    await expect(gitCapture(gone, ["status"])).rejects.toThrow(new Error("This space's folder is missing: ~/realm-no-such-folder-1017/project"));
  });

  it("says git is not installed when cwd exists", async () => {
    const dir = tempDir("realm-git-exec-");
    await expect(gitCapture(dir, ["status"], { env: { PATH: dir } })).rejects.toThrow(new Error("git isn't installed or isn't on PATH"));
  });
});
