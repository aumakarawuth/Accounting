import { describe, it, expect, afterAll } from 'vitest';
import type pg from 'pg';
import { buildApp } from '../apps/api/src/app';
import { devAuth } from '../apps/api/src/auth';
import { authConfigFromEnv } from '../apps/api/src/config';
import { createPool, withUser } from '../apps/api/src/db';
import { isTransientDbError, toHttp } from '../apps/api/src/errors';
import { apiUrl } from './global-setup';
import { pool as admin } from './helpers';

// ฐานข้อมูลตัดการเชื่อมต่อที่ว่างอยู่ (รีสตาร์ต, pooler ของ Supabase ปิด idle) ต้องไม่ทำให้ API ทั้งโปรเซสล่ม
afterAll(async () => { await admin.end(); });

describe('pool ของ API', () => {
  it('การเชื่อมต่อว่างถูกตัด: ไม่ล่ม และคำขอถัดไปต่อใหม่ได้', async () => {
    const pool = createPool(apiUrl(), 1);
    try {
      // ไม่มีตัวรับ 'error' = Node โยน error ของการเชื่อมต่อที่ว่างออกมาเป็น uncaught แล้วโปรเซสล่ม
      expect(pool.listenerCount('error')).toBeGreaterThan(0);
      const pid = (await pool.query('select pg_backend_pid() pid')).rows[0].pid;
      await admin.query('select pg_terminate_backend($1)', [pid]);
      for (let i = 0; i < 100 && pool.totalCount > 0; i++) await new Promise((r) => setTimeout(r, 20)); // pool ทิ้งการเชื่อมต่อที่เสีย
      const again = (await pool.query('select pg_backend_pid() pid, 1 as ok')).rows[0];
      expect(again.ok).toBe(1);
      expect(again.pid).not.toBe(pid);
    } finally {
      await pool.end();
    }
  });

  it('connection เต็ม: คำขอที่รอเกินเวลาได้ error ทันที (เดิมรอไม่มีกำหนดจน function หมดเวลา)', async () => {
    const prev = process.env.PG_CONNECT_TIMEOUT_MS;
    process.env.PG_CONNECT_TIMEOUT_MS = '300';
    const pool = createPool(apiUrl(), 1);
    if (prev === undefined) delete process.env.PG_CONNECT_TIMEOUT_MS; else process.env.PG_CONNECT_TIMEOUT_MS = prev;
    const held = await pool.connect();
    try {
      const t0 = Date.now();
      const err = await pool.connect().then(() => null, (e: unknown) => e);
      expect(Date.now() - t0).toBeLessThan(3000);
      expect(isTransientDbError(err)).toBe(true);
      expect(toHttp(err)).toMatchObject({ status: 503, body: { code: 'busy', retryAfter: 5 } });
    } finally {
      held.release();
      await pool.end();
    }
  });

  it('ทรานแซกชันของคำขอมีเพดาน: คำสั่งช้า 30 วินาที และค้างกลางทรานแซกชัน 60 วินาที', async () => {
    const pool = createPool(apiUrl(), 1);
    try {
      const got = await withUser(pool, { id: '00000000-0000-4000-8000-000000000001', role: 'student', mustChange: false, displayName: '', studentCode: null, clientInfo: 't' },
        async (c) => (await c.query(`select current_setting('statement_timeout') s, current_setting('idle_in_transaction_session_timeout') i`)).rows[0]);
      expect(got).toEqual({ s: '30s', i: '1min' });
    } finally {
      await pool.end();
    }
  });
});

describe('ฐานข้อมูลไม่ว่างชั่วคราว → 503 ให้ลองใหม่ (ไม่ใช่ 500 "เซิร์ฟเวอร์พัง")', () => {
  it('แยกได้ว่าอะไรชั่วคราว อะไรเป็นข้อผิดพลาดจริง', () => {
    for (const code of ['57014', '55P03', '40P01', '53300', '57P01', '08006', 'ECONNRESET']) {
      expect(toHttp(Object.assign(new Error('x'), { code })).status, code).toBe(503);
    }
    expect(toHttp(new Error('Connection terminated unexpectedly')).status).toBe(503);
    expect(toHttp(Object.assign(new Error('(EMAXCONNSESSION) max clients reached in session mode'), { code: 'XX000' })).status).toBe(503);
    // ของเดิมไม่เปลี่ยน
    expect(toHttp(Object.assign(new Error('ห้ามแก้'), { code: 'ACC06' })).status).toBe(409);
    expect(toHttp(Object.assign(new Error('มีคนแก้ก่อน'), { code: '40001' })).status).toBe(409);
    expect(toHttp(new Error('bug')).status).toBe(500);
  });

  it('API ตอบ 503 พร้อม retry-after และข้อความไทย เมื่อต่อฐานข้อมูลไม่ได้ · log รหัสอ้างอิงไว้ค้นได้', async () => {
    const down = {
      connect: async () => { throw new Error('timeout exceeded when trying to connect'); },
      query: async () => { throw new Error('timeout exceeded when trying to connect'); },
    } as unknown as pg.Pool;
    const logged: { status: number; ref?: string }[] = [];
    const app = buildApp({ pool: down, auth: devAuth(), cfg: { ...authConfigFromEnv({}), allowedOrigins: false }, onServerError: (i) => logged.push(i) });
    try {
      const r = await app.inject({ method: 'GET', url: '/me/companies', headers: { 'x-dev-user-id': '00000000-0000-4000-8000-000000000001' } });
      expect(r.statusCode).toBe(503);
      expect(r.headers['retry-after']).toBe('5');
      expect(r.json()).toMatchObject({ code: 'busy', message: expect.stringContaining('ลองใหม่') });
      expect(logged).toEqual([expect.objectContaining({ status: 503, ref: r.json().ref, path: '/me/companies' })]);
    } finally {
      await app.close();
    }
  });
});
