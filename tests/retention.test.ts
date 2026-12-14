import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app';
import { sessionAuth } from '../apps/api/src/auth';
import { authConfigFromEnv, type AuthConfig } from '../apps/api/src/config';
import { createPool } from '../apps/api/src/db';
import { hashPassword } from '../apps/api/src/passwords';
import { apiUrl } from './global-setup';
import { pool as db, asUser, newSchool, newUser, newClassroom, newCompany } from './helpers';

// ล้างข้อมูลหมดอายุตามนโยบายความเป็นส่วนตัว: ประวัติล็อกอิน/เซสชัน/แจ้งเตือน/คีย์กันส่งซ้ำ 90 วัน บันทึกการเข้าดู 1 ปี
// ทำหลังล็อกอินสำเร็จ ไม่เกินชั่วโมงละครั้ง ของที่ยังไม่หมดอายุต้องอยู่ครบ
const ORIGIN = 'http://localhost:3000';
const cfg: AuthConfig = { ...authConfigFromEnv({}), allowedOrigins: [ORIGIN] };
const apiPool = createPool(apiUrl());
const app = buildApp({ pool: apiPool, auth: sessionAuth(apiPool, cfg.cookieName), cfg, limiter: { hit: async () => 0 } });
afterAll(async () => { await app.close(); await apiPool.end(); await db.end(); });

let teacher: string, student: string, code: string, co: string;
const old = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

async function seed() {
  const ids = { oldTok: randomUUID(), newTok: randomUUID(), revokedTok: randomUUID(), oldKey: randomUUID(), newKey: randomUUID() };
  await db.query(
    // เซสชันหมดอายุมา 93 วัน · เซสชันที่ใช้อยู่ · เซสชันที่ออกจากระบบไปแล้วเกิน 90 วัน (ตั้ง revoked_at ด้านล่าง)
    `insert into acc.sessions (token_hash, user_id, created_at, last_seen_at, expires_at, idle_seconds) values
       ($1, $4, $5, $5, $6, 28800),
       ($2, $4, now(), now(), now() + interval '7 days', 28800),
       ($3, $4, $7, $7, $8, 28800)`,
    [ids.oldTok, ids.newTok, ids.revokedTok, student, old(100), old(93), old(95), old(88)]);
  await db.query(`update acc.sessions set revoked_at = $2, revoked_reason = 'logout' where token_hash = $1`, [ids.revokedTok, old(94)]);
  await db.query(`insert into acc.login_attempts (at, kind, identifier, ip, user_id, success) values ($1,'student',$3,'10.0.0.1',$4,false), ($2,'student',$3,'10.0.0.1',$4,true)`,
    [old(91), old(10), code, student]);
  await db.query(`insert into acc.teacher_alerts (teacher_id, student_id, kind, at) values ($1,$2,'locked',$3), ($1,$2,'locked',now())`, [teacher, student, old(120)]);
  await db.query(`insert into acc.idempotency_keys (company_id, key, request_hash, created_at) values ($1,$2,'h',$4), ($1,$3,'h',now())`, [co, ids.oldKey, ids.newKey, old(91)]);
  await db.query(`insert into acc.spectate_log (teacher_id, student_id, company_id, started_at, last_ping_at, ended_at) values
                    ($1,$2,$3,$4,$4,$4), ($1,$2,$3,$5,$5,$5)`, [teacher, student, co, old(400), old(200)]);
  return ids;
}

const exists = async (sql: string, p: unknown[]) => (await db.query(sql, p)).rowCount === 1;

beforeAll(async () => {
  const school = await newSchool();
  teacher = await newUser(school, 'teacher');
  student = await newUser(school, 'student');
  await newClassroom(school, teacher, [student]);
  co = await newCompany(student);
  code = (await db.query('select student_code from acc.users where id = $1', [student])).rows[0].student_code;
  await db.query('insert into acc.credentials (user_id, password_hash) values ($1, $2)', [student, await hashPassword('ล้างข้อมูลเก่า')]);
});

describe('ล้างข้อมูลหมดอายุ', () => {
  it('ลบเฉพาะที่เกินอายุเก็บ ของที่ยังไม่หมดอายุอยู่ครบ · ชั่วโมงเดียวกันไม่ทำซ้ำ · ผู้ใช้แอปเรียกได้แต่แก้ตารางเองไม่ได้', async () => {
    const ids = await seed();
    await db.query(`delete from acc.maintenance_runs`);
    const r = await asUser(null, async (c) => (await c.query('select app.purge_expired() r')).rows[0].r);
    expect(r.sessions).toBeGreaterThanOrEqual(2);
    expect(r.login_attempts).toBeGreaterThanOrEqual(1);
    expect(r.teacher_alerts).toBeGreaterThanOrEqual(1);
    expect(r.idempotency_keys).toBeGreaterThanOrEqual(1);
    expect(r.spectate_log).toBeGreaterThanOrEqual(1);

    expect(await exists('select 1 from acc.sessions where token_hash = $1', [ids.oldTok])).toBe(false);
    expect(await exists('select 1 from acc.sessions where token_hash = $1', [ids.revokedTok])).toBe(false);
    expect(await exists('select 1 from acc.sessions where token_hash = $1', [ids.newTok])).toBe(true);
    expect((await db.query(`select count(*)::int n from acc.login_attempts where user_id = $1`, [student])).rows[0].n).toBe(1);
    expect((await db.query(`select count(*)::int n from acc.teacher_alerts where student_id = $1`, [student])).rows[0].n).toBe(1);
    expect(await exists('select 1 from acc.idempotency_keys where company_id = $1 and key = $2', [co, ids.oldKey])).toBe(false);
    expect(await exists('select 1 from acc.idempotency_keys where company_id = $1 and key = $2', [co, ids.newKey])).toBe(true);
    expect((await db.query(`select count(*)::int n from acc.spectate_log where company_id = $1`, [co])).rows[0].n).toBe(1);

    // รอบถัดไปภายในชั่วโมงเดียวกันคืนทันที ไม่ลบอะไร
    await seed();
    expect(await asUser(null, async (c) => (await c.query('select app.purge_expired() r')).rows[0].r)).toEqual({ skipped: 'recent' });
    expect((await db.query(`select count(*)::int n from acc.teacher_alerts where student_id = $1`, [student])).rows[0].n).toBe(3);
    // บทบาทของแอปไม่มีสิทธิ์ลบ/ล้างเวลารอบเอง
    await expect(asUser(null, (c) => c.query('delete from acc.maintenance_runs'))).rejects.toMatchObject({ code: '42501' });
    await expect(asUser(null, (c) => c.query('delete from acc.login_attempts'))).rejects.toMatchObject({ code: '42501' });
  });

  it('ล็อกอินสำเร็จเป็นตัวเรียกล้าง (ไม่ต้องมีตัวตั้งเวลา)', async () => {
    await db.query(`delete from acc.maintenance_runs`);
    const before = (await db.query(`select count(*)::int n from acc.teacher_alerts where student_id = $1 and at < now() - interval '90 days'`, [student])).rows[0].n;
    expect(before).toBeGreaterThan(0);
    const res = await app.inject({ method: 'POST', url: '/auth/login', remoteAddress: '10.8.0.1', headers: { origin: ORIGIN },
      payload: { kind: 'student', identifier: code, password: 'ล้างข้อมูลเก่า' } });
    expect(res.statusCode, res.body).toBe(200);
    const after = (await db.query(`select count(*)::int n from acc.teacher_alerts where student_id = $1 and at < now() - interval '90 days'`, [student])).rows[0].n;
    expect(after).toBe(0);
    expect((await db.query(`select count(*)::int n from acc.maintenance_runs where job = 'purge_expired' and last_run > now() - interval '1 minute'`)).rows[0].n).toBe(1);
  });
});
