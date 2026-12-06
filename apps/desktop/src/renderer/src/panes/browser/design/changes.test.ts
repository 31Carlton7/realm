import { describe, expect, it } from "vitest";
import { changeRequest, changesCss, isLocalPage } from "./changes";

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
    expect(changeRequest(changes)).toBe("Make these design changes to it in the source:\n- Corner radius: 10 → Full\n- Text: Get started → Start free trial");
    expect(changesCss("main > a", changes)).toBe('main > a {\n  border-radius: 9999px;\n  /* text: "Start free trial" */\n}');
  });
});
