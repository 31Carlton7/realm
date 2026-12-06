/** What a stored cloud account lays over Realm's own environment for one CLI call. A variable set to
 *  undefined is taken out, so a sign-in the user's shell exported cannot answer in the account's place. */
export type CliEnv = Record<string, string | undefined>;

export type CliEnvOf = () => Promise<CliEnv>;

export const noCliEnv: CliEnvOf = async () => ({});

export function cliEnv(extra: CliEnv, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}
