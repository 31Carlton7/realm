/** A fork's or side chat's result as its source received it (`ForkService.mergeBack` on the server). */
export type MergeBackNote = { what: "fork" | "side chat"; title: string; note: string; firstLine: string };

const MERGE_BACK = /^Everything between the (agent-output-[0-9a-f]+) markers is the result a (fork|side chat) brought back\.[^\n]*\n<<<\1\n([\s\S]*)\n\1>>>$/;

/**
 * The note in a merged-back message, or null for any other message. The header inside the fence has
 * to name the session the message is from, so a fork cannot pass its note off as another's.
 */
export function mergeBackNote(text: string, from: { title: string }): MergeBackNote | null {
  const m = MERGE_BACK.exec(text);
  if (!m) return null;
  const what = m[2] as MergeBackNote["what"];
  const head = `From ${what} ${from.title}:\n\n`;
  if (!m[3]!.startsWith(head)) return null;
  const note = m[3]!.slice(head.length);
  return { what, title: from.title, note, firstLine: note.trim().split("\n", 1)[0]! };
}
