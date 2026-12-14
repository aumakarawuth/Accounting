import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app';
import { devAuth } from '../apps/api/src/auth';
import { authConfigFromEnv } from '../apps/api/src/config';
import { createPool } from '../apps/api/src/db';
import { apiUrl } from './global-setup';
import { pool as db, asUser, newSchool, newUser, newClassroom, newCompany, post, taxId } from './helpers';

// ผู้ดูแลลบทั้งห้องถาวร: บริษัทที่ลงรายการผ่านแล้วครบทุกโมดูล งานสอบ การลงทะเบียน และบัญชีนักเรียนที่ไม่ได้อยู่ห้องอื่น
// ต้องไม่เหลือแถวในตารางใดของบริษัทนั้น ห้อง/บริษัทอื่นไม่ถูกแตะ และนอกการลบทั้งห้อง รายการที่ผ่านแล้วยังลบไม่ได้เหมือนเดิม
const apiPool = createPool(apiUrl());
const app = buildApp({ pool: apiPool, auth: devAuth(), limiter: { hit: async () => 0 }, cfg: { ...authConfigFromEnv({}), allowedOrigins: false } });
afterAll(async () => { await app.close(); await apiPool.end(); await db.end(); });

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';
const roles = new Map<string, string>();
const as = (user: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object, headers: { 'x-dev-user-id': user, 'x-dev-role': roles.get(user) ?? 'student', 'idempotency-key': randomUUID() } });
async function ok(user: string, method: Method, url: string, payload?: unknown) {
  const r = await as(user, method, url, payload);
  if (r.statusCode >= 300) throw new Error(`${method} ${url} → ${r.statusCode} ${r.body}`);
  return r.json();
}

// ตารางทุกตัวที่มี company_id (ยกเว้น audit_log ที่ต้องเก็บไว้) → จำนวนแถวของบริษัทเหล่านี้
async function rowsByTable(companies: string[]) {
  const tables = (await db.query<{ t: string }>(
    `select c.oid::regclass::text t from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'acc' and c.relkind = 'r' and c.relname <> 'audit_log'
        and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'company_id' and not a.attisdropped)`)).rows;
  const out: Record<string, number> = {};
  for (const { t } of tables) {
    const n = (await db.query(`select count(*)::int n from ${t} where company_id = any($1)`, [companies])).rows[0].n as number;
    if (n > 0) out[t] = n;
  }
  return out;
}

let school: string, adminId: string, otherAdmin: string, teacher: string, s1: string, s2: string, roomA: string, roomB: string, co: string, coB: string;

beforeAll(async () => {
  school = await newSchool();
  adminId = await newUser(school, 'admin');
  otherAdmin = await newUser(await newSchool(), 'admin');
  teacher = await newUser(school, 'teacher');
  roles.set(adminId, 'admin').set(otherAdmin, 'admin').set(teacher, 'teacher');
  s1 = await newUser(school, 'student'); // อยู่ห้อง A ห้องเดียว → บัญชีถูกลบ
  s2 = await newUser(school, 'student'); // อยู่ทั้งห้อง A และ B → เก็บบัญชีไว้
  roomA = await newClassroom(school, teacher, [s1, s2]);
  roomB = await newClassroom(school, teacher, [s2]);
  co = await newCompany(s1, roomA);
  coB = await newCompany(s2, roomB);
  await asUser(s2, (c) => post(c, coB, '2026-01-05', [{ account_code: '1110', debit: '700' }, { account_code: '3110', credit: '700' }]));

  // บริษัทในห้อง A: ลงรายการครบหลายโมดูลผ่าน API จริง
  const c = `/companies/${co}`;
  const prof = await ok(s1, 'GET', `${c}/profile`);
  await ok(s1, 'PATCH', `${c}/profile`, { version: prof.version, taxId: taxId(9101), vatRegistered: true });
  await ok(s1, 'POST', `${c}/parties`, { code: 'C1', name: 'ลูกค้า', isCustomer: true, isVendor: false, taxId: taxId(9102), vatRegistered: true });
  await ok(s1, 'POST', `${c}/parties`, { code: 'V1', name: 'ผู้ขาย', isCustomer: false, isVendor: true, taxId: taxId(9103), vatRegistered: true });
  await ok(s1, 'POST', `${c}/items`, { code: 'F', name: 'สินค้า', unit: 'ชิ้น', isService: false, trackInventory: true, costMethod: 'fifo' });
  await ok(s1, 'POST', `${c}/items`, { code: 'S', name: 'บริการ', unit: 'งาน', isService: true });
  await ok(s1, 'POST', `${c}/warehouses`, { code: 'W2', name: 'คลังสอง' });
  await ok(s1, 'POST', `${c}/opening`, { date: '2025-12-31', accounts: [{ code: '1110', debit: '1000' }, { code: '3110', credit: '1000' }] });
  await ok(s1, 'POST', `${c}/journal`, { date: '2026-01-01', description: 'ทุน', lines: [{ account_code: '1110', debit: '500000' }, { account_code: '3110', credit: '500000' }] });
  await ok(s1, 'POST', `${c}/petty-cash/fund`, { date: '2026-01-02', fund: '5000', custodian: 'สมชาย' });
  await ok(s1, 'POST', `${c}/fixed-assets`, { code: 'FA1', name: 'คอมพิวเตอร์', acquiredDate: '2026-01-10', cost: '36000.00', salvage: '1', lifeMonths: 36, assetAccount: '1630', accumAccount: '1631', counterAccount: '1110' });
  await ok(s1, 'POST', `${c}/depreciation`, { month: '2026-01' });
  const buy = await ok(s1, 'POST', `${c}/purchases/invoice`, { date: '2026-01-05', partyCode: 'V1', vendorDocNo: 'B1', lines: [{ itemCode: 'F', qty: '20', unitPrice: '100' }] });
  const sale = await ok(s1, 'POST', `${c}/sales/invoice`, { date: '2026-01-06', partyCode: 'C1', lines: [{ itemCode: 'F', qty: '3', unitPrice: '250' }] });
  await ok(s1, 'POST', `${c}/sales/invoice`, { date: '2026-01-06', partyCode: 'C1', lines: [{ itemCode: 'S', qty: '1', unitPrice: '500' }] });
  const sale2 = await ok(s1, 'POST', `${c}/sales/invoice`, { date: '2026-01-07', partyCode: 'C1', lines: [{ itemCode: 'F', qty: '1', unitPrice: '250' }] });
  await ok(s1, 'POST', `${c}/sales/credit-note`, { date: '2026-01-08', refDocumentId: sale.id, reason: 'คืน', lines: [{ itemCode: 'F', qty: '1', unitPrice: '250' }] });
  await ok(s1, 'POST', `${c}/sales/documents/${sale2.id}/void`, { date: '2026-01-09', reason: 'ผิด' });
  await ok(s1, 'POST', `${c}/receipts`, { date: '2026-01-15', partyCode: 'C1', cashAccount: '1110', allocations: [{ documentId: sale.id, amount: '500' }] });
  await ok(s1, 'POST', `${c}/payments`, { date: '2026-01-16', partyCode: 'V1', cashAccount: '1110', allocations: [{ documentId: buy.id, amount: '1000' }] });
  await ok(s1, 'POST', `${c}/cash-transfers`, { date: '2026-01-17', from: '1110', to: '1120', amount: '1000', fee: '25' });
  const v = await ok(s1, 'POST', `${c}/petty-cash/vouchers`, { date: '2026-01-18', payee: 'ร้านค้า', description: 'ของใช้', account: '5260', amount: '120' });
  await ok(s1, 'POST', `${c}/petty-cash/reimbursements`, { date: '2026-01-20', voucherIds: [v.id] });
  await ok(s1, 'POST', `${c}/inventory/adjustments`, { itemCode: 'F', date: '2026-01-21', quantity: '-1', offsetAccount: '5130' });
  await ok(s1, 'POST', `${c}/inventory/transfers`, { date: '2026-01-22', from: 'MAIN', to: 'W2', lines: [{ itemCode: 'F', qty: '2' }] });
});

describe('ผู้ดูแลลบทั้งห้องถาวร', () => {
  it('ลบบริษัท (รายการผ่านแล้วทุกโมดูล) งานสอบ การลงทะเบียน และนักเรียนที่ไม่ได้อยู่ห้องอื่น ไม่เหลือแถวค้าง ห้องอื่นไม่ถูกแตะ', async () => {
    // งานสอบของห้อง A: บริษัทต่อคน + เริ่มสอบ (exam_attempts) + เหตุการณ์ของงาน
    const set = await ok(teacher, 'POST', '/teacher/exercises', { title: 'สอบปลายภาค', companyName: 'ร้านสอบ', description: 'ลงรายการ', items: [
      { date: '2026-10-01', narrative: 'นำเงินสดมาลงทุน', points: '1', lines: [{ account_code: '1110', debit: '50000' }, { account_code: '3110', credit: '50000' }] }] });
    const assigned = await ok(teacher, 'POST', `/teacher/exercises/${set.id}/assign`, { classroomId: roomA, mode: 'exam', companyName: 'ร้านสอบปลายภาค', durationMinutes: 30 });
    const examCo = (await db.query('select id from acc.companies where assignment_id = $1 and owner_id = $2', [assigned.assignmentId, s1])).rows[0].id as string;
    await ok(s1, 'POST', `/companies/${examCo}/assignment/start`);
    await ok(s1, 'POST', `/companies/${examCo}/journal`, { date: '2026-10-01', description: 'ตามโจทย์', lines: [{ account_code: '1110', debit: '50000' }, { account_code: '3110', credit: '50000' }] });

    const companies = (await db.query('select id from acc.companies where classroom_id = $1', [roomA])).rows.map((r) => r.id as string);
    expect(companies).toHaveLength(3); // บริษัทฝึกหัด 1 + บริษัทสอบ 2 คน
    const before = await rowsByTable(companies);
    expect(Object.keys(before).length, JSON.stringify(before)).toBeGreaterThanOrEqual(30);
    const entries = (await db.query('select count(*)::int n from acc.journal_entries where company_id = any($1)', [companies])).rows[0].n;
    const auditBefore = (await db.query('select count(*)::int n from acc.audit_log where company_id = any($1)', [companies])).rows[0].n;
    const bBefore = await rowsByTable([coB]);

    // หน้าผู้ดูแลเห็นจำนวนบริษัทของห้อง (ผู้ดูแลอ่านตารางบริษัทตรงไม่ได้ นับผ่านฟังก์ชัน) ครูเรียกฟังก์ชันนับไม่ได้
    const list = await ok(adminId, 'GET', '/admin/classrooms');
    expect(list.find((x: { id: string }) => x.id === roomA)).toMatchObject({ students: 2, companies: 3 });
    expect(list.find((x: { id: string }) => x.id === roomB)).toMatchObject({ students: 1, companies: 1 });
    await expect(asUser(teacher, (c) => c.query('select * from acc.admin_classroom_company_counts()'))).rejects.toMatchObject({ code: '42501' });

    // ครู/ผู้ดูแลโรงเรียนอื่นลบไม่ได้ · ชื่อยืนยันผิดไม่ลบ
    expect((await as(teacher, 'POST', `/admin/classrooms/${roomA}/purge`, { confirmName: 'ห้อง ๑' })).statusCode).toBe(403);
    expect((await as(otherAdmin, 'POST', `/admin/classrooms/${roomA}/purge`, { confirmName: 'ห้อง ๑' })).statusCode).toBe(422);
    const wrong = await as(adminId, 'POST', `/admin/classrooms/${roomA}/purge`, { confirmName: 'ห้อง ๒' });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().message).toContain('พิมพ์ชื่อห้อง');
    expect(await rowsByTable(companies)).toEqual(before);

    const r = await as(adminId, 'POST', `/admin/classrooms/${roomA}/purge`, { confirmName: ' ห้อง ๑ ' });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toEqual({ companies: 3, entries, studentsDeleted: 1, studentsKept: 1 });

    expect(await rowsByTable(companies)).toEqual({});
    const q = async (sql: string, p: unknown[]) => (await db.query(sql, p)).rows[0].n as number;
    expect(await q('select count(*)::int n from acc.companies where id = any($1)', [companies])).toBe(0);
    expect(await q('select count(*)::int n from acc.assignments where classroom_id = $1', [roomA])).toBe(0);
    expect(await q('select count(*)::int n from acc.assignment_events where assignment_id = $1', [assigned.assignmentId])).toBe(0);
    expect(await q('select count(*)::int n from acc.enrollments where classroom_id = $1', [roomA])).toBe(0);
    expect(await q('select count(*)::int n from acc.classrooms where id = $1', [roomA])).toBe(0);
    expect(await q('select count(*)::int n from acc.purge_targets', [])).toBe(0);
    expect(await q('select count(*)::int n from acc.users where id = $1', [s1])).toBe(0);
    expect(await q('select count(*)::int n from acc.users where id = $1', [s2])).toBe(1);
    expect(await q('select count(*)::int n from acc.enrollments where user_id = $1 and classroom_id = $2', [s2, roomB])).toBe(1);
    // ห้อง B ไม่ถูกแตะ
    expect(await rowsByTable([coB])).toEqual(bBefore);
    // ประวัติเดิมอยู่ครบ + บันทึกการลบบริษัท ห้อง และผู้ใช้
    expect(await q('select count(*)::int n from acc.audit_log where company_id = any($1) and op <> $2', [companies, 'DELETE'])).toBe(auditBefore);
    const deleted = (await db.query(`select table_name t, count(*)::int n from acc.audit_log
                                       where op = 'DELETE' and row_pk = any($1) group by 1 order by 1`, [[...companies, roomA, s1]])).rows;
    expect(deleted).toEqual([{ t: 'classrooms', n: 1 }, { t: 'companies', n: 3 }, { t: 'users', n: 1 }]);
    // ครูไม่เห็นห้องที่ลบแล้ว
    const rooms = await ok(teacher, 'GET', '/teacher/classrooms');
    expect(rooms.map((x: { id: string }) => x.id)).not.toContain(roomA);
  });

  it('นอกการลบทั้งห้อง รายการที่ผ่านแล้วยังลบไม่ได้ และผู้ใช้แอปลงทะเบียนเป้าหมายการลบเองไม่ได้', async () => {
    await expect(db.query('delete from acc.journal_lines where company_id = $1', [coB])).rejects.toMatchObject({ code: 'ACC06' });
    await expect(asUser(s2, (c) => c.query('insert into acc.purge_targets (id) values ($1)', [coB]))).rejects.toMatchObject({ code: '42501' });
    // ลงทะเบียนไว้ในทรานแซกชันอื่น (เช่น ค้างจากรอบก่อน) ใช้ข้ามทรานแซกชันไม่ได้
    await db.query('insert into acc.purge_targets (txid, id) values (txid_current(), $1)', [coB]);
    await expect(db.query('delete from acc.journal_lines where company_id = $1', [coB])).rejects.toMatchObject({ code: 'ACC06' });
    await db.query('delete from acc.purge_targets where id = $1', [coB]);
    expect((await db.query('select count(*)::int n from acc.journal_lines where company_id = $1', [coB])).rows[0].n).toBe(2);
    // ยอดยกมา: เดิมคำสั่งลบผ่านไปเงียบ ๆ (ไม่ลบจริงแต่ไม่แจ้ง) ตอนนี้แจ้งว่าลบไม่ได้
    const s3 = await newUser(school, 'student');
    await db.query('insert into acc.enrollments values ($1, $2)', [roomB, s3]);
    const coC = await newCompany(s3, roomB);
    await ok(s3, 'POST', `/companies/${coC}/opening`, { date: '2025-12-31', accounts: [{ code: '1110', debit: '1000' }, { code: '3110', credit: '1000' }] });
    await expect(db.query('delete from acc.opening_balances where company_id = $1', [coC])).rejects.toMatchObject({ code: 'ACC06' });
  });
});
