import { db } from '../lib/db.js';
import { verifyIdToken } from '../lib/line.js';
import { handle, publicBooking } from '../lib/http.js';

// คิวที่รอโอนของลูกค้า (ใช้กลับเข้าหน้าชำระเงินเมื่อกดริชเมนูอีกครั้ง)
export default handle(async (req, body) => {
  const { userId } = await verifyIdToken(body.idToken);
  const { data } = await db().from('bookings').select('*')
    .eq('line_user_id', userId).eq('status', 'pending')
    .gt('expires_at', new Date().toISOString()).maybeSingle();
  return { booking: publicBooking(data) };
}, ['POST']);
