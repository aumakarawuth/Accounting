export function handle(fn, methods = ['GET']) {
  return async (req, res) => {
    if (!methods.includes(req.method)) return res.status(405).json({ error: 'method not allowed' });
    try {
      const body = typeof req.body === 'string' ? safeJson(req.body) : req.body || {};
      const out = await fn(req, body);
      res.status(200).json(out ?? { ok: true });
    } catch (e) {
      if (!e.status) console.error(e);
      res.status(e.status || 500).json({ error: e.status ? e.message : 'ระบบขัดข้อง กรุณาลองใหม่' });
    }
  };
}
const safeJson = (s) => { try { return JSON.parse(s); } catch { return {}; } };

export function publicBooking(b) {
  if (!b) return null;
  const { id, booking_date, booking_time, service, deposit, status, expires_at } = b;
  return { id, booking_date, booking_time, service, deposit, status, expires_at };
}
