# Architecture

## Shared with biodata
One PostgreSQL database. `public` belongs to the biodata system. This app adds a schema, `attendance`, and changes no biodata table. It signs in to the database as `attendance_app`, which can read learners' id, name, admission number, sex, status, residence and house, plus classes, subjects, enrolments, teaching and accounts. It has no right to marks, health notes, guardians, addresses, dates of birth or photos (`db/app-role.sql`). It writes to the biodata system's own activity log, with names starting `attendance.`

Accounts and passwords are the biodata system's. Sessions are separate, so signing out of one doesn't sign out of the other.

## Records
| Table | Holds |
|---|---|
| movement, movement_undo | Each scan in or out, with the time on the device, the time it arrived, who took it. An undo is a second record |
| roll_call | A class teacher's morning roll. Its arrivals are movements too |
| day_correction | A corrected day. It replaces the whole day, the newest counts, later scans still count |
| excuse | A known reason for being away, for a run of days |
| lesson, register, register_mark | One lesson, and a full copy of its register at each save. The lesson points at the copy that counts |
| follow_up | What was found out about a difference |
| period, timetable, cover, subject_choice | Bell times, who teaches what when, stand-ins, optional subjects |
| card | Random 12 character codes. A lost card is stopped and a new one made |
| term_dates, closed_day, setting, duty, app_secret | Calendar, school decisions, gate, Principal and head of department duties, the sign-in secret |

Movements, undos, roll calls, corrections, registers and follow-ups can't be edited or deleted, even by the database's owner. Triggers refuse it.

## Where each rule lives
- What a learner's day was: `attendance.days` in `db/migrations/002_days.sql`, and nowhere else. Present, late, absent, excused, not here yet, or no record. A day the gate wasn't used is "no record" and never counts against anyone.
- Differences: `attendance.flags`. *At school, not in the lesson*: here for the whole lesson but marked away. *In the lesson, no arrival recorded*: marked here, nothing from the gate or the roll.
- Who may do what: `src/lib/access.ts`, checked again by every action and service.
- School decisions: `src/lib/settings.ts`, used by the SQL through one JSON value.

## Working without a network
1. The gate and lesson screens keep the learner list on the device.
2. A mark gets its id on the device and is stored there before the screen confirms it.
3. A mark leaves the device only after the server has answered for that id.
4. The id is the primary key, so sending again stores nothing twice.
5. A register also says which copy its sender had seen. If a colleague has saved since, it is refused and the teacher chooses.
6. The device's clock is compared with the server's at each contact, and marks use the server's time.
7. Signing out is refused while marks wait or without a network, and it empties the learner list.

The service worker stores empty screens and scripts, never a child's details.

```mermaid
flowchart LR
  Card[Card scanned] --> Device[Stored on the device]
  Device --> Screen[Name on the screen]
  Device -->|when there is a network| Server[Stored once, by id]
  Server -->|receipt| Clear[Removed from the device]
  Lesson[Register on the teacher's phone] --> Device2[Stored on the phone] --> Server
  Server --> Days[What the day was] --> Flags[Where gate and lessons differ] --> Reports
```
