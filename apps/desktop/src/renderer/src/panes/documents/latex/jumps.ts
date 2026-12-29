/**
 * A line number carried from one text of a file to another: from the text the PDF was made from to
 * the text in the editor now, or back. The lines before the first changed one and after the last keep
 * their place (shifted by the lines added or removed between); a line inside the change has no true
 * partner, so it goes to the nearest edge of the change and `exact` is false.
 */
export function mapLine(from: string, to: string, line: number): { line: number; exact: boolean } {
  if (from === to) return { line, exact: true };
  const a = from.split("\n"), b = to.split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  // 1-based: lines 1..head are the same in both, and so are the last `tail` lines.
  if (line <= head) return { line, exact: true };
  if (line > a.length - tail) return { line: Math.max(1, line + b.length - a.length), exact: true };
  return { line: Math.min(Math.max(1, head + 1), b.length), exact: false };
}
