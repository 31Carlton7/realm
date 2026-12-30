import { describe, expect, it } from "vitest";
import { PICK_UP_LABEL, PLAIN_ASKS, READ_PROJECT, askTitle, firstAsks, pickUpDraft } from "./first-asks";

const latest = { sessionId: "01JSESSION", title: "Fix the login redirect" };
const labels = (input: Parameters<typeof firstAsks>[0]) => firstAsks(input).map((a) => a.label);

describe("firstAsks", () => {
  it("is always three, in order, dropping from the end", () => {
    expect(labels({ latest: null, folderPicked: false })).toEqual(PLAIN_ASKS);
    expect(labels({ latest: null, folderPicked: true })).toEqual([READ_PROJECT, PLAIN_ASKS[0], PLAIN_ASKS[1]]);
    expect(labels({ latest, folderPicked: false })).toEqual([PICK_UP_LABEL, PLAIN_ASKS[0], PLAIN_ASKS[1]]);
    expect(labels({ latest, folderPicked: true })).toEqual([PICK_UP_LABEL, READ_PROJECT, PLAIN_ASKS[0]]);
  });

  it("joins a late import at the head and keeps the count, so the row does not grow", () => {
    const before = firstAsks({ latest: null, folderPicked: true });
    const after = firstAsks({ latest, folderPicked: true });
    expect(after).toHaveLength(before.length);
    expect(after[0]!.id).toBe("pick-up");
    expect(after.slice(1).map((a) => a.id)).toEqual(before.slice(0, 2).map((a) => a.id));
  });

  it("names the session on the ask, and its id in the request so the agent can read it", () => {
    const [pick] = firstAsks({ latest, folderPicked: false });
    expect(pick!.detail).toBe("Fix the login redirect");
    expect(pick!.draft).toContain(`"Fix the login redirect"`);
    expect(pick!.draft).toContain("session 01JSESSION");
    expect(pick!.draft).toMatch(/where it stands and what's next/);
  });

  it("fills the prompter with the plain asks' own words", () => {
    for (const ask of firstAsks({ latest: null, folderPicked: false })) expect(ask.draft).toBe(ask.label);
  });
});

describe("askTitle", () => {
  it("keeps the first line of a title, trimmed, in plain words", () => {
    expect(askTitle("  Fix the login redirect  \n\nand then the tests")).toBe("Fix the login redirect");
    expect(askTitle("\n\n  Second line wins when the first is empty")).toBe("Second line wins when the first is empty");
    expect(askTitle("Make the **header** sticky")).toBe("Make the header sticky");
    expect(askTitle("tab\there")).toBe("tab here");
  });

  it("refuses what reads as a path or a command", () => {
    for (const raw of ["/Users/me/project/src/index.ts", "~/Desktop/notes.md", "./scripts/run.sh", "look at src/app/page.tsx please",
      "C:\\Users\\me\\file.txt", "$ npm run build", "npm run test", "git push origin main", "/compact", "cd ~/work && make", "make test"]) {
      expect(askTitle(raw), raw).toBeNull();
    }
  });

  it("keeps a plain sentence with a slash in it", () => {
    expect(askTitle("Compare A/B results")).toBe("Compare A/B results");
  });

  it("clips a long title on one line", () => {
    const title = askTitle("word ".repeat(40))!;
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title.endsWith("…")).toBe(true);
  });

  it("is empty for nothing", () => {
    expect(askTitle("   \n  ")).toBeNull();
  });
});

describe("pickUpDraft", () => {
  it("leaves a title that reads as a path out of the request too", () => {
    const draft = pickUpDraft({ sessionId: "01JX", title: "/Users/me/secret/plan.md" });
    expect(draft).not.toContain("/Users");
    expect(draft).toContain("my last one");
    expect(draft).toContain("session 01JX");
  });

  it("puts a multi-line title on one line", () => {
    expect(pickUpDraft({ sessionId: "01JX", title: "Ship it\nrm -rf /" })).not.toContain("\n");
  });
});
