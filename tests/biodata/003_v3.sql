-- Everything here only adds. No column or row from the November version is changed or removed.

-- Better Auth tables (already present on the existing database).
create table if not exists "user" (
  id text primary key, name text not null, email text not null unique, "emailVerified" boolean not null,
  image text, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now(),
  role text, banned boolean, "banReason" text, "banExpires" timestamptz
);
create table if not exists session (
  id text primary key, "expiresAt" timestamptz not null, token text not null unique,
  "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null,
  "ipAddress" text, "userAgent" text, "userId" text not null references "user"(id) on delete cascade, "impersonatedBy" text
);
create table if not exists account (
  id text primary key, "accountId" text not null, "providerId" text not null,
  "userId" text not null references "user"(id) on delete cascade,
  "accessToken" text, "refreshToken" text, "idToken" text,
  "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz, scope text, password text,
  "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null
);
create table if not exists verification (
  id text primary key, identifier text not null, value text not null, "expiresAt" timestamptz not null,
  "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now()
);

-- Staff details the sign-in tables have no place for.
create table staff (
  user_id text primary key references "user"(id) on delete cascade,
  initials text, must_change_password boolean not null default false
);

-- Who teaches what. subject_id null = class teacher.
create table teaching (
  id integer generated always as identity primary key,
  user_id text not null references "user"(id) on delete cascade,
  class_id integer not null references classes(id) on delete restrict,
  subject_id integer references subjects(id) on delete restrict,
  academic_year integer not null check (academic_year between 2000 and 2100)
);
create unique index teaching_once on teaching (user_id, class_id, academic_year, coalesce(subject_id, 0));

alter table students add column lin text unique;
alter table students add column uneb_index_no text;

create table guardians (
  id integer generated always as identity primary key,
  student_id integer not null references students(id) on delete restrict,
  position integer not null check (position between 1 and 3),
  name text not null, relationship text, phone text, alt_phone text, address text,
  unique (student_id, position)
);
insert into guardians (student_id, position, name, phone, address)
  select id, 1, parent_guardian, contact, address from students where parent_guardian is not null;

alter table assessments add column updated_at timestamptz not null default now();
alter table assessments add column updated_by text;

create table term_locks (
  academic_year integer not null, term integer not null check (term in (1,2,3)),
  locked_by text, locked_at timestamptz not null default now(), primary key (academic_year, term)
);
create table settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table sign_in_attempts (key text primary key, failures integer not null, window_start timestamptz not null);
create table app_secrets (name text primary key, value text not null, created_at timestamptz not null default now());

alter table audit_log add column student_id integer;
alter table audit_log add column changes jsonb;
create index audit_log_student on audit_log (student_id);
create index audit_log_at on audit_log (at desc);
create index enrolments_class_year on enrolments (class_id, academic_year);
create index students_name on students (lower(name));

-- The audit log can be added to and read, never edited or emptied by the app.
create function audit_log_is_append_only() returns trigger language plpgsql as $$
begin raise exception 'audit_log is append-only'; end $$;
create trigger audit_log_no_change before update or delete on audit_log
  for each row execute procedure audit_log_is_append_only();
create trigger audit_log_no_truncate before truncate on audit_log
  for each statement execute procedure audit_log_is_append_only();
