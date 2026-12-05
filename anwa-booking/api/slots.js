import { shopConfig } from '../lib/config.js';
import { allSlotTimes, isBookableDate, isBookableSlot } from '../lib/time.js';
import { db } from '../lib/db.js';
import { handle } from '../lib/http.js';

export default handle(async (req) => {
  const cfg = shopConfig();
  const date = String(req.query.date || '');
  if (!isBookableDate(date, cfg)) return { date, slots: [] };

  const { data, error } = await db().from('bookings')
    .select('booking_time,status,expires_at')
    .eq('booking_date', date).in('status', ['pending', 'confirmed']);
  if (error) throw error;
  const now = Date.now();
  const taken = new Set(data
    .filter((b) => b.status === 'confirmed' || Date.parse(b.expires_at) > now)
    .map((b) => b.booking_time));

  return {
    date,
    slots: allSlotTimes(cfg).map((time) => ({
      time,
      available: !taken.has(time) && isBookableSlot(date, time, cfg, now),
    })),
  };
});
