// เวลาไทย (UTC+7 ไม่มี DST)
const TZ_MS = 7 * 3600 * 1000;
const pad = (n) => String(n).padStart(2, '0');

export function bangkokDate(ms = Date.now()) {
  const d = new Date(ms + TZ_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function weekday(dateStr) {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

export function slotStartMs(dateStr, time) {
  return Date.parse(`${dateStr}T${time}:00+07:00`);
}

export function allSlotTimes(cfg) {
  const out = [];
  for (let m = cfg.openHour * 60; m + cfg.slotMinutes <= cfg.closeHour * 60; m += cfg.slotMinutes) {
    out.push(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
  }
  return out;
}

/** วันที่จองได้: วันนี้ ถึง วันนี้ + maxDaysAhead และไม่ใช่วันหยุด */
export function isBookableDate(dateStr, cfg, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const today = bangkokDate(now);
  if (dateStr < today || dateStr > addDays(today, cfg.maxDaysAhead)) return false;
  return !cfg.closedWeekdays.includes(weekday(dateStr));
}

/** ช่องเวลาต้องเริ่มหลังจากตอนนี้อย่างน้อย minLeadHours ชม. */
export function isBookableSlot(dateStr, time, cfg, now = Date.now()) {
  if (!isBookableDate(dateStr, cfg, now)) return false;
  if (!allSlotTimes(cfg).includes(time)) return false;
  return slotStartMs(dateStr, time) - now >= cfg.minLeadHours * 3600 * 1000;
}

const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export function thaiDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `วัน${TH_DAYS[weekday(dateStr)]}ที่ ${d} ${TH_MONTHS[m - 1]} ${y + 543}`;
}
