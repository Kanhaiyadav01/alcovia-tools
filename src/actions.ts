import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { ToolError, type Access, type Identity } from "./auth.js";
import { load, localDate, now, project, timestamp, type Session } from "./store.js";

type Change =
  | { tool: "reschedule_session"; session_id: string; old_datetime: string; new_datetime: string }
  | { tool: "escalate_to_coach"; task_id: string; coach_id: string; reason: string; summary: string }
  | { tool: "log_feedback"; feedback_id: string; text: string };
type RecordEntry = Identity & Change & { action_id: string; student_id: string; timestamp: string };

function invalid(message: string): never {
  throw new ToolError("invalid_request", message);
}

function inBreak(ms: number) {
  const day = localDate(ms).slice(5);
  return day >= "12-30" || day <= "01-03";
}

function end(session: Session, start: number) {
  return start + session.duration_min * 60000;
}

// One synchronous critical section per request, including validation and reset.
// Publish the complete JSONL file by rename so a partial write cannot corrupt it.
export class State {
  db = load();
  private history: RecordEntry[] = [];

  constructor(private path: string) {
    if (!existsSync(path)) return;
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    for (const line of lines) {
      const entry: RecordEntry = JSON.parse(line);
      if (entry.tool === "reschedule_session") {
        const session = this.db.sessions.find((s) => s.session_id === entry.session_id);
        if (!session || session.student_id !== entry.student_id || session.start !== entry.old_datetime) {
          throw new Error("Action log does not match dataset");
        }
        session.start = entry.new_datetime;
      }
      this.history.push(entry);
    }
  }

  private save(entries: RecordEntry[]) {
    const temp = this.path + ".tmp";
    writeFileSync(temp, entries.map((e) => JSON.stringify(e) + "\n").join(""), { mode: 0o600, flush: true });
    renameSync(temp, this.path);
    this.history = entries;
  }

  reset() {
    const fresh = load();
    this.save([]);
    this.db = fresh;
  }

  private record({ caller_id, role }: Access, student_id: string, change: Change) {
    this.save([
      ...this.history,
      {
        action_id: "A-" + (this.history.length + 1),
        caller_id,
        role,
        student_id,
        timestamp,
        ...change,
      },
    ]);
  }

  private nextId(prefix: string, tool: Change["tool"]) {
    const count = this.history.filter((e) => e.tool === tool).length;
    return prefix + String(count + 1).padStart(4, "0");
  }

  feedback(access: Access, student_id: string, text: string) {
    access.student(student_id);
    const feedback_id = this.nextId("FB-", "log_feedback");
    this.record(access, student_id, { tool: "log_feedback", feedback_id, text });
    return { feedback: { feedback_id, student_id } };
  }

  escalate(access: Access, student_id: string, reason: string, summary: string) {
    const { coach_id } = access.student(student_id);
    if (!this.db.coaches.some((c) => c.coach_id === coach_id && c.student_ids.includes(student_id))) {
      throw new ToolError("not_found", "No verified coach assignment.");
    }
    const task_id = this.nextId("T-", "escalate_to_coach");
    this.record(access, student_id, { tool: "escalate_to_coach", task_id, coach_id, reason, summary });
    return { task: { task_id, student_id, coach_id, reason } };
  }

  move(access: Access, session_id: string, new_datetime: string) {
    const session = access.session(session_id);
    const { student_id, start: old_datetime } = session;
    const original = Date.parse(old_datetime);
    if (access.student(student_id).status !== "active") invalid("Student is not active.");
    if (session.status !== "scheduled" || original <= now)
      invalid("Only future scheduled sessions can move.");
    const iso = new_datetime.replace(/(T\d\d:\d\d)(?=Z|[+-]|$)/, "$1:00");
    if (z.iso.datetime({ local: true }).safeParse(iso).success && !iso.endsWith("Z")) {
      throw new ToolError("needs_clarification", "Specify a UTC offset or Z.");
    }
    const start = Date.parse(iso);
    if (
      !z.iso.datetime({ offset: true }).safeParse(iso).success ||
      !Number.isFinite(start) ||
      /\.\d{4}/.test(new_datetime)
    ) {
      invalid("Use an ISO datetime with offset and at most millisecond precision.");
    }
    if (original === start) invalid("Choose a different time.");
    if (Math.min(original, start) < now + 12 * 3600000)
      invalid("Both times require at least 12 hours' notice.");
    const month = localDate(now).slice(0, 7);
    const used = this.history.filter(
      (e) =>
        e.tool === "reschedule_session" &&
        e.student_id === student_id &&
        localDate(Date.parse(e.timestamp)).startsWith(month),
    );
    if (used.length >= 3) invalid("Monthly limit of three moves reached.");

    const finish = end(session, start);
    if (inBreak(start) || inBreak(finish - 1)) invalid("No sessions during winter break.");
    for (const other of this.db.sessions) {
      if (other === session || other.status === "cancelled") continue;
      if (other.student_id !== student_id && other.mentor_id !== session.mentor_id) continue;
      const time = Date.parse(other.start);
      if (start < end(other, time) && time < finish) invalid("Time unavailable. Choose another slot.");
    }
    this.record(access, student_id, { tool: "reschedule_session", session_id, old_datetime, new_datetime });
    session.start = new_datetime;
    return { session: project(session) };
  }
}
