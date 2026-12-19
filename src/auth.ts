import { z } from "zod";
import type { Store } from "./store.js";

export class ToolError extends Error {
  constructor(
    public code: "invalid_request" | "not_found" | "forbidden" | "needs_clarification",
    message: string,
  ) {
    super(message);
  }
}

export const envelope = z.strictObject({
  role: z.enum(["teen", "parent", "coach"]),
  caller_id: z.string().trim().min(1),
  // Let the strict tool schema see every key, including "__proto__".
  args: z.nonoptional(z.unknown()),
});
export type Identity = Omit<z.infer<typeof envelope>, "args">;

function denied(): never {
  throw new ToolError("forbidden", "Caller has no verified access.");
}

export function authorize(db: Store, { role, caller_id }: Identity) {
  const caller =
    role === "teen"
      ? db.students.find((s) => s.student_id === caller_id)
      : role === "parent"
        ? db.parents.find((p) => p.parent_id === caller_id)
        : db.coaches.find((c) => c.coach_id === caller_id);
  if (!caller) denied();

  const students = db.students.filter((s) => {
    if ("student_id" in caller) return s.student_id === caller_id;
    if (!caller.student_ids.includes(s.student_id)) return false;
    return role === "parent" ? s.parent_ids.includes(caller_id) : s.coach_id === caller_id;
  });
  function student(id: string) {
    return students.find((s) => s.student_id === id) ?? denied();
  }
  function session(id: string) {
    const found = db.sessions.find((s) => s.session_id === id) ?? denied();
    student(found.student_id);
    return found;
  }
  return { students, student, session, role, caller_id };
}
export type Access = ReturnType<typeof authorize>;
