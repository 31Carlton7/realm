import { describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import { AgentViewThemeSchema } from "@realm/contracts";
import { agentViewDocument, scriptLiteral } from "./agent-view";

const theme = AgentViewThemeSchema.parse({ mode: "dark", variables: { "--bg": "#111" } });
const hostile = { own: { note: "</script><script>parent.postMessage('x','*')</script>", c: "<!-- <script>", line: "a\u2028b\u2029c", amp: "&lt;" } };

describe("the state a view saved, served back into its page", () => {
  it("cannot end the script element, open a comment in it, or break its line", () => {
    const page = agentViewDocument("<p>v</p>", theme, hostile);
    const head = page.slice(0, page.indexOf("</head>"));
    // One script in the head, and it closes only where Realm closes it.
    expect(head.toLowerCase().split("</script").length).toBe(2);
    expect(head).not.toContain("<!--");
    expect(head).not.toMatch(/[\u2028\u2029]/);
  });

  it("reads back as the same value", () => {
    expect(runInNewContext(`(${scriptLiteral(hostile)})`)).toEqual(hostile);
    expect(runInNewContext(`(${scriptLiteral(null)})`)).toBeNull();
  });

  it("is in the page only when there is some", () => {
    expect(agentViewDocument("<p>v</p>", theme)).toContain("const saved = null;");
    expect(agentViewDocument("<p>v</p>", theme, { controls: { b: "12" } })).toContain('const saved = {"controls":{"b":"12"}};');
  });

  it("never keeps a password or a file input, and keeps controls only by id", () => {
    const page = agentViewDocument("", theme);
    expect(page).toContain('!["password", "file", "hidden"].includes(el.type)');
    expect(page).toContain("!!el.id &&");
  });
});
