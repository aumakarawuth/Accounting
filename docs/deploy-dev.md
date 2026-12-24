# ตั้งระบบช่วงพัฒนาบน Supabase + Vercel (PLAN.md ข้อ 3)

ใช้สำหรับทดสอบบนอุปกรณ์จริง (`docs/device-test.md`) ไม่ใช่ production (production = self-host ตามแผน)

## รูปแบบ

- **Vercel โปรเจกต์เดียว**: เว็บ Next.js + API ตัวเดิมฝังที่ `/api/*` (`EMBED_API=1` → `apps/web/pages/api/[...path].ts`
  เรียก `apps/api/src/embedded.ts`) โดเมนเดียวกัน cookie/CSRF ทำงานเหมือนเดิม
- **Supabase โปรเจกต์ใหม่** (Postgres เท่านั้น ไม่ใช้ Supabase Auth/Storage/Edge Functions ตามกติกาข้อ 3)
  - คำขอปกติ → Supavisor แบบ transaction (พอร์ต 6543) ตามกติกาข้อ 3.7
  - ดูสด (LISTEN) → Supavisor แบบ session (พอร์ต 5432) ต่อละ 1 การเชื่อมต่อต่อ instance ของ function

## ข้อจำกัดของช่วงพัฒนา (รอยืนยันจากเจ้าของโปรเจกต์)

- ดูสดยังเป็น LISTEN/NOTIFY → SSE (ยังไม่เปลี่ยนเป็น Supabase Broadcast) API ปิดสตรีมเองทุก 280 วินาที
  (ก่อน function ถูกตัดที่ 300 วินาที ปรับด้วย `REALTIME_MAX_SECONDS`) เบราว์เซอร์ต่อใหม่ใน 3 วินาที
  ระหว่างต่อใหม่อาจพลาดสัญญาณ (แดชบอร์ดครูดึงสรุปทุก 5 วินาทีอยู่แล้ว)
- ตัวจำกัดอัตรา (rate limit) อยู่ในหน่วยความจำ แยกต่อ instance หลวมกว่าบนเซิร์ฟเวอร์จริง (แผนใช้ Upstash ตอนต้องการจริง)
- Supabase แผนฟรีหยุดโปรเจกต์อัตโนมัติเมื่อไม่มีการใช้ฐานข้อมูลจริง 1 สัปดาห์ (`select 1` ไม่พอ: ถูกหยุดเมื่อ 22 ธ.ค. 2569
  ทั้งที่มีตัวเรียก `/api/health` ทุกวัน) ระบบปลุกเองด้วย `GET /api/keepalive` ซึ่งบันทึกเวลาลง `acc.maintenance_runs`
  และล้างข้อมูลหมดอายุ: Vercel Cron (`apps/web/vercel.json`) วันละครั้งราวตี 3 และ GitHub Actions (`.github/workflows/keepalive.yml`)
  ตั้งทุกชั่วโมง (GitHub รันจริงวันละไม่กี่ครั้ง ล้มเหลวแจ้งทางอีเมลตามการตั้งค่าของบัญชี GitHub)
  Supabase ส่งอีเมลเตือนเจ้าของโปรเจกต์ราว 1 สัปดาห์ก่อนหยุด ถ้าถูกหยุดแล้ว ให้เข้า Supabase ด้วยบัญชีเจ้าขององค์กร
  เปิดโปรเจกต์แล้วกด Resume project (กู้คืนได้ภายใน 1 ปี)

## ขั้นตอน

### 1. Supabase

1. สร้างโปรเจกต์ใหม่ ภูมิภาค `ap-southeast-1` (สิงคโปร์ ใกล้ไทยสุด)
   - บัญชีฟรีเปิดได้พร้อมกัน 2 โปรเจกต์ต่อผู้ดูแลองค์กร ถ้าเต็มให้ใช้องค์กรของบัญชีอื่น (อย่าเชิญบัญชีใหม่เข้าองค์กรเดิม)
2. รัน migration ตามลำดับไฟล์ใน `db/migrations/` (ส่วน `-- migrate:up` เท่านั้น) แล้วบันทึกเวอร์ชันลง `schema_migrations`
   เหมือน `scripts/migrate.mjs` (ถ้าเครื่องต่อพอร์ต 5432/6543 ได้ ใช้สคริปต์ตรง ๆ:
   `DATABASE_URL=<session pooler ของ postgres> pnpm db:migrate --seed`) แล้วรัน `db/seed/001_coa_template.sql`
   - ห้ามสร้างตาราง/policy จาก dashboard (กติกาข้อ 3.1)
   - ผ่าน Supabase MCP: คำสั่งที่มีคำว่า DROP ค้าง (รอการยืนยันที่ไม่เคยขึ้นให้ผู้ใช้เห็น) จึงรัน migration 007–012
     แบบไม่มี DROP ที่ได้ผลเท่ากัน (`alter policy` แทน drop/create policy, ไม่สร้างฟังก์ชันที่ไฟล์ถัดไปลบทิ้ง,
     สร้าง `acc.presence` พร้อม check ชุดสุดท้าย) แล้วเทียบโครงสร้างกับฐานที่สร้างจากไฟล์จริงบนเครื่อง:
     ฟังก์ชัน (ลายเซ็น + md5 ของ source + สิทธิ์) policy constraint trigger ตาราง คอลัมน์ index ตรงกันทั้งหมด
     ต่างเพียงสิทธิ์ MAINTAIN ของเจ้าของตาราง (Postgres 17 ของ Supabase)
   - Supabase ให้สิทธิ์เต็มแก่ `anon`/`authenticated` บนตารางใหม่ใน `public` และเปิด REST API ให้ schema นี้
     ต้องปิดตาราง `schema_migrations` เอง (ตาราง `acc`/`app` ไม่โดน เพราะ anon ไม่มีสิทธิ์ใช้ schema):
     ```sql
     revoke all on table public.schema_migrations from anon, authenticated, service_role;
     alter table public.schema_migrations enable row level security;
     ```
3. สร้างบทบาท login ของแอป (รหัสผ่านอยู่ชั้น infra ไม่ใส่ใน migration ไม่ใส่ใน repo):
   ```sql
   create role app_web login password '<สุ่มยาว ๆ>' in role app_rw;
   ```
   - ใส่ SCRAM verifier (`SCRAM-SHA-256$4096:...`) แทนรหัสจริงได้ รหัสจริงจะไม่ไปอยู่ใน log คำสั่ง SQL ของ Supabase
4. สร้างโรงเรียน + ผู้ดูแลคนแรก: ใช้ `pnpm --filter @accounting/api create-admin` (ต่อ DB ได้) หรือ SQL ที่ใส่แฮช Argon2id
   ที่สร้างจาก `apps/api/src/passwords.ts` (`hashPassword`) **ห้ามใช้รหัสตัวอย่างใน CI/fixture** เพราะ URL เปิดสาธารณะ
   แล้วให้ผู้ดูแลสร้างครู ห้อง และนำเข้านักเรียนจากหน้าเว็บตามปกติ

### 2. Vercel

1. สร้างโปรเจกต์ผูกกับ repo นี้ Root Directory = `apps/web`, Application Preset = **Next.js**
   (ถ้าหน้าสร้างโปรเจกต์เลือก "Services" ให้เปลี่ยน ไม่ต้องสร้าง `vercel.json`)
   - Build Command: `pnpm run build:vercel` (build API ก่อน แล้ว `next build`)
   - Function Region: `sin1` (สิงคโปร์ ที่เดียวกับฐานข้อมูล) ค่าเริ่มต้น `iad1` ทำให้ทุกคำสั่ง SQL ข้ามทวีป
   - Deployment Protection: Vercel Authentication เฉพาะ **preview** (ค่าเริ่มต้นกันทุกโดเมน `*.vercel.app`
     ผู้ทดสอบที่ไม่มีบัญชี Vercel จะเข้าไม่ได้) โดเมน production เปิดสาธารณะ ป้องกันด้วยระบบล็อกอินของแอปเอง
   - Production Branch: ระหว่างที่งานยังไม่ merge เข้า `main` ให้ตั้งเป็นสาขาที่ทดสอบอยู่ ไม่อย่างนั้น push ใหม่เป็น preview เท่านั้น
2. Environment Variables (Production):

   | ชื่อ | ค่า |
   |---|---|
   | `EMBED_API` | `1` (ต้องมีตอน build ด้วย) |
   | `DATABASE_URL` | `postgres://app_web.<ref>:<รหัส>@aws-<n>-ap-southeast-1.pooler.supabase.com:6543/postgres` (transaction) |
   | `REALTIME_DATABASE_URL` | เหมือนกันแต่พอร์ต `5432` (session) สำหรับ LISTEN |
   | `PG_POOL_MAX` | `3` |
   | `COOKIE_SECURE` | `true` |
   | `WEB_ORIGIN` | ไม่ต้องตั้งบน Vercel (ใช้โดเมนของโปรเจกต์ที่ Vercel ใส่ให้เอง) ตั้งเมื่อใช้โดเมนของตัวเอง เช่น `https://acc.school.ac.th` (ใช้ตรวจ CSRF) |
   | `AUTH_ADAPTER` | `session` |
   | `DATABASE_CA_CERT` | PEM ของ `Supabase Root 2021 CA` (ปุ่ม Download certificate ในหน้า Database Settings) |

   - TLS: ตั้ง `DATABASE_CA_CERT` แล้ว API ต่อแบบเข้ารหัสและตรวจใบรับรอง + ชื่อโฮสต์เต็มรูปแบบ (`apps/api/src/db.ts`)
     **ห้ามใส่ `sslmode` ใน URL** เพราะค่าใน URL ทับการตั้งค่านี้ (`sslmode=require` ของ `pg` ปัจจุบันตรวจกับ CA สาธารณะ
     ซึ่งใบของ Supabase ไม่ผ่าน) ใส่ PEM หลายบรรทัดตรง ๆ หรือแทนขึ้นบรรทัดด้วย `\n` ก็ได้
3. Deploy แล้วเปิด `https://<โดเมน>/api/health` ต้องได้ `{"ok":true}` (คำขอนี้ query ฐานข้อมูลจริง จึงยืนยัน TLS + รหัสผ่านด้วย)
   แล้วทำตาม `docs/device-test.md`
