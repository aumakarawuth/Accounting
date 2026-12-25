-- migrate:up
-- ปลุกฐานข้อมูลอัตโนมัติ: Vercel Cron (apps/web/vercel.json) วันละครั้ง และ GitHub Actions (.github/workflows/keepalive.yml)
-- เรียก GET /api/keepalive ซึ่งเรียกฟังก์ชันนี้
--
-- Supabase แผนฟรีหยุดโปรเจกต์ที่ไม่มีการใช้ฐานข้อมูลของผู้ใช้มากพอใน 7 วัน
-- select 1 ของ /api/health ไม่พอ: โปรเจกต์ถูกหยุดเมื่อ 22 ธ.ค. 2569 ทั้งที่ workflow เรียก /api/health สำเร็จทุกวัน
-- ฟังก์ชันนี้จึงเขียนเวลาลงตารางจริง (heartbeat) และล้างข้อมูลหมดอายุ (app.purge_expired) ไปด้วย
-- ช่วงปิดเทอมที่ไม่มีใครล็อกอิน ข้อมูลหมดอายุก็ยังถูกล้างตามนโยบาย
-- เขียนจริงไม่เกิน 10 นาทีละครั้ง: endpoint ไม่ต้องล็อกอิน ถ้ามีคนเรียกถี่ ๆ ฐานข้อมูลก็ไม่ทำงานหนักขึ้น
create function app.keepalive() returns jsonb
language plpgsql security definer set search_path = acc, pg_temp as $$
declare
  v_last timestamptz;
begin
  select m.last_run into v_last from acc.maintenance_runs m where m.job = 'keepalive';
  if v_last > now() - interval '10 minutes' then
    return jsonb_build_object('at', v_last, 'skipped', 'recent');
  end if;
  insert into acc.maintenance_runs (job, last_run) values ('keepalive', now())
    on conflict (job) do update set last_run = excluded.last_run;
  return jsonb_build_object('at', now(), 'purge', app.purge_expired());
end $$;
revoke all on function app.keepalive() from public;
grant execute on function app.keepalive() to app_rw;

-- migrate:down
drop function app.keepalive();
