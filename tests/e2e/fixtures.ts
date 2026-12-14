import { test as base, type Page } from '@playwright/test';

export * from '@playwright/test';

// โหลดหน้าเต็ม (goto/reload) แล้วรอให้ React รับช่องกรอก/ปุ่มทุกตัวก่อนเทสต์จะพิมพ์หรือกด
// WebKit (iPhone/iPad Safari) ทำ load เสร็จก่อน hydrate ส่วนที่อยู่ใต้ loading.tsx บ่อย: พิมพ์รหัสบัญชีแล้วตัวเลือกไม่ขึ้น
// ปุ่มยังไม่ทำงาน หรือข้อความเตือนไม่แสดง เพราะ React ยังไม่ได้ผูก event (ผู้ใช้จริงไม่พิมพ์เร็วขนาดนั้นหลังเปิดหน้า)
// สัญญาณ: React ใส่ key __reactProps$... ให้ element ที่ hydrate แล้ว · หน้าที่ไม่มีสคริปต์ของ Next (ออฟไลน์/ไฟล์) ไม่ต้องรอ
async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    if (document.contentType !== 'text/html' || !document.querySelector('script[src*="/_next/"]')) return true;
    return [...document.querySelectorAll('input, button, select, textarea')]
      .every((el) => Object.keys(el).some((k) => k.startsWith('__reactProps$')));
  }, undefined, { timeout: 10_000 }).catch(() => {}); // ไม่ hydrate ใน 10 วินาที: ปล่อยให้ขั้นต่อไปของเทสต์ฟ้องเอง
}

let patched = false;
function patch(page: Page) {
  if (patched) return;
  patched = true;
  // ทุก Page ใช้ prototype เดียวกัน รวมหน้าที่เทสต์สร้างเองจาก browser.newContext()
  const proto = Object.getPrototypeOf(page) as Page;
  const goto = proto.goto;
  const reload = proto.reload;
  proto.goto = async function (this: Page, ...args: Parameters<Page['goto']>) {
    const r = await goto.apply(this, args);
    await hydrated(this);
    return r;
  };
  proto.reload = async function (this: Page, ...args: Parameters<Page['reload']>) {
    const r = await reload.apply(this, args);
    await hydrated(this);
    return r;
  };
}

export const test = base.extend<object, { waitForHydration: void }>({
  waitForHydration: [async ({ browser }, use) => {
    const ctx = await browser.newContext();
    patch(await ctx.newPage());
    await ctx.close();
    await use();
  }, { scope: 'worker', auto: true }],
});
