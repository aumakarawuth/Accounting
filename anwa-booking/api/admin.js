import { db } from '../lib/db.js';
import { httpError } from '../lib/line.js';
import { bangkokDate } from '../lib/time.js';
import { handle } from '../lib/http.js';

// หน้าเจ้าของร้าน: ดูคิวที่จองสำเร็จ / ยกเลิกคิว
export default handle(async (req, body) => {
  if (!process.env.ADMIN_PASSWORD || body.password !== process.env.ADMIN_PASSWORD) {
    throw httpError(401, 'รหัสผ่านไม่ถูกต้อง');
  }
  if (body.cancelId) {
    await db().from('bookings').update({ status: 'cancelled' }).eq('id', body.cancelId);
  }
  const { data, error } = await db().from('bookings').select('*')
    .eq('status', 'confirmed').gte('booking_date', bangkokDate())
    .order('booking_date').order('booking_time');
  if (error) throw error;
  const rows = await Promise.all(data.map(async (b) => {
    const { data: s } = b.slip_path
      ? await db().storage.from('slips').createSignedUrl(b.slip_path, 3600) : { data: null };
    return { ...b, slip_url: s?.signedUrl || null };
  }));
  return { bookings: rows };
}, ['POST']);
