/** A long agent answer of the kinds a transcript streams — headings, prose with links and paths,
 *  lists, fenced code, tables, quotes and callouts — repeated to `bytes`. Shared by the streaming
 *  test and the render benchmark (`scripts/render-bench.test.ts`). */
const SECTION = `## Step {n}: what changed

The renderer now reads \`src/renderer/src/panes/session/Markdown.tsx\` once per block, which keeps
[the docs](https://example.com/docs/{n}) and **bold** text and _emphasis_ where they were.

- First item with \`inline code\`
- Second item
  continued on an indented line
- Third item

1. Numbered one
2. Numbered two

\`\`\`ts
export function step{n}(input: string): number {
  // a comment that is long enough to wrap the highlighter's spans a little
  return input.split("\\n").filter(Boolean).length + {n};
}
\`\`\`

| Column | Value | Notes |
| --- | ---: | --- |
| alpha | {n} | first |
| beta | 2 | second |

> [!NOTE]
> A callout that spans
> two lines.

Setext heading {n}
------------------

A closing paragraph with a path \`apps/desktop/package.json\` and a [link](https://example.com/{n}).

`;

export function streamCorpus(bytes: number): string {
  let out = "# A long answer\n\n";
  for (let n = 1; out.length < bytes; n++) out += SECTION.replaceAll("{n}", String(n));
  return out.slice(0, bytes);
}
