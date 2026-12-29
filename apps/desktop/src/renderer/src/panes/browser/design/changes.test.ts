import { describe, expect, it } from "vitest";
import { changeRequest, changesCount, changesCss, filesPhrase, isLocalPage } from "./changes";

const changes = [
  { label: "Corner radius", from: "10", to: "Full", edits: [{ prop: "border-radius" as const, value: "9999px" }] },
  { label: "Text", from: "Get started", to: "Start free trial", edits: [{ prop: "text" as const, value: "Start free trial" }] },
];

describe("where design edits can go", () => {
  it("counts only pages served from this machine as local", () => {
    for (const url of ["http://localhost:3000/", "http://app.localhost/", "http://127.0.0.1:5173/x", "http://[::1]:8080/", "file:///tmp/a.html"]) expect(isLocalPage(url), url).toBe(true);
    for (const url of ["https://example.com/", "https://localhost.example.com/", "not a url"]) expect(isLocalPage(url), url).toBe(false);
  });
  it("writes the edits as a change request, and as CSS to copy", () => {
    expect(changeRequest([{ chip: 'a "Get started"', changes }])).toBe("Make these design changes to it in the source:\n- Corner radius: 10 → Full\n- Text: Get started → Start free trial");
    expect(changesCss("main > a", changes)).toBe('main > a {\n  border-radius: 9999px;\n  /* text: "Start free trial" */\n}');
  });
  it("writes several elements' edits as one request, each under the chip that carries it", () => {
    const size = { label: "Font size", from: "40", to: "44", edits: [{ prop: "font-size" as const, value: "44px" }] };
    expect(changeRequest([{ chip: 'a "Get started"', changes }, { chip: "h1", changes: [size] }])).toBe([
      "Make these design changes to them in the source:",
      'a "Get started":', "- Corner radius: 10 → Full", "- Text: Get started → Start free trial",
      "h1:", "- Font size: 40 → 44",
    ].join("\n"));
  });
  it("puts each element's comments after its edits", () => {
    expect(changeRequest([{ chip: "h1", changes: [], comments: ["Feels heavy next to the lede. Try semibold."] }]))
      .toBe("Make these design changes to it in the source:\n- Comment: Feels heavy next to the lede. Try semibold.");
    expect(changeRequest([{ chip: "Button (#trial)", changes, comments: ["Too loud"] }, { chip: "Heading (h1)", changes: [] }])).toBe([
      "Make these design changes to them in the source:",
      "Button (#trial):", "- Corner radius: 10 → Full", "- Text: Get started → Start free trial", "- Comment: Too loud",
      "Heading (h1):",
    ].join("\n"));
  });
  it("counts edits and comments the way the foot says them", () => {
    expect(changesCount(6, 1)).toBe("6 edits and 1 comment");
    expect(changesCount(1, 0)).toBe("1 edit");
    expect(changesCount(0, 2)).toBe("2 comments");
  });
  it("names the files the edits go to, two by name and more by count", () => {
    expect(filesPhrase(["Hero.tsx", null, "Hero.tsx"])).toBe("to Hero.tsx");
    expect(filesPhrase(["Hero.tsx", "Features.tsx"])).toBe("to Hero.tsx and Features.tsx");
    expect(filesPhrase(["A.tsx", "B.tsx", "C.tsx"])).toBe("to 3 files");
    expect(filesPhrase([null])).toBe("");
  });
});
