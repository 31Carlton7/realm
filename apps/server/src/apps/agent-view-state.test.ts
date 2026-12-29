import { describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import { AgentViewThemeSchema } from "@realm/contracts";
import { agentViewPage, scriptLiteral } from "./agent-view";
import { AppViewService } from "./service";

const theme = AgentViewThemeSchema.parse({ mode: "dark", variables: { "--bg": "#111" } });
const hostile = { own: { note: "</script><script>parent.postMessage('x','*')</script>", c: "<!-- <script>", line: "a\u2028b\u2029c", amp: "&lt;" } };

describe("the state a view saved, served back into its page", () => {
  it("cannot end the script element, open a comment in it, or break its line", () => {
    const page = agentViewPage("<p>v</p>", theme, hostile).html;
    const head = page.slice(0, page.indexOf("</head>"));
    // One script in the head, opened and closed only where Realm does.
    expect(head.toLowerCase().split("<script").length).toBe(2);
    expect(head.toLowerCase().split("</script").length).toBe(2);
    expect(head).not.toContain("<!--");
    expect(head).not.toMatch(/[\u2028\u2029]/);
  });

  it("reads back as the same value", () => {
    expect(runInNewContext(`(${scriptLiteral(hostile)})`)).toEqual(hostile);
    expect(runInNewContext(`(${scriptLiteral(null)})`)).toBeNull();
  });

  it("is in the page only when there is some", () => {
    expect(agentViewPage("<p>v</p>", theme).html).toContain("const saved = null;");
    expect(agentViewPage("<p>v</p>", theme, { controls: { b: "12" } }).html).toContain('const saved = {"controls":{"b":"12"}};');
  });

  it("carries the response's nonce on Realm's script only, never in the state", () => {
    const { html, csp } = agentViewPage("<p>v</p>", theme, { own: { nonce: "x" } });
    const nonce = /'nonce-([^']+)'/.exec(csp)![1]!;
    expect(html).toContain(`<script nonce="${nonce}">`);
    expect(html.split(nonce).length).toBe(2);
  });

  it("never keeps a password or a file input, and keeps controls only by id", () => {
    const page = agentViewPage("", theme).html;
    expect(page).toContain('!["password", "file", "hidden"].includes(el.type)');
    expect(page).toContain("!!el.id &&");
  });
});

describe("the page handed to the phone rather than served", () => {
  const service = (state: unknown) => new AppViewService({ agentViews: { get: () => (state === undefined ? null : { ref: "r", title: "t", source: "s", state }) } } as never);
  const place = { sessionId: "s1", viewId: "m:0:00000000" };

  it("is the served page, with the view's kept state in it, under the policy for its own nonce", () => {
    const { html, csp, kept } = service({ controls: { b: "12" } }).agentViewPage("<p>v</p>", theme, place);
    expect(kept).toBe(true);
    expect(html).toContain('const saved = {"controls":{"b":"12"}};');
    expect(html).toContain(`<script nonce="${/'nonce-([^']+)'/.exec(csp)![1]!}">`);
    expect(csp).toContain("connect-src 'none'");
  });

  it("starts empty for a view with nothing kept, and for no place at all", () => {
    expect(service(undefined).agentViewPage("<p>v</p>", theme, place)).toMatchObject({ kept: false });
    expect(service({ own: 1 }).agentViewPage("<p>v</p>", theme).html).toContain("const saved = null;");
  });
});
