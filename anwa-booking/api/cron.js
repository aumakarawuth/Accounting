import { db } from '../lib/db.js';
import { push, pinkCard, liffUrl } from '../lib/line.js';
import { shopConfig } from '../lib/config.js';
import { thaiDate } from '../lib/time.js';

// เรียกทุก 1 นาทีจาก Supabase pg_cron: เตือนใกล้หมดเวลา + ปล่อยคิวที่หมดเวลา
export default async function handler(req, res) {
  if (req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  const cfg = shopConfig();
  const now = new Date();
  const soon = new Date(now.getTime() + cfg.remindBeforeMinutes * 60000);

  const { data: remindRows } = await db().from('bookings')
    .update({ reminded_at: now.toISOString() })
    .eq('status', 'pending').is('reminded_at', null)
    .gt('expires_at', now.toISOString()).lte('expires_at', soon.toISOString())
    .select();
  const remind = remindRows || [];
  for (const b of remind) {
    await push(b.line_user_id, pinkCard({
      title: `⏰ เหลือเวลาอีกไม่ถึง ${cfg.remindBeforeMinutes} นาที`,
      lines: [`${thaiDate(b.booking_date)} เวลา ${b.booking_time} น.`,
        `กรุณาโอนมัดจำ ${b.deposit} บาท และแนบสลิปก่อนหมดเวลา ไม่อย่างนั้นคิวจะถูกปล่อยให้ลูกค้าท่านอื่นค่ะ`],
      buttonLabel: 'แนบสลิปตอนนี้', buttonUri: liffUrl(),
    }));
  }

  const { data: expiredRows } = await db().from('bookings')
    .update({ status: 'expired' })
    .eq('status', 'pending').lt('expires_at', new Date(now.getTime() - 60000).toISOString())
    .select();
  const expired = expiredRows || [];
  for (const b of expired) {
    await push(b.line_user_id, pinkCard({
      title: 'หมดเวลาชำระเงินแล้ว 🥲',
      lines: [`คิว ${thaiDate(b.booking_date)} เวลา ${b.booking_time} น. ถูกยกเลิกอัตโนมัติ`,
        'หากยังต้องการจอง กดจองใหม่ได้เลยค่ะ'],
      buttonLabel: 'จองคิวใหม่', buttonUri: liffUrl(), color: '#C2185B',
    }));
  }
  res.status(200).json({ reminded: remind.length, expired: expired.length });
}
