import { COMMAND_NAME_CHAR, commandKey } from "@realm/contracts";
import type { IconName } from "@realm/ui";

/**
 * A command the prompter can run instead of sending a message.
 *
 * These are not agent commands and must never be mistaken for them: nothing here is transmitted, and
 * running one leaves the draft alone unless the command itself clears it. The `@`-mention beside it
 * goes the other way — a mention becomes part of what the agent is told — which is why the two
 * pickers look alike and are worded differently.
 */
export type SlashCommand = {
  /** The word after the slash, in `COMMAND_NAME_CHAR`s: it is typed, so it has to be typeable. Matched
   *  without regard to case. */
  id: string;
  label: string;
  /** What running it does, in the imperative. Shown beside the name, so it earns its width. */
  hint: string;
  icon: IconName;
  /**
   * Run it, with whatever the user had typed after the command.
   *
   * `/goal ship the release notes` is the reason this takes an argument at all: Enter on it starts
   * the goal, where a command that only knew its own name would make the objective a second step.
   * Most commands ignore it and the prompter keeps it in the draft either way — `/plan look at the
   * auth code` flips the mode and leaves the sentence ready to send.
   */
  run: (rest: string) => void;
  /**
   * This command takes an argument — `/goal <objective>`, or a user command with an argument hint.
   *
   * It changes both ends of the gesture. Picking it from the list ARMS the box (`/review ` with the
   * caret after it) instead of running on nothing, unless `onBare` says what it does alone; and
   * Enter on a draft that starts with it runs the command on the rest of the line instead of
   * sending the line to the agent.
   *
   * The second half is the part that could not be done any other way: the picker closes as soon as
   * the caret leaves the token (`slashQueryAt`, deliberately), so by the time an objective has been
   * typed there is no list left to pick from. Enter is the only gesture still available, and for an
   * argument-taking command it has to mean "run it".
   */
  takesArgument?: boolean;
  /** For an argument-taking command that also means something alone: picking it with nothing typed
   *  after it calls this instead of arming the box. `/goal` alone switches to Goal mode. */
  onBare?: () => void;
  /** A command no agent may run, named as `app_act`'s refusal names it (`data-no-agent`), as a menu row's. */
  noAgent?: string;
};

/** The command a draft is a call to, and its argument — for Enter, which has no picker to consult.
 *  Null unless the draft opens with the name of an argument-taking command. */
export function slashCallIn(text: string, commands: readonly SlashCommand[]): { command: SlashCommand; rest: string } | null {
  const token = openingSlashToken(text);
  if (!token) return null;
  const id = text.slice(1, token.end);
  const command = commands.find((c) => c.takesArgument && commandKey(c.id) === commandKey(id));
  if (!command) return null;
  return { command, rest: text.slice(token.end).replace(/^\s+/, "") };
}

/**
 * The `/`-token the draft opens with, whole: a `.` or `:` at its end stays in it, so `/goal: ship it`
 * names the unknown command `goal:` and goes to the agent as text rather than running `/goal`.
 * (`slashQueryAt` leaves such a stop to the sentence only past the caret, which suits a pick.)
 */
export function openingSlashToken(text: string): { start: 0; end: number } | null {
  if (text[0] !== "/") return null;
  let end = 1;
  while (end < text.length && COMMAND_NAME_CHAR.test(text[end]!)) end++;
  return text[end] === "/" ? null : { start: 0, end };
}

/**
 * The `/`-token governing the caret, if any.
 *
 * A slash opens the list at the start of a word: at the very start of the draft, or right after a
 * space or a newline. Anywhere else it is part of the word before it — a path (`src/renderer`), a URL
 * (`https://`), `and/or`, `1/2` — and a picker that opened there would fire constantly while someone
 * was writing an ordinary sentence. A token followed straight by another slash is a path too
 * (` /Users/me`), and steps aside.
 *
 * Where it sits decides what it can be (`start`): at 0 it may be a command or a skill, anywhere else
 * only a skill, so `/compact` typed mid-sentence never runs — the agents dispatch a command only from
 * the start of a message, and so does the prompter.
 *
 * `end` is one past the token's last character, which may extend beyond the caret: picking replaces
 * the whole token, so a completion in the middle of `/exp|ort` leaves no stray `ort` behind.
 */
export function slashQueryAt(text: string, caret: number): { start: number; end: number; query: string } | null {
  let start = Math.min(caret, text.length);
  while (start > 0 && COMMAND_NAME_CHAR.test(text[start - 1]!)) start--;
  start--;
  if (start < 0 || text[start] !== "/") return null;
  if (start > 0 && !/\s/.test(text[start - 1]!)) return null;
  let end = start + 1;
  while (end < text.length && COMMAND_NAME_CHAR.test(text[end]!)) end++;
  if (text[end] === "/") return null;
  // `.` and `:` belong inside a name (`claude.ui-design`, `git:commit`), but at its end past the caret
  // they are the sentence's: picking in `/desl|. Then` must leave the full stop.
  while (end > caret && end > start + 1 && /[.:]/.test(text[end - 1]!)) end--;
  // The caret has to be inside the token: the scan back from it found the token, so it is; once the
  // user has typed past it — "/export the thing" — they are writing a message, and the picker steps aside.
  return { start, end, query: text.slice(start + 1, caret) };
}

/** Prefix filter over id and label. Prefix rather than substring, unlike the mention picker's: a
 *  command is being TYPED, character by character from its start, and a substring match would keep
 *  offering `/connections` to someone three letters into `/export`. */
export function filterSlashCommands(commands: readonly SlashCommand[], query: string): SlashCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...commands];
  return commands.filter((c) => commandKey(c.id).startsWith(q) || c.label.toLowerCase().startsWith(q));
}

/**
 * The row the `/` list lights by itself, in the order it is drawn: the skills first, then the
 * commands. -1 leaves it unlit, so Enter and Tab keep their ordinary meaning.
 *
 * A command named exactly wins, so `/diff` and Enter opens the diff even when a skill's name holds
 * "diff". Otherwise the first skill when one matched by name (and on a bare `/`), then the first
 * command. A list of skills that only matched on their descriptions stays unlit.
 */
export function slashLitRow(commands: readonly SlashCommand[], query: string, skillRows: number, skillNamed: boolean): number {
  const exact = commands.findIndex((c) => commandKey(c.id) === commandKey(query.trim()));
  if (exact >= 0) return skillRows + exact;
  if (skillNamed && skillRows > 0) return 0;
  return commands.length > 0 ? skillRows : -1;
}
