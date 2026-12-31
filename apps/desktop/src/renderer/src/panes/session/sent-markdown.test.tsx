import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { teammateIconSvg } from "@realm/ui";
import type { MentionRef, Teammate } from "@realm/contracts";
import { teammate } from "../../state/store.test-fakes";
import { chipToken, type ChipLookContext } from "./chip-look";
import { teammateHandles } from "./teammate-mentions";
import { Transcript } from "./Transcript";
import type { Block, Transcript as TranscriptModel } from "./transcript-model";

afterEach(cleanup);

const model = (blocks: Block[]): TranscriptModel =>
  ({ blocks, run: null, pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, feedback: {}, summary: null, promptHint: null }) as TranscriptModel;

const TEAM: Teammate[] = [
  teammate("t1", "s1", { handle: "polish", icon: { shape: "cloud", color: "pink" } }),
  teammate("t2", "s1", { handle: "captain", lead: true, icon: { shape: "hexagon", color: "teal" } }),
];

function send(text: string, opts: { refs?: MentionRef[]; mentionIds?: string[] } = {}) {
  render(<Transcript sessionStatus="idle" onDecide={() => {}} teammates={TEAM} mentionIds={opts.mentionIds ?? ["mac"]}
    transcript={model([{ kind: "user", text, ts: 0, ...(opts.refs ? { refs: opts.refs } : {}) }])} />);
  return document.querySelector<HTMLElement>(".msg-user")!;
}

/** The rule `teammate-mentions.ts` wrote for one teammate, as the stylesheet holds it. */
const ruleFor = (id: string) => [...document.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n")
  .split("\n").filter((r) => r.includes(`[data-teammate="${id}"]`));
const picture = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

describe("your own message, drawn as markdown", () => {
  it("draws a quote holding a numbered list with bold, then the words after it, with no marker showing", () => {
    const bubble = send([
      "> The first version could be:", ">", "> 1. **Detect** idle folders.", "> 2. **Save** the parts that differ.", ">",
      "> The pitch is **\"never lose a folder again.\"**", "", "How valuable is this?",
    ].join("\n"));
    const quote = bubble.querySelector("blockquote")!;
    expect([...quote.querySelectorAll("ol > li")].map((li) => li.textContent)).toEqual(["Detect idle folders.", "Save the parts that differ."]);
    expect([...quote.querySelectorAll("strong")].map((b) => b.textContent)).toEqual(["Detect", "Save", "\"never lose a folder again.\""]);
    expect(quote.nextElementSibling?.textContent).toBe("How valuable is this?");
    expect(bubble.textContent).not.toMatch(/>|\*\*/);
  });

  it("draws inline code and a fence with its head and Copy, and keeps the person's line breaks", () => {
    const bubble = send("Run `pnpm live` then\nthis:\n\n```ts\nconst a = 1;\n```");
    expect(bubble.querySelector("p code")?.textContent).toBe("pnpm live");
    expect(bubble.querySelector("p br")).not.toBeNull();
    const block = bubble.querySelector(".md-code")!;
    expect(block.querySelector(".md-code-lang")?.textContent).toBe("TypeScript");
    expect(block.querySelector("button.md-copy")).not.toBeNull();
    expect(block.querySelector("pre")?.textContent).toBe("const a = 1;\n");
  });

  it("shows a tag the person typed as the characters they typed", () => {
    expect(send("Use <Composer> and <b>this</b>").textContent!.trim()).toBe("Use <Composer> and <b>this</b>");
  });

  it("draws a bare URL to a known app as its token with the app's mark, and any other URL as a plain link", () => {
    const bubble = send("See https://github.com/acme/realm/pull/42 and https://example.com/a");
    const token = bubble.querySelector<HTMLAnchorElement>("a.msg-token")!;
    expect(token.getAttribute("href")).toBe("https://github.com/acme/realm/pull/42");
    expect(token.getAttribute("data-service")).toBe("github");
    expect(token.querySelector("svg.msg-token-mark")).not.toBeNull();
    expect(token.textContent).not.toContain("https://");
    const plain = [...bubble.querySelectorAll("a")].find((a) => a !== token)!;
    expect(plain.getAttribute("href")).toBe("https://example.com/a");
    expect(plain.classList.contains("msg-token")).toBe(false);
  });

  it("marks what it names in the text, never in code or a link", () => {
    const bubble = send("Ask @mac, not `@mac`, and see [@mac](https://example.com)\n\n```\n@mac\n```");
    const tokens = [...bubble.querySelectorAll(".msg-token")];
    expect(tokens.map((t) => t.textContent)).toEqual(["@mac"]);
    expect(tokens[0]!.closest("code, pre, a")).toBeNull();
    expect(bubble.querySelector("p code")?.textContent).toBe("@mac");
    expect(bubble.querySelector("pre")?.textContent).toBe("@mac\n");
  });

  it("keeps a named file whole when its name holds markdown's own marks", () => {
    const bubble = send("Read @[src/__init__.py] & <b>, **then** @[a*b.ts] and @[c*d.ts]");
    expect([...bubble.querySelectorAll(".msg-token-name")].map((t) => t.textContent)).toEqual(["src/__init__.py", "a*b.ts", "c*d.ts"]);
    expect([...bubble.querySelectorAll("strong")].map((b) => b.textContent)).toEqual(["then"]);
    expect(bubble.querySelector("em, b")).toBeNull();
    expect(bubble.textContent).toContain("& <b>, then");
  });

  it("leaves a link after an @ a link, and a name in code the characters typed", () => {
    const bubble = send("Ask @[docs](https://example.com/docs) about `@[src/__init__.py]`");
    expect(bubble.querySelector("a")?.getAttribute("href")).toBe("https://example.com/docs");
    expect(bubble.querySelector(".msg-token")).toBeNull();
    expect(bubble.querySelector("p code")?.textContent).toBe("@[src/__init__.py]");
  });

  it("copies and quotes the text as typed, markers and all", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const text = "> **Detect** it\n\nThen `go` @polish";
    send(text);
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    expect(writeText).toHaveBeenCalledWith(text);
  });
});

describe("a teammate named in your message or a reply", () => {
  it("wears that teammate's own icon, the Lead's star included, set once per teammate for each face", () => {
    const bubble = send("Ask @polish and @captain, not @nobody.");
    const tokens = [...bubble.querySelectorAll<HTMLElement>("[data-teammate]")];
    expect(tokens.map((t) => [t.dataset.teammate, t.textContent])).toEqual([["t1", "@polish"], ["t2", "@captain"]]);
    const [dark, light] = ruleFor("t2");
    expect(dark).toContain(picture(teammateIconSvg({ shape: "hexagon", color: "teal" }, 14, true, "dark")));
    expect(light).toContain(':root[data-mode="light"]');
    expect(light).toContain(picture(teammateIconSvg({ shape: "hexagon", color: "teal" }, 14, true, "light")));
    expect(ruleFor("t1")[0]).toContain(picture(teammateIconSvg({ shape: "cloud", color: "pink" }, 14, false, "dark")));
    // Nobody's handle stays the words the person wrote.
    expect(bubble.textContent).toContain("not @nobody.");
  });

  it("is the same token where the message picked the teammate from the list", () => {
    const bubble = send("Hand it to @[polish]", { refs: [{ kind: "role", label: "polish", roleId: "t1", sessionId: "home1", delivered: true }] });
    const token = bubble.querySelector<HTMLElement>("[data-teammate]")!;
    expect(token.dataset.teammate).toBe("t1");
    expect(token.querySelector(".msg-token-sigil")?.textContent).toBe("@");
    expect(token.querySelector(".msg-token-name")?.textContent).toBe("polish");
    expect(token.querySelector("svg")).toBeNull();
  });

  it("draws the teammate's icon in its own colours for each face", () => {
    const svg = teammateIconSvg({ shape: "circle", color: "red" }, 14, false, "dark");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="14" height="14"/);
    expect(svg).not.toBe(teammateIconSvg({ shape: "circle", color: "red" }, 14, false, "light"));
    expect(svg).not.toContain("<mask");
    expect(teammateIconSvg({ shape: "circle", color: "red" }, 14, true, "dark")).toContain("<mask");
  });
});

describe("the prompter's chip, drawn as the message draws the same token", () => {
  const cx = (refs: MentionRef[] = []): ChipLookContext => ({
    mentionIds: ["mac"], refs: new Map(refs.map((r) => [r.label, r])), appIcons: {}, handles: teammateHandles(TEAM),
    links: new Map([["Thread 10:42", { label: "Thread 10:42", url: "https://acme.slack.com/archives/C1/p1712345678123456", service: "slack" as const }]]),
    commandIcon: (id) => (id === "goal" ? "target" : null), appBlocked: false,
  });
  const role = (label: string, roleId: string): MentionRef => ({ kind: "role", label, roleId, sessionId: "home1", delivered: true });

  it("is the message's token for a teammate: its own icon, the Lead's star in the picture, and its name", () => {
    const sent = send("Hand it to @[polish] and @[captain]", { refs: [role("polish", "t1"), role("captain", "t2")] });
    const fromMessage = [...sent.querySelectorAll<HTMLElement>(".msg-token")].map((t) => [t.dataset.teammate, t.textContent]);
    const chips = ["polish", "captain"].map((name, i) => chipToken(document, `@[${name}]`, "element", cx([role(name, `t${i + 1}`)])));
    expect(chips.map((t) => [t.dataset.teammate, t.textContent])).toEqual(fromMessage);
    expect(chips[0]!.querySelector(".msg-token-sigil")).toHaveAttribute("aria-hidden", "true");
    expect(chips[0]!.querySelector(".msg-token-sigil")).toHaveClass("chip-mark");
    expect(ruleFor("t2").join("\n")).toContain(picture(teammateIconSvg(TEAM[1]!.icon, 14, true, "dark")));
    expect(chips.every((t) => !t.hasAttribute("tabindex") && !t.hasAttribute("data-chip"))).toBe(true);
  });

  it("falls back to the generic mark for a teammate since deleted", () => {
    const chip = chipToken(document, "@[gone]", "element", cx([role("gone", "t9")]));
    expect(chip.dataset.teammate).toBeUndefined();
    expect(chip.querySelector("svg.msg-token-mark")).not.toBeNull();
    expect(chip.querySelector(".msg-token-name")?.textContent).toBe("gone");
  });

  it("names a link by its service and `describeLink` label, and leaves one Realm cannot name its URL", () => {
    const pasted = chipToken(document, "@[Thread 10:42]", "element", cx());
    expect(pasted.dataset.service).toBe("slack");
    expect(pasted.querySelector(".msg-token-name")?.textContent).toBe("Thread 10:42");
    const typed = chipToken(document, "https://github.com/acme/realm/pull/42", "link", cx());
    expect(typed.dataset.service).toBe("github");
    expect(typed.textContent).toBe("acme/realm#42");
    expect(typed.querySelector(".chip-mark")).not.toBeNull();
    const plain = chipToken(document, "https://example.com/a/long/path", "link", cx());
    expect(plain.textContent).toBe("https://example.com/a/long/path");
    expect(plain.querySelector(".chip-mark")).toBeNull();
  });

  it("draws a skill with its spark and a command with its own mark", () => {
    expect(chipToken(document, "@mac", "mention", cx()).getAttribute("data-kind")).toBe("mention");
    const command = chipToken(document, "/goal", "slash", cx());
    expect(command.textContent).toBe("goal");
    expect(command.querySelector(".chip-mark")).not.toBeNull();
  });
});
