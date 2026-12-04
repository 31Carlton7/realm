/**
 * How far an "Allow always" on a shell command reaches, as the approval popup's scope line offers it:
 * this exact command, every command that starts the same way, or any command at all. Each is an
 * allow rule held to the session (`sessionOnly` in the Claude adapter); nothing is written to the
 * agent's own settings.
 */
export const ALWAYS_SCOPES = ["command", "prefix", "tool"] as const;
export type AlwaysScope = (typeof ALWAYS_SCOPES)[number];

/** The start "every command like it" means: the program and its first word, cut at a colon —
 *  "pnpm db" for `pnpm db:migrate --env staging`, "git push" for `git push origin main`. Null for an
 *  empty command. */
export function commandPrefix(command: string): string | null {
  const [program, first] = command.trim().split(/\s+/);
  if (!program) return null;
  return first ? `${program} ${first.split(":")[0]}` : program;
}

/** A Bash allow rule's content for `scope`, in Claude Code's rule syntax (`Bash(pnpm db:*)`):
 *  undefined for the whole tool. */
export function bashRuleContent(scope: AlwaysScope, command: string): string | undefined {
  if (scope === "tool") return undefined;
  if (scope === "command") return command.trim();
  const prefix = commandPrefix(command);
  return prefix === null ? command.trim() : `${prefix}:*`;
}
