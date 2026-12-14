-- migrate:up
-- ครูจัดการบริษัทที่เปิดให้ห้อง: ดูสรุปตามชื่อ เปลี่ยนชื่อ ลบเฉพาะสำเนาที่ยังว่าง
-- เปิดหลายชื่อพร้อมกัน แจกทุกคนทุกชื่อ หรือคนละ 1 บริษัทแบบสุ่มให้จำนวนคนต่อบริษัทใกล้เคียงกัน
-- ลดขนาดประวัติการใช้งาน: ไม่บันทึกการคัดลอกผังบัญชีแม่แบบตอนเปิดบริษัท (เดิม 58 แถวต่อบริษัท ~78% ของ audit_log)

-- ผังบัญชีที่ใส่ในทรานแซกชันเดียวกับที่สร้างบริษัท = สำเนาแม่แบบ (การสร้างบริษัทบันทึกไว้แล้ว 1 แถว)
-- ผังบัญชีของบริษัทที่ครูกำลังลบ (acc.purging_company) ก็ไม่บันทึกรายบัญชี บันทึกแค่การลบบริษัท
-- ที่นักเรียนเพิ่ม/แก้บัญชีภายหลังยังบันทึกครบเหมือนเดิม
create or replace function acc.audit_row() returns trigger
language plpgsql security definer set search_path = acc, pg_temp as $$
declare
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  if tg_table_name = 'chart_of_accounts' then
    if tg_op = 'INSERT' and exists (select 1 from acc.companies c
                                     where c.id = (v_row->>'company_id')::uuid and c.created_at = now()) then
      return null;
    end if;
    if tg_op = 'DELETE' and current_setting('acc.purging_company', true) = 'on' then
      return null;
    end if;
  end if;
  insert into acc.audit_log (user_id, company_id, table_name, op, row_pk, client, old_row, new_row)
  values (
    app.current_user_id(),
    case tg_table_name when 'companies' then (v_row->>'id')::uuid else (v_row->>'company_id')::uuid end,
    tg_table_name, tg_op,
    coalesce(v_row->>'id', v_row->>'code', v_row->>'start_date'),
    nullif(current_setting('app.client_info', true), ''),
    v_old, v_new);
  return null;
end $$;

-- บริษัทที่ส่งตรวจแล้วยังให้ครูแก้ชื่อได้ (เปลี่ยนแค่ชื่อ ผ่าน acc.rename_classroom_companies เท่านั้น)
create or replace function acc.guard_locked_company_row() returns trigger
language plpgsql set search_path = acc, app, public, pg_temp as $$
begin
  if current_setting('acc.teacher_rename', true) = 'on'
     and (to_jsonb(new) - 'name' - 'version') = (to_jsonb(old) - 'name' - 'version') then
    return new;
  end if;
  if app.company_locked(new.id) then
    raise exception 'งานนี้ส่งตรวจแล้ว แก้ไขไม่ได้จนกว่าครูจะส่งกลับให้แก้' using errcode = 'ACC10';
  end if;
  return new;
end $$;

create function acc.require_classroom_manager(p_classroom uuid) returns uuid
language plpgsql stable security definer set search_path = acc, pg_temp as $$
declare v_school uuid;
begin
  select school_id into v_school from acc.classrooms where id = p_classroom;
  if v_school is null or not (app.teaches(p_classroom)
       or (app.user_role() = 'admin' and v_school = app.current_school_id())) then
    raise exception 'ไม่มีสิทธิ์จัดการบริษัทในห้องนี้' using errcode = '42501';
  end if;
  return v_school;
end $$;

-- สรุปบริษัทที่เปิดให้ห้อง (ไม่รวมบริษัทของงานที่มอบหมาย ซึ่งจัดการที่หน้างาน)
create function acc.classroom_companies(p_classroom uuid)
returns table (name text, mode text, entity_type text, students int, with_work int)
language plpgsql stable security definer set search_path = acc, pg_temp as $$
begin
  perform acc.require_classroom_manager(p_classroom);
  return query
    select c.name, min(c.mode), min(c.entity_type), count(*)::int,
           (count(*) filter (where exists (select 1 from acc.journal_entries e where e.company_id = c.id)))::int
      from acc.companies c
     where c.classroom_id = p_classroom and c.assignment_id is null
     group by c.name
     order by min(c.created_at), c.name;
end $$;

create function acc.rename_classroom_companies(p_classroom uuid, p_from text, p_to text) returns int
language plpgsql security definer set search_path = acc, pg_temp as $$
declare v_to text := trim(coalesce(p_to, '')); n int;
begin
  perform acc.require_classroom_manager(p_classroom);
  if length(v_to) = 0 or length(v_to) > 120 then
    raise exception 'ชื่อบริษัทต้องมี 1–120 ตัวอักษร' using errcode = '22023';
  end if;
  if v_to = p_from then return 0; end if;
  if exists (select 1 from acc.companies a join acc.companies b on b.owner_id = a.owner_id
              where a.classroom_id = p_classroom and b.classroom_id = p_classroom
                and a.name = p_from and b.name = v_to) then
    raise exception 'มีนักเรียนที่มีบริษัทชื่อ "%" อยู่แล้ว ตั้งชื่ออื่น', v_to using errcode = 'ACC19';
  end if;
  perform set_config('acc.teacher_rename', 'on', true);
  update acc.companies set name = v_to, version = version + 1
   where classroom_id = p_classroom and assignment_id is null and name = p_from;
  get diagnostics n = row_count;
  perform set_config('acc.teacher_rename', '', true);
  return n;
end $$;

-- ลบสำเนาที่ยังไม่มีงาน: ลบผังบัญชีและงานส่งที่ยังเป็นร่าง แล้วลบบริษัท
-- ถ้ามีข้อมูลอื่นอ้างถึง (ลงรายการ เอกสาร งานที่ส่งแล้ว ฯลฯ) FK จะกันไว้ สำเนานั้นเก็บไว้และนับเป็น kept
create function acc.delete_classroom_companies(p_classroom uuid, p_name text)
returns table (deleted int, kept int)
language plpgsql security definer set search_path = acc, pg_temp as $$
declare r record;
begin
  perform acc.require_classroom_manager(p_classroom);
  deleted := 0; kept := 0;
  for r in select id from acc.companies
            where classroom_id = p_classroom and assignment_id is null and name = p_name
            order by id for update loop
    begin
      if exists (select 1 from acc.journal_entries where company_id = r.id)
         or exists (select 1 from acc.submissions where company_id = r.id and status <> 'draft') then
        kept := kept + 1;
        continue;
      end if;
      perform set_config('acc.purging_company', 'on', true);
      delete from acc.presence where company_id = r.id;
      delete from acc.spectate_log where company_id = r.id;
      delete from acc.submissions where company_id = r.id;
      delete from acc.chart_of_accounts where company_id = r.id;
      delete from acc.companies where id = r.id;
      perform set_config('acc.purging_company', '', true);
      deleted := deleted + 1;
    exception when foreign_key_violation then
      perform set_config('acc.purging_company', '', true);
      kept := kept + 1;
    end;
  end loop;
  return next;
end $$;

-- เปิดหลายชื่อ: p_one_each = false ทุกคนได้ทุกชื่อ (เหมือนเปิดทีละชื่อ)
-- p_one_each = true นักเรียนที่ยังไม่มีชื่อใดในชุดนี้ได้คนละ 1 ชื่อ เติมชื่อที่มีคนน้อยที่สุดก่อน เสมอกันสุ่ม
-- (กดซ้ำหลังมีคนเข้าห้องเพิ่ม: คนเดิมไม่เปลี่ยน คนใหม่ได้ชื่อที่ยังมีคนน้อย)
create function acc.open_classroom_companies(p_classroom uuid, p_names text[], p_mode text, p_entity jsonb, p_one_each boolean)
returns table (created int, existing int)
language plpgsql security definer set search_path = acc, pg_temp as $$
declare v_school uuid; v_names text[]; v_name text; r record; v_students int;
begin
  v_school := acc.require_classroom_manager(p_classroom);
  select coalesce(array_agg(n order by o), '{}') into v_names
    from (select trim(x) n, min(o) o from unnest(p_names) with ordinality u(x, o)
           where length(trim(coalesce(x, ''))) > 0 group by trim(x)) d;
  if cardinality(v_names) = 0 then
    raise exception 'ต้องมีชื่อบริษัท' using errcode = '22023';
  end if;
  if cardinality(v_names) > 20 or exists (select 1 from unnest(v_names) n where length(n) > 120) then
    raise exception 'ใส่ได้ไม่เกิน 20 ชื่อ ชื่อละไม่เกิน 120 ตัวอักษร' using errcode = '22023';
  end if;
  if p_mode not in ('practice', 'submit') then
    raise exception 'โหมดไม่ถูกต้อง' using errcode = '22023';
  end if;

  created := 0; existing := 0;
  if not p_one_each then
    foreach v_name in array v_names loop
      select * into r from acc.open_classroom_companies(p_classroom, v_name, p_mode, p_entity);
      created := created + r.created; existing := existing + r.existing;
    end loop;
    return next;
    return;
  end if;

  perform set_config('acc.new_company_entity', acc.normalize_entity(coalesce(p_entity, '{}'::jsonb))::text, true);
  select count(*) into v_students
    from acc.enrollments e join acc.users u on u.id = e.user_id
   where e.classroom_id = p_classroom and u.role = 'student' and u.active;

  with newbies as (
    select e.user_id, row_number() over (order by random()) rn
      from acc.enrollments e join acc.users u on u.id = e.user_id
     where e.classroom_id = p_classroom and u.role = 'student' and u.active
       and not exists (select 1 from acc.companies c where c.owner_id = e.user_id and c.classroom_id = p_classroom
                          and c.assignment_id is null and c.name = any (v_names))
  ), held as (
    select n, (select count(*) from acc.companies c
                where c.classroom_id = p_classroom and c.assignment_id is null and c.name = n) h
      from unnest(v_names) n
  ), slots as (
    -- ชั้นที่ k ของแต่ละชื่อ = คนที่ k ของชื่อนั้น เติมทีละชั้นจากชั้นต่ำสุด ในชั้นเดียวกันสุ่มลำดับ
    select held.n, row_number() over (order by k, random()) rn
      from held cross join lateral generate_series(held.h + 1, held.h + (select count(*) from newbies)) k
  ), ins as (
    insert into acc.companies (school_id, owner_id, classroom_id, name, mode)
    select v_school, nb.user_id, p_classroom, s.n, p_mode
      from newbies nb join slots s on s.rn = nb.rn
    on conflict (owner_id, classroom_id, name) where classroom_id is not null do nothing
    returning id
  ), coa as (
    insert into acc.chart_of_accounts (company_id, code, name, type)
    select ins.id, t.code, t.name, t.type from ins cross join acc.coa_template t
    returning 1
  ), sub as (
    insert into acc.submissions (company_id) select id from ins where p_mode = 'submit'
    returning 1
  )
  select count(*)::int into created from ins;

  existing := v_students - created;
  perform set_config('acc.new_company_entity', '', true);
  return next;
end $$;

revoke all on function acc.require_classroom_manager(uuid), acc.classroom_companies(uuid),
  acc.rename_classroom_companies(uuid, text, text), acc.delete_classroom_companies(uuid, text),
  acc.open_classroom_companies(uuid, text[], text, jsonb, boolean) from public;
grant execute on function acc.classroom_companies(uuid), acc.rename_classroom_companies(uuid, text, text),
  acc.delete_classroom_companies(uuid, text), acc.open_classroom_companies(uuid, text[], text, jsonb, boolean) to app_rw;

-- migrate:down
drop function acc.open_classroom_companies(uuid, text[], text, jsonb, boolean), acc.delete_classroom_companies(uuid, text),
  acc.rename_classroom_companies(uuid, text, text), acc.classroom_companies(uuid), acc.require_classroom_manager(uuid);

create or replace function acc.guard_locked_company_row() returns trigger
language plpgsql set search_path = acc, app, public, pg_temp as $$
begin
  if app.company_locked(new.id) then
    raise exception 'งานนี้ส่งตรวจแล้ว แก้ไขไม่ได้จนกว่าครูจะส่งกลับให้แก้' using errcode = 'ACC10';
  end if;
  return new;
end $$;

create or replace function acc.audit_row() returns trigger
language plpgsql security definer set search_path = acc, pg_temp as $$
declare
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  insert into acc.audit_log (user_id, company_id, table_name, op, row_pk, client, old_row, new_row)
  values (
    app.current_user_id(),
    case tg_table_name when 'companies' then (v_row->>'id')::uuid else (v_row->>'company_id')::uuid end,
    tg_table_name, tg_op,
    coalesce(v_row->>'id', v_row->>'code', v_row->>'start_date'),
    nullif(current_setting('app.client_info', true), ''),
    v_old, v_new);
  return null;
end $$;
