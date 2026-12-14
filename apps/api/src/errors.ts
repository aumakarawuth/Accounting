import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

type PgError = { code?: string; message: string };

// SQLSTATE จาก db/migrations → HTTP; ข้อความจาก DB เป็นภาษาไทยที่บอกสาเหตุจริงแล้ว
const STATUS: Record<string, number> = {
  ACC01: 422, // ไม่ดุล
  ACC02: 422, // งวดปิด
  ACC03: 409, // idempotency key ซ้ำแต่เนื้อหาต่าง
  ACC04: 422, // ไม่พบบัญชี/รายการ
  ACC05: 422, // จำนวนเงินผิด
  ACC06: 409, // แก้สมุดรายวันที่ผ่านแล้ว
  ACC07: 409,
  ACC08: 409, // ซ้ำกับผู้ใช้ที่มีอยู่
  ACC09: 409, // ทำกับบัญชีตัวเองไม่ได้
  ACC10: 409, // งานส่งตรวจแล้ว ถูกล็อก
  ACC11: 422, // เปลี่ยนสถานะงานไม่ได้
  ACC12: 409, // กลับรายการซ้ำ/กลับรายการที่เป็นการกลับรายการ
  ACC13: 422, // ปิด/เปิดงวดผิดลำดับ
  ACC14: 422, // ขาดเลขผู้เสียภาษี: บริษัท (ออกใบกำกับภาษี) หรือผู้ขาย (หัก ณ ที่จ่าย/50 ทวิ)
  ACC15: 422, // ตัดยอด/อ้างเอกสารไม่ได้ (เกินยอดค้าง ใบผิดประเภท สินค้าปนบริการ)
  ACC16: 409, // ยกเลิกเอกสารไม่ได้ (ยกเลิกแล้ว/มีเอกสารอ้างอยู่)
  ACC17: 409, // เดือนภาษีปิดแล้ว / ปิดหรือนำส่งซ้ำ / ปิดผิดลำดับเดือน
  ACC18: 409, // เช็ค/สินทรัพย์ถาวร: สถานะไม่ให้ทำรายการนี้ (ผ่านแล้ว ลงค่าเสื่อมแล้ว จำหน่ายแล้ว ซ้ำ ผิดลำดับ)
  ACC19: 422, // โจทย์/เฉลย/การมอบหมายไม่ถูกต้อง (ไม่ดุล รหัสไม่อยู่ในผังตั้งต้น ชื่อบริษัทซ้ำในห้อง)
  ACC20: 409, // สอบ: ยังไม่ถึงเวลา หมดเวลารับ ครูปิดแล้ว
  ACC21: 409, // ปิดบัญชีสิ้นปี: ปิดแล้ว / รายการ CL ลงหรือกลับเองไม่ได้ / เปลี่ยนรอบปีหลังปิดไม่ได้
  '22023': 400,
  '42501': 403,
  '40001': 409,
  '23505': 409,
};

// ฐานข้อมูลไม่ว่างชั่วคราว (คนใช้พร้อมกันมาก, รอ connection เกินเวลา, คำสั่งช้าเกิน statement_timeout, deadlock,
// ฐานข้อมูล/pooler รีสตาร์ต) ทรานแซกชันถูกยกเลิกทั้งก้อน ข้อมูลยังไม่ถูกบันทึก ส่งซ้ำได้ปลอดภัย
// → 503 ข้อความไทย + retry-after แทน 500 "server" ที่ทำให้ผู้ใช้คิดว่าระบบพัง/ข้อมูลหาย
const TRANSIENT_SQLSTATE = new Set([
  '57014', // statement_timeout
  '55P03', // lock_not_available
  '40P01', // deadlock_detected
  '25P03', // idle_in_transaction_session_timeout
  '53300', // too_many_connections
  '53400', // configuration_limit_exceeded
  '57P01', '57P02', '57P03', // ฐานข้อมูลปิด/รีสตาร์ต/ยังไม่พร้อม
  '08000', '08001', '08003', '08004', '08006', // การเชื่อมต่อขาด
]);
const TRANSIENT_NODE = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN']);
const TRANSIENT_MESSAGE = /timeout exceeded when trying to connect|Connection terminated|EMAXCONN|max clients reached|too many clients|remaining connection slots/i;
const BUSY_RETRY_SECONDS = 5;

export function isTransientDbError(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  if (!e || typeof e !== 'object') return false;
  if (typeof e.code === 'string' && (TRANSIENT_SQLSTATE.has(e.code) || TRANSIENT_NODE.has(e.code))) return true;
  return typeof e.message === 'string' && TRANSIENT_MESSAGE.test(e.message);
}

export function toHttp(err: unknown): { status: number; body: { code: string; message: string; ref?: string; [k: string]: unknown } } {
  if (err instanceof HttpError) return { status: err.status, body: { code: err.code, message: err.message, ...err.extra } };
  if (err instanceof ZodError) {
    return { status: 400, body: { code: 'invalid', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') } };
  }
  // error ฝั่งคำขอของ Fastify (body ว่าง/JSON เสีย/ใหญ่เกิน) = ผู้ส่งผิด ไม่ใช่ 500
  const fe = err as { statusCode?: number; code?: string };
  if (typeof fe?.statusCode === 'number' && fe.statusCode >= 400 && fe.statusCode < 500 && fe.code?.startsWith('FST_')) {
    return { status: fe.statusCode === 413 ? 413 : 400, body: { code: 'invalid', message: 'รูปแบบคำขอไม่ถูกต้อง' } };
  }
  if (isTransientDbError(err)) {
    return {
      status: 503,
      body: { code: 'busy', message: 'ระบบมีผู้ใช้งานพร้อมกันมาก รายการนี้ยังไม่ถูกบันทึก รอสักครู่แล้วลองใหม่', retryAfter: BUSY_RETRY_SECONDS, ref: randomUUID().slice(0, 8) },
    };
  }
  const pgErr = err as PgError;
  // check/FK ของ DB เป็นด่านสุดท้าย (Zod ตรวจก่อนแล้ว) ข้อความ DB เป็นชื่อ constraint ภาษาอังกฤษ จึงไม่ส่งต่อ
  if (pgErr?.code === '23514') return { status: 422, body: { code: '23514', message: 'ข้อมูลไม่ผ่านเงื่อนไขของระบบ ตรวจช่องที่กรอกอีกครั้ง' } };
  if (pgErr?.code === '23503') return { status: 422, body: { code: '23503', message: 'ข้อมูลที่อ้างถึงไม่มีอยู่ในบริษัทนี้' } };
  // ข้อความ unique ของ DB เป็นภาษาอังกฤษ (ชื่อ constraint) ไม่ส่งต่อ เช่น นำเข้า statement งวดเดิมซ้ำ
  if (pgErr?.code === '23505') return { status: 409, body: { code: '23505', message: 'มีข้อมูลนี้อยู่แล้ว (ซ้ำกับที่บันทึกไว้)' } };
  // ค่าที่แปลงเป็นวันที่/ตัวเลขไม่ได้ หรือเกินช่วง = ผู้ส่งผิด ไม่ใช่ 500
  if (pgErr?.code && ['22007', '22008', '22P02', '22003'].includes(pgErr.code)) {
    return { status: 400, body: { code: 'invalid', message: 'รูปแบบวันที่หรือตัวเลขไม่ถูกต้อง' } };
  }
  const status = pgErr?.code ? STATUS[pgErr.code] : undefined;
  if (status) return { status, body: { code: pgErr.code!, message: pgErr.message } };
  const ref = randomUUID().slice(0, 8);
  return { status: 500, body: { code: 'server', message: 'server', ref } };
}
