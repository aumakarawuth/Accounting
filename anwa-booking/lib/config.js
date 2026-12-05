const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

export const SERVICES = {
  lash: { name: 'ต่อขนตา', parts: ['ต่อ', 'ขนตา'], emoji: '👁️', note: 'ใช้เวลาประมาณ 1–2 ชม.' },
  nail: { name: 'ทำเล็บ', parts: ['ทำ', 'เล็บ'], emoji: '💅', note: 'ใช้เวลาประมาณ 1 ชม.' },
};

export function shopConfig(env = process.env) {
  return {
    openHour: num(env.OPEN_HOUR, 10),
    closeHour: num(env.CLOSE_HOUR, 19),
    slotMinutes: num(env.SLOT_MINUTES, 60),
    closedWeekdays: (env.CLOSED_WEEKDAYS ?? '3')
      .split(',').filter((s) => s.trim() !== '').map(Number), // 0=อาทิตย์ … 3=พุธ
    deposit: num(env.DEPOSIT, 200),
    maxDaysAhead: num(env.MAX_DAYS_AHEAD, 14),
    minLeadHours: num(env.MIN_LEAD_HOURS, 2),
    payMinutes: num(env.PAY_MINUTES, 10),
    remindBeforeMinutes: num(env.REMIND_BEFORE_MINUTES, 3),
    promptpayId: env.PROMPTPAY_ID || '',
    promptpayName: env.PROMPTPAY_NAME || 'ร้าน Anwa',
    liffId: env.LIFF_ID || '',
    services: SERVICES,
  };
}
