-- The one place that decides what a learner's day was. Every page, flag, report and file reads it.
-- r holds the school's rules as text: tz, week, late_after, leave_from, absent_after, close_at, boarders.
create function attendance.school_days(p_from date, p_to date, r jsonb)
returns table (day date, academic_year int, term int) language sql stable as $$
  select d::date, t.academic_year, t.term from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
  join attendance.term_dates t on d::date between t.starts_on and t.ends_on
  where r->'week' @> to_jsonb(extract(isodow from d)::int)
    and not exists (select 1 from attendance.closed_day c where c.day = d::date and c.level = '')
$$;

-- The planner can't know how many days it will be asked for, so it guesses few and joins row by row. Over a whole term that took more than a minute.
-- Turning those joins off keeps one day quick and brings a term for the whole school down to seconds (tests/load.ts).
create function attendance.days(p_from date, p_to date, r jsonb, p_class int default null, p_student int default null, p_now timestamptz default now())
returns table (day date, term int, student_id int, enrolment_id int, class_id int, boarder boolean, status text,
  arrived_at timestamptz, left_at timestamptz, left_early boolean, left_reason text, sign_out text, by_roll_call boolean, corrected boolean, excuse text)
language sql stable set enable_nestloop = off as $$
with today as (select (p_now at time zone (r->>'tz'))::date d, (p_now at time zone (r->>'tz'))::time t),
sd as (select s.* from attendance.school_days(p_from, least(p_to, (select d from today)), r) s),
people as (
  select e.id enrolment_id, e.student_id, e.class_id, e.academic_year, c.level, s.status, coalesce(s.residence, '') ilike 'board%' boarder,
    (s.created_at at time zone (r->>'tz'))::date since
  from public.enrolments e join public.students s on s.id = e.student_id join public.classes c on c.id = e.class_id
  where (p_class is null or e.class_id = p_class) and (p_student is null or e.student_id = p_student)
    and e.academic_year in (select distinct academic_year from sd)),
-- Someone who has left the school counts up to their last recorded day.
last_day as (
  select p.student_id, max(x.day) d from people p join lateral (
    (select m.day from attendance.movement m where m.student_id = p.student_id order by m.day desc limit 1) union all
    (select c.day from attendance.day_correction c where c.student_id = p.student_id order by c.day desc limit 1)) x on true
  where p.status <> 'active' group by p.student_id),
moves as (
  select m.*, u.movement_id is not null undone from attendance.movement m left join attendance.movement_undo u on u.movement_id = m.id
  where m.day between p_from and p_to and (p_student is null or m.student_id = p_student)
    and (p_class is null or m.student_id in (select student_id from people))),
fixes as (
  select distinct on (c.student_id, c.day) c.* from attendance.day_correction c
  where c.day between p_from and p_to and (p_student is null or c.student_id = p_student) order by c.student_id, c.day, c.id desc),
-- A correction replaces what came before it. Marks made after it still count.
live as (
  select m.* from moves m left join fixes f on f.student_id = m.student_id and f.day = m.day where not m.undone and (f.id is null or m.at > f.made_at)),
seen as (
  select l.student_id, l.day, min(l.at) filter (where l.direction = 'in') first_in, max(l.at) filter (where l.direction = 'in') last_in,
    max(l.at) filter (where l.direction = 'out') last_out,
    (array_agg(l.source order by l.at) filter (where l.direction = 'in'))[1] in_source,
    (array_agg(l.late order by l.at) filter (where l.direction = 'in'))[1] said_late,
    (array_agg(l.reason order by l.at desc) filter (where l.direction = 'out'))[1] out_reason
  from live l group by l.student_id, l.day),
gate as (select distinct m.day from attendance.movement m where m.day between p_from and p_to and m.direction = 'in' and m.source <> 'roll_call'),
rolls as (select x.day, x.class_id, bool_or(x.scope = 'all') everyone from attendance.roll_call x where x.day between p_from and p_to group by 1, 2),
base as (
  select sd.day, sd.term, p.*, f.id fix, f.status fix_status, f.left_unknown,
    coalesce(f.arrived_at, s.first_in) arrived,
    case when s.last_out > coalesce(s.last_in, '-infinity') then s.last_out when s.last_in is not null then null else f.left_at end gone,
    s.first_in, s.last_out, s.last_in, s.in_source, s.said_late, s.out_reason, x.kind excuse,
    (g.day is not null) gate_used, ro.class_id is not null rolled, coalesce(ro.everyone, false) rolled_all
  from sd join people p on p.academic_year = sd.academic_year
  left join last_day z on z.student_id = p.student_id
  left join fixes f on f.student_id = p.student_id and f.day = sd.day
  left join seen s on s.student_id = p.student_id and s.day = sd.day
  left join gate g on g.day = sd.day
  left join rolls ro on ro.day = sd.day and ro.class_id = p.class_id
  left join lateral (select e.kind from attendance.excuse e where e.student_id = p.student_id and sd.day between e.from_day and e.to_day and e.withdrawn_at is null order by e.id desc limit 1) x on true
  where not exists (select 1 from attendance.closed_day c where c.day = sd.day and c.level = p.level)
    and (p.status = 'active' or sd.day <= z.d) and (sd.day >= p.since or s.first_in is not null or f.id is not null)),
judged as (
  select b.*, case
    when b.fix_status in ('present','late') then b.fix_status
    when b.first_in is not null then case
      when b.said_late is not null then case when b.said_late then 'late' else 'present' end
      when b.in_source = 'roll_call' then 'present'
      when (b.first_in at time zone (r->>'tz'))::time > (r->>'late_after')::time then 'late' else 'present' end
    -- Signed out without ever signing in: they were at school, and the arrival time isn't known.
    when b.fix is null and b.last_out is not null then 'present'
    when b.fix_status = 'absent' then case when b.excuse is not null then 'excused' else 'absent' end
    when b.excuse is not null then 'excused'
    when b.rolled_all or (b.rolled and b.boarder) then 'absent'
    when b.boarder and r->>'boarders' = 'roll_call' then 'unknown'
    when b.gate_used and (b.day < (select d from today) or (select t from today) >= (r->>'absent_after')::time) then 'absent'
    when b.day = (select d from today) and (select t from today) < (r->>'absent_after')::time then 'pending'
    else 'unknown' end st
  from base b)
select j.day, j.term, j.student_id, j.enrolment_id, j.class_id, j.boarder, j.st, j.arrived, j.gone,
  coalesce(j.gone is not null and not j.boarder and (j.gone at time zone (r->>'tz'))::time < (r->>'leave_from')::time, false),
  case when j.gone is not null then j.out_reason end,
  case when j.st not in ('present','late') then 'none' when j.gone is not null then 'yes'
    when j.boarder and r->>'boarders' = 'roll_call' then 'none' when coalesce(j.left_unknown, false) then 'not_known'
    when j.day = (select d from today) and (select t from today) < (r->>'close_at')::time then 'here' else 'missing' end,
  coalesce(j.in_source = 'roll_call', false), j.fix is not null, j.excuse
from judged j
$$;

-- Two disagreements between the gate and the lesson registers:
-- missed_lesson: at school for the whole lesson, but marked absent in it.
-- not_at_gate: marked present in a lesson on a day the gate or roll call has no arrival for them.
create function attendance.flags(p_from date, p_to date, r jsonb, p_class int default null, p_student int default null, p_now timestamptz default now())
returns table (kind text, student_id int, class_id int, day date, period_id int, period text, subject_id int, taken_by text,
  outcome text, note text, answered_by text)
language sql stable set enable_nestloop = off as $$
with d as (select * from attendance.days(p_from, p_to, r, p_class, p_student, p_now)),
marks as (
  select l.day, l.period_id, l.subject_id, l.starts_at, l.ends_at, m.student_id, m.status, g.taken_by
  from attendance.lesson l join attendance.register g on g.id = l.register_id
  cross join lateral (select k.student_id, k.status from attendance.register_mark k where k.register_id = l.register_id and (p_student is null or k.student_id = p_student) offset 0) m
  where l.day between p_from and p_to and l.state = 'taken'
    and (p_class is null or m.student_id in (select d.student_id from d))),
missed as (
  select 'missed_lesson'::text kind, d.student_id, d.class_id, d.day, k.period_id, k.subject_id, k.taken_by
  from marks k join d on d.day = k.day and d.student_id = k.student_id
  where k.status = 'absent' and d.status in ('present','late') and d.excuse is null
    and (d.arrived_at is null or d.by_roll_call or d.arrived_at <= k.starts_at + make_interval(mins => (r->>'lesson_grace')::int))
    and (d.left_at is null or d.left_at >= k.ends_at)
    -- not in another class's register at the same time
    and not exists (select 1 from marks o where o.day = k.day and o.period_id = k.period_id and o.student_id = k.student_id and o.status <> 'absent')
    -- not signed out for part of it
    and not exists (select 1 from attendance.movement a where a.day between p_from and p_to and a.student_id = k.student_id and a.day = k.day and a.direction = 'out' and a.at < k.ends_at
      and not exists (select 1 from attendance.movement_undo u where u.movement_id = a.id)
      and not exists (select 1 from attendance.movement b where b.day between p_from and p_to and b.student_id = a.student_id and b.day = a.day and b.direction = 'in' and b.at > a.at
        and b.at <= k.starts_at + make_interval(mins => (r->>'lesson_grace')::int)))),
unseen as (
  select distinct on (d.student_id, d.day) 'not_at_gate'::text kind, d.student_id, d.class_id, d.day, k.period_id, k.subject_id, k.taken_by
  from marks k join d on d.day = k.day and d.student_id = k.student_id
  where k.status <> 'absent' and d.status in ('absent','pending','excused') order by d.student_id, d.day, k.starts_at)
select f.kind, f.student_id, f.class_id, f.day, f.period_id, p.name, f.subject_id, f.taken_by, u.outcome, u.note, u.made_by
from (select * from missed union all select * from unseen) f join attendance.period p on p.id = f.period_id
left join lateral (select * from attendance.follow_up u where u.kind = f.kind and u.student_id = f.student_id and u.day = f.day
  and (f.kind = 'not_at_gate' or u.period_id = f.period_id) order by u.id desc limit 1) u on true
$$;

-- Lessons the timetable expects, with what became of them.
create function attendance.expected_lessons(p_from date, p_to date, r jsonb, p_now timestamptz default now())
returns table (day date, term int, period_id int, period text, starts_at timestamptz, ends_at timestamptz, class_id int, subject_id int,
  user_id text, cover_id text, lesson_id int, state text)
language sql stable as $$
  select s.day, s.term, p.id, p.name, coalesce(l.starts_at, (s.day + p.starts_at) at time zone (r->>'tz')), coalesce(l.ends_at, (s.day + p.ends_at) at time zone (r->>'tz')),
    t.class_id, t.subject_id, t.user_id, v.user_id, l.id,
    coalesce(l.state, case when (s.day + p.starts_at) at time zone (r->>'tz') > p_now then 'coming' else 'missing' end)
  from attendance.school_days(p_from, p_to, r) s
  join attendance.timetable t on t.weekday = extract(isodow from s.day) and s.day between t.from_day and t.to_day
  join attendance.period p on p.id = t.period_id join public.classes c on c.id = t.class_id
  left join attendance.cover v on v.day = s.day and v.period_id = p.id and v.class_id = t.class_id and v.subject_id = t.subject_id
  left join attendance.lesson l on l.day = s.day and l.period_id = p.id and l.class_id = t.class_id and l.subject_id = t.subject_id
  where not exists (select 1 from attendance.closed_day x where x.day = s.day and x.level = c.level)
$$;

-- From PostgreSQL 11 the false cost above also sets off plan compiling, which costs a second or two and saves nothing. PostgreSQL 10 has no such setting.
do $$ begin
  if current_setting('server_version_num')::int >= 110000 then
    alter function attendance.days(date, date, jsonb, int, int, timestamptz) set jit = off;
    alter function attendance.flags(date, date, jsonb, int, int, timestamptz) set jit = off;
  end if;
end $$;
