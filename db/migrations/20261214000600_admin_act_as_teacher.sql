-- migrate:up
-- ผู้ดูแลเข้าดูในฐานะครู: เซสชันของผู้ดูแลจำว่ากำลังทำแทนครูคนไหน (acting_as)
-- ทุกคำขอถัดไปใช้ตัวตนของครูคนนั้น (สิทธิ์ RLS ของครู ไม่เพิ่มสิทธิ์ใหม่ในฐานข้อมูล)
-- ทุกการเปลี่ยนแปลงระหว่างนั้นมี client ขึ้นต้นว่า "แทนโดย <ผู้ดูแล>" ในประวัติ และบันทึกตอนเริ่ม/เลิก

alter table acc.sessions add column acting_as uuid references acc.users(id);
create index sessions_acting_as on acc.sessions (acting_as) where acting_as is not null;

create function app.session_get_v2(p_token_hash text)
returns table (user_id uuid, role text, must_change boolean, display_name text, student_code text,
               impersonator_id uuid, impersonator_name text)
language plpgsql security definer set search_path = acc, pg_temp as $$
declare s acc.sessions; real acc.users;
begin
  select * into s from acc.sessions where token_hash = p_token_hash;
  if not found or s.revoked_at is not null or s.expires_at <= now()
     or s.last_seen_at + make_interval(secs => s.idle_seconds) <= now() then
    return;
  end if;
  if s.last_seen_at < now() - interval '1 minute' then
    update acc.sessions set last_seen_at = now() where token_hash = p_token_hash;
  end if;
  select * into real from acc.users where id = s.user_id and active;
  if not found then return; end if;
  if s.acting_as is not null and real.role = 'admin' then
    return query
      select u.id, u.role, false, u.display_name, u.student_code, real.id, real.display_name
        from acc.users u
       where u.id = s.acting_as and u.active and u.role = 'teacher' and u.school_id = real.school_id;
    if found then return; end if;
  end if;
  return query
    select u.id, u.role, c.must_change, u.display_name, u.student_code, null::uuid, null::text
      from acc.users u join acc.credentials c on c.user_id = u.id
     where u.id = s.user_id;
end $$;

-- เรียกด้วยตัวตนผู้ดูแล (withUser) · ต้องเป็นเซสชันของผู้ดูแลคนนั้นเอง ครูต้องอยู่โรงเรียนเดียวกันและใช้งานอยู่
create function app.session_act_as(p_token_hash text, p_teacher uuid) returns text
language plpgsql security definer set search_path = acc, pg_temp as $$
declare v_school uuid := app.require_admin(); v_name text;
begin
  select display_name into v_name from acc.users
   where id = p_teacher and role = 'teacher' and active and school_id = v_school;
  if not found then raise exception 'ไม่พบครูที่ใช้งานอยู่ในโรงเรียนนี้' using errcode = 'ACC04'; end if;
  update acc.sessions set acting_as = p_teacher
   where token_hash = p_token_hash and user_id = app.current_user_id() and revoked_at is null;
  if not found then raise exception 'เซสชันไม่ถูกต้อง' using errcode = '42501'; end if;
  perform app.audit_action('act_as_teacher', p_teacher::text, jsonb_build_object('teacher', v_name));
  return v_name;
end $$;

-- เลิกทำแทน: รู้ตัวจาก token (เป็นความลับของเบราว์เซอร์นั้น) · บันทึกในนามผู้ดูแลตัวจริง
create function app.session_stop_acting(p_token_hash text) returns void
language plpgsql security definer set search_path = acc, pg_temp as $$
declare s acc.sessions;
begin
  update acc.sessions set acting_as = null
   where token_hash = p_token_hash and acting_as is not null and revoked_at is null
  returning * into s;
  if not found then return; end if;
  insert into acc.audit_log (user_id, table_name, op, row_pk, client, new_row)
  values (s.user_id, 'users', 'stop_acting', s.acting_as::text, nullif(current_setting('app.client_info', true), ''), '{}'::jsonb);
end $$;

revoke all on function app.session_get_v2(text), app.session_act_as(text, uuid), app.session_stop_acting(text) from public;
grant execute on function app.session_get_v2(text), app.session_act_as(text, uuid), app.session_stop_acting(text) to app_rw;

-- migrate:down
drop function app.session_stop_acting(text);
drop function app.session_act_as(text, uuid);
drop function app.session_get_v2(text);
drop index acc.sessions_acting_as;
alter table acc.sessions drop column acting_as;
