-- The tables the November version created. On the existing database this file is already
-- recorded as applied and is skipped; it is here so that an empty database ends up identical.
create table if not exists classes (
  id integer generated always as identity primary key,
  level text not null, stream text not null default '', unique (level, stream)
);
create table if not exists subjects (
  id integer generated always as identity primary key,
  name text not null unique, sort_order integer not null default 0, active boolean not null default true
);
create table if not exists students (
  id integer generated always as identity primary key,
  admission_no text unique, name text not null,
  sex text not null check (sex in ('M','F')),
  date_of_birth date,
  age_recorded integer check (age_recorded is null or age_recorded between 8 and 30),
  house text,
  ple_aggregate integer check (ple_aggregate is null or ple_aggregate between 4 and 36),
  religion text, residence text, former_school text,
  parent_guardian text, address text, contact text, health_problem text,
  status text not null default 'active' check (status in ('active','transferred','completed','withdrawn')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists student_photos (
  student_id integer primary key references students(id) on delete cascade,
  content_type text not null, data bytea not null, updated_at timestamptz not null default now()
);
create table if not exists enrolments (
  id integer generated always as identity primary key,
  student_id integer not null references students(id) on delete restrict,
  class_id integer not null references classes(id) on delete restrict,
  academic_year integer not null check (academic_year between 2000 and 2100),
  unique (student_id, academic_year)
);
create table if not exists assessments (
  id integer generated always as identity primary key,
  enrolment_id integer not null references enrolments(id) on delete cascade,
  subject_id integer not null references subjects(id) on delete restrict,
  term integer not null check (term in (1,2,3)),
  c1 numeric check (c1 is null or c1 between 0 and 3), c2 numeric check (c2 is null or c2 between 0 and 3),
  c3 numeric check (c3 is null or c3 between 0 and 3), c4 numeric check (c4 is null or c4 between 0 and 3),
  teacher_initials text,
  aoi20 numeric check (aoi20 is null or aoi20 between 0 and 20),
  exam80 numeric check (exam80 is null or exam80 between 0 and 80),
  unique (enrolment_id, subject_id, term)
);
create table if not exists term_summaries (
  id integer generated always as identity primary key,
  enrolment_id integer not null references enrolments(id) on delete cascade,
  term integer not null check (term in (1,2,3)),
  competence_levels text, generic_skills text, unique (enrolment_id, term)
);
create table if not exists projects (
  id integer generated always as identity primary key,
  enrolment_id integer not null references enrolments(id) on delete cascade,
  slot integer not null check (slot in (1,2)),
  title text, remarks text, values_exhibited text, score text, unique (enrolment_id, slot)
);
create table if not exists class_teacher_comments (
  enrolment_id integer primary key references enrolments(id) on delete cascade,
  comment text, teacher_name text
);
create table if not exists audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(), actor_id text, actor_email text, action text not null, detail text
);
