import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { beforeEach, afterAll } from "vitest";
import { createApp } from "../src/app.js";

const dir = mkdtempSync(join(tmpdir(), "alcovia-"));
export const log = join(dir, "actions_log.jsonl");
export const http = request(createApp(log));
beforeEach(async () => {
  await http.post("/reset").expect(200);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
export const history = () =>
  readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

export function call(
  name: string,
  args: unknown,
  caller_id = "ST001",
  role = caller_id.startsWith("P") ? "parent" : caller_id.startsWith("C") ? "coach" : "teen",
) {
  return http.post("/tools/" + name).send({ caller_id, role, args });
}
export async function read(name: string, args: unknown, caller?: string) {
  return (await call(name, args, caller).expect(200)).body.data;
}
