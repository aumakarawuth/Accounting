import { randomUUID } from 'node:crypto';
import { test, expect, type TestInfo } from './fixtures';
import { checkScreen, env, login, watchErrors } from './helpers';

// บริษัทที่เปิดให้ห้อง: ครูใส่ 3 ชื่อ แจกคนละ 1 บริษัท → นักเรียนเห็นบริษัทเดียว
// → ครูเปลี่ยนชื่อที่พิมพ์ผิด และลบบริษัทที่ยังว่าง (ห้องและครูสร้างใหม่ทุกรอบ ไม่กระทบข้อมูลอื่น)
const tag = (info: TestInfo) => `${info.project.name.toUpperCase().replace(/[^A-Z0-9]/g, '')}-${randomUUID().slice(0, 4)}`;

test('ครูเปิด 3 บริษัท แจกคนละ 1 บริษัท แล้วเปลี่ยนชื่อและลบบริษัทที่ยังว่าง', async ({ page, browser, baseURL }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const origin = new URL(baseURL!).origin;
  const t = tag(info);
  const actx = await browser.newContext({ extraHTTPHeaders: { origin } });
  expect((await actx.request.post(`${origin}/api/auth/login`, { data: { kind: 'staff', identifier: env.adminEmail, password: env.adminPassword } })).status()).toBe(200);
  const username = `rooms-${t.toLowerCase()}`;
  const staff = await (await actx.request.post(`${origin}/api/admin/staff`, { data: { email: username, name: `ครูแจกบริษัท ${t}`, role: 'teacher' } })).json();
  const roomName = `ห้องแจกบริษัท ${t}`;
  const roomId = (await (await actx.request.post(`${origin}/api/admin/classrooms`, { data: { name: roomName, teacherId: staff.id } })).json()).id as string;
  await actx.close();

  const tctx = await browser.newContext({ extraHTTPHeaders: { origin } });
  const api = tctx.request;
  expect((await api.post(`${origin}/api/auth/login`, { data: { kind: 'staff', identifier: username, password: staff.tempPassword } })).status()).toBe(200);
  const password = `ครูแจกบริษัท-${randomUUID().slice(0, 8)}`;
  expect((await api.post(`${origin}/api/auth/change-password`, { data: { newPassword: password } })).status()).toBe(200);
  const base = `R${randomUUID().replace(/-/g, '').slice(0, 8)}`;
  const kids = [1, 2, 3].map((i) => ({ studentCode: `${base}-${i}`, name: `นักเรียน${i} ${t}`, password: `แจกบริษัท${i}-${t}` }));
  expect((await api.post(`${origin}/api/classrooms/${roomId}/import`, { data: { rows: kids } })).status()).toBe(200);
  await tctx.close();

  await login(page, 'staff', username, password);
  await page.waitForURL('**/teacher');
  const room = page.locator('section').filter({ has: page.getByRole('heading', { name: new RegExp(roomName) }) });
  await room.getByLabel('ชื่อบริษัทจำลอง (บรรทัดละ 1 ชื่อ)').fill('ร้านโพธิสาร\nร้านเสื้อผ้าเพลิน\nร้านทรัพยเจริญ');
  await room.getByLabel('วิธีแจก').selectOption({ label: 'คนละ 1 บริษัท สุ่มแบ่งเท่าๆ กัน' });
  await room.getByRole('button', { name: 'เปิดบริษัท', exact: true }).click();
  await expect(room.getByRole('status').filter({ hasText: 'เปิดบริษัทใหม่ 3 คน' })).toBeVisible();

  const list = room.getByRole('region', { name: 'บริษัทที่เปิดให้ห้องนี้' });
  await expect(list.getByRole('listitem')).toHaveCount(3);
  for (const li of await list.getByRole('listitem').all()) await expect(li).toContainText('นักเรียน 1 คน');
  await checkScreen(page, info, 'room-companies');

  // เปลี่ยนชื่อที่พิมพ์ผิด
  await list.getByRole('button', { name: 'จัดการ ร้านทรัพยเจริญ' }).click();
  await list.getByLabel('ชื่อใหม่ของ ร้านทรัพยเจริญ').fill('ร้านทรัพย์เจริญ');
  await list.getByRole('button', { name: 'บันทึกชื่อ' }).click();
  await expect(list.getByRole('status')).toHaveText('เปลี่ยนชื่อแล้ว 1 คน');
  await expect(list.getByRole('listitem').filter({ hasText: /^ร้านทรัพย์เจริญ/ })).toBeVisible();

  // นักเรียนแต่ละคนเห็นบริษัทเดียว: ล็อกอินแล้วเข้าบริษัทของตัวเองทันที
  const sctx = await browser.newContext({ viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch });
  const student = await sctx.newPage();
  errors.push(...watchErrors(student));
  await login(student, 'student', kids[0]!.studentCode, kids[0]!.password);
  await student.waitForURL(/\/c\/[0-9a-f-]{36}$/);
  const mine = await (await student.request.get(`${origin}/api/me/companies`)).json() as { name: string }[];
  expect(mine).toHaveLength(1);
  await sctx.close();

  // ลบบริษัทของนักเรียนคนแรก (ยังไม่ได้ลงรายการ) → เหลือ 2 บริษัท
  await list.getByRole('button', { name: `จัดการ ${mine[0]!.name}` }).click();
  await list.getByRole('button', { name: 'ลบบริษัทที่ยังว่าง' }).click();
  await list.getByRole('button', { name: 'ยืนยันลบ คนที่ลงรายการแล้วไม่ถูกลบ' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByText(mine[0]!.name, { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
