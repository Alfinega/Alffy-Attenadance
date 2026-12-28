-- Attendance lives in its own schema, beside the biodata system's tables in "public".
-- Learners, classes, subjects, teaching assignments and staff accounts are only ever read from there.
do $$ begin
  if to_regclass('public.students') is null or to_regclass('public.enrolments') is null or to_regclass('public.teaching') is null then
    raise exception 'The biodata system''s tables are missing. Install the biodata system (version 3) in this database first.';
  end if;
end $$;

create table attendance.setting (
  key text primary key, value jsonb not null,
  decided_by text,                         -- who at the school decided, as typed
  updated_by text, updated_at timestamptz not null default now()
);
create table attendance.app_secret (name text primary key, value text not null);

create table attendance.term_dates (
  academic_year int not null check (academic_year between 2000 and 2100), term int not null check (term in (1,2,3)),
  starts_on date not null, ends_on date not null check (ends_on > starts_on),
  primary key (academic_year, term)
);
create table attendance.closed_day (
  day date not null, level text not null default '',   -- '' = the whole school, or one level such as S4
  reason text not null, primary key (day, level)
);

-- Duties the biodata system has no place for.
create table attendance.duty (
  id int generated always as identity primary key,
  user_id text not null references public."user"(id) on delete cascade,
  kind text not null check (kind in ('gate','principal','hod')),
  subject_id int references public.subjects(id) on delete restrict,
  check ((kind = 'hod') = (subject_id is not null))
);
create unique index duty_once on attendance.duty (user_id, kind, coalesce(subject_id, 0));

-- One live card per learner. A lost card is stopped, never deleted.
create table attendance.card (
  code text primary key check (code ~ '^[0-9A-HJKMNP-TV-Z]{12}$'),
  student_id int not null references public.students(id) on delete restrict,
  issued_by text, issued_at timestamptz not null default now(), stopped_at timestamptz, stopped_reason text
);
create unique index card_live on attendance.card (student_id) where stopped_at is null;

-- The day's roll call of one class, for boarders, or for everyone when the gate can't be used.
create table attendance.roll_call (
  id uuid primary key, class_id int not null references public.classes(id) on delete restrict,
  day date not null, scope text not null check (scope in ('boarders','all')),
  at timestamptz not null, received_at timestamptz not null default now(), taken_by text not null
);
create index roll_call_day on attendance.roll_call (day, class_id);

-- Every arrival and departure. The id is made on the device, so sending the same mark twice changes nothing.
create table attendance.movement (
  id uuid primary key, student_id int not null references public.students(id) on delete restrict,
  day date not null, direction text not null check (direction in ('in','out')),
  at timestamptz not null,                 -- when it happened, by the device's corrected clock
  received_at timestamptz not null default now(),
  source text not null check (source in ('card','search','roll_call')),
  late boolean,                            -- only a roll call says so itself; at the gate the time decides
  reason text, approved_by text,
  roll_call_id uuid references attendance.roll_call(id),
  taken_by text not null, sent_by text not null, device text,
  check ((source = 'roll_call') = (roll_call_id is not null))
);
create index movement_day on attendance.movement (day, student_id, at);
create index movement_student on attendance.movement (student_id, day);
-- A mark undone at the gate, soon after it was made by mistake. The mark itself stays.
create table attendance.movement_undo (
  movement_id uuid primary key, at timestamptz not null, received_at timestamptz not null default now(), undone_by text not null
);

-- A correction replaces the whole day. The newest one counts and older ones stay as history.
create table attendance.day_correction (
  id int generated always as identity primary key,
  student_id int not null references public.students(id) on delete restrict, day date not null,
  status text not null check (status in ('present','late','absent')),
  arrived_at timestamptz, left_at timestamptz, left_unknown boolean not null default false,
  reason text not null check (length(trim(reason)) > 2), made_by text not null, made_at timestamptz not null default now(),
  check (status <> 'absent' or (arrived_at is null and left_at is null and not left_unknown)),
  check (left_at is null or not left_unknown), check (left_at is null or arrived_at is null or left_at > arrived_at)
);
create index day_correction_find on attendance.day_correction (student_id, day, id desc);

-- A known reason for being away.
create table attendance.excuse (
  id int generated always as identity primary key,
  student_id int not null references public.students(id) on delete restrict,
  from_day date not null, to_day date not null check (to_day >= from_day and to_day < from_day + 121),
  kind text not null check (kind in ('sick','family','school_activity','permission','other')), note text,
  made_by text not null, made_at timestamptz not null default now(), withdrawn_by text, withdrawn_at timestamptz
);
create index excuse_find on attendance.excuse (student_id, from_day, to_day) where withdrawn_at is null;

create table attendance.period (
  id int generated always as identity primary key, name text not null,
  starts_at time not null, ends_at time not null check (ends_at > starts_at), active boolean not null default true
);
create unique index period_name on attendance.period (lower(name)) where active;

-- The timetable keeps its history: changing it closes the old line and opens a new one.
create table attendance.timetable (
  id int generated always as identity primary key,
  class_id int not null references public.classes(id) on delete restrict,
  subject_id int not null references public.subjects(id) on delete restrict,
  user_id text not null references public."user"(id) on delete cascade,
  weekday int not null check (weekday between 1 and 7), period_id int not null references attendance.period(id) on delete restrict,
  from_day date not null, to_day date not null check (to_day >= from_day)
);
create index timetable_find on attendance.timetable (weekday, class_id, period_id);
-- A colleague standing in for one lesson.
create table attendance.cover (
  day date not null, period_id int not null references attendance.period(id) on delete restrict,
  class_id int not null references public.classes(id) on delete restrict, subject_id int not null references public.subjects(id) on delete restrict,
  user_id text not null references public."user"(id) on delete cascade, set_by text not null, set_at timestamptz not null default now(),
  primary key (day, period_id, class_id, subject_id)
);
-- Only for subjects some of the class take. No rows for a class and subject means everyone takes it.
create table attendance.subject_choice (
  enrolment_id int not null references public.enrolments(id) on delete cascade,
  subject_id int not null references public.subjects(id) on delete restrict, primary key (enrolment_id, subject_id)
);

create table attendance.lesson (
  id int generated always as identity primary key, day date not null,
  period_id int not null references attendance.period(id) on delete restrict,
  class_id int not null references public.classes(id) on delete restrict, subject_id int not null references public.subjects(id) on delete restrict,
  starts_at timestamptz not null, ends_at timestamptz not null,       -- kept here so a later change of bell times doesn't move old lessons
  state text not null check (state in ('taken','not_taught')), register_id uuid not null,
  unique (day, period_id, class_id, subject_id)
);
-- Each save of a register is a full copy. lesson.register_id points at the one that counts.
create table attendance.register (
  id uuid primary key, lesson_id int not null references attendance.lesson(id) on delete restrict,
  previous_id uuid references attendance.register(id), state text not null check (state in ('taken','not_taught')),
  reason text, at timestamptz not null, received_at timestamptz not null default now(), taken_by text not null, device text,
  check (previous_id is null or length(trim(coalesce(reason, ''))) > 2), check (state = 'taken' or reason is not null)
);
create index register_lesson on attendance.register (lesson_id, received_at);
alter table attendance.lesson add foreign key (register_id) references attendance.register(id) deferrable initially deferred;
create table attendance.register_mark (
  register_id uuid not null references attendance.register(id) on delete restrict,
  student_id int not null references public.students(id) on delete restrict,
  status text not null check (status in ('present','late','absent')), primary key (register_id, student_id)
);
create index register_mark_student on attendance.register_mark (student_id);

-- What a person found out about a flag. The newest answer counts.
create table attendance.follow_up (
  id int generated always as identity primary key, kind text not null check (kind in ('missed_lesson','not_at_gate')),
  student_id int not null references public.students(id) on delete restrict, day date not null, period_id int not null default 0,
  outcome text not null check (outcome in ('explained','no_reason','mistake')), note text, made_by text not null, made_at timestamptz not null default now()
);
create index follow_up_find on attendance.follow_up (student_id, day, kind, period_id, id desc);

-- Marks and their history can be added to and read, never edited or removed.
create function attendance.refuse_change() returns trigger language plpgsql as $$
begin raise exception '%.% is append-only', tg_table_schema, tg_table_name using errcode = 'restrict_violation'; end $$;
do $$ declare t text; begin
  foreach t in array array['roll_call','movement','movement_undo','day_correction','register','register_mark','follow_up'] loop
    execute format('create trigger append_only before update or delete on attendance.%I for each row execute procedure attendance.refuse_change()', t);
    execute format('create trigger append_only_all before truncate on attendance.%I for each statement execute procedure attendance.refuse_change()', t);
  end loop;
end $$;

-- The shared activity log lives in the biodata system. This view shows attendance entries only.
create view attendance.activity as
  select a.id, a.at, a.actor_email, a.action, a.detail, a.student_id, a.changes from public.audit_log a where a.action like 'attendance.%';
