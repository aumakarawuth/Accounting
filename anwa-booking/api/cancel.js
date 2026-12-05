import { db } from '../lib/db.js';
import { verifyIdToken } from '../lib/line.js';
import { handle } from '../lib/http.js';

// ลูกค้ายกเลิกคิวที่ยังไม่โอน (ปล่อยช่องเวลาคืน)
export default handle(async (req, body) => {
  const { userId } = await verifyIdToken(body.idToken);
  await db().from('bookings').update({ status: 'cancelled' })
    .eq('id', body.bookingId).eq('line_user_id', userId).eq('status', 'pending');
}, ['POST']);
