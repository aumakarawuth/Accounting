-- migrate:up
-- ลบบริษัทที่เปิดให้ห้อง: ลบได้ทั้งบริษัทที่ยังไม่ลงรายการบัญชีเลย แม้นักเรียนเพิ่มสินค้า ลูกค้า/ผู้ขาย คลัง ไว้แล้ว
-- (เจ้าของโปรเจกต์เลือก 14 ธ.ค. 2569 หลังพบว่าบริษัทที่มีแค่สินค้า/ลูกค้าถูกเก็บไว้)
-- ยังเก็บไว้: มีรายการบัญชี งานที่ส่งแล้ว หรือมีเอกสาร/การเคลื่อนไหวที่อ้างสินค้า/ลูกค้า (FK กันไว้)
-- ประวัติ: บันทึกการลบบริษัท 1 แถว ข้อมูลย่อยของบริษัทที่ถูกลบไม่บันทึกทีละแถว

create or replace function acc.audit_row() returns trigger
language plpgsql security definer set search_path = acc, pg_temp as $$
declare
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_row jsonb := coalesce(v_new, v_old);
begin
  if tg_op = 'DELETE' and tg_table_name <> 'companies' and current_setting('acc.purging_company', true) = 'on' then
    return null;
  end if;
  if tg_table_name = 'chart_of_accounts' and tg_op = 'INSERT'
     and exists (select 1 from acc.companies c where c.id = (v_row->>'company_id')::uuid and c.created_at = now()) then
    return null;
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

create or replace function acc.delete_classroom_companies(p_classroom uuid, p_name text)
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
      delete from acc.idempotency_keys where company_id = r.id;
      delete from acc.submissions where company_id = r.id;
      delete from acc.items where company_id = r.id;
      delete from acc.parties where company_id = r.id;
      delete from acc.warehouses where company_id = r.id;
      delete from acc.partners where company_id = r.id;
      delete from acc.document_sequences where company_id = r.id;
      delete from acc.periods where company_id = r.id;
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

-- migrate:down
create or replace function acc.delete_classroom_companies(p_classroom uuid, p_name text)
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
