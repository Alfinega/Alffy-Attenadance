# School Attendance

Daily sign-in and sign-out, and a register for every lesson, for a secondary school with day and boarding learners. Next.js, PostgreSQL, Zod and Better Auth.

It is a part of the biodata system that runs as its own small app. It uses the same database, so learners, classes, subjects, teaching and staff accounts are never typed again.

Read `brain/README.md` before changing anything.

## Start it beside the biodata system
You need Node 22 or later, PostgreSQL 10 or later, and a database where the rebuilt biodata system (migrations 001 to 003) is already installed. Back that database up first.

```sh
npm ci
cp .env.example .env.local        # fill in DATABASE_ADMIN_URL
npm run db:migrate                # adds a schema called attendance, and changes no biodata table
npm run db:role                   # makes the app's own limited login; put the address it prints in .env.local as DATABASE_URL
npm run build
npm start
```

Sign in with a biodata account. Set `APP_URL` to the https address before anyone uses it on a phone: without https, a browser allows neither the camera nor working without a network.

If your hosting makes the login itself, run `APP_ROLE=its_name npm run db:role` instead: it only gives that login the app's rights. Works on PostgreSQL 10 and later.

**The first administrator:** set `SETUP_CODE` to a long random code in the site's own settings, open `/first-admin`, and enter it with your name, email and password. The page works once and only while no administrator exists. Accounts after that are made in the biodata system.

**First jobs inside, as digital manager:** enter the term dates, record the school's decisions, give gate and head of department duties, enter the bell times and each class's timetable, then make and print the cards.

## The live site
Every push to the default branch goes live. The site reaches its database through the owner's database API: set `ALFFY_DB_URL` instead of `DATABASE_URL`, in production only. There is no password for it, because the API recognises the live site by the identity its host signs. Preview copies can't reach the records.

Changes to the tables never run from the live site. Add a new numbered file in `db/migrations` and have it installed on the database's own hosting first, then push the code that needs it.

## Try it with invented people
Use an empty database, and never the real one. This also creates the biodata tables there.

```sh
npm run practice                  # prints ten sign-ins and one practice password
npm run db:role
```

Add `PRACTICE_COPY=1` to `.env.local` to show the practice banner.

## Check it
The tests make and drop their own databases, all named `att_t_…`, on a local PostgreSQL only. Set `TEST_DATABASE_URL` to its owner login if it isn't `postgres://postgres@localhost:5433/postgres`. They also give the local `attendance_app` login a test password, so run `npm run db:role` again afterwards if you use one.

```sh
npm run typecheck
npm test                          # the rules, against a real database (seconds)
npm run build
npm run test:browser              # every role in a real browser, with the network failing (about 80 seconds)
npm run test:load                 # 1,008 learners, a full term, a busy morning (about a minute)
```

## Back it up
One backup of the shared database holds both systems. Use the owner's login, not the app's.

```sh
pg_dump -Fc "$DATABASE_ADMIN_URL" -f school.dump
pg_restore --no-owner -d "$NEW_DATABASE_URL" school.dump
npm run db:role                   # against the new database
```

It holds children's records. Keep it as carefully as the system itself.

## When the network or the power goes
Carry on. The gate and lesson screens keep each mark on the device and send it later. Don't sign out until the bar says "Everything is sent". If a device says it can't keep records, use the paper sheet (Class page, Paper sheet), then enter it as a roll call or as corrections.
