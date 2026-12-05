import { shopConfig } from '../lib/config.js';
import { isBookableSlot } from '../lib/time.js';
import { db } from '../lib/db.js';
import { verifyIdToken, httpError } from '../lib/line.js';
import { handle, publicBooking } from '../lib/http.js';

export default handle(async (req, body) => {
  const cfg = shopConfig();
  const { userId, name } = await verifyIdToken(body.idToken);
  const { date, time, service, acceptTerms } = body;

  if (!acceptTerms) throw httpError(400, 'กรุณายอมรับข้อตกลงก่อนจอง');
  if (!cfg.services[service]) throw httpError(400, 'กรุณาเลือกบริการ');
  if (!isBookableSlot(date, time, cfg)) {
    throw httpError(400, `ช่วงเวลานี้จองไม่ได้ (จองล่วงหน้าได้ไม่เกิน ${cfg.maxDaysAhead} วัน และต้องจองก่อนเวลาอย่างน้อย ${cfg.minLeadHours} ชม.)`);
  }

  const { data, error } = await db().rpc('create_hold', {
    p_user: userId, p_name: name, p_date: date, p_time: time,
    p_service: service, p_deposit: cfg.deposit, p_minutes: cfg.payMinutes,
  });
  if (error) {
    if (error.message.includes('SLOT_TAKEN')) throw httpError(409, 'ขออภัย มีลูกค้าจองช่วงเวลานี้ไปแล้ว กรุณาเลือกเวลาใหม่');
    if (error.message.includes('HAS_PENDING')) throw httpError(409, 'คุณมีคิวที่รอชำระเงินอยู่แล้ว');
    throw error;
  }
  return { booking: publicBooking(data) };
}, ['POST']);
