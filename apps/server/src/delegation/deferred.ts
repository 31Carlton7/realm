import { newId, type DelegationGroup, type DelegationOutcome, type DelegationReport } from "@realm/contracts";
import type { Db } from "../db/database";
import { reportFiles, reportPr, reportTakeaway, reportText } from "./report-fields";
import { RpcError } from "../store/rows";
import type { SendMessage } from "../sessions/service";

type GroupRow = {
  id: string; lead_id: string; started_at: number; completed_at: number | null;
  status: DelegationGroup["status"] | "preparing"; full_report: number;
};
type MemberRow = {
  child_id: string; title: string; outcome: DelegationOutcome | null; settled_at: number | null; summary: string | null; report: string | null;
  child_started_at: number | null; child_cwd: string | null;
};
type FollowUpRow = {
  id: string; group_id: string; message_json: string; created_at: number; send_now: number; status: "pending" | "retry";
  group_status: GroupRow["status"];
};
export type DeferredDelivery =
  | { kind: "reports"; groupId: string; deliveryId: string; text: string }
  | { kind: "follow-up"; groupId: string; deliveryId: string; message: SendMessage };
type NewMember = { childId: string; title: string; startedAt: number };

export class DeferredDelegation {
  constructor(private readonly db: Db) {}

  private members(groupId: string, childId?: string): MemberRow[] {
    return this.db.prepare(`
      SELECT m.*, s.created_at AS child_started_at, e.path AS child_cwd
      FROM delegation_group_members m
      LEFT JOIN sessions s ON s.id = m.child_id LEFT JOIN environments e ON e.id = s.environment_id
      WHERE m.group_id = ? ${childId ? "AND m.child_id = ?" : ""} ORDER BY m.rowid
    `).all(groupId, ...(childId ? [childId] : [])) as MemberRow[];
  }

  private fields(member: MemberRow): DelegationReport {
    const text = (member.report && reportText(member.report)) ?? member.summary;
    if (!text) return { text: null, takeaway: null, files: [] };
    const pr = reportPr(text);
    return { text, takeaway: reportTakeaway(text), files: reportFiles(text, member.child_cwd), ...(pr ? { pr } : {}) };
  }

  private view(row: GroupRow): DelegationGroup {
    return {
      id: row.id, status: row.status === "preparing" ? "delivering" : row.status, startedAt: row.started_at, completedAt: row.completed_at,
      elapsedMs: Math.max(0, (row.completed_at ?? Date.now()) - row.started_at),
      members: this.members(row.id).map((member) => {
        const { takeaway, files, pr } = this.fields(member);
        const elapsedMs = member.settled_at !== null && member.child_started_at !== null
          ? Math.max(0, member.settled_at - member.child_started_at) : null;
        return { sessionId: member.child_id, title: member.title, outcome: member.outcome, summary: member.summary, takeaway, files, ...(pr ? { pr } : {}), elapsedMs };
      }),
    };
  }

  report(leadId: string, groupId: string, childId: string): DelegationReport | null {
    if (!this.db.prepare("SELECT 1 FROM delegation_groups WHERE id = ? AND lead_id = ?").get(groupId, leadId)) return null;
    const [member] = this.members(groupId, childId);
    return member ? this.fields(member) : null;
  }

  groups(leadId: string): DelegationGroup[] {
    const rows = this.db.prepare("SELECT * FROM delegation_groups WHERE lead_id = ? AND status != 'delivered' ORDER BY rowid").all(leadId) as GroupRow[];
    return rows.map((row) => this.view(row));
  }

  get(leadId: string, groupId: string): DelegationGroup | null {
    const row = this.db.prepare("SELECT * FROM delegation_groups WHERE id = ? AND lead_id = ?").get(groupId, leadId) as GroupRow | undefined;
    return row ? this.view(row) : null;
  }

  find(leadId: string, handles: readonly string[]): string | null {
    const row = this.db.prepare("SELECT id FROM delegation_groups WHERE lead_id = ? AND member_key = ?")
      .get(leadId, this.memberKey(handles)) as { id: string } | undefined;
    return row?.id ?? null;
  }

  private memberKey(handles: readonly string[]): string {
    return JSON.stringify([...handles].sort());
  }

  register(leadId: string, members: readonly NewMember[], full: boolean): string {
    const handles = members.map((m) => m.childId);
    const existing = this.find(leadId, handles);
    if (existing) return existing;
    const id = newId();
    this.db.exec("BEGIN");
    try {
      this.db.prepare("INSERT INTO delegation_groups (id, lead_id, member_key, started_at, full_report) VALUES (?, ?, ?, ?, ?)")
        .run(id, leadId, this.memberKey(handles), Math.min(...members.map((m) => m.startedAt)), Number(full));
      const insert = this.db.prepare("INSERT INTO delegation_group_members (group_id, child_id, title) VALUES (?, ?, ?)");
      for (const m of members) insert.run(id, m.childId, m.title);
      this.db.exec("COMMIT");
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
    return id;
  }

  includesChild(childId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM delegation_group_members WHERE child_id = ?").get(childId);
  }

  missingReports(childId?: string): { groupId: string; leadId: string; childId: string; full: boolean }[] {
    const rows = this.db.prepare(`
      SELECT m.group_id, g.lead_id, m.child_id, g.full_report
      FROM delegation_group_members m JOIN delegation_groups g ON g.id = m.group_id
      WHERE m.outcome IS NULL ${childId ? "AND m.child_id = ?" : ""}
    `).all(...(childId ? [childId] : [])) as { group_id: string; lead_id: string; child_id: string; full_report: number }[];
    return rows.map((r) => ({ groupId: r.group_id, leadId: r.lead_id, childId: r.child_id, full: r.full_report === 1 }));
  }

  recordReport(groupId: string, childId: string, outcome: DelegationOutcome, settledAt: number, summary: string | null, report: string): void {
    this.db.prepare("UPDATE delegation_group_members SET outcome = ?, settled_at = ?, summary = ?, report = ? WHERE group_id = ? AND child_id = ? AND outcome IS NULL")
      .run(outcome, settledAt, summary, report, groupId, childId);
  }

  completed(leadId: string, groupId: string): DelegationGroup | null {
    const group = this.get(leadId, groupId);
    if (group?.status !== "waiting" || group.members.some((m) => m.outcome === null)) return null;
    const completedAt = Math.max(group.startedAt, ...this.members(groupId).map((m) => m.settled_at ?? group.startedAt));
    return { ...group, completedAt, elapsedMs: Math.max(0, completedAt - group.startedAt), status: "ready" };
  }

  markReady(group: DelegationGroup): void {
    this.db.prepare("UPDATE delegation_groups SET status = 'ready', completed_at = ? WHERE id = ?").run(group.completedAt, group.id);
  }

  waitingGroups(): { id: string; leadId: string }[] {
    const rows = this.db.prepare("SELECT id, lead_id FROM delegation_groups WHERE status = 'waiting'").all() as Pick<GroupRow, "id" | "lead_id">[];
    return rows.map((r) => ({ id: r.id, leadId: r.lead_id }));
  }

  recoverDeliveries(): string[] {
    // A crash can fall between sending on the provider wire and recording a settle.
    this.db.exec(`
      UPDATE delegation_groups SET status = 'ready' WHERE status = 'preparing';
      UPDATE delegation_follow_ups SET status = 'pending' WHERE status = 'preparing';
      UPDATE delegation_groups SET status = 'retry' WHERE status = 'delivering';
      UPDATE delegation_follow_ups SET status = 'retry' WHERE status = 'delivering';
    `);
    const rows = this.db.prepare(`
      SELECT lead_id FROM delegation_groups WHERE status = 'ready'
      UNION
      SELECT g.lead_id FROM delegation_follow_ups f JOIN delegation_groups g ON g.id = f.group_id
      WHERE f.status = 'pending' AND (g.status = 'delivered' OR f.send_now = 1)
    `).all() as Pick<GroupRow, "lead_id">[];
    return rows.map((r) => r.lead_id);
  }

  requireGroup(leadId: string, groupId: string): void {
    if (!this.db.prepare("SELECT 1 FROM delegation_groups WHERE id = ? AND lead_id = ?").get(groupId, leadId)) {
      throw new RpcError("NOT_FOUND", "That delegation group does not belong to this session.");
    }
  }

  enqueue(leadId: string, groupId: string, deliveryId: string, message: SendMessage): void {
    this.requireGroup(leadId, groupId);
    const existing = this.db.prepare("SELECT group_id FROM delegation_follow_ups WHERE id = ?").get(deliveryId) as { group_id: string } | undefined;
    if (existing && existing.group_id !== groupId) throw new RpcError("CONFLICT", "That delivery ID belongs to another group.");
    this.db.prepare("INSERT OR IGNORE INTO delegation_follow_ups (id, group_id, created_at, message_json) VALUES (?, ?, ?, ?)")
      .run(deliveryId, groupId, Date.now(), JSON.stringify(message));
  }

  private followUps(leadId: string, readyOnly = false): FollowUpRow[] {
    return this.db.prepare(`
      SELECT f.*, g.status AS group_status FROM delegation_follow_ups f JOIN delegation_groups g ON g.id = f.group_id
      WHERE g.lead_id = ? AND f.status IN ('pending', 'retry')
      ${readyOnly ? "AND (g.status = 'delivered' OR f.send_now = 1)" : ""}
      ORDER BY f.send_now DESC, f.rowid
    `).all(leadId) as FollowUpRow[];
  }

  isPromptReady(leadId: string, deliveryId: string): boolean {
    return !!this.db.prepare(`
      SELECT 1 FROM delegation_follow_ups f JOIN delegation_groups g ON g.id = f.group_id
      WHERE g.lead_id = ? AND f.id = ? AND f.status = 'pending' AND (g.status = 'delivered' OR f.send_now = 1)
    `).get(leadId, deliveryId);
  }

  queued(leadId: string) {
    return this.followUps(leadId).map((row) => ({
      id: row.id, groupId: row.group_id, ts: row.created_at,
      status: row.status === "retry" ? "retry" as const : row.group_status === "delivered" || row.send_now ? "ready" as const : "waiting" as const,
      message: JSON.parse(row.message_json) as SendMessage,
    }));
  }

  private changePrompt(leadId: string, deliveryId: string, update: string, ...values: string[]): boolean {
    return this.db.prepare(`
      UPDATE delegation_follow_ups SET ${update}
      WHERE id = ? AND status IN ('pending', 'retry') AND group_id IN (SELECT id FROM delegation_groups WHERE lead_id = ?)
    `).run(...values, deliveryId, leadId).changes > 0;
  }

  edit(leadId: string, deliveryId: string, message: SendMessage): void {
    this.changePrompt(leadId, deliveryId, "message_json = ?", JSON.stringify(message));
  }

  cancel(leadId: string, deliveryId: string): boolean {
    return this.changePrompt(leadId, deliveryId, "status = 'cancelled', message_json = NULL");
  }

  sendNow(leadId: string, deliveryId: string): boolean {
    return this.changePrompt(leadId, deliveryId, "status = 'pending', send_now = 1");
  }

  retryReports(leadId: string, groupId: string): boolean {
    this.requireGroup(leadId, groupId);
    return this.db.prepare("UPDATE delegation_groups SET status = 'ready' WHERE id = ? AND status = 'retry'").run(groupId).changes > 0;
  }

  next(leadId: string, heldId?: string): DeferredDelivery | null {
    let followUp: DeferredDelivery | null = null;
    let sendNow = false;
    const blocked = new Set<string>();
    for (const row of this.followUps(leadId, true)) {
      if (blocked.has(row.group_id)) continue;
      if (row.id === heldId || row.status === "retry") { blocked.add(row.group_id); continue; }
      followUp = { kind: "follow-up", groupId: row.group_id, deliveryId: row.id, message: JSON.parse(row.message_json) as SendMessage };
      sendNow = row.send_now === 1;
      break;
    }
    // A follow-up someone pressed Send now on goes ahead of a ready report: it was asked for, and
    // Send now interrupts the running turn for it (`SessionService.releaseQueued`).
    if (followUp && sendNow) return followUp;
    const report = this.db.prepare("SELECT id FROM delegation_groups WHERE lead_id = ? AND status = 'ready' ORDER BY completed_at, rowid LIMIT 1")
      .get(leadId) as { id: string } | undefined;
    if (report) {
      const sections = this.members(report.id).map((m) => `${m.title}\n\n${m.report}`);
      return { kind: "reports", groupId: report.id, deliveryId: report.id,
        text: `[Realm] Your delegated agents have finished. Review their reports and account for the results.\n\n${sections.join("\n\n")}` };
    }
    return followUp;
  }

  start(delivery: DeferredDelivery): boolean {
    if (delivery.kind === "reports") {
      return this.db.prepare("UPDATE delegation_groups SET status = 'preparing' WHERE id = ? AND status = 'ready'").run(delivery.groupId).changes > 0;
    }
    return this.db.prepare("UPDATE delegation_follow_ups SET status = 'preparing' WHERE id = ? AND status = 'pending'").run(delivery.deliveryId).changes > 0;
  }

  markSending(delivery: DeferredDelivery): void {
    if (delivery.kind === "reports") {
      this.db.prepare("UPDATE delegation_groups SET status = 'delivering' WHERE id = ? AND status = 'preparing'").run(delivery.groupId);
    } else {
      this.db.prepare("UPDATE delegation_follow_ups SET status = 'delivering' WHERE id = ? AND status = 'preparing'").run(delivery.deliveryId);
    }
  }

  requeue(delivery: DeferredDelivery): void {
    if (delivery.kind === "reports") {
      this.db.prepare("UPDATE delegation_groups SET status = 'ready' WHERE id = ? AND status = 'preparing'").run(delivery.groupId);
    } else {
      this.db.prepare("UPDATE delegation_follow_ups SET status = 'pending' WHERE id = ? AND status = 'preparing'").run(delivery.deliveryId);
    }
  }

  settle(delivery: DeferredDelivery, success: boolean): void {
    if (delivery.kind === "reports") {
      this.db.prepare("UPDATE delegation_groups SET status = ? WHERE id = ? AND status IN ('preparing', 'delivering')")
        .run(success ? "delivered" : "retry", delivery.groupId);
    } else {
      this.db.prepare("UPDATE delegation_follow_ups SET status = ?, message_json = CASE WHEN ? THEN NULL ELSE message_json END WHERE id = ? AND status IN ('preparing', 'delivering')")
        .run(success ? "delivered" : "retry", Number(success), delivery.deliveryId);
    }
  }
}
