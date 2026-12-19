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

test("discovery exposes compact formats, enums and error guidance", async () => {
  const { body } = await http.get("/tools").expect(200);
  expect(body.map((t: any) => t.name).sort()).toEqual(samples.map((s) => s.tool).sort());
  const descriptions = body.map((t: { description: string }) => t.description).join(" ");
  for (const code of ["forbidden", "not_found", "invalid_request", "needs_clarification"]) {
    expect(descriptions).toContain(code);
  }
  const schemas = Object.fromEntries(body.map(({ name, parameters }: any) => [name, parameters]));
  for (const key of ["from", "to"]) {
    const field = schemas.get_progress.properties[key];
    expect(field.format).toBe("date");
    expect(field).not.toHaveProperty("pattern");
  }
  expect(schemas.reschedule_session.properties.new_datetime.format).toBe("date-time");
  expect(schemas.list_sessions.properties.status.enum).toEqual(["upcoming", "past"]);
  for (const { description, parameters } of body) {
    expect(description.length).toBeGreaterThan(40);
    expect(parameters).toMatchObject({ type: "object", additionalProperties: false });
    for (const field of Object.values(parameters.properties)) expect(field).toHaveProperty("description");
  }
});

test.each(samples)("published arguments agree with POST for $tool", async ({ tool, request }) => {
  const { body } = await http.get("/tools").expect(200);
  const { parameters } = body.find((entry: { name: string }) => entry.name === tool);
  const optional: Record<string, string[]> = {
    list_students: ["name"],
    list_sessions: ["status"],
    get_progress: ["from", "to"],
  };
  const fields = Object.keys(parameters.properties);
  const required = fields.filter((key) => !optional[tool]?.includes(key));
  expect(parameters.required ?? []).toEqual(required);
  expect(fields.sort()).toEqual([...new Set([...Object.keys(request.args), ...(optional[tool] ?? [])])].sort());

  const post = (args: object) => http.post("/tools/" + tool).send({ ...request, args });
  await post({ ...request.args, extra: true }).expect(400);
  for (const key of fields) {
    expect(parameters.properties[key].type).toBe("string");
    await post({ ...request.args, [key]: 123 }).expect(400);
    await post({ ...request.args, [key]: "  " }).expect(400);
    await post({ ...request.args, [key]: undefined }).expect(required.includes(key) ? 400 : 200);
  }
  expect(history()).toEqual([]);
});

test("unexpected keys survive envelope parsing for strict validation", async () => {
  const args = JSON.parse('{"__proto__":{"role":"coach"}}');
  await call("list_students", args).expect(400);
});

test.each([
  ["ST001", "parent"], ["ST001", "coach"], ["P001", "teen"],
  ["P001", "coach"], ["C01", "teen"], ["C01", "parent"],
])("reject %s acting as %s before any mutation", async (caller, role) => {
  await call("log_feedback", { student_id: "ST001", text: "test" }, caller, role).expect(403);
  expect(history()).toEqual([]);
});

test.each(["ST002", "P007", "C02"])("errors hide student and booking existence from %s", async (id) => {
  const denied = async (tool: string, args: object) => (await call(tool, args, id).expect(403)).body;
  const expected = await denied("get_roadmap", { student_id: "ST999" });
  expect(expected).toEqual({ ok: false, error: { code: "forbidden", message: expect.any(String) } });
  for (const student_id of ["ST001", "ST015"]) {
    expect(await denied("get_roadmap", { student_id })).toEqual(expected);
  }
  for (const session_id of ["S001", "S013", "S999"]) {
    const args = { session_id, new_datetime: "2026-12-28T12:00:00Z" };
    expect(await denied("reschedule_session", args)).toEqual(expected);
  }
  expect(history()).toEqual([]);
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
