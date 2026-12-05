-- ระบบจองคิวร้าน Anwa
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists bookings (
  id               uuid primary key default gen_random_uuid(),
  line_user_id     text not null,
  display_name     text,
  booking_date     date not null,
  booking_time     text not null,              -- 'HH:MM' เวลาไทย
  service          text not null check (service in ('lash','nail')),
  deposit          integer not null,
  status           text not null default 'pending'
                   check (status in ('pending','confirmed','expired','cancelled')),
  expires_at       timestamptz not null,
  slip_path        text,
  paid_at          timestamptz,
  reminded_at      timestamptz,
  left_notified_at timestamptz,
  created_at       timestamptz not null default now()
);

-- 1 ช่องเวลา = 1 คิว (ร้านคนเดียว)
create unique index if not exists bookings_slot_active
  on bookings (booking_date, booking_time)
  where status in ('pending','confirmed');
-- ลูกค้า 1 คนมีคิวรอโอนได้ครั้งละ 1 คิว
create unique index if not exists bookings_one_pending_per_user
  on bookings (line_user_id) where status = 'pending';
create index if not exists bookings_status_expires on bookings (status, expires_at);

alter table bookings enable row level security;  -- เข้าถึงผ่าน service role เท่านั้น

-- จองช่องเวลาชั่วคราว (ล็อกไว้ให้โอนภายใน p_minutes นาที)
create or replace function create_hold(
  p_user text, p_name text, p_date date, p_time text,
  p_service text, p_deposit int, p_minutes int
) returns bookings
language plpgsql security definer set search_path = public as $$
declare b bookings;
begin
  update bookings set status = 'expired'
   where status = 'pending' and expires_at < now();

  if exists (select 1 from bookings where line_user_id = p_user and status = 'pending') then
    raise exception 'HAS_PENDING';
  end if;

  begin
    insert into bookings (line_user_id, display_name, booking_date, booking_time,
                          service, deposit, expires_at)
    values (p_user, p_name, p_date, p_time, p_service, p_deposit,
            now() + make_interval(mins => p_minutes))
    returning * into b;
  exception when unique_violation then
    raise exception 'SLOT_TAKEN';
  end;
  return b;
end $$;

revoke all on function create_hold from public, anon, authenticated;

-- ที่เก็บสลิป (ส่วนตัว)
insert into storage.buckets (id, name, public)
values ('slips', 'slips', false)
on conflict (id) do nothing;

-- ตั้ง cron ทุก 1 นาที (แก้ URL/SECRET แล้วรันแยกใน SQL editor):
-- select cron.schedule('anwa-booking-tick', '* * * * *', $$
--   select net.http_get(
--     url := 'https://YOUR-APP.vercel.app/api/cron',
--     headers := jsonb_build_object('Authorization', 'Bearer YOUR_CRON_SECRET')
--   );
-- $$);
