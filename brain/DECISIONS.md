# Decisions

| ID | Date | Decision | Why |
|---|---|---|---|
| D-001 | 28 Dec 2026 | A part of the biodata system (same database, learners and accounts) that runs as its own app | Nobody is typed twice; the gate can never reach private details; either app can be updated while the other runs |
| D-002 | 28 Dec 2026 | A printed card with a random QR code, read by a USB or Bluetooth scanner or a tablet camera, then name search, then paper | Seconds each, cheap to reprint, works without a network. Learners don't have phones at school; ticking a list at the gate is slow; typed numbers get mistyped |
| D-003 | 28 Dec 2026 | No fingerprints, faces or location | Children's records. It is the school's question to raise, not a setting |
| D-004 | 28 Dec 2026 | The code is random and holds nothing about the learner | A lost card can be stopped, and can't be guessed or read for details |
| D-005 | 28 Dec 2026 | Boarders are counted by a morning roll call | They don't pass the gate. The same roll can cover the whole class when the gate is down |
| D-006 | 28 Dec 2026 | Ids are made on the device and marks are kept until answered for | The network is unreliable. This is what stops lost and doubled marks |
| D-007 | 28 Dec 2026 | Nothing is ever overwritten; corrections and changed registers are new records with a reason | A register must be able to show who changed what |
| D-008 | 28 Dec 2026 | A day without a gate or roll is "no record", not absent | A power cut must not mark a thousand children absent |
| D-009 | 28 Dec 2026 | Differences are shown to a person and never settled by the system | Either record can be the wrong one |
| D-010 | 28 Dec 2026 | A forgotten sign-out is listed, with no time made up | An invented time looks like evidence |
| D-011 | 28 Dec 2026 | The gate asks why and who allowed it before an early leave | The question a parent or the police would ask |
| D-012 | 28 Dec 2026 | A missing register is reported as "none was saved", with a line asking the reader to ask first | Reports that compare teachers should be read with care |
| D-013 | 28 Dec 2026 | School decisions are settings that read "Not decided", with the value used meanwhile | The system must not quietly decide for the school |
| D-014 | 28 Dec 2026 | The long queries run with two database planner options switched off (nested loops and JIT) | At full size the school report ran for more than a minute without finishing; it now takes about 3 seconds (V-005) |
| D-015 | 28 Dec 2026 | Signing out is refused without a network | It would empty the device and leave the gate with no learners and no way back in |
| D-016 | 28 Dec 2026 | This public repository holds no facts about the school that aren't public. The owner keeps those separately | The repository is public, and git keeps history for good |
| D-017 | 28 Dec 2026 | The first administrator needs a set-up code from the site's own settings, and the database refuses a second one | A stranger who finds the address must not be able to take the school's system over |
| D-018 | 28 Dec 2026 | The app can reach PostgreSQL through the owner's HTTPS database API as well as directly | The owner's database is on shared hosting. The same code and tests run both ways |
| D-019 | 28 Dec 2026 | Replaces D-018: the API carries ordinary PostgreSQL over a secure WebSocket, and knows this app by the identity its host signs for the live site only | No password or key for the database exists outside the owner's hosting. A preview copy can't reach the records |

## Still the school's to decide
The system uses the value shown until someone records a decision.

| Decision | Used until then |
|---|---|
| Late after | 08:00 |
| Day scholars may leave from | 16:30 |
| How boarders are counted | Morning roll call, by class |
| Must a named person approve leaving early | Yes |
| "Not here yet" becomes "absent" at | 10:00 |
| Gate closes | 18:30 |
| School days | Monday to Friday |
| Days a class teacher may correct | 7 |
| Minutes into a lesson a learner may reach school and still be expected in it | 10 |
| Absences in a row before follow-up | 3 |
| Attendance below which a learner is at risk | 85% |
| How excused days count | Left out of the percentage |
| What a card shows | Name, school and code |

Outside the software: term dates, who runs the gate and with what equipment, how long records are kept, who owns the backups, what parents are told, whether parents get messages, where it is hosted.
