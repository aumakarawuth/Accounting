import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import type pg from 'pg';
import type { AuthAdapter } from './auth.js';
import type { AuthConfig } from './config.js';
import { HttpError, toHttp } from './errors.js';
import { memoryLimiter, type RateLimiter } from './ratelimit.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { companyRoutes } from './routes/companies.js';
import { liveRoutes } from './routes/live.js';
import { masterDataRoutes } from './routes/masterdata.js';
import { salesRoutes } from './routes/sales.js';
import { purchaseRoutes } from './routes/purchases.js';
import { taxRoutes } from './routes/tax.js';
import { worksheetRoutes } from './routes/worksheet.js';
import { bankRoutes } from './routes/bank.js';
import { chequeRoutes } from './routes/cheques.js';
import { assetRoutes } from './routes/assets.js';
import { openingRoutes } from './routes/opening.js';
import { salesFlowRoutes } from './routes/salesFlow.js';
import { purchaseFlowRoutes } from './routes/purchaseFlow.js';
import { inventoryRoutes } from './routes/inventory.js';
import { cashRoutes } from './routes/cash.js';
import { exerciseRoutes } from './routes/exercises.js';
import { curriculumRoutes } from './routes/curriculum.js';
import { entityRoutes } from './routes/entities.js';
import { incomeTaxRoutes } from './routes/incomeTax.js';
import { payrollRoutes } from './routes/payroll.js';
import { templateRoutes } from './routes/templates.js';
import type { RealtimeBus } from './realtime.js';
import { teacherRoutes } from './routes/teacher.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
export type StreamCounter = (transport: 'ws' | 'sse', delta: 1 | -1) => void;

export function buildApp(opts: {
  pool: pg.Pool;
  auth: AuthAdapter;
  cfg: AuthConfig;
  limiter?: RateLimiter;
  bus?: RealtimeBus;
  logger?: boolean;
  trustProxy?: boolean | string;
  streamMaxMs?: number;
  // WebSocket ดูสด (self-host: server.ts ส่ง registerWebSocket จาก ws.ts) Vercel ไม่ส่ง = โค้ด/ไลบรารี WebSocket ไม่ถูก bundle
  websocket?: (app: FastifyInstance, ctx: { pool: pg.Pool; auth: AuthAdapter; cfg: AuthConfig; bus: RealtimeBus; onStream?: StreamCounter }) => Promise<void>;
  // ตัวชี้วัด Prometheus (self-host: server.ts ส่ง createMetrics จาก metrics.ts) Vercel ไม่ส่ง
  metrics?: { register(app: FastifyInstance): void; stream: StreamCounter };
  // ข้อผิดพลาดฝั่งเซิร์ฟเวอร์ (5xx) เมื่อไม่ได้เปิด logger ของ Fastify (Vercel): ให้ค้นรหัสอ้างอิงที่ผู้ใช้แจ้งมาเจอใน log
  onServerError?: (info: { status: number; ref?: string; code?: string; message: string; method: string; path: string }) => void;
}) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 256 * 1024, trustProxy: opts.trustProxy ?? 'loopback' });
  const limiter = opts.limiter ?? memoryLimiter();
  // จำกัดต่อผู้ใช้ทุกคำขอที่ล็อกอินแล้ว (PLAN.md ข้อ 5: ต่อ IP และต่อผู้ใช้)
  const auth: AuthAdapter = {
    async authenticate(req) {
      const u = await opts.auth.authenticate(req);
      if (u) {
        const wait = await limiter.hit(`user:${u.id}`, opts.cfg.requestsPerUserPerMinute, 60);
        if (wait) throw new HttpError(429, 'rate_limited', 'ส่งคำขอถี่เกินไป', { retryAfter: wait });
      }
      return u;
    },
  };
  app.register(cookie);
  opts.metrics?.register(app);

  // CSRF: คำขอที่เปลี่ยนข้อมูลต้องมาจาก origin ของเว็บเรา (เสริม cookie SameSite=Lax)
  app.addHook('onRequest', async (req) => {
    const wait = await limiter.hit(`ip:${req.ip}`, opts.cfg.requestsPerIpPerMinute, 60);
    if (wait) throw new HttpError(429, 'rate_limited', 'ส่งคำขอถี่เกินไป', { retryAfter: wait });
    if (SAFE.has(req.method) || opts.cfg.allowedOrigins === false) return;
    let origin = req.headers.origin;
    // Referer ที่ไม่ใช่ URL (ปลอม/เสีย) = ไม่มีที่มา → 403 ไม่ใช่ 500 (พบจากการทดสอบเจาะระบบ เฟส 4)
    if (!origin && req.headers.referer) origin = URL.canParse(req.headers.referer) ? new URL(req.headers.referer).origin : undefined;
    if (!origin || !opts.cfg.allowedOrigins.includes(origin)) {
      throw new HttpError(403, 'csrf', 'คำขอนี้ไม่ได้มาจากหน้าเว็บของระบบ');
    }
  });

  // ข้อมูลบัญชี/ผู้ใช้ทุกคำตอบ: ห้ามเก็บใน cache ของเบราว์เซอร์หรือ proxy และห้ามเดาชนิดไฟล์ (OWASP A05)
  app.addHook('onSend', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    reply.header('x-content-type-options', 'nosniff');
  });

  app.setErrorHandler((err, req, reply) => {
    const { status, body } = toHttp(err);
    if (status >= 500) {
      const e = err as { code?: unknown; message?: unknown };
      opts.onServerError?.({
        status, ref: body.ref, code: typeof e?.code === 'string' ? e.code : undefined, message: String(e?.message ?? err),
        method: req.method, path: req.url.split('?')[0] ?? '',
      });
      if (status === 503) req.log.warn({ err, ref: body.ref }, 'db busy');
      else req.log.error({ err, ref: body.ref }, 'unhandled');
    }
    if ((status === 429 || status === 503) && typeof body.retryAfter === 'number') reply.header('retry-after', String(body.retryAfter));
    reply.code(status).send(body);
  });

  app.get('/health', async () => {
    await opts.pool.query('select 1');
    return { ok: true };
  });

  // ปลุกฐานข้อมูลอัตโนมัติ (Vercel Cron ใน apps/web/vercel.json + .github/workflows/keepalive.yml)
  // ต้องเขียนข้อมูลจริง: select 1 ของ /health ไม่พอกันการหยุดของ Supabase แผนฟรี (ดู migration 20261224000100)
  // ตอบแค่เวลา: log ของ GitHub Actions ใน repo สาธารณะใครก็เปิดดูได้ จำนวนที่ล้างจึงลง log ของเซิร์ฟเวอร์เท่านั้น
  app.get('/keepalive', async () => {
    const r = (await opts.pool.query('select app.keepalive() as r')).rows[0].r as { at: string; skipped?: string; purge?: Record<string, unknown> };
    if (r.purge && Object.values(r.purge).some((n) => Number(n) > 0)) console.warn(JSON.stringify({ t: 'purge_expired', ...r.purge }));
    return r.skipped ? { ok: true, at: r.at, skipped: r.skipped } : { ok: true, at: r.at };
  });

  app.register(async (scope) => {
    authRoutes(scope, { pool: opts.pool, auth, cfg: opts.cfg, limiter });
    companyRoutes(scope, opts.pool, auth);
    masterDataRoutes(scope, opts.pool, auth);
    salesRoutes(scope, opts.pool, auth);
    purchaseRoutes(scope, opts.pool, auth);
    taxRoutes(scope, opts.pool, auth);
    worksheetRoutes(scope, opts.pool, auth);
    bankRoutes(scope, opts.pool, auth);
    chequeRoutes(scope, opts.pool, auth);
    assetRoutes(scope, opts.pool, auth);
    openingRoutes(scope, opts.pool, auth);
    salesFlowRoutes(scope, opts.pool, auth);
    purchaseFlowRoutes(scope, opts.pool, auth);
    inventoryRoutes(scope, opts.pool, auth);
    cashRoutes(scope, opts.pool, auth);
    exerciseRoutes(scope, opts.pool, auth);
    curriculumRoutes(scope, opts.pool, auth);
    entityRoutes(scope, opts.pool, auth);
    incomeTaxRoutes(scope, opts.pool, auth);
    payrollRoutes(scope, opts.pool, auth);
    templateRoutes(scope, opts.pool, auth);
    teacherRoutes(scope, { pool: opts.pool, auth, limiter });
    adminRoutes(scope, { pool: opts.pool, auth });
    liveRoutes(scope, { pool: opts.pool, auth, bus: opts.bus, streamMaxMs: opts.streamMaxMs, onStream: opts.metrics?.stream });
  });
  if (opts.websocket && opts.bus) {
    const { websocket, bus } = opts;
    app.register(async (scope) => websocket(scope, { pool: opts.pool, auth, cfg: opts.cfg, bus, onStream: opts.metrics?.stream }));
  }
  return app;
}
