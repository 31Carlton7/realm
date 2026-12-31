import { bootColorsArgument, type BootColors } from "./boot-colors";

/** The command line an app window's renderer is started with, which the preload reads back. `ps`
 *  shows it to every process, so the RPC token goes over IPC instead (`daemon:token`). */
export function windowArguments(o: { port: number; home: string; profileId: string | null; spaceId: string | null; land: string | null; session?: string | null; boot?: BootColors | null }): string[] {
  const args = [`--realm-port=${o.port}`, `--realm-home=${o.home}`];
  if (o.profileId !== null) args.push(`--realm-profile=${o.profileId}`);
  // A session window names its session and that session's space, and no space of its own: it keeps a
  // view apart from every space window's (`--realm-session`).
  if (o.session) {
    args.push(`--realm-session=${o.session}`);
    if (o.spaceId !== null) args.push(`--realm-session-space=${o.spaceId}`);
  } else {
    if (o.spaceId !== null) args.push(`--realm-space=${o.spaceId}`);
    if (o.land !== null) args.push(`--realm-land=${o.land}`);
  }
  if (o.boot) args.push(bootColorsArgument(o.boot));
  return args;
}
