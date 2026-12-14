import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../apps/api/src/app';
import { devAuth } from '../apps/api/src/auth';
import { authConfigFromEnv } from '../apps/api/src/config';
import { createPool } from '../apps/api/src/db';
import { apiUrl } from './global-setup';
import { pool as db, newSchool, newUser, newClassroom } from './helpers';

// ครูจัดการบริษัทที่เปิดให้ห้อง: แจกคนละ 1 บริษัท (สุ่มกระจายเท่ากัน) · สรุป · เปลี่ยนชื่อ · ลบเฉพาะที่ยังว่าง
const apiPool = createPool(apiUrl());
const app = buildApp({ pool: apiPool, auth: devAuth(), cfg: { ...authConfigFromEnv({}), allowedOrigins: false } });
afterAll(async () => { await app.close(); await apiPool.end(); await db.end(); });

const teachers = new Set<string>();
const as = (user: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, payload, headers: {
    'x-dev-user-id': user, 'x-dev-role': teachers.has(user) ? 'teacher' : 'student', 'idempotency-key': randomUUID() } });

type Row = { name: string; mode: string; entityType: string; students: number; withWork: number };
let school: string, teacher: string, other: string;

const companiesOf = async (room: string) =>
  (await db.query<{ owner_id: string; name: string }>(
    'select owner_id, name from acc.companies where classroom_id = $1 and assignment_id is null order by name', [room])).rows;
const countByName = (rows: { name: string }[]) =>
  rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.name]: (m[r.name] ?? 0) + 1 }), {});

beforeAll(async () => {
  school = await newSchool();
  teacher = await newUser(school, 'teacher');
  other = await newUser(school, 'teacher');
  teachers.add(teacher).add(other);
});

describe('เปิดหลายชื่อ แจกคนละ 1 บริษัท', () => {
  it('7 คน 3 ชื่อ: ทุกคนได้ 1 บริษัท จำนวนต่อชื่อต่างกันไม่เกิน 1 · กดซ้ำไม่สร้างเพิ่ม · คนเข้าใหม่ได้ชื่อที่มีคนน้อย', async () => {
    const kids = await Promise.all(Array.from({ length: 7 }, () => newUser(school, 'student')));
    const room = await newClassroom(school, teacher, kids);
    const names = ['ร้านโพธิสาร', 'ร้านเสื้อผ้าเพลิน', ' ร้านทรัพย์เจริญ ', 'ร้านโพธิสาร'];
    const r = await as(teacher, 'POST', `/classrooms/${room}/companies`, { names, oneEach: true, mode: 'practice' });
    expect(r.json(), r.body).toEqual({ created: 7, existing: 0 });
    let rows = await companiesOf(room);
    expect(new Set(rows.map((x) => x.owner_id)).size).toBe(7);
    expect(Object.keys(countByName(rows)).sort()).toEqual(['ร้านทรัพย์เจริญ', 'ร้านเสื้อผ้าเพลิน', 'ร้านโพธิสาร'].sort());
    expect(Object.values(countByName(rows)).sort()).toEqual([2, 2, 3]);

    expect((await as(teacher, 'POST', `/classrooms/${room}/companies`, { names, oneEach: true })).json()).toEqual({ created: 0, existing: 7 });

    const late = await Promise.all([newUser(school, 'student'), newUser(school, 'student')]);
    for (const s of late) await db.query('insert into acc.enrollments values ($1,$2)', [room, s]);
    expect((await as(teacher, 'POST', `/classrooms/${room}/companies`, { names, oneEach: true })).json()).toEqual({ created: 2, existing: 7 });
    rows = await companiesOf(room);
    expect(Object.values(countByName(rows))).toEqual([3, 3, 3]);

    // ไม่บันทึกผังบัญชีแม่แบบรายบัญชีลงประวัติ (บันทึกแค่การสร้างบริษัท)
    const audit = await db.query<{ table_name: string; n: number }>(
      `select a.table_name, count(*)::int n from acc.audit_log a join acc.companies c on c.id = a.company_id
        where c.classroom_id = $1 group by 1`, [room]);
    expect(Object.fromEntries(audit.rows.map((x) => [x.table_name, x.n]))).toEqual({ companies: 9 });
    const coa = await db.query('select count(*)::int n from acc.chart_of_accounts a join acc.companies c on c.id = a.company_id where c.classroom_id = $1', [room]);
    expect(coa.rows[0].n).toBeGreaterThan(9 * 50);
  });

  it('ทุกคนได้ทุกชื่อ (oneEach = false) และชื่อเดียวแบบเดิมยังใช้ได้', async () => {
    const kids = await Promise.all([newUser(school, 'student'), newUser(school, 'student')]);
    const room = await newClassroom(school, teacher, kids);
    expect((await as(teacher, 'POST', `/classrooms/${room}/companies`, { names: ['ก', 'ข', 'ค'] })).json()).toEqual({ created: 6, existing: 0 });
    expect((await as(teacher, 'POST', `/classrooms/${room}/companies`, { name: 'ก' })).json()).toEqual({ created: 0, existing: 2 });
    expect((await as(teacher, 'POST', `/classrooms/${room}/companies`, { names: [] })).statusCode).toBe(400);
    expect((await as(teacher, 'POST', `/classrooms/${room}/companies`, { name: 'ก', names: ['ข'] })).statusCode).toBe(400);
  });
});

describe('สรุป เปลี่ยนชื่อ ลบ', () => {
  let room: string, s1: string, s2: string, s3: string, work: string;

  beforeAll(async () => {
    [s1, s2, s3] = await Promise.all([newUser(school, 'student'), newUser(school, 'student'), newUser(school, 'student')]);
    room = await newClassroom(school, teacher, [s1, s2, s3]);
    await as(teacher, 'POST', `/classrooms/${room}/companies`, { names: ['บริษัท โพธิสาร. จำกัด', 'ร้านพิมพ์ผิด'] });
    await as(teacher, 'POST', `/classrooms/${room}/companies`, { name: 'งานส่ง', mode: 'submit' });
    // s1 ลงรายการในบริษัทพิมพ์ผิด
    const mine = (await as(s1, 'GET', '/me/companies')).json() as { id: string; name: string }[];
    work = mine.find((c) => c.name === 'ร้านพิมพ์ผิด')!.id;
    const p = await as(s1, 'POST', `/companies/${work}/journal`, { date: '2026-10-01', description: 'ทุน',
      lines: [{ account_code: '1110', debit: '1000' }, { account_code: '3110', credit: '1000' }] });
    expect(p.statusCode, p.body).toBe(201);
  });

  it('สรุปตามชื่อ: จำนวนคน และกี่คนลงรายการแล้ว', async () => {
    const r = await as(teacher, 'GET', `/classrooms/${room}/companies`);
    expect(r.statusCode, r.body).toBe(200);
    expect((r.json() as Row[]).map((x) => [x.name, x.mode, x.students, x.withWork]).sort()).toEqual([
      ['งานส่ง', 'submit', 3, 0], ['บริษัท โพธิสาร. จำกัด', 'practice', 3, 0], ['ร้านพิมพ์ผิด', 'practice', 3, 1],
    ].sort());
  });

  it('เปลี่ยนชื่อทุกคนในห้อง รวมงานที่ส่งตรวจแล้ว · ชื่อชนกับที่มีอยู่ไม่ได้', async () => {
    const sub = (await as(s2, 'GET', '/me/companies')).json().find((c: { name: string }) => c.name === 'งานส่ง').id as string;
    await db.query(`update acc.submissions set status = 'submitted' where company_id = $1`, [sub]);
    let r = await as(teacher, 'POST', `/classrooms/${room}/companies/rename`, { from: 'งานส่ง', to: 'งานส่ง ครั้งที่ 1' });
    expect(r.json(), r.body).toEqual({ renamed: 3 });
    r = await as(teacher, 'POST', `/classrooms/${room}/companies/rename`, { from: 'บริษัท โพธิสาร. จำกัด', to: 'ร้านพิมพ์ผิด' });
    expect(r.statusCode).toBe(422);
    r = await as(teacher, 'POST', `/classrooms/${room}/companies/rename`, { from: 'บริษัท โพธิสาร. จำกัด', to: '  บริษัท โพธิสาร จำกัด ' });
    expect(r.json()).toEqual({ renamed: 3 });
    expect(Object.keys(countByName(await companiesOf(room))).sort()).toEqual(['งานส่ง ครั้งที่ 1', 'บริษัท โพธิสาร จำกัด', 'ร้านพิมพ์ผิด'].sort());
    // นักเรียนยังแก้บริษัทที่ส่งตรวจแล้วไม่ได้เหมือนเดิม
    await expect(db.query(`update acc.companies set address = 'x', version = version + 1 where id = $1`, [sub])).rejects.toThrow(/ส่งตรวจแล้ว/);
  });

  it('ลบเฉพาะสำเนาที่ยังว่าง: คนที่ลงรายการแล้วเก็บไว้ · ไม่บันทึกผังบัญชีที่ลบรายบัญชี', async () => {
    const r = await as(teacher, 'POST', `/classrooms/${room}/companies/delete`, { name: 'ร้านพิมพ์ผิด' });
    expect(r.json(), r.body).toEqual({ deleted: 2, kept: 1 });
    const left = (await companiesOf(room)).filter((x) => x.name === 'ร้านพิมพ์ผิด');
    expect(left.map((x) => x.owner_id)).toEqual([s1]);
    expect((await as(s1, 'GET', `/companies/${work}/journal`)).statusCode).toBe(200);
    const audit = await db.query<{ table_name: string; op: string; n: number }>(
      `select table_name, op, count(*)::int n from acc.audit_log
        where op = 'DELETE' and (old_row->>'classroom_id' = $1 or table_name = 'chart_of_accounts' and company_id not in (select id from acc.companies))
          and at > now() - interval '1 minute' group by 1, 2`, [room]);
    expect(audit.rows).toEqual([{ table_name: 'companies', op: 'DELETE', n: 2 }]);
    // งานที่ส่งตรวจแล้วเป็นงาน ลบไม่ได้
    expect((await as(teacher, 'POST', `/classrooms/${room}/companies/delete`, { name: 'งานส่ง ครั้งที่ 1' })).json()).toEqual({ deleted: 2, kept: 1 });
    expect((await as(teacher, 'POST', `/classrooms/${room}/companies/delete`, { name: 'ไม่มีชื่อนี้' })).json()).toEqual({ deleted: 0, kept: 0 });
  });

  it('บริษัทที่มีแค่สินค้า ลูกค้า คลัง (ยังไม่ลงรายการ) ลบได้ · ไม่บันทึกข้อมูลย่อยที่ลบทีละแถว', async () => {
    await as(teacher, 'POST', `/classrooms/${room}/companies`, { name: 'มีแค่ข้อมูลหลัก' });
    const co = (await as(s2, 'GET', '/me/companies')).json().find((c: { name: string }) => c.name === 'มีแค่ข้อมูลหลัก').id as string;
    for (const [url, body] of [
      ['items', { code: 'A', name: 'สินค้า A', unit: 'ชิ้น', isService: false, trackInventory: true }],
      ['parties', { code: 'C1', name: 'ลูกค้าหนึ่ง', isCustomer: true, isVendor: false, vatRegistered: false }],
      ['warehouses', { code: 'BKK', name: 'คลังกรุงเทพ' }],
    ] as const) {
      const r = await as(s2, 'POST', `/companies/${co}/${url}`, body);
      expect(r.statusCode, r.body).toBeLessThan(300);
    }
    expect((await as(teacher, 'POST', `/classrooms/${room}/companies/delete`, { name: 'มีแค่ข้อมูลหลัก' })).json()).toEqual({ deleted: 3, kept: 0 });
    expect((await db.query('select count(*)::int n from acc.items where company_id = $1', [co])).rows[0].n).toBe(0);
    const audit = await db.query<{ table_name: string }>(`select table_name from acc.audit_log where company_id = $1 and op = 'DELETE'`, [co]);
    expect(audit.rows.map((x) => x.table_name)).toEqual(['companies']);
  });

  it('ครูห้องอื่นและนักเรียน ดู/เปลี่ยนชื่อ/ลบไม่ได้', async () => {
    for (const u of [other, s1]) {
      expect((await as(u, 'GET', `/classrooms/${room}/companies`)).statusCode).toBe(403);
      expect((await as(u, 'POST', `/classrooms/${room}/companies/rename`, { from: 'บริษัท โพธิสาร จำกัด', to: 'x' })).statusCode).toBe(403);
      expect((await as(u, 'POST', `/classrooms/${room}/companies/delete`, { name: 'บริษัท โพธิสาร จำกัด' })).statusCode).toBe(403);
    }
  });
});
