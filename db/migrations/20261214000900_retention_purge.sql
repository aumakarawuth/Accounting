-- migrate:up
-- ล้างข้อมูลชั่วคราวที่หมดอายุตามหน้า "เก็บนานเท่าไร" ในนโยบายความเป็นส่วนตัว
-- เดิมไม่มีอะไรลบเลย ตารางเหล่านี้โตไปเรื่อย ๆ ทุกครั้งที่มีคนล็อกอินหรือบันทึกรายการ
--   ประวัติการเข้าสู่ระบบ (login_attempts, sessions ที่หมดอายุ/ถูกยกเลิกแล้ว): 90 วัน
--   แจ้งเตือนครูเมื่อบัญชีนักเรียนถูกล็อก (เกิดจากการล็อกอินผิด หน้าครูแสดงแค่ 1 วัน): 90 วัน
--   คีย์กันส่งรายการซ้ำ (idempotency_keys ใช้แค่ตอนส่งซ้ำทันที): 90 วัน
--   บันทึกการเข้าดูของครู (spectate_log): 1 ปี
-- ไม่แตะ audit_log และงานบัญชี (เก็บถาวร ลบได้ทั้งห้องโดยผู้ดูแลระบบเท่านั้น)
-- เรียกหลังล็อกอินสำเร็จ จึงไม่ต้องมีตัวตั้งเวลา: ทำจริงไม่เกินชั่วโมงละครั้ง
-- ลบทีละก้อน และต่อรอบไม่เกินจำนวนจำกัด ไม่ให้การล็อกอินครั้งนั้นช้าแม้ข้อมูลค้างมาก (รอบถัดไปทำต่อ)

create table acc.maintenance_runs (
  job      text primary key,
  last_run timestamptz not null
);
alter table acc.maintenance_runs enable row level security;

create function app.purge_expired() returns jsonb
language plpgsql security definer set search_path = acc, pg_temp as $$
declare
  v_cut90  constant timestamptz := now() - interval '90 days';
  v_cut365 constant timestamptz := now() - interval '365 days';
  v_batch  constant int := 5000;
  v_rounds constant int := 20; -- ต่อรอบไม่เกิน 100,000 แถวต่อตาราง
  v_n int;
  v_sessions int := 0; v_logins int := 0; v_alerts int := 0; v_keys int := 0; v_spectate int := 0;
begin
  -- ล็อกอินพร้อมกันหลายคน: คนเดียวทำ คนอื่นข้ามไปเลย ไม่รอ
  if not pg_try_advisory_xact_lock(hashtextextended('acc.purge_expired', 0)) then
    return jsonb_build_object('skipped', 'busy');
  end if;
  if exists (select 1 from acc.maintenance_runs
              where job = 'purge_expired' and last_run > now() - interval '1 hour') then
    return jsonb_build_object('skipped', 'recent');
  end if;
  insert into acc.maintenance_runs (job, last_run) values ('purge_expired', now())
    on conflict (job) do update set last_run = excluded.last_run;

  for i in 1..v_rounds loop
    delete from acc.sessions where ctid = any(array(
      select ctid from acc.sessions
       where expires_at < v_cut90 or revoked_at < v_cut90
          or last_seen_at + make_interval(secs => idle_seconds) < v_cut90
       limit v_batch));
    get diagnostics v_n = row_count; v_sessions := v_sessions + v_n;
    exit when v_n < v_batch;
  end loop;

  for i in 1..v_rounds loop
    delete from acc.login_attempts where ctid = any(array(
      select ctid from acc.login_attempts where at < v_cut90 limit v_batch));
    get diagnostics v_n = row_count; v_logins := v_logins + v_n;
    exit when v_n < v_batch;
  end loop;

  for i in 1..v_rounds loop
    delete from acc.teacher_alerts where ctid = any(array(
      select ctid from acc.teacher_alerts where at < v_cut90 limit v_batch));
    get diagnostics v_n = row_count; v_alerts := v_alerts + v_n;
    exit when v_n < v_batch;
  end loop;

  for i in 1..v_rounds loop
    delete from acc.idempotency_keys where ctid = any(array(
      select ctid from acc.idempotency_keys where created_at < v_cut90 limit v_batch));
    get diagnostics v_n = row_count; v_keys := v_keys + v_n;
    exit when v_n < v_batch;
  end loop;

  for i in 1..v_rounds loop
    delete from acc.spectate_log where ctid = any(array(
      select ctid from acc.spectate_log
       where coalesce(ended_at, last_ping_at, started_at) < v_cut365 limit v_batch));
    get diagnostics v_n = row_count; v_spectate := v_spectate + v_n;
    exit when v_n < v_batch;
  end loop;

  return jsonb_build_object('sessions', v_sessions, 'login_attempts', v_logins, 'teacher_alerts', v_alerts,
                            'idempotency_keys', v_keys, 'spectate_log', v_spectate);
end $$;

revoke all on function app.purge_expired() from public;
grant execute on function app.purge_expired() to app_rw;

-- migrate:down
drop function app.purge_expired();
drop table acc.maintenance_runs;
