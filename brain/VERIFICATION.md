# Verification

All on 28 Dec 2026, on Node 22.24 and PostgreSQL 16 on one computer, with invented people only.

| ID | What | Command | Result |
|---|---|---|---|
| V-001 | Types and build | `npm run typecheck`, `npm run build` | VERIFIED, no errors |
| V-002 | Rules and permissions, against a real database | `npm test` | VERIFIED, 41 of 41 passed |
| V-003 | Known security problems in packages | `npm audit` | VERIFIED, 0 found |
| V-004 | Every role in a real browser (Chromium), with the line cut, answers lost after the server had stored them, and a very slow line; a register clash; roll call; corrections; follow up; Excel files; cards; a QR code read through a made-up camera; signing out | `npm run test:browser` | First run FAILED, 16 of 33 checks: a browser option in the test itself hid a header the app checks. Fixed in the test. Last run VERIFIED, 34 of 34 passed, with no errors in any page |
| V-005 | Full size: 1,008 learners, 68,000 gate marks, 8,000 registers; then four gate devices and 21 teachers sending at once with one answer in four lost | `npm run test:load` | First run FAILED: the school report ran for more than a minute and was stopped. After C-004 VERIFIED: 768 of 768 arrivals and 168 of 168 registers stored once, 95 in 100 sends answered within about a quarter of a second, daily pages within about a tenth of a second, a learner or class over the term under half a second, the school report about 3 seconds and its Excel file about 4 |
| V-006 | The tests notice broken rules | Broke 15 rules one at a time and ran `npm test` | 14 caught, 1 missed. After C-007 VERIFIED, the 15th is caught too |
| V-007 | Backup and restore | `pg_dump -Fc`, `pg_restore` into a new database, compared counts and a checksum of 20 school days | VERIFIED, the same, and the guard against deleting came back too |
| V-008 | The saved copy, in an empty folder with an empty database, following README | `npm ci`, `practice`, `db:role`, `build`, `start` | VERIFIED up to the sign-in page |
| V-009 | A real phone or tablet, a real scanner, a printed card, bright light at a gate | None | NOT VERIFIED |
| V-010 | Hosting, https, the school's own network | None | NOT VERIFIED |
| V-011 | The live biodata database | Tested against a copy of its table definitions, never the live one | NOT VERIFIED |
| V-012 | Real gate and class routines, and how long a real queue takes | None | NOT VERIFIED |
| V-013 | Printing on paper | Cards and the paper sheet made as PDF and looked at | PARTIALLY VERIFIED |
| V-014 | First administrator: closed with no code, a short code or an existing administrator; wrong codes slowed down; two presses at once make one | `npm test` | VERIFIED, 46 of 46 rule tests passed in all |
| V-015 | Every rule test over a direct connection, and again through a copy of the database API | `npm test`, `THROUGH_API=1 npm test` | VERIFIED, 51 of 51 both ways, and all 36 browser checks through the copy (`THROUGH_API=1 npm run test:browser`). The real API: NOT VERIFIED yet |
| V-016 | PostgreSQL 10.23: rule tests, every role in the browser, and full size | `npm test`, `test:browser`, `test:load` with `TEST_DATABASE_URL` on 10 | First run FAILED: keyword column names, found one by one. After C-011 VERIFIED: 51 of 51, 36 of 36, and the same figures as V-005 (school report about 3 seconds) |
| V-017 | The API's own code run on this computer in front of PostgreSQL 10, with only the host's signature played by a stand-in | `THROUGH_API=<its folder> npm test`, `test:browser`, `test:load` | VERIFIED: 48 of 48, 36 of 36, and at full size all 768 arrivals and 168 registers stored once, although the API told the devices to wait 72 times (it allows 300 statements a second; this packs a morning into seconds). The API on the hosting: NOT VERIFIED yet |
| V-018 | The live site and its database, 28 and 29 Dec 2026 | Pages and private addresses opened from outside, again after two quiet hours; error log read; tables, rules and this login's rights on the hosting compared by checksum with the tested ones | VERIFIED: sign-in and first-administrator pages answer from the database, private addresses give 401, this folder gives 404, no errors, all nine checksums the same. NOT VERIFIED: making an account, signing in or saving a mark on the live site, which waits for the owner (T-009) |
