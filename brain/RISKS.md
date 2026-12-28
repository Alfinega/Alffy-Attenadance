# Risks

| ID | Risk | What limits it | Open |
|---|---|---|---|
| R-001 | A learner scans a friend's card | The name and class fill the screen, and staff look up | Yes. No photo is shown, on purpose. Differences with the lesson registers catch some |
| R-002 | A device breaks or is stolen before its marks are sent | It sends as soon as it can, and shows how many wait | Yes. Those marks are gone. Use paper for a device that can't connect all day |
| R-003 | A shared device holds learners' names and card codes until sign-out | No other details; signing out empties it; screen lock needed | Yes, needs a school rule on devices |
| R-004 | Password only, with no second step | Limits on wrong tries, 14 hour sessions, each teacher limited to their classes | Yes |
| R-005 | The biodata system's rebuilt database must be live first | `db:migrate` stops if its tables aren't there | Yes, and its accounts must be real |
| R-006 | Boarder or day comes from free text in biodata. Anything not starting "board" counts as day | The decisions page lists values it doesn't recognise | Check once real learners are in |
| R-007 | Someone changes a device's clock while it's without a network | The clock is checked at each contact, and both times are kept | Small |
| R-008 | A teacher can't be timetabled in two classes at once, so joint lessons need two registers | Cover, or "A lesson that isn't in this list" | Ask the school if joint lessons are common |
| R-009 | Lessons timetabled before the school starts using it count as missing registers | Start the timetable from the first real day | Yes |
| R-010 | Without https, phones allow neither the camera nor working offline | `APP_URL` and hosting | Yes, hosting not chosen |
| R-011 | How long records are kept isn't decided, and nothing is deleted | None | School decision. The Data Protection and Privacy Act, 2019 applies |
| R-012 | Backups need a named owner | One backup covers both systems (V-007) | Yes |
| R-013 | Attendance figures used to judge teachers | D-012 | Needs a school rule |
| R-014 | PostgreSQL 10 stopped getting security fixes in November 2022 | The database takes no outside connections; the app's login is limited | Yes. Move to a supported version when the hosting offers one |
