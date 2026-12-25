import { describe, it, expect, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildApp } from '../apps/api/src/app';
import { sessionAuth } from '../apps/api/src/auth';
import { authConfigFromEnv, type AuthConfig } from '../apps/api/src/config';
import { createPool } from '../apps/api/src/db';
import { apiUrl } from './global-setup';
import { pool as db, asUser } from './helpers';

// ปลุกฐานข้อมูลวันละครั้ง: Supabase แผนฟรีหยุดโปรเจกต์ที่ไม่มีการใช้ฐานข้อมูลจริง 7 วัน
// select 1 ของ /health ไม่พอ (ถูกหยุด 22 ธ.ค. 2569 ทั้งที่ /health ตอบทุกวัน) จึงต้องเขียนลงตารางจริง
const cfg: AuthConfig = { ...authConfigFromEnv({}), allowedOrigins: ['http://localhost:3000'] };
const apiPool = createPool(apiUrl());
const app = buildApp({ pool: apiPool, auth: sessionAuth(apiPool, cfg.cookieName), cfg, limiter: { hit: async () => 0 } });
afterAll(async () => { await app.close(); await apiPool.end(); await db.end(); });

const lastRun = async (): Promise<Date | undefined> =>
  (await db.query(`select last_run from acc.maintenance_runs where job = 'keepalive'`)).rows[0]?.last_run;

describe('ปลุกฐานข้อมูล /keepalive', () => {
  it('ไม่ต้องล็อกอิน บันทึกเวลาลงตารางจริง และล้างข้อมูลหมดอายุไปด้วย', async () => {
    await db.query(`delete from acc.maintenance_runs where job in ('keepalive', 'purge_expired')`);
    const r = await app.inject({ method: 'GET', url: '/keepalive' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    // ตอบแค่เวลา ไม่บอกจำนวนที่ล้าง (log ของ GitHub Actions ใน repo สาธารณะใครก็เปิดดูได้)
    expect(r.json()).toEqual({ ok: true, at: expect.any(String) });
    expect(Date.now() - (await lastRun())!.getTime()).toBeLessThan(60_000);
    expect((await db.query(`select count(*)::int n from acc.maintenance_runs where job = 'purge_expired'`)).rows[0].n).toBe(1);
  });

  it('เรียกซ้ำภายใน 10 นาทีไม่เขียนซ้ำ (เรียกถี่ ๆ ฐานข้อมูลก็ไม่ทำงานหนักขึ้น) เกิน 10 นาทีเขียนใหม่', async () => {
    const first = await lastRun();
    const skipped = (await app.inject({ method: 'GET', url: '/keepalive' })).json();
    expect(skipped).toMatchObject({ ok: true, skipped: 'recent' });
    expect(new Date(skipped.at).getTime()).toBe(first!.getTime());
    expect((await lastRun())!.getTime()).toBe(first!.getTime());

    await db.query(`update acc.maintenance_runs set last_run = now() - interval '11 minutes' where job = 'keepalive'`);
    const again = (await app.inject({ method: 'GET', url: '/keepalive' })).json();
    expect(again).toMatchObject({ ok: true, at: expect.any(String) });
    expect(again.skipped).toBeUndefined();
    expect(Date.now() - (await lastRun())!.getTime()).toBeLessThan(60_000);
  });

  it('จำนวนที่ล้างลง log ของเซิร์ฟเวอร์ (ไม่อยู่ในคำตอบ)', async () => {
    await db.query(`delete from acc.maintenance_runs where job in ('keepalive', 'purge_expired')`);
    await db.query(`insert into acc.login_attempts (at, kind, identifier, ip, success) values (now() - interval '91 days', 'student', 'keepalive-old', '10.0.0.9', false)`);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const r = await app.inject({ method: 'GET', url: '/keepalive' });
      expect(r.json()).toEqual({ ok: true, at: expect.any(String) });
      const logged = warn.mock.calls.map((c) => JSON.parse(String(c[0])));
      expect(logged).toContainEqual(expect.objectContaining({ t: 'purge_expired', login_attempts: expect.any(Number) }));
      expect(logged.find((l) => l.t === 'purge_expired').login_attempts).toBeGreaterThanOrEqual(1);
    } finally {
      warn.mockRestore();
    }
    expect((await db.query(`select count(*)::int n from acc.login_attempts where identifier = 'keepalive-old'`)).rows[0].n).toBe(0);
  });

  it('บทบาทของแอปเรียกฟังก์ชันได้ แต่แก้ตารางเวลาเองไม่ได้', async () => {
    await expect(asUser(null, (c) => c.query(`update acc.maintenance_runs set last_run = now()`))).rejects.toMatchObject({ code: '42501' });
    const r = await asUser(null, async (c) => (await c.query('select app.keepalive() r')).rows[0].r);
    expect(r.at).toEqual(expect.any(String));
  });
});

describe('ตัวตั้งเวลาปลุกฐานข้อมูล', () => {
  it('Vercel Cron เรียก /api/keepalive วันละครั้ง (แผน Hobby ตั้งถี่กว่าวันละครั้งแล้ว deploy ไม่ผ่าน)', () => {
    const v = JSON.parse(readFileSync(new URL('../apps/web/vercel.json', import.meta.url), 'utf8'));
    expect(v.crons).toEqual([{ path: '/api/keepalive', schedule: expect.stringMatching(/^\d{1,2} \d{1,2} \* \* \*$/) }]);
  });

  it('GitHub Actions ปลุกด้วย /api/keepalive (ไม่ใช้ /api/health ที่ไม่พอ)', () => {
    const y = readFileSync(new URL('../.github/workflows/keepalive.yml', import.meta.url), 'utf8');
    expect(y).toContain('https://accounting-web-three.vercel.app/api/keepalive');
    expect(y).not.toMatch(/curl[^\n]*\/api\/health/);
    expect(y).toMatch(/schedule:\s+- cron: '[^']+'/);
  });
});
