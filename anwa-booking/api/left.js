import { db } from '../lib/db.js';
import { verifyIdToken, push, pinkCard, liffUrl } from '../lib/line.js';
import { thaiDate } from '../lib/time.js';
import { handle } from '../lib/http.js';

// เรียกด้วย sendBeacon เมื่อลูกค้าออกจากหน้าชำระเงิน → ส่งไลน์เตือน 1 ครั้ง
export default handle(async (req, body) => {
  const { userId } = await verifyIdToken(body.idToken);
  const { data: b } = await db().from('bookings')
    .update({ left_notified_at: new Date().toISOString() })
    .eq('id', body.bookingId).eq('line_user_id', userId).eq('status', 'pending')
    .is('left_notified_at', null).gt('expires_at', new Date().toISOString())
    .select().maybeSingle();
  if (!b) return;
  const mins = Math.max(1, Math.ceil((Date.parse(b.expires_at) - Date.now()) / 60000));
  await push(userId, pinkCard({
    title: 'ยังจองไม่สำเร็จนะคะ 🎀',
    lines: [
      `${thaiDate(b.booking_date)} เวลา ${b.booking_time} น.`,
      `กรุณาโอนมัดจำ ${b.deposit} บาท และแนบสลิปภายใน ${mins} นาที`,
      'กดปุ่มด้านล่าง หรือกดริชเมนู "จองคิว" เพื่อกลับไปหน้าชำระเงินได้เลยค่ะ',
    ],
    buttonLabel: 'กลับไปชำระเงิน', buttonUri: liffUrl(),
  }));
}, ['POST']);
