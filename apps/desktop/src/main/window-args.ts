/** The command line an app window's renderer is started with, which the preload reads back. `ps`
 *  shows it to every process, so the RPC token goes over IPC instead (`daemon:token`). */
export function windowArguments(o: { port: number; home: string; profileId: string | null; spaceId: string | null; land: string | null; session?: string | null }): string[] {
  // A session window names its session and that session's space, and no space of its own: it keeps a
  // view apart from every space window's (`--realm-session`).
  if (o.session) {
    return [`--realm-port=${o.port}`, `--realm-home=${o.home}`,
      ...(o.profileId !== null ? [`--realm-profile=${o.profileId}`] : []),
      `--realm-session=${o.session}`, ...(o.spaceId !== null ? [`--realm-session-space=${o.spaceId}`] : [])];
  }
  return [`--realm-port=${o.port}`, `--realm-home=${o.home}`,
    ...(o.profileId !== null ? [`--realm-profile=${o.profileId}`] : []),
    ...(o.spaceId !== null ? [`--realm-space=${o.spaceId}`] : []),
    ...(o.land !== null ? [`--realm-land=${o.land}`] : [])];
}
