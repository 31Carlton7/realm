import type { Db } from "../db/database";
import { now } from "./rows";

export type HostSession = { sessionId: string; hostId: string; remoteSpaceId: string; remoteSessionId: string; mirroredSeq: number };

type Row = { session_id: string; host_id: string; remote_space_id: string; remote_session_id: string; mirrored_seq: number };

const toHostSession = (r: Row): HostSession => ({
  sessionId: r.session_id, hostId: r.host_id, remoteSpaceId: r.remote_space_id, remoteSessionId: r.remote_session_id, mirroredSeq: r.mirrored_seq,
});

/** Which session on another computer runs each hosted session here, and how far its mirror has got.
 *  See the host_sessions migration. */
export class HostSessionsStore {
  constructor(private db: Db) {}

  insert(s: Omit<HostSession, "mirroredSeq">): HostSession {
    this.db.prepare("INSERT INTO host_sessions (session_id, host_id, remote_space_id, remote_session_id, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(s.sessionId, s.hostId, s.remoteSpaceId, s.remoteSessionId, now());
    return { ...s, mirroredSeq: 0 };
  }

  get(sessionId: string): HostSession | null {
    const r = this.db.prepare("SELECT * FROM host_sessions WHERE session_id = ?").get(sessionId) as Row | undefined;
    return r ? toHostSession(r) : null;
  }

  byRemote(hostId: string, remoteSessionId: string): HostSession | null {
    const r = this.db.prepare("SELECT * FROM host_sessions WHERE host_id = ? AND remote_session_id = ?").get(hostId, remoteSessionId) as Row | undefined;
    return r ? toHostSession(r) : null;
  }

  all(): HostSession[] {
    return (this.db.prepare("SELECT * FROM host_sessions ORDER BY created_at, session_id").all() as Row[]).map(toHostSession);
  }

  onHost(hostId: string): HostSession[] {
    return (this.db.prepare("SELECT * FROM host_sessions WHERE host_id = ? ORDER BY created_at, session_id").all(hostId) as Row[]).map(toHostSession);
  }

  /** The space on the host that already holds this local space's sessions, so a space maps to one. */
  remoteSpaceFor(hostId: string, localSpaceId: string): string | null {
    const r = this.db.prepare(`SELECT hs.remote_space_id AS id FROM host_sessions hs JOIN sessions s ON s.id = hs.session_id
      WHERE hs.host_id = ? AND s.space_id = ? LIMIT 1`).get(hostId, localSpaceId) as { id: string } | undefined;
    return r?.id ?? null;
  }

  delete(sessionId: string): void {
    this.db.prepare("DELETE FROM host_sessions WHERE session_id = ?").run(sessionId);
  }

  setMirroredSeq(sessionId: string, seq: number): void {
    this.db.prepare("UPDATE host_sessions SET mirrored_seq = ? WHERE session_id = ?").run(seq, sessionId);
  }
}
