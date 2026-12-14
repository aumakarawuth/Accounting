import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { sessionAuth } from './auth.js';
import { authConfigFromEnv } from './config.js';
import { createPool } from './db.js';
import { pgListenBus } from './realtime.js';

// ใช้ตอนรันบน Vercel (ช่วงพัฒนา, PLAN.md ข้อ 3): API ตัวเดียวกันฝังใน Next.js เป็น /api/* โดเมนเดียวกับเว็บ
// cookie/CSRF ทำงานเหมือนเดิม · เครื่องตัวเอง/self-host ยังรัน server.ts แยกเหมือนเดิม
// 1 instance ของ function = Fastify 1 ตัว + pool เล็ก (ผ่าน pooler แบบ transaction) + LISTEN 1 การเชื่อมต่อ (session pooler)
let app: Promise<FastifyInstance> | null = null;
// วัดเวลาบน Vercel (ดูใน Runtime Logs): instance ใหม่ใช้เวลาเริ่มเท่าไร และคำขอไหนช้า
const SLOW_MS = Number(process.env.SLOW_LOG_MS ?? 300);
const t0 = Date.now();
let served = 0;
const timing = (kind: string, path: string, ms: number, status: number) => {
  served++;
  if (ms >= SLOW_MS || served <= 3) console.warn(JSON.stringify({ t: 'timing', kind, path: path.replace(/[0-9a-f-]{36}/g, ':id').split('?')[0], ms, status, n: served, upS: Math.round((Date.now() - t0) / 1000) }));
};

function get(): Promise<FastifyInstance> {
  app ??= (async () => {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('ต้องตั้ง DATABASE_URL (บทบาท app_rw ผ่าน pooler)');
    const cfg = authConfigFromEnv();
    const max = Number(process.env.PG_POOL_MAX ?? 3);
    const pool = createPool(url, max);
    // instance ใหม่: เปิดการเชื่อมต่อฐานข้อมูลไว้ระหว่างที่ Fastify กำลังเริ่ม (ต่อ TLS + ยืนยันตัวตนกับ pooler ขนานกันไป)
    // คำขอแรกที่มักเรียกหลาย API พร้อมกันจึงไม่ต้องรอต่อใหม่ทีละตัว · ต่อไม่ได้ก็ไม่เป็นไร คำขอจริงจะต่อเองและได้ 503 ถ้าล่ม
    const warm = Math.min(max, Number(process.env.PG_WARM_CONNECTIONS ?? 2));
    for (let i = 0; i < warm; i++) pool.connect().then((c) => c.release(), () => {});
    const bus = pgListenBus(process.env.REALTIME_DATABASE_URL ?? url, (m) => console.error(m));
    // function บน Vercel (Hobby) ถูกตัดที่ 300 วินาที: ปิดสตรีมดูสดเองที่ 280 วินาทีแล้วให้เบราว์เซอร์ต่อใหม่
    const streamMaxMs = Number(process.env.REALTIME_MAX_SECONDS ?? 280) * 1000;
    const onServerError = (info: { path: string }) =>
      console.error(JSON.stringify({ t: 'error', ...info, path: info.path.replace(/[0-9a-f-]{36}/g, ':id') }));
    const a = buildApp({ pool, auth: sessionAuth(pool, cfg.cookieName), cfg, bus, logger: false, trustProxy: true, streamMaxMs, onServerError });
    await a.ready();
    console.warn(JSON.stringify({ t: 'timing', kind: 'cold', ms: Date.now() - t0 }));
    return a;
  })();
  return app;
}

/** ส่งคำขอ /api/... ของ Next (Node req/res) เข้า Fastify; รอจนตอบเสร็จ (SSE = จนผู้ฟังตัดหรือ function หมดเวลา) */
export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const start = Date.now();
  const a = await get();
  req.url = (req.url ?? '/').replace(/^\/api(?=\/|$)/, '') || '/';
  const path = req.url;
  res.on('finish', () => { if (!path.startsWith('/realtime')) timing('api', path, Date.now() - start, res.statusCode); });
  await new Promise<void>((resolve) => {
    res.on('close', resolve);
    res.on('finish', resolve);
    a.server.emit('request', req, res);
  });
}

/** Server Component เรียก API ในตัว (ไม่ออกเน็ตแล้ววนกลับเข้ามา) พร้อม cookie ของผู้ใช้ */
export async function inject(path: string, cookie: string): Promise<{ status: number; body: unknown }> {
  const start = Date.now();
  const a = await get();
  const r = await a.inject({ method: 'GET', url: path, headers: { cookie } });
  timing('page', path, Date.now() - start, r.statusCode);
  let body: unknown;
  try { body = r.json(); } catch { body = { code: 'server', message: 'server' }; }
  return { status: r.statusCode, body };
}
