/**
 * How far an "Allow always" on a shell command reaches, as the approval popup's scope line offers it:
 * this exact command, every command that starts the same way, or any command at all. Each is an
 * allow rule held to the session (`sessionOnly` in the Claude adapter); nothing is written to the
 * agent's own settings.
 */
export const ALWAYS_SCOPES = ["command", "prefix", "tool"] as const;
export type AlwaysScope = (typeof ALWAYS_SCOPES)[number];

const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
const PLAIN_WORD = /^[\w@%+=,./~-]+$/;
const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);
const RUNS_ITS_ARGUMENTS = new Set(["eval", "exec", "source", "."]);

/** The command's statements in order, split at `&&`, `||`, `;`, `|` and newlines outside quotes, each
 *  as its words. */
function statements(command: string): string[][] {
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) {
      if (c === quote) quote = null;
      current += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      current += c;
    } else if (c === ";" || c === "\n" || c === "|" || (c === "&" && command[i + 1] === "&")) {
      if (c === "&" || (c === "|" && command[i + 1] === "|")) i++;
      parts.push(current);
      current = "";
    } else {
      current += c;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim().split(/\s+/).filter(Boolean)).filter((words) => words.length > 0);
}

/** The start "every command like it" means: the first real program and its first word, cut at a
 *  colon — "pnpm db" for `pnpm db:migrate --env staging`, "git push" for `git push origin main`.
 *  Leading `VAR=…` assignments and a `cd <dir>` before another statement are skipped, because Claude
 *  Code checks each statement of a compound command on its own. Null where no prefix is safe: an
 *  empty command, one of assignments only, or one whose program is a subshell, a substitution,
 *  `eval` or `sh -c`. */
export function commandPrefix(command: string): string | null {
  const all = statements(command);
  for (const [index, statement] of all.entries()) {
    const start = statement.findIndex((word) => !ASSIGNMENT.test(word));
    if (start === -1) continue;
    const [program, first] = statement.slice(start) as [string, string | undefined];
    if (program === "cd" && statement.length - start <= 2 && index < all.length - 1) continue;
    if (!PLAIN_WORD.test(program) || RUNS_ITS_ARGUMENTS.has(program)) return null;
    if (SHELLS.has(program) && first === "-c") return null;
    const word = first?.split(":")[0];
    return word && PLAIN_WORD.test(word) ? `${program} ${word}` : program;
  }
  return null;
}

/** A Bash allow rule's content for `scope`, in Claude Code's rule syntax (`Bash(pnpm db:*)`):
 *  undefined for the whole tool. */
export function bashRuleContent(scope: AlwaysScope, command: string): string | undefined {
  if (scope === "tool") return undefined;
  if (scope === "command") return command.trim();
  const prefix = commandPrefix(command);
  return prefix === null ? command.trim() : `${prefix}:*`;
}
