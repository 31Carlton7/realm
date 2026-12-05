import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EmptyState } from "./EmptyState";
import { readStyles } from "../test-utils/read-styles";

const SOURCES = import.meta.glob("../**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const files = Object.entries(SOURCES).filter(([name]) => !name.includes(".test.") && !name.endsWith("/EmptyState.tsx"));

const css = readStyles().replace(/\/\*[\s\S]*?\*\//g, "");

describe("every empty view draws through EmptyState", () => {
  it("scans the renderer", () => {
    expect(files.length).toBeGreaterThan(50);
    expect(files.map(([n]) => n)).toContain("../panes/schedules/SchedulesPage.tsx");
  });

  it("no page or pane builds its own empty layout", () => {
    /* Four layouts for one moment: the Library's bare sentence, Scheduled's centred clock with an
       action, Code review's without one, and the documents pane's dashed tile. THE MUTANT: any one of
       the retired skins back in a component, or a component writing the shared class by hand. */
    const retired = /className="[^"]*\b(pane-empty|pane-empty-tile|page-empty|sched-empty|cr-empty|memory-lib-empty|library-empty|empty-state)[\w-]*/;
    const offenders = files.filter(([, src]) => retired.test(src)).map(([name]) => name);
    expect(offenders).toEqual([]);
  });

  it("no empty state is a dashed frame", () => {
    const dashed = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((m) => /empty/.test(m[1]!) && /dashed/.test(m[2]!))
      .map((m) => m[1]!.trim());
    expect(dashed).toEqual([]);
  });

  it("offers at most one primary action", () => {
    const over: string[] = [];
    for (const [name, src] of files) {
      for (const m of src.matchAll(/<EmptyState\b/g)) {
        const end = src.indexOf("</EmptyState>", m.index);
        const body = src.slice(m.index, end < 0 ? undefined : end);
        if ((body.match(/btn primary/g) ?? []).length > 1) over.push(`${name}:${src.slice(0, m.index).split("\n").length}`);
      }
    }
    expect(over).toEqual([]);
  });
});

/* Each `<EmptyState>` in the source: its title attribute and the words of its caption. The opening
   tag is walked by brace depth because its `actions` hold JSX of their own. */
function emptyStates(src: string) {
  const out: { line: number; title?: string; caption: string[] }[] = [];
  for (const m of src.matchAll(/<EmptyState\b/g)) {
    let i = m.index + m[0].length;
    let depth = 0;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    const tag = src.slice(m.index, i);
    const title = /\btitle="([^"]*)"/.exec(tag)?.[1];
    const caption: string[] = [];
    if (!tag.endsWith("/")) {
      const body = src.slice(i + 1, src.indexOf("</EmptyState>", i));
      let bare = body;
      for (let inner = bare; (inner = bare.replace(/\{[^{}]*\}/g, " ")) !== bare;) bare = inner;
      bare = bare.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      if (bare) caption.push(bare);
      /* A caption chosen in code is each of its string literals in turn. */
      if (body.includes("{")) for (const q of body.matchAll(/"([^"]{2,})"/g)) caption.push(q[1]!);
    }
    out.push({ line: src.slice(0, m.index).split("\n").length, title, caption });
  }
  return out;
}

describe("every empty state reads at a glance", () => {
  /* Two lines at 320 px: the caption's measure is capped there, and 13 px Inter averages about 6.4 px
     an advance, so two lines hold about 100 characters. A longer caption is rewritten, never clamped.
     THE MUTANT: any caller's caption grown past two lines, or a title past five words. */
  const TWO_LINES_AT_320 = Math.floor((2 * 320) / 6.4);

  it("caps the caption's measure at 320 px", () => {
    expect(css).toMatch(/\.empty-state-line\s*\{[^}]*max-width:\s*320px/);
  });

  it("keeps every caption to two lines and every title to five words", () => {
    const long: string[] = [];
    for (const [name, src] of files) {
      for (const e of emptyStates(src)) {
        if (e.title && e.title.split(/\s+/).length > 5) long.push(`${name}:${e.line} title "${e.title}"`);
        for (const c of e.caption) if (c.length > TWO_LINES_AT_320) long.push(`${name}:${e.line} caption "${c}"`);
      }
    }
    expect(long).toEqual([]);
  });
});

describe("EmptyState", () => {
  it("is a glyph, a title, one line and its actions, in that order", () => {
    const { container } = render(
      <EmptyState icon="clock" title="Schedule a task" actions={<button type="button" className="btn primary">New task</button>}>
        Realm starts an agent on the clock you set.
      </EmptyState>,
    );
    const root = container.firstElementChild!;
    expect([...root.children].map((c) => c.getAttribute("class"))).toEqual([
      "empty-state-tile", "empty-state-title", "empty-state-line", "empty-state-actions",
    ]);
    expect(screen.getByRole("heading", { level: 2, name: "Schedule a task" })).toBeInTheDocument();
  });

  it("draws nothing it was not given", () => {
    const { container } = render(<EmptyState role="status">Reading the changed files…</EmptyState>);
    expect(container.querySelectorAll(".empty-state > *")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Reading the changed files…");
  });
});
