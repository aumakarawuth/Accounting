import { randomUUID } from 'node:crypto';
import { test, expect, type TestInfo } from './fixtures';
import { checkScreen, env, login, watchErrors } from './helpers';

// ผู้ดูแลลบทั้งห้องถาวร (จบปีการศึกษา/ห้องทดลอง): ห้องที่มีรายการบัญชีผ่านแล้วก็ลบได้ ต้องพิมพ์ชื่อห้องให้ตรงก่อน
// ห้อง ครู และนักเรียนสร้างใหม่ทุกรอบ ไม่กระทบข้อมูลอื่น
const tag = (info: TestInfo) => `${info.project.name.toUpperCase().replace(/[^A-Z0-9]/g, '')}-${randomUUID().slice(0, 4)}`;

test('ผู้ดูแลลบห้องที่มีรายการบัญชีผ่านแล้วได้ทั้งห้อง เมื่อพิมพ์ชื่อห้องยืนยัน', async ({ page, browser, baseURL }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const origin = new URL(baseURL!).origin;
  const t = tag(info);
  const actx = await browser.newContext({ extraHTTPHeaders: { origin } });
  expect((await actx.request.post(`${origin}/api/auth/login`, { data: { kind: 'staff', identifier: env.adminEmail, password: env.adminPassword } })).status()).toBe(200);
  const username = `purge-${t.toLowerCase()}`;
  const staff = await (await actx.request.post(`${origin}/api/admin/staff`, { data: { email: username, name: `ครูห้องจบปี ${t}`, role: 'teacher' } })).json();
  const roomName = `ห้องจบปี ${t}`;
  const roomId = (await (await actx.request.post(`${origin}/api/admin/classrooms`, { data: { name: roomName, teacherId: staff.id } })).json()).id as string;
  await actx.close();

  // ครูนำเข้านักเรียน 1 คนและเปิดบริษัท → นักเรียนผ่านรายการ 1 รายการ (แก้/ลบทีละรายการไม่ได้แล้ว)
  const tctx = await browser.newContext({ extraHTTPHeaders: { origin } });
  expect((await tctx.request.post(`${origin}/api/auth/login`, { data: { kind: 'staff', identifier: username, password: staff.tempPassword } })).status()).toBe(200);
  expect((await tctx.request.post(`${origin}/api/auth/change-password`, { data: { newPassword: `ครูห้องจบปี-${randomUUID().slice(0, 8)}` } })).status()).toBe(200);
  const code = `P${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const temp = `ห้องจบปี-${randomUUID().slice(0, 8)}`;
  expect((await tctx.request.post(`${origin}/api/classrooms/${roomId}/import`, { data: { rows: [{ studentCode: code, name: `นักเรียน ${t}`, password: temp }] } })).status()).toBe(200);
  expect((await tctx.request.post(`${origin}/api/classrooms/${roomId}/companies`, { data: { name: `ร้านจบปี ${t}`, mode: 'practice' } })).status()).toBeLessThan(300);
  await tctx.close();

  const sctx = await browser.newContext({ extraHTTPHeaders: { origin } });
  expect((await sctx.request.post(`${origin}/api/auth/login`, { data: { kind: 'student', identifier: code, password: temp } })).status()).toBe(200);
  const [co] = await (await sctx.request.get(`${origin}/api/me/companies`)).json() as { id: string }[];
  const posted = await sctx.request.post(`${origin}/api/companies/${co!.id}/journal`, {
    headers: { 'idempotency-key': randomUUID() },
    data: { date: '2026-01-02', description: 'ลงทุน', lines: [{ account_code: '1110', debit: '1000' }, { account_code: '3110', credit: '1000' }] },
  });
  expect(posted.status(), await posted.text()).toBe(201);
  await sctx.close();

  await login(page, 'staff', env.adminEmail, env.adminPassword);
  await page.waitForURL('**/admin');
  await page.getByRole('button', { name: `จัดการ ${roomName}`, exact: true }).click();
  const zone = page.getByRole('group', { name: 'ลบห้องนี้ถาวร' });
  const confirm = zone.getByLabel(`พิมพ์ชื่อห้อง "${roomName}" เพื่อยืนยัน`);
  const submit = zone.getByRole('button', { name: 'ลบห้องถาวร' });
  await expect(zone).toContainText('บริษัท 1 แห่ง');
  await expect(submit).toBeDisabled();
  await confirm.fill('ห้องอื่น');
  await expect(submit).toBeDisabled();
  await confirm.fill(roomName);
  await expect(submit).toBeEnabled();
  await checkScreen(page, info, 'admin-purge-room');
  await submit.click();
  await expect(page.getByRole('status').filter({ hasText: `ลบห้อง ${roomName} แล้ว` }))
    .toContainText('บริษัท 1 แห่ง รายการบัญชี 1 รายการ บัญชีนักเรียน 1 คน');
  await expect(page.getByRole('cell', { name: roomName, exact: true })).toHaveCount(0);

  // บัญชีนักเรียนที่ไม่ได้อยู่ห้องอื่นถูกลบด้วย: เข้าระบบไม่ได้อีก
  const gone = await page.request.post(`${origin}/api/auth/login`, { headers: { origin }, data: { kind: 'student', identifier: code, password: temp } });
  expect(gone.status()).toBe(401);
  expect(errors).toEqual([]);
});
