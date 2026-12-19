import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import students from "../data/students.json" with { type: "json" };
import parents from "../data/parents.json" with { type: "json" };
import coaches from "../data/coaches.json" with { type: "json" };
import sessions from "../data/sessions.json" with { type: "json" };
import roadmaps from "../data/roadmaps.json" with { type: "json" };
import logs from "../data/progress_logs.json" with { type: "json" };
import faqs from "../data/faqs.json" with { type: "json" };
import meta from "../data/meta.json" with { type: "json" };

export const now = Date.parse(meta.now);
export const timestamp = meta.now;
const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: meta.timezone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const localDate = (ms: number) => calendar.format(ms);
export const clean = (s: string) => s.trim().replace(/\s+/g, " ");

export function unique<T>(rows: T[], key: keyof T) {
  const seen = new Map<T[keyof T], T>();
  for (const row of rows) {
    const id = row[key];
    if (seen.has(id) && !isDeepStrictEqual(seen.get(id), row)) {
      throw new Error("Conflicting dataset IDs");
    }
    seen.set(id, row);
  }
  return [...seen.values()];
}

export function load() {
  return {
    students: unique(students, "student_id").map(
      ({ student_id, name, grade, coach_id, parent_ids, status }) => ({
        student_id,
        name: clean(name).replace(/(^| )[a-z]/g, (c) => c.toUpperCase()),
        grade,
        coach_id,
        parent_ids,
        status,
      }),
    ),
    parents: unique(parents, "parent_id"),
    coaches: unique(coaches, "coach_id"),
    sessions: unique(sessions, "session_id").map(({ internal_note, ...session }) => session),
    roadmaps: unique(roadmaps, "student_id"),
    faqs: unique(faqs, "faq_id"),
    entries: unique(logs, "log_id")
      .map(({ log_id, student_id, date, text }) => ({
        log_id,
        student_id: student_id.toUpperCase(),
        text,
        date: z.iso.date().parse(date.replace(/^(\d\d)\/(\d\d)\/(\d{4})$/, "$3-$2-$1")),
      }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export type Store = ReturnType<typeof load>;
export type Session = Store["sessions"][number];
export function project({
  session_id,
  student_id,
  type,
  mentor_name,
  start,
  duration_min,
  status,
  summary_for_family,
}: Session) {
  return {
    session_id,
    student_id,
    type,
    mentor_name,
    start,
    duration_min,
    status,
    summary: summary_for_family?.trim() || null,
  };
}
