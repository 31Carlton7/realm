const HOST_KEYS_BEGIN = "-----BEGIN SSH HOST KEY KEYS-----";
const HOST_KEYS_END = "-----END SSH HOST KEY KEYS-----";

/** `type key` from a line that starts with an SSH public key, dropping its comment; null for any other line. */
export function hostKeyOf(line: string): string | null {
  const m = /^((?:ssh|ecdsa|sk)-[a-z0-9@.-]+) ([A-Za-z0-9+/]+={0,3})(?: |$)/.exec(line.replace(/\r/g, "").trim());
  return m ? `${m[1]} ${m[2]}` : null;
}

/** The host keys cloud-init's keys_to_console writes between its markers on first boot, each
 *  `type key`. Only the first block counts: cloud-init writes it once per instance, before anyone can
 *  log in. Lines in it that are not a key, such as kernel messages printed over it, are skipped. */
export function consoleHostKeys(output: string): string[] {
  const lines = output.split(/\r?\n/).map((l) => l.replace(/\r/g, "").trim());
  const begin = lines.indexOf(HOST_KEYS_BEGIN);
  const end = lines.indexOf(HOST_KEYS_END, begin + 1);
  if (begin === -1 || end === -1) return [];
  return lines.slice(begin + 1, end).flatMap((l) => hostKeyOf(l) ?? []);
}
