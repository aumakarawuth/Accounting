import pg from 'pg';
import type { AuthUser } from './auth.js';
import { HttpError } from './errors.js';

// ทุกคำขอผ่าน pooler แบบ transaction pooling: ตั้งค่าตัวตนด้วย set_config(..., true)
// ซึ่งหมดอายุพร้อมทรานแซกชัน จึงไม่รั่วข้ามคำขอบน connection เดียวกัน
export function createPool(connectionString: string, max = 10, log: (msg: string) => void = (m) => console.error(m)) {
  // ค่าเริ่มต้นของ pg ปิดการเชื่อมต่อที่ว่างเกิน 10 วินาที: ผู้ใช้อ่านหน้าจอนานกว่านั้นแทบทุกครั้ง
  // การกดหน้าถัดไปจึงต้องต่อฐานข้อมูลใหม่ (TLS + ยืนยันตัวตนกับ pooler) ทุกครั้ง · เก็บไว้ 5 นาทีแทน
  // connectionTimeoutMillis: รอ connection ว่างหรือต่อใหม่ได้ไม่เกินนี้ (ค่าเริ่มต้นของ pg คือรอไม่มีกำหนด)
  // ฐานข้อมูลเต็ม/ช้า/ล่ม คำขอจะได้ 503 ให้ลองใหม่ แทนที่จะค้างจน function หมดเวลาและกองรอกันจนทุกหน้าค้าง
  const pool = new pg.Pool({
    ...pgConfig(connectionString), max, idleTimeoutMillis: 300_000, keepAlive: true,
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS ?? 10_000),
  });
  // การเชื่อมต่อที่ว่างอยู่ถูกตัด (DB รีสตาร์ต, pooler ปิด idle): pool ทิ้งตัวที่เสียเอง ถ้าไม่มีตัวรับนี้ Node ล่มทั้งโปรเซส
  pool.on('error', (err) => log(`db pool: ${err.message}`));
  return pool;
}

// ฐานข้อมูลที่ใช้ CA ของผู้ให้บริการเอง (เช่น Supabase): ใส่ PEM ใน DATABASE_CA_CERT แล้วตรวจใบรับรองเต็มรูปแบบ
// ห้ามใส่ sslmode ใน URL พร้อมกัน เพราะค่าใน URL ทับค่านี้
export function pgConfig(connectionString: string): pg.ClientConfig {
  const ca = process.env.DATABASE_CA_CERT?.replace(/\\n/g, '\n').trim();
  return ca ? { connectionString, ssl: { ca, rejectUnauthorized: true } } : { connectionString };
}

export async function withUser<T>(
  pool: pg.Pool,
  user: AuthUser,
  fn: (c: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  try {
    // begin + ตั้งตัวตนในการไปกลับฐานข้อมูลรอบเดียว (simple query หลายคำสั่งรับพารามิเตอร์ไม่ได้ จึง escape ด้วย pg เอง)
    // ประหยัด 1 รอบต่อคำขอ ซึ่งมีผลเมื่อฐานข้อมูลอยู่คนละเครื่อง (Vercel → Supabase) docs/performance.md
    // statement_timeout ต่อทรานแซกชัน (ใช้กับ transaction pooling ได้): คำสั่งที่ค้างไม่ยึด connection ไว้ตลอด
    // idle_in_transaction: function ถูกตัด/แช่แข็งกลางทรานแซกชัน (Vercel หมดเวลา) ฐานข้อมูลตัดเองใน 60 วินาที
    // ไม่ถือล็อกค้างไว้จนคำขออื่นต่อคิวรอ (เดิมไม่มีกำหนด)
    await c.query(`begin; set local statement_timeout = '30s'; set local idle_in_transaction_session_timeout = '60s'; select set_config('app.user_id', ${c.escapeLiteral(user.id)}, true), set_config('app.client_info', ${c.escapeLiteral(user.clientInfo)}, true)`);
    const result = await fn(c);
    await c.query('commit');
    return result;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/**
 * A PoolClient carries one PostgreSQL connection, so its queries must be sent
 * in order.  Keep independent reads concise without issuing them concurrently.
 */
export async function querySequence<T extends readonly (() => Promise<unknown>)[]>(
  queries: T,
): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const results: unknown[] = [];
  for (const query of queries) results.push(await query());
  return results as { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> };
}

/** เลือกคลังให้เอกสารในทรานแซกชันนี้ (บรรทัดบัตรสต็อกและเอกสารที่ลงต่อจากนี้อยู่คลังนี้) ไม่ระบุ = คลังหลัก */
export async function useWarehouse(c: pg.PoolClient, companyId: string, code: string | undefined) {
  if (!code) return;
  const w = (await c.query('select id from acc.warehouses where company_id = $1 and code = $2 and active', [companyId, code.toUpperCase()])).rows[0];
  if (!w) throw new HttpError(422, 'ACC04', `ไม่พบคลังรหัส ${code} ที่เปิดใช้`);
  await c.query(`select set_config('acc.warehouse', $1, true)`, [w.id]);
}

