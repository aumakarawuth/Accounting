import test from 'node:test';
import assert from 'node:assert/strict';
import { shopConfig } from '../lib/config.js';
import { allSlotTimes, isBookableDate, isBookableSlot, bangkokDate, thaiDate } from '../lib/time.js';
import { promptpayPayload, crc16 } from '../public/promptpay.js';

const cfg = shopConfig({});
// 2026-12-05 (เสาร์) 09:00 เวลาไทย
const NOW = Date.parse('2026-12-05T09:00:00+07:00');

test('slot times 10:00–18:00 every hour', () => {
  assert.deepEqual(allSlotTimes(cfg), ['10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00']);
});

test('bangkok date rolls over at midnight +07', () => {
  assert.equal(bangkokDate(Date.parse('2026-12-05T17:30:00Z')), '2026-12-06');
});

test('dates: today..+14 only, closed on Wednesday', () => {
  assert.ok(isBookableDate('2026-12-05', cfg, NOW));
  assert.ok(isBookableDate('2026-12-19', cfg, NOW));   // +14 (เสาร์)
  assert.ok(!isBookableDate('2026-12-20', cfg, NOW));  // +15
  assert.ok(!isBookableDate('2026-12-04', cfg, NOW));  // อดีต
  assert.ok(!isBookableDate('2026-12-09', cfg, NOW));  // พุธ
});

test('slots must be at least 2 hours ahead', () => {
  assert.ok(!isBookableSlot('2026-12-05', '10:00', cfg, NOW));
  assert.ok(isBookableSlot('2026-12-05', '11:00', cfg, NOW));
  assert.ok(!isBookableSlot('2026-12-05', '10:30', cfg, NOW)); // ไม่ใช่ช่องเวลา
});

test('thai date label', () => {
  assert.equal(thaiDate('2026-12-05'), 'วันเสาร์ที่ 5 ธ.ค. 2569');
});

test('crc16 CCITT-FALSE reference', () => {
  assert.equal(crc16('123456789'), '29B1');
});

test('promptpay payload for phone + amount', () => {
  const p = promptpayPayload('081-234-5678', 200);
  assert.ok(p.startsWith('000201010212'));
  assert.ok(p.includes('0016A00000067701011101130066812345678'));
  assert.ok(p.includes('5406200.00'));
  assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
});
