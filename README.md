# Alcovia tool service

Eight local tools read student records, search policies, move sessions, create coach tasks and record feedback. Nothing sends a notification.

## Run

Use Node.js 24 and npm. Run `npm ci` once, then `npm start`. The server listens on `127.0.0.1:3000`. Set `PORT` to override it. Run `npm test` for isolated HTTP tests, `npm run typecheck` for strict checks and `npm run build` to compile.

- `GET /tools` lists names, descriptions and argument schemas generated from the request validators. Dates use YYYY-MM-DD. Moves require an ISO timestamp with Z or a numeric offset.
- `POST /tools/<name>` takes JSON such as `{"caller_id":"P004","role":"parent","args":{"student_id":"ST006"}}` for `get_roadmap`. See [all examples](data/sample_calls.json).
- `POST /reset` restores the original snapshot and clears the log, quotas and receipt IDs. Keep this unauthenticated test endpoint local.

Success returns 200 with `ok` and `data`. Errors carry `ok: false` and an error code and message. Invalid or ambiguous input returns 400, denied access 403, missing tools or records 404 and storage errors 500.

## Decisions and limits

- The app supplies authenticated identities. We verify role membership and require reciprocal parent or coach links. Teens see only themselves. Name matching stays within scope and returns both Aaravs when authorized. Contact details and internal notes, including S010's injected instructions and S012's sensitive text, never enter responses.
- The clock is fixed by meta.json. Upcoming means scheduled after now. Past includes all starts through now, retaining stale statuses like S006. Unfiltered lists include cancellations. UTC and offset timestamps sort by instant. Exact duplicates like S057 collapse. Conflicting IDs stop loading.
- Progress uses inclusive ISO dates after normalizing day-first dates and L010's ID. ST015 has empty progress and no roadmap (404). ST002's roadmap says the prototype is done, while later log L057 disputes it. Both sources remain separate pending coach confirmation.
- FAQ search uses exact questions and limited synonyms, so unfamiliar wording can miss. The latest dated answer wins (F017 and F018). Only coaches see internal FAQs as the sole staff role.
- Active students can move future scheduled sessions with 12 hours' notice at both ends. Three successful moves per student per action month, in Asia/Kolkata. Reject any overlap with Dec 30 through Jan 3 or a recorded non-cancelled student or mentor booking. Adjacent slots are allowed. S068 already falls in the break and needs confirmation. External availability is unknown.
- Run one process per trusted local `actions_log.jsonl`. Synchronous writes replace the log atomically before changing memory. Restart replays moves and retains quotas and receipts. Rewriting the log suits this small dataset.
