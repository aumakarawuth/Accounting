-- migrate:up
-- ผู้ดูแลระบบลบทั้งห้องถาวร: บริษัททุกแห่งของห้อง (รวมรายการบัญชีที่ผ่านแล้ว เอกสาร สินค้า ฯลฯ) งานที่มอบหมาย
-- การลงทะเบียน และบัญชีนักเรียนที่ไม่ได้อยู่ห้องอื่น (เลือกได้)
-- ใช้ตอนจบปีการศึกษาตามนโยบายความเป็นส่วนตัว ("งานบัญชีและข้อมูลนักเรียน: จนจบปีการศึกษา แล้วโรงเรียนลบ")
-- และล้างห้องทดลอง/ทดสอบโหลด เดิมทำไม่ได้เลยเพราะรายการที่ผ่านแล้วแก้/ลบไม่ได้ทุกกรณี
--
-- ความปลอดภัย: ตัวกันแก้/ลบ (forbid_mutation และ guard_*) ยอมให้ลบเฉพาะแถวของบริษัท/การมอบหมาย
-- ที่ฟังก์ชันนี้ลงทะเบียนไว้ใน acc.purge_targets ในทรานแซกชันเดียวกันเท่านั้น
-- ตารางนี้ไม่ให้สิทธิ์บทบาทของแอปเลย ผู้ใช้ทั่วไปจึงใช้ช่องนี้ลบรายการบัญชีไม่ได้ (ต่างจาก set_config ที่ใครก็ตั้งได้)
-- ไม่ลบ audit_log: บันทึกการลบบริษัท ห้อง และผู้ใช้ยังอยู่ครบ

create table acc.purge_targets (
  txid bigint not null default txid_current(),
  id   uuid   not null,
  primary key (txid, id)
);
alter table acc.purge_targets enable row level security;

-- แถวนี้ (to_jsonb(old)) เป็นของบริษัทหรือการมอบหมายที่กำลังถูกลบทั้งห้องในทรานแซกชันนี้หรือไม่
create function acc.purge_allowed(p_row jsonb) returns boolean
language sql stable security definer set search_path = acc, pg_temp as $$
  select exists (
    select 1 from acc.purge_targets t
     where t.txid = txid_current_if_assigned()
       and t.id in ((p_row->>'company_id')::uuid, (p_row->>'assignment_id')::uuid))
$$;
revoke all on function acc.purge_allowed(jsonb) from public;
grant execute on function acc.purge_allowed(jsonb) to app_rw;

create or replace function acc.forbid_mutation() returns trigger
language plpgsql set search_path = acc, app, public, pg_temp as $$
begin
  if tg_op = 'DELETE' and tg_level = 'ROW' then
    if tg_table_name <> 'audit_log' and acc.purge_allowed(to_jsonb(old)) then
      return old;
    end if;
  end if;
  raise exception 'ตาราง % แก้ไขหรือลบไม่ได้ ให้ใช้รายการกลับรายการ', tg_table_name
    using errcode = 'ACC06';
end $$;

create or replace function acc.guard_cancel_only() returns trigger
language plpgsql set search_path = acc, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if acc.purge_allowed(to_jsonb(old)) then
      return old;
    end if;
    raise exception 'เอกสารที่ออกแล้วแก้ไม่ได้ ถ้าผิดให้ยกเลิกแล้วออกใหม่' using errcode = 'ACC06';
  end if;
  if old.cancelled_at is not null
     or (to_jsonb(new) - '{cancelled_at,cancel_reason}'::text[]) <> (to_jsonb(old) - '{cancelled_at,cancel_reason}'::text[]) then
    raise exception 'เอกสารที่ออกแล้วแก้ไม่ได้ ถ้าผิดให้ยกเลิกแล้วออกใหม่' using errcode = 'ACC06';
  end if;
  return new;
end $$;

-- เดิมการลบยอดยกมา (opening_balances) ถูกข้ามเงียบ ๆ (คืน new ที่เป็น null) แทนที่จะแจ้งว่าลบไม่ได้
create or replace function acc.guard_void_only() returns trigger
language plpgsql set search_path = acc, app, public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if acc.purge_allowed(to_jsonb(old)) then
      return old;
    end if;
    raise exception 'รายการที่บันทึกแล้วแก้ไม่ได้ ถ้าผิดให้กลับรายการแล้วบันทึกใหม่' using errcode = 'ACC06';
  end if;
  if old.voided_at is not null
     or (to_jsonb(new) - '{voided_at,void_entry_id,void_reason}'::text[])
        <> (to_jsonb(old) - '{voided_at,void_entry_id,void_reason}'::text[]) then
    raise exception 'รายการที่บันทึกแล้วแก้ไม่ได้ ถ้าผิดให้กลับรายการแล้วบันทึกใหม่' using errcode = 'ACC06';
  end if;
  return new;
end $$;

create or replace function acc.guard_fiscal_year_closing_update() returns trigger
language plpgsql set search_path = acc, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    if acc.purge_allowed(to_jsonb(old)) then
      return old;
    end if;
    raise exception 'การปิดบัญชีสิ้นปีแก้หรือลบไม่ได้ ให้ครูเปิดงวดคืนแล้วปิดใหม่' using errcode = 'ACC06';
  end if;
  if old.reopened_at is not null or new.reopened_at is null
     or (to_jsonb(new) - 'reopened_at' - 'reopened_by') <> (to_jsonb(old) - 'reopened_at' - 'reopened_by') then
    raise exception 'การปิดบัญชีสิ้นปีแก้หรือลบไม่ได้ ให้ครูเปิดงวดคืนแล้วปิดใหม่' using errcode = 'ACC06';
  end if;
  return new;
end $$;

-- จำนวนบริษัทต่อห้องให้หน้าผู้ดูแล (ผู้ดูแลไม่มีสิทธิ์อ่านตารางบริษัทผ่าน RLS จึงนับผ่านฟังก์ชันนี้ คืนแค่ตัวเลข)
create function acc.admin_classroom_company_counts() returns table (classroom_id uuid, companies int)
language plpgsql stable security definer set search_path = acc, pg_temp as $$
declare v_school uuid := app.require_admin();
begin
  return query
    select c.classroom_id, count(*)::int from acc.companies c
     where c.classroom_id in (select r.id from acc.classrooms r where r.school_id = v_school)
     group by c.classroom_id;
end $$;
revoke all on function acc.admin_classroom_company_counts() from public;
grant execute on function acc.admin_classroom_company_counts() to app_rw;

create function acc.admin_purge_classroom(p_classroom uuid, p_confirm text, p_delete_students boolean default true)
returns table (companies int, entries int, students_deleted int, students_kept int)
language plpgsql security definer set search_path = acc, pg_temp as $$
declare
  v_school uuid := app.require_admin();
  v_name text;
  v_companies uuid[];
  v_assignments uuid[];
  v_students uuid[];
  v_student uuid;
  r record;
begin
  select c.name into v_name from acc.classrooms c where c.id = p_classroom and c.school_id = v_school for update;
  if not found then
    raise exception 'ไม่พบห้องเรียนนี้ในโรงเรียน' using errcode = 'ACC04';
  end if;
  if btrim(coalesce(p_confirm, '')) <> btrim(v_name) then
    raise exception 'พิมพ์ชื่อห้องให้ตรงทุกตัวอักษรเพื่อยืนยันการลบ' using errcode = '22023';
  end if;

  select coalesce(array_agg(a.id), '{}') into v_assignments from acc.assignments a where a.classroom_id = p_classroom;
  -- ล็อกบริษัทของห้องก่อน: คำขอที่กำลังลงรายการในบริษัทเหล่านี้ต้องรอ หรือการลบนี้รอให้เสร็จก่อน
  perform 1 from acc.companies c
    where c.classroom_id = p_classroom or c.assignment_id = any(v_assignments)
    order by c.id for update;
  select coalesce(array_agg(c.id), '{}') into v_companies from acc.companies c
   where c.classroom_id = p_classroom or c.assignment_id = any(v_assignments);
  select coalesce(array_agg(distinct e.user_id), '{}') into v_students
    from acc.enrollments e join acc.users u on u.id = e.user_id
   where e.classroom_id = p_classroom and u.role = 'student';

  companies := cardinality(v_companies);
  select count(*)::int into entries from acc.journal_entries j where j.company_id = any(v_companies);

  insert into acc.purge_targets (id) select unnest(v_companies || v_assignments);

  -- ข้อมูลของบริษัท: ทุกตารางที่มี company_id ลบจากตารางที่ไม่มีใครอ้างถึงก่อน (ลำดับจาก FK ไม่ต้องแก้เมื่อเพิ่มตารางใหม่)
  -- ไม่บันทึก audit ทีละแถว บันทึกแค่การลบบริษัท (เหมือนการลบบริษัทที่ยังว่าง)
  perform set_config('acc.purging_company', 'on', true);
  for r in
    with recursive
      t as (
        select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'acc' and c.relkind = 'r' and c.relname not in ('companies', 'audit_log', 'purge_targets')
           and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'company_id')),
      e as (
        select distinct f.conrelid as child, f.confrelid as parent from pg_constraint f
         where f.contype = 'f' and f.conrelid <> f.confrelid
           and f.conrelid in (select oid from t) and f.confrelid in (select oid from t)),
      h(oid, depth) as (
        select oid, 0 from t
        union all
        select e.parent, h.depth + 1 from h join e on e.child = h.oid)
    select h.oid::regclass as tbl from h group by h.oid order by max(h.depth), h.oid::regclass::text
  loop
    execute format('delete from %s where company_id = any($1)', r.tbl) using v_companies;
  end loop;
  delete from acc.companies c where c.id = any(v_companies);

  -- งานที่มอบหมายของห้อง: ตารางที่อ้างถึงงาน (เหตุการณ์ระดับงาน ชุดโจทย์ ฯลฯ) แล้วตัวงาน
  for r in
    select f.conrelid::regclass as tbl, a.attname as col
      from pg_constraint f join pg_attribute a on a.attrelid = f.conrelid and a.attnum = f.conkey[1]
     where f.contype = 'f' and f.confrelid = 'acc.assignments'::regclass and cardinality(f.conkey) = 1
       and f.conrelid <> 'acc.companies'::regclass
  loop
    execute format('delete from %s where %I = any($1)', r.tbl, r.col) using v_assignments;
  end loop;
  delete from acc.assignments a where a.id = any(v_assignments);
  perform set_config('acc.purging_company', '', true);

  delete from acc.enrollments e where e.classroom_id = p_classroom;
  delete from acc.classrooms c where c.id = p_classroom;

  -- บัญชีนักเรียน: ลบเฉพาะคนที่ไม่ได้อยู่ห้องอื่นและไม่มีบริษัทเหลือ (มีงานที่อื่นอยู่ = เก็บไว้)
  students_deleted := 0;
  students_kept := 0;
  foreach v_student in array v_students loop
    if not p_delete_students
       or exists (select 1 from acc.enrollments e where e.user_id = v_student)
       or exists (select 1 from acc.companies c where c.owner_id = v_student) then
      students_kept := students_kept + 1;
      continue;
    end if;
    begin
      delete from acc.login_attempts x where x.user_id = v_student;
      delete from acc.sessions x where x.user_id = v_student;
      delete from acc.credentials x where x.user_id = v_student;
      delete from acc.presence x where x.user_id = v_student;
      delete from acc.teacher_alerts x where x.student_id = v_student;
      delete from acc.spectate_log x where x.student_id = v_student;
      delete from acc.users x where x.id = v_student;
      students_deleted := students_deleted + 1;
    exception when foreign_key_violation then
      students_kept := students_kept + 1;
    end;
  end loop;

  delete from acc.purge_targets p where p.txid = txid_current();
  return next;
end $$;

revoke all on function acc.admin_purge_classroom(uuid, text, boolean) from public;
grant execute on function acc.admin_purge_classroom(uuid, text, boolean) to app_rw;

-- migrate:down
drop function acc.admin_purge_classroom(uuid, text, boolean);
drop function acc.admin_classroom_company_counts();

create or replace function acc.forbid_mutation() returns trigger
language plpgsql set search_path = acc, app, public, pg_temp as $$
begin
  raise exception 'ตาราง % แก้ไขหรือลบไม่ได้ ให้ใช้รายการกลับรายการ', tg_table_name
    using errcode = 'ACC06';
end $$;

create or replace function acc.guard_cancel_only() returns trigger
language plpgsql set search_path = acc, pg_temp as $$
begin
  if tg_op = 'DELETE' or old.cancelled_at is not null
     or (to_jsonb(new) - '{cancelled_at,cancel_reason}'::text[]) <> (to_jsonb(old) - '{cancelled_at,cancel_reason}'::text[]) then
    raise exception 'เอกสารที่ออกแล้วแก้ไม่ได้ ถ้าผิดให้ยกเลิกแล้วออกใหม่' using errcode = 'ACC06';
  end if;
  return new;
end $$;

create or replace function acc.guard_void_only() returns trigger
language plpgsql set search_path = acc, app, public, pg_temp as $$
begin
  if old.voided_at is not null
     or (to_jsonb(new) - '{voided_at,void_entry_id,void_reason}'::text[])
        <> (to_jsonb(old) - '{voided_at,void_entry_id,void_reason}'::text[]) then
    raise exception 'รายการที่บันทึกแล้วแก้ไม่ได้ ถ้าผิดให้กลับรายการแล้วบันทึกใหม่' using errcode = 'ACC06';
  end if;
  return new;
end $$;

create or replace function acc.guard_fiscal_year_closing_update() returns trigger
language plpgsql set search_path = acc, pg_temp as $$
begin
  if tg_op = 'DELETE' or old.reopened_at is not null or new.reopened_at is null
     or (to_jsonb(new) - 'reopened_at' - 'reopened_by') <> (to_jsonb(old) - 'reopened_at' - 'reopened_by') then
    raise exception 'การปิดบัญชีสิ้นปีแก้หรือลบไม่ได้ ให้ครูเปิดงวดคืนแล้วปิดใหม่' using errcode = 'ACC06';
  end if;
  return new;
end $$;

drop function acc.purge_allowed(jsonb);
drop table acc.purge_targets;
