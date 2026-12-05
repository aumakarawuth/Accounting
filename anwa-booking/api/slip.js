import { db } from '../lib/db.js';
import { verifyIdToken, push, pinkCard, httpError, liffUrl } from '../lib/line.js';
import { SERVICES } from '../lib/config.js';
import { thaiDate } from '../lib/time.js';
import { handle, publicBooking } from '../lib/http.js';

export const config = { api: { bodyParser: { sizeLimit: '4mb' } } };
const GRACE_MS = 60 * 1000; // เผื่ออัปโหลดช้า 1 นาที

export default handle(async (req, body) => {
  const { userId, name } = await verifyIdToken(body.idToken);
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(body.image || '');
  if (!m) throw httpError(400, 'กรุณาแนบรูปสลิปการโอนเงิน');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > 3 * 1024 * 1024) throw httpError(400, 'ไฟล์ใหญ่เกินไป');

  const { data: b } = await db().from('bookings').select('*')
    .eq('id', body.bookingId).eq('line_user_id', userId).maybeSingle();
  if (!b) throw httpError(404, 'ไม่พบการจอง');
  if (b.status === 'confirmed') return { booking: publicBooking(b) };
  if (b.status !== 'pending' || Date.parse(b.expires_at) + GRACE_MS < Date.now()) {
    throw httpError(410, 'หมดเวลาชำระเงินแล้ว กรุณาจองใหม่อีกครั้ง');
  }

  const path = `${b.booking_date}/${b.id}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  const up = await db().storage.from('slips')
    .upload(path, bytes, { contentType: `image/${m[1]}`, upsert: true });
  if (up.error) throw up.error;

  const { data: done } = await db().from('bookings')
    .update({ status: 'confirmed', slip_path: path, paid_at: new Date().toISOString() })
    .eq('id', b.id).eq('status', 'pending').select().maybeSingle();
  if (!done) throw httpError(410, 'หมดเวลาชำระเงินแล้ว กรุณาจองใหม่อีกครั้ง');

  const svc = SERVICES[done.service].name;
  const when = `${thaiDate(done.booking_date)} เวลา ${done.booking_time} น.`;

  // แจ้งเจ้าของร้าน (เฉพาะการจองที่โอน+แนบสลิปแล้ว)
  const { data: signed } = await db().storage.from('slips').createSignedUrl(path, 60 * 60 * 24 * 30);
  await push(process.env.OWNER_LINE_USER_ID, [
    pinkCard({
      title: '🔔 มีลูกค้าจองคิวใหม่!',
      lines: [`👤 ${name || done.display_name || 'ลูกค้า'}`, `💗 ${svc}`, `📅 ${when}`,
        `💰 มัดจำ ${done.deposit} บาท (แนบสลิปแล้ว)`],
      ...(signed && { buttonLabel: 'ดูสลิป', buttonUri: signed.signedUrl }),
    }),
    ...(signed ? [{ type: 'image', originalContentUrl: signed.signedUrl, previewImageUrl: signed.signedUrl }] : []),
  ]);
  // ยืนยันกับลูกค้า
  await push(userId, pinkCard({
    title: 'จองคิวสำเร็จแล้วค่ะ 💖',
    lines: [`💗 ${svc}`, `📅 ${when}`, `💰 มัดจำ ${done.deposit} บาท`,
      'ทางร้านจะตรวจสอบสลิปอีกครั้ง แล้วพบกันนะคะ ♡'],
    buttonLabel: 'ดูการจอง', buttonUri: liffUrl(),
  }));
  return { booking: publicBooking(done) };
}, ['POST']);
