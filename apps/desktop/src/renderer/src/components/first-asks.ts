/** One offer under the first session's prompter: what the button says, an optional second line, and
 *  the request a click puts in the prompter. */
export type FirstAsk = { id: string; label: string; detail: string | null; draft: string };

/** The newest conversation setup brought over from another app, as the import reported it. */
export type BroughtOver = { sessionId: string; title: string };

/** For someone who has never asked an agent anything. Each fills the prompter rather than sending. */
export const PLAIN_ASKS: readonly string[] = [
  "Look around this folder and tell me what's in it.",
  "Help me plan the first thing to build here.",
  "Make a simple web page that says hello, and show it to me.",
];

export const PICK_UP_LABEL = "Pick up where I left off";
export const READ_PROJECT = "Read this project and tell me what it does and how to run it.";
const TITLE_MAX = 60;

/* A title from Claude Code, Codex or Cursor is whatever their first message or summary was, so it can
   be a pasted path, a command line or a slash command. None of that goes on a button. A command is
   matched in lower case only, so "Make the header sticky" is a sentence and "make test" is not. */
const PATH = /(^|\s)(~|\.{1,2})?\/\S|[A-Za-z]:\\|\S\/\S+\/\S/;
const COMMAND = /^(\$|>|#!|\/[a-z]|(sudo|cd|ls|git|npm|npx|pnpm|yarn|bun|brew|pip|python3?|node|curl|rm|mv|cp|cat|make|docker|kubectl|ssh|claude|codex)\s)/;

/** A session's title as plain words on one line, clipped, or null where it reads as a path or a command. */
export function askTitle(raw: string): string | null {
  const line = raw.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? "";
  // Control characters and markdown's emphasis and code marks are not words a person typed for a title.
  const plain = line.replace(/[\u0000-\u001f\u007f`*_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!plain || PATH.test(plain) || COMMAND.test(plain)) return null;
  return plain.length > TITLE_MAX ? `${plain.slice(0, TITLE_MAX - 1).trimEnd()}…` : plain;
}

/** What "Pick up where I left off" asks. It names the session's id because an agent reads another
 *  session with `session_read`, which takes the id; the title is there for the person reading the draft. */
export function pickUpDraft(latest: BroughtOver): string {
  const title = askTitle(latest.title);
  const named = title ? `"${title}"` : "my last one";
  return `Pick up where I left off. Read my session ${named} (session ${latest.sessionId}) that Realm brought over, then tell me where it stands and what's next.`;
}

/**
 * The three asks under the first session's prompter, in this order, keeping three by dropping from the
 * end: pick up the newest conversation brought over, when setup brought any; read the project, when
 * the person chose a folder (not one Realm made); then the plain ones.
 */
export function firstAsks({ latest, folderPicked }: { latest: BroughtOver | null; folderPicked: boolean }): FirstAsk[] {
  const asks: FirstAsk[] = [];
  if (latest) asks.push({ id: "pick-up", label: PICK_UP_LABEL, detail: askTitle(latest.title), draft: pickUpDraft(latest) });
  if (folderPicked) asks.push({ id: "project", label: READ_PROJECT, detail: null, draft: READ_PROJECT });
  for (const ask of PLAIN_ASKS) asks.push({ id: ask, label: ask, detail: null, draft: ask });
  return asks.slice(0, 3);
}
