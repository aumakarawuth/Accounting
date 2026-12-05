import { promptpayPayload } from './promptpay.js';

const $ = (id) => document.getElementById(id);
const DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const DAYS_FULL = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const VIEWS = ['loading', 'date', 'time', 'service', 'confirm', 'pay', 'done', 'expired'];

let cfg, idToken, booking, timerId, slipData;
const pick = { date: null, time: null, service: null };

// ---------- helpers ----------
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const wday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const thaiDate = (d) => { const [y, m, dd] = d.split('-').map(Number); return `วัน${DAYS_FULL[wday(d)]}ที่ ${dd} ${MONTHS[m - 1]} ${y + 543}`; };

function show(view) {
  VIEWS.forEach((v) => $(`view-${v}`).classList.toggle('hidden', v !== view));
  const order = ['date', 'time', 'service', 'confirm', 'pay'];
  const idx = view === 'done' ? 5 : order.indexOf(view);
  document.querySelectorAll('#steps li').forEach((li, i) => {
    li.classList.toggle('active', i === idx);
    li.classList.toggle('done', i < idx);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3500);
}

async function api(path, body) {
  const r = await fetch(`/api/${path}`, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken, ...body }) }
    : undefined);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'เกิดข้อผิดพลาด'), { status: r.status });
  return data;
}

function summary(el, b) {
  const svc = cfg.services[b.service];
  el.innerHTML = [
    ['วันที่', thaiDate(b.date ?? b.booking_date)],
    ['เวลา', `${b.time ?? b.booking_time} น.`],
    ['บริการ', `${svc.emoji} ${svc.name}`],
    ['มัดจำ', `${b.deposit ?? cfg.deposit} บาท`],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
}

// ---------- step 1: date ----------
function renderDates() {
  $('date-hint').textContent = `จองล่วงหน้าได้ไม่เกิน ${cfg.maxDaysAhead} วัน · หยุดทุกวัน${cfg.closedWeekdays.map((d) => DAYS_FULL[d]).join(', ')}`;
  $('dates').innerHTML = '';
  for (let i = 0; i <= cfg.maxDaysAhead; i++) {
    const d = addDays(cfg.today, i);
    const [, m, dd] = d.split('-').map(Number);
    const closed = cfg.closedWeekdays.includes(wday(d));
    const b = document.createElement('button');
    b.className = 'chip'; b.disabled = closed;
    b.innerHTML = `<small>${i === 0 ? 'วันนี้' : DAYS[wday(d)]}</small><b>${dd}</b><small>${closed ? 'ร้านหยุด' : MONTHS[m - 1]}</small>`;
    b.onclick = () => { pick.date = d; loadTimes(); };
    $('dates').append(b);
  }
  show('date');
}

// ---------- step 2: time ----------
async function loadTimes() {
  $('time-hint').textContent = `${thaiDate(pick.date)} · ต้องจองก่อนเวลาอย่างน้อย ${cfg.minLeadHours} ชม.`;
  $('times').innerHTML = '<p class="hint">กำลังโหลด…</p>';
  show('time');
  try {
    const { slots } = await api(`slots?date=${pick.date}`);
    $('times').innerHTML = '';
    if (!slots.some((s) => s.available)) $('times').innerHTML = '<p class="hint">วันนี้คิวเต็มแล้ว กรุณาเลือกวันอื่นค่ะ 🥲</p>';
    for (const s of slots) {
      const b = document.createElement('button');
      b.className = 'chip'; b.disabled = !s.available;
      b.innerHTML = `<b>${s.time}</b><small>${s.available ? 'ว่าง' : 'ไม่ว่าง'}</small>`;
      b.onclick = () => { pick.time = s.time; renderServices(); };
      $('times').append(b);
    }
  } catch (e) { toast(e.message); }
}

// ---------- step 3: service ----------
function renderServices() {
  $('services').innerHTML = '';
  for (const [key, s] of Object.entries(cfg.services)) {
    const b = document.createElement('button');
    b.className = 'service';
    b.innerHTML = `<span class="ico">${s.emoji}</span><span><div class="name">${s.parts[0]}<em>${s.parts[1]}</em></div><div class="note">${s.note}</div></span>`;
    b.onclick = () => { pick.service = key; renderConfirm(); };
    $('services').append(b);
  }
  show('service');
}

// ---------- step 4: confirm + terms ----------
function renderConfirm() {
  summary($('summary'), pick);
  $('terms').innerHTML = [
    `ต้องโอนมัดจำ <b>${cfg.deposit} บาท</b> และแนบสลิป <b>ภายใน ${cfg.payMinutes} นาที</b> หลังกดยืนยัน มิฉะนั้นคิวจะถูกยกเลิกอัตโนมัติ`,
    'เงินมัดจำจะหักออกจากค่าบริการในวันที่มารับบริการ',
    'กรุณามาตรงเวลา หากมาสายเกิน 15 นาที ขอสงวนสิทธิ์ยกเลิกคิวโดยไม่คืนมัดจำ',
    'ต้องการเลื่อนนัด แจ้งทางร้านล่วงหน้าอย่างน้อย 24 ชม. (เลื่อนได้ 1 ครั้ง)',
    'ยกเลิกคิวหลังโอนแล้ว ทางร้านขอสงวนสิทธิ์ไม่คืนเงินมัดจำ',
    'ต่อขนตา: กรุณางดแต่งหน้าบริเวณดวงตา และงดใช้มาสคาร่าก่อนมารับบริการ',
  ].map((t) => `<li>${t}</li>`).join('');
  $('accept').checked = false; $('btn-hold').disabled = true;
  show('confirm');
}
$('accept').onchange = (e) => { $('btn-hold').disabled = !e.target.checked; };
$('btn-hold').onclick = async () => {
  $('btn-hold').disabled = true;
  try {
    ({ booking } = await api('hold', { ...pick, acceptTerms: true }));
    renderPay();
  } catch (e) {
    toast(e.message);
    if (e.status === 409) {
      const { booking: active } = await api('active', {});
      if (active) { booking = active; return renderPay(); }
      return loadTimes();
    }
    $('btn-hold').disabled = false;
  }
};

// ---------- step 5: pay + slip ----------
function renderPay() {
  summary($('pay-summary'), booking);
  const qr = qrcode(0, 'M');
  qr.addData(promptpayPayload(cfg.promptpayId, booking.deposit));
  qr.make();
  $('qr').src = qr.createDataURL(6, 12);
  $('pp-name').textContent = `พร้อมเพย์ · ${cfg.promptpayName}`;
  $('pp-amount').textContent = `${booking.deposit.toLocaleString()} บาท`;
  slipData = null; $('slip').value = ''; $('slip-preview').classList.add('hidden');
  $('upload-text').textContent = '📎 แตะเพื่อแนบสลิปการโอน'; $('btn-slip').disabled = true;
  show('pay');
  startTimer();
}

function startTimer() {
  clearInterval(timerId);
  const tick = () => {
    const left = Date.parse(booking.expires_at) - Date.now();
    if (left <= 0) { clearInterval(timerId); booking = null; return show('expired'); }
    const s = Math.ceil(left / 1000);
    $('timer').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    $('timer').classList.toggle('urgent', s <= cfg.remindBeforeMinutes * 60);
  };
  tick(); timerId = setInterval(tick, 1000);
}

// ย่อรูปสลิปให้ไม่เกิน ~1600px ก่อนส่ง
function compress(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = img.width * scale; c.height = img.height * scale;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
$('slip').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    slipData = await compress(f);
    $('slip-preview').src = slipData; $('slip-preview').classList.remove('hidden');
    $('upload-text').textContent = '✅ แนบสลิปแล้ว (แตะเพื่อเปลี่ยน)'; $('btn-slip').disabled = false;
  } catch { toast('อ่านรูปไม่ได้ กรุณาเลือกรูปใหม่'); }
};
$('btn-slip').onclick = async () => {
  $('btn-slip').disabled = true; $('btn-slip').textContent = 'กำลังส่งสลิป…';
  try {
    const { booking: done } = await api('slip', { bookingId: booking.id, image: slipData });
    clearInterval(timerId); booking = null;
    summary($('done-summary'), done); show('done');
  } catch (e) {
    toast(e.message);
    if (e.status === 410) { clearInterval(timerId); booking = null; show('expired'); }
    else $('btn-slip').disabled = false;
  } finally { $('btn-slip').textContent = 'ส่งสลิปยืนยันการจอง ♡'; }
};
$('btn-cancel').onclick = async () => {
  if (!confirm('ต้องการยกเลิกการจองนี้ใช่ไหม?')) return;
  await api('cancel', { bookingId: booking.id }).catch(() => {});
  clearInterval(timerId); booking = null; renderDates();
};

// ออกจากหน้าชำระเงินโดยยังไม่ส่งสลิป → ให้ระบบส่งไลน์เตือน
function notifyLeft() {
  if (!booking || $('view-pay').classList.contains('hidden')) return;
  const blob = new Blob([JSON.stringify({ idToken, bookingId: booking.id })], { type: 'application/json' });
  navigator.sendBeacon('/api/left', blob);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') notifyLeft(); });
window.addEventListener('pagehide', notifyLeft);

// ---------- misc ----------
document.querySelectorAll('[data-back]').forEach((b) => {
  b.onclick = () => ({ date: renderDates, time: loadTimes, service: renderServices })[b.dataset.back]();
});
$('btn-restart').onclick = renderDates;
$('btn-close').onclick = () => (liff.isInClient() ? liff.closeWindow() : renderDates());

// ---------- boot ----------
(async () => {
  try {
    cfg = await api('config');
    await liff.init({ liffId: cfg.liffId });
    if (!liff.isLoggedIn()) return liff.login({ redirectUri: location.href });
    idToken = liff.getIDToken();
    const { booking: active } = await api('active', {});  // กลับมาจากริชเมนู → ไปหน้าชำระเงินต่อ
    if (active) { booking = active; renderPay(); toast('กลับมาที่การจองที่ยังไม่ชำระเงินค่ะ'); }
    else renderDates();
  } catch (e) {
    $('view-loading').innerHTML = `<p class="center">😢 ${e.message}<br>กรุณาเปิดจากเมนูใน LINE อีกครั้ง</p>`;
  }
})();
