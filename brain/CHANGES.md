# Changes

| ID | Date | Change | Files | Why, risks, checks |
|---|---|---|---|---|
| C-001 | 28 Dec 2026 | First version | Everything | D-001 to D-013. V-001 to V-004 |
| C-002 | 28 Dec 2026 | One mark the database refuses no longer blocks the others behind it | `src/lib/services/gate.ts` | Found while testing. V-002 |
| C-003 | 28 Dec 2026 | Signed out without signing in counts as here, arrival not known | `db/migrations/002_days.sql` | It read as absent. V-002 |
| C-004 | 28 Dec 2026 | Long reports made fast | `db/migrations/002_days.sql`, `db/app-role.sql` | D-014. V-005 |
| C-005 | 28 Dec 2026 | Signing out without a network is refused | `src/client/shell.tsx` | D-015. V-004 |
| C-006 | 28 Dec 2026 | Screen faults: unreadable "Connected" text, a warning that stayed after it was put right, layout of the early leave form | `src/app/globals.css`, `src/client/gate.tsx`, `src/client/lessons.tsx` | Seen in the screenshots. V-004 |
| C-007 | 28 Dec 2026 | A test for a corrected leaving time | `tests/lessons.test.ts` | V-006 showed no test covered it |
| C-008 | 28 Dec 2026 | The first administrator's page, open only with a set-up code and only while no administrator exists | `db/migrations/003_first_admin.sql`, `src/lib/services/first-admin.ts`, `src/app/first-admin/page.tsx`, `src/app/actions.ts`, `src/app/sign-in/page.tsx` | D-017. V-014 |
| C-009 | 28 Dec 2026 | Moved to its own public repository, private facts taken out of this folder and the README before the first push | `brain/`, `README.md`, `.vercelignore` | D-016 |
| C-010 | 28 Dec 2026 | A client for the owner's database API, standing in for a direct connection. A statement is sent again only when it certainly never ran | `src/lib/http-pool.ts`, `src/lib/db.ts`, `tests/fake-api.ts`, `tests/http-pool.test.ts` | D-018. V-015 |
| C-011 | 28 Dec 2026 | Works on PostgreSQL 10 as well as 16: no `materialized`, `execute function`, `jit` or built-in `gen_random_uuid`, and keyword column names written with `as`. Rights can go to a login with another name. Functions run in Singapore, beside the database | `db/`, `scripts/app-role.ts`, `src/lib/services/`, `src/lib/view.ts`, `vercel.json` | The owner's hosting has only PostgreSQL 10. V-016 |
| C-012 | 28 Dec 2026 | The real client for the owner's database API in place of C-010, which was written before the API's shape was known and is removed. A connection cut in the middle of a change no longer stops the whole app: found by a new test, it did before. A card scan is one statement instead of four. The full-size check now waits and resends when told to, as a real device does | `src/lib/alffy-db.ts`, `src/lib/db.ts`, `src/lib/services/gate.ts`, `tests/through-api.ts`, `tests/cut.test.ts`, `tests/load.ts` | D-019. V-017 |
| C-013 | 28 Dec 2026 | Live. The final database API client, the API's address in the site's production settings, functions in Singapore | `src/lib/alffy-db.ts`, hosting settings | D-019. V-018 |
