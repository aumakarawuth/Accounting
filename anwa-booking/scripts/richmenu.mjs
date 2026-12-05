// สร้างริชเมนูจากรูป richmenu.webp (ภาพแบนเนอร์ของร้าน)
// ใช้: LINE_CHANNEL_ACCESS_TOKEN=... LIFF_ID=... MAP_URL=... node scripts/richmenu.mjs
import sharp from 'sharp';

const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
const liff = `https://liff.line.me/${process.env.LIFF_ID}`;
const mapUrl = process.env.MAP_URL || 'https://maps.google.com/?q=Anwa+นนทบุรี';
if (!token || !process.env.LIFF_ID) throw new Error('ต้องตั้ง LINE_CHANNEL_ACCESS_TOKEN และ LIFF_ID');

const W = 2500, H = 1686, TOP = 753, col = Math.round(W / 3);
const image = await sharp(new URL('./richmenu.webp', import.meta.url).pathname)
  .resize(W, H, { fit: 'fill' }).jpeg({ quality: 85 }).toBuffer();

const menu = {
  size: { width: W, height: H }, selected: true, name: 'Anwa booking', chatBarText: 'จองคิว / เมนู',
  areas: [
    { bounds: { x: 0, y: 0, width: W, height: TOP }, action: { type: 'uri', label: 'จองคิว', uri: liff } },
    { bounds: { x: 0, y: TOP, width: col, height: H - TOP }, action: { type: 'message', text: 'ราคาต่อขนตา' } },
    { bounds: { x: col, y: TOP, width: col, height: H - TOP }, action: { type: 'message', text: 'ราคาเล็บ' } },
    { bounds: { x: col * 2, y: TOP, width: W - col * 2, height: H - TOP }, action: { type: 'uri', label: 'แผนที่ร้าน', uri: mapUrl } },
  ],
};

const call = async (url, init) => {
  const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...init.headers } });
  const t = await r.text(); if (!r.ok) throw new Error(`${url} ${r.status} ${t}`); return t ? JSON.parse(t) : {};
};
const { richMenuId } = await call('https://api.line.me/v2/bot/richmenu',
  { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(menu) });
await call(`https://api-data.line.me/v2/bot/richmenu/${richMenuId}/content`,
  { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: image });
await call(`https://api.line.me/v2/bot/user/all/richmenu/${richMenuId}`, { method: 'POST', headers: {} });
console.log('ตั้งริชเมนูเรียบร้อย:', richMenuId);
