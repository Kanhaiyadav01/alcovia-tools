import { expect, test } from "vitest";
import samples from "../data/sample_calls.json" with { type: "json" };
import { call, history, http, read } from "./http.js";
import { authorize } from "../src/auth.js";
import { load, unique } from "../src/store.js";

test.each(samples)("official $tool", async ({ tool, request, response }) => {
  expect(
    (
      await http
        .post("/tools/" + tool)
        .send(request)
        .expect(200)
    ).body,
  ).toEqual(response);
});

test("discovery matches samples, including strict arguments", async () => {
  const { body } = await http.get("/tools").expect(200);
  expect(body.map((t: any) => t.name).sort()).toEqual(samples.map((s) => s.tool).sort());
  for (const { description, parameters } of body) {
    expect(description.length).toBeGreaterThan(40);
    expect(parameters).toMatchObject({ type: "object", additionalProperties: false });
    for (const field of Object.values(parameters.properties)) expect(field).toHaveProperty("description");
  }
});

test.each([
  ["P004", ["ST005", "ST006"]],
  ["P006", ["ST008"]],
  ["P007", ["ST008"]],
  ["ST013", ["ST013"]],
  ["C01", ["ST001", "ST002", "ST005", "ST008", "ST012"]],
] as const)("verified scope for %s", async (id, ids) => {
  const { students } = await read("list_students", {}, id);
  expect(students.map((s: any) => s.student_id)).toEqual(ids);
  expect(JSON.stringify(students)).not.toMatch(/phone|email|parent_ids|@|\+91/);
});

test("names cannot expand the scope or silently resolve ambiguity", async () => {
  const args = { name: "  AARAv " };
  expect(await read("list_students", args)).toEqual({ students: [] });
  const { students } = await read("list_students", args, "C02");
  expect(students.map((s: any) => s.name)).toEqual(["Aarav Mehta", "Aarav Khanna"]);
  expect((await read("list_students", { name: "aarav   KHANNA" }, "P011")).students).toHaveLength(1);
});

test("one-sided links and conflicting duplicate IDs fail closed", () => {
  const db = load();
  db.parents[0].student_ids.push("ST002");
  db.students[0].coach_id = "C02";
  expect(authorize(db, { role: "parent", caller_id: "P001" }).students).toHaveLength(1);
  expect(() => authorize(db, { role: "coach", caller_id: "C01" }).student("ST001")).toThrow();
  expect(() =>
    unique(
      [
        { id: 1, x: 1 },
        { id: 1, x: 2 },
      ],
      "id",
    ),
  ).toThrow();
});

test.each(["ST002", "P007", "C02", "ST999"])("no student access for %s", async (id) => {
  for (const tool of [
    "get_roadmap",
    "get_progress",
    "list_sessions",
    "log_feedback",
    "escalate_to_coach",
    "reschedule_session",
  ]) {
    const args =
      tool === "reschedule_session"
        ? { session_id: "S001", new_datetime: "2026-12-28T10:00Z" }
        : {
            student_id: "ST001",
            ...(tool === "log_feedback"
              ? { text: "x" }
              : tool === "escalate_to_coach"
                ? { reason: "x", summary: "x" }
                : {}),
          };
    expect((await call(tool, args, id).expect(403)).body.error.code).toBe("forbidden");
  }
  expect(history()).toEqual([]);
});

test("role mismatch and unknown identities cannot even search", async () => {
  for (const id of ["ST001", "C99"]) await call("search_faqs", { query: "refund" }, id, "coach").expect(403);
});

test.each([
  ["list_students", undefined],
  ["list_students", null],
  ["list_students", { name: 2 }],
  ["get_progress", {}],
  ["get_progress", { student_id: "ST001", from: "2026-02-30" }],
  ["get_progress", { student_id: "ST001", from: "2026-11-02", to: "2026-11-01" }],
  ["list_sessions", { student_id: "ST001", status: "completed" }],
  ["search_faqs", { query: " " }],
  ["log_feedback", { student_id: "ST001", text: " " }],
  ["escalate_to_coach", { student_id: "ST001", reason: "a", summary: "b", coach_id: "C03" }],
  ["escalate_to_coach", { student_id: "ST001", reason: " ", summary: "b" }],
  ["escalate_to_coach", { student_id: "ST001", reason: "a", summary: 5 }],
] as const)("invalid arguments %s %j", async (name, args) => {
  expect((await call(name, args).expect(400)).body.error.code).toBe("invalid_request");
  expect(history()).toEqual([]);
});

test("bad JSON, invalid role and unknown tool", async () => {
  await call("list_students", {}, "ST001", "admin").expect(400);
  await call("constructor", {}).expect(404);
  const { body } = await http.post("/tools/list_students").type("json").send("{").expect(400);
  expect(body).toEqual({ ok: false, error: { code: "invalid_request", message: expect.any(String) } });
});
