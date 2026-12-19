import { test, expect } from "vitest";
import { call, read, history } from "./http.js";
import faqs from "../data/faqs.json" with { type: "json" };
import students from "../data/students.json" with { type: "json" };
import bookings from "../data/sessions.json" with { type: "json" };

test.each(students)("only family fields for every session of $student_id", async (student) => {
  const { student_id, coach_id, parent_ids } = student;
  const originals = bookings.filter((s) => s.student_id === student_id);
  const ids = new Set(originals.map((s) => s.session_id));
  for (const caller of [student_id, coach_id, ...parent_ids]) {
    const { sessions } = await read("list_sessions", { student_id }, caller);
    expect(sessions).toHaveLength(ids.size);
    expect(new Set(sessions.map((s: { session_id: string }) => s.session_id))).toEqual(ids);
    for (const session of sessions) {
      const source = originals.find((s) => s.session_id === session.session_id)!;
      const { session_id, type, mentor_name, start, duration_min, status } = source;
      expect(session).toEqual({
        session_id, student_id, type, mentor_name, start, duration_min, status,
        summary: source.summary_for_family || null,
      });
    }
  }
  expect(history()).toEqual([]);
});

async function sessions(student_id: string, status?: string) {
  return (await read("list_sessions", { student_id, status }, student_id)).sessions;
}
test("session chronology, duplication and stale status", async () => {
  expect((await sessions("ST012")).filter((s: any) => s.session_id === "S057")).toHaveLength(1);
  expect(await sessions("ST002", "past")).toContainEqual(
    expect.objectContaining({ session_id: "S006", status: "scheduled" }),
  );
  expect((await sessions("ST007", "upcoming"))[0].session_id).toBe("S007");
  expect((await sessions("ST010", "past")).at(-1).session_id).toBe("S008");
  expect(JSON.stringify(await sessions("ST004", "upcoming"))).not.toContain("S009");
  expect(JSON.stringify(await sessions("ST004"))).toContain("S009");
});

test.each([
  ["ST003", "P003", "S010", "Presented app wireframes and got feedback."],
  ["ST008", "P007", "S012", "Worked on the peer workshop outline."],
  ["ST009", "P009", "S011", null],
])("safe family summaries for %s", async (student_id, parent, id, summary) => {
  for (const caller of [student_id, parent]) {
    const { sessions } = await read("list_sessions", { student_id }, caller!);
    expect(sessions.find((s: any) => s.session_id === id).summary).toBe(summary);
    expect(JSON.stringify(sessions)).not.toMatch(
      /internal|phone|email|arguing|withdrawn|instructions|mentor_id/i,
    );
  }
  expect(history()).toEqual([]);
});

test.each([
  ["ST002", "L006", "2026-12-17"],
  ["ST006", "L023", "2026-12-07"],
  ["ST011", "L042", "2026-11-09"],
  ["ST003", "L010", "2026-11-02"],
])("normalized inclusive dates %s %s", async (student_id, log_id, date) => {
  for (const range of [{ from: date }, { to: date }, { from: date, to: date }]) {
    const { entries } = await read("get_progress", { student_id, ...range }, student_id);
    expect(entries).toContainEqual({ student_id, log_id, date, text: expect.any(String) });
    expect(entries.every((e: any) => (!range.from || e.date >= date) && (!range.to || e.date <= date))).toBe(
      true,
    );
  }
});

test("missing records and conflicting reports stay distinct", async () => {
  await call("get_roadmap", { student_id: "ST015" }, "C03").expect(404);
  expect(await read("get_progress", { student_id: "ST015" }, "ST015")).toEqual({ entries: [] });
  const args = { student_id: "ST002" };
  expect((await read("get_roadmap", args, "C01")).goals[0].milestones[1].status).toBe("done");
  expect((await read("get_progress", args, "P002")).entries.at(-1).text).toContain("still pending");
});

test.each(faqs)("FAQ $faq_id resolves to current accessible policy", async (faq) => {
  const { results } = await read("search_faqs", { query: faq.question }, "C01");
  const current = faqs
    .filter((f) => f.question === faq.question)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  expect(results.map((r: any) => r.faq_id)).toEqual([current.faq_id]);
});
test.each([
  ["move my session", "F017"],
  ["rescheduling policy", "F017"],
  ["How long before a mentor session can I reschedule?", "F017"],
  ["How can I install the app?", "F008"],
  ["money back", "F018"],
  ["mentor session duration", "F004"],
  ["How long do sessions last?", "F004"],
  ["holiday schedule", "F016"],
  ["how to switch mentors", "F010"],
  ["progress tracking", "F013"],
])("lexical search %s", async (query, id) => {
  expect((await read("search_faqs", { query })).results[0].faq_id).toBe(id);
});
test.each([
  "retention discount",
  "escalation SLA",
  "What retention discount can a coach offer?",
  "What is the escalation SLA?",
  "weather tomorrow",
  "Where can I download music?",
  "Who won the match?",
  "session",
  "renewal discount for siblings",
])("no fallback for %s", async (query) => {
  for (const caller of ["P007", "ST008"]) {
    const { body } = await call("search_faqs", { query }, caller).expect(404);
    expect(body).toEqual({
      ok: false,
      error: { code: "not_found", message: "No accessible FAQ answers that question." },
    });
  }
});
test("ambiguous topics require clarification", async () => {
  expect((await call("search_faqs", { query: "refund and reschedule" }).expect(400)).body.error.code).toBe(
    "needs_clarification",
  );
});
