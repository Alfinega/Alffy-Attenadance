-- What the attendance app's own database login may touch. Run by scripts/app-role.ts.
-- It has no right at all to marks, health notes, guardians, addresses, dates of birth or photos.
grant usage on schema public, attendance to attendance_app;
grant select, insert on all tables in schema attendance to attendance_app;
grant usage on all sequences in schema attendance to attendance_app;
grant execute on all functions in schema attendance to attendance_app;
grant update on attendance.setting, attendance.term_dates, attendance.closed_day, attendance.card, attendance.excuse, attendance.period,
  attendance.timetable, attendance.cover, attendance.lesson to attendance_app;
grant delete on attendance.closed_day, attendance.duty, attendance.timetable, attendance.cover, attendance.subject_choice to attendance_app;
grant select (id, name, admission_no, sex, status, residence, house, created_at) on public.students to attendance_app;
grant select on public.classes, public.subjects, public.enrolments, public.teaching, public.settings, public."user", public.staff to attendance_app;
grant update (must_change_password) on public.staff to attendance_app;
grant select, insert, update, delete on public.session, public.sign_in_attempts to attendance_app;
grant select, update on public.account to attendance_app;
grant select on public.verification to attendance_app;
grant insert (actor_id, actor_email, action, detail, student_id, changes) on public.audit_log to attendance_app;
-- Compiling plans costs a second or two on the long reports and saves nothing here (tests/load.ts).
do $$ begin if current_setting('server_version_num')::int >= 110000 then alter role attendance_app set jit = off; end if; end $$;
