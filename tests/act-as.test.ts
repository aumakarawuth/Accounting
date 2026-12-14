import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../apps/api/src/app';
import { sessionAuth } from '../apps/api/src/auth';
import { authConfigFromEnv, type AuthConfig } from '../apps/api/src/config';
import { createPool } from '../apps/api/src/db';
import { hashPassword } from '../apps/api/src/passwords';
import { apiUrl } from './global-setup';
import { pool as db, newSchool, newUser, newClassroom } from './helpers';

// ผู้ดูแลเข้าดูในฐานะครู: ได้สิทธิ์ของครูคนนั้นเท่านั้น มีร่องรอยในประวัติ และกลับเป็นผู้ดูแลได้
const ORIGIN = 'http://localhost:3000';
const cfg: AuthConfig = { ...authConfigFromEnv({}), cookieSecure: false, cookieName: 'sid', allowedOrigins: [ORIGIN] };
const apiPool = createPool(apiUrl());
const app = buildApp({ pool: apiPool, auth: sessionAuth(apiPool, cfg.cookieName), cfg });
let ip = 1;

async function setPw(user: string, pw: string) {
  await db.query(`insert into acc.credentials (user_id, password_hash, must_change) values ($1,$2,false)
                  on conflict (user_id) do update set password_hash = excluded.password_hash, must_change = false`, [user, await hashPassword(pw)]);
}
async function login(id: string, password: string) {
  const email = (await db.query('select email from acc.users where id=$1', [id])).rows[0].email as string;
  const r = await app.inject({ method: 'POST', url: '/auth/login', remoteAddress: `10.9.0.${ip++ % 250}`, headers: { origin: ORIGIN }, payload: { kind: 'staff', identifier: email, password } });
  const c = r.cookies.find((x) => x.name === 'sid')!;
  return `sid=${c.value}`;
}
const call = (cookie: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, payload, headers: { cookie, origin: ORIGIN } });

let adminId: string, teacherId: string, otherSchoolTeacher: string, room: string, adminC: string, teacherC: string;

beforeAll(async () => {
  const school = await newSchool();
  adminId = await newUser(school, 'admin');
  teacherId = await newUser(school, 'teacher');
  otherSchoolTeacher = await newUser(await newSchool(), 'teacher');
  await Promise.all([setPw(adminId, 'ผู้ดูแลระบบโรงเรียน'), setPw(teacherId, 'ครูบัญชีห้องห้า')]);
  room = await newClassroom(school, teacherId, []);
  adminC = await login(adminId, 'ผู้ดูแลระบบโรงเรียน');
  teacherC = await login(teacherId, 'ครูบัญชีห้องห้า');
});
afterAll(async () => { await app.close(); await apiPool.end(); await db.end(); });

describe('ผู้ดูแลเข้าดูในฐานะครู', () => {
  it('ครูเข้าแทนคนอื่นไม่ได้ · ผู้ดูแลเข้าแทนครูต่างโรงเรียนไม่ได้', async () => {
    expect((await call(teacherC, 'POST', '/admin/act-as', { userId: teacherId })).statusCode).toBe(403);
    expect((await call(adminC, 'POST', '/admin/act-as', { userId: otherSchoolTeacher })).statusCode).toBe(422);
    expect((await call(adminC, 'GET', '/auth/me')).json().role).toBe('admin');
  });

  it('เข้าแทนแล้วเป็นครูคนนั้น เห็นห้องของครู ใช้หน้าผู้ดูแลไม่ได้ เปลี่ยนรหัสครูไม่ได้ แล้วกลับเป็นผู้ดูแล', async () => {
    const r = await call(adminC, 'POST', '/admin/act-as', { userId: teacherId });
    expect(r.statusCode).toBe(200);
    const me = (await call(adminC, 'GET', '/auth/me')).json();
    expect(me).toMatchObject({ id: teacherId, role: 'teacher', mustChange: false, impersonator: { id: adminId } });
    const rooms = await call(adminC, 'GET', '/teacher/classrooms');
    expect(rooms.statusCode).toBe(200);
    expect(rooms.json().map((x: { id: string }) => x.id)).toContain(room);
    expect((await call(adminC, 'GET', '/teacher/exercises')).statusCode).toBe(200);
    expect((await call(adminC, 'GET', '/admin/staff')).statusCode).toBe(403);
    expect((await call(adminC, 'POST', '/auth/change-password', { newPassword: 'ลองเปลี่ยนรหัสครู' })).statusCode).toBe(403);
    // การแก้ไขระหว่างทำแทน: ประวัติระบุผู้ดูแลตัวจริง
    expect((await call(adminC, 'POST', '/teacher/exercises', { title: 'ชุดโดยผู้ดูแล', companyName: 'ร้านทดสอบ', items: [
      { date: '2026-10-02', narrative: 'ซื้อสินค้าเป็นเงินสด', lines: [{ account_code: '5110', debit: '100' }, { account_code: '1110', credit: '100' }] }] })).statusCode).toBe(201);
    const set = (await db.query(`select owner_id as created_by from acc.exercise_sets where title = 'ชุดโดยผู้ดูแล' and school_id = (select school_id from acc.users where id=$1)`, [teacherId])).rows[0];
    expect(set.created_by).toBe(teacherId);

    expect((await call(adminC, 'POST', '/auth/stop-acting')).statusCode).toBe(200);
    expect((await call(adminC, 'GET', '/auth/me')).json()).toMatchObject({ id: adminId, role: 'admin', impersonator: null });
    const ops = (await db.query(`select op, client from acc.audit_log where user_id = $1 and op in ('act_as_teacher','stop_acting') order by id`, [adminId])).rows;
    expect(ops.map((x) => x.op)).toEqual(['act_as_teacher', 'stop_acting']);
    // คำขอระหว่างทำแทนใช้ client ที่ระบุผู้ดูแลตัวจริง (ทุกตารางที่มีประวัติจะได้ค่านี้)
    expect(ops[1].client).toMatch(/^แทนโดย /);
  });

  it('ครูถูกปิดใช้งานระหว่างทำแทน: เซสชันกลับเป็นผู้ดูแลเอง', async () => {
    await call(adminC, 'POST', '/admin/act-as', { userId: teacherId });
    await db.query('update acc.users set active = false where id = $1', [teacherId]);
    expect((await call(adminC, 'GET', '/auth/me')).json().role).toBe('admin');
    await db.query('update acc.users set active = true where id = $1', [teacherId]);
    await call(adminC, 'POST', '/auth/stop-acting');
  });
});
