const API = 'https://api.line.me';

/** ตรวจ ID token จาก LIFF แล้วคืน { userId, name } */
export async function verifyIdToken(idToken) {
  if (!idToken) throw httpError(401, 'กรุณาเข้าสู่ระบบ LINE');
  const r = await fetch(`${API}/oauth2/v2.1/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: process.env.LINE_LOGIN_CHANNEL_ID }),
  });
  if (!r.ok) throw httpError(401, 'เซสชัน LINE หมดอายุ กรุณาเปิดจากเมนูใหม่อีกครั้ง');
  const p = await r.json();
  return { userId: p.sub, name: p.name || '' };
}

export async function push(to, messages) {
  if (!to) return;
  const r = await fetch(`${API}/v2/bot/message/push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ to, messages: [].concat(messages) }),
  });
  if (!r.ok) console.error('LINE push failed', r.status, await r.text());
}

export const liffUrl = () => `https://liff.line.me/${process.env.LIFF_ID}`;

export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

/** การ์ด Flex โทนชมพูของร้าน */
export function pinkCard({ title, lines, buttonLabel, buttonUri, color = '#E64B8B' }) {
  const bubble = {
    type: 'bubble',
    styles: { body: { backgroundColor: '#FFF0F5' }, footer: { backgroundColor: '#FFF0F5' } },
    body: {
      type: 'box', layout: 'vertical', spacing: 'sm',
      contents: [
        { type: 'text', text: '♡ Anwa ♡', color: '#E64B8B', size: 'sm', weight: 'bold' },
        { type: 'text', text: title, weight: 'bold', size: 'lg', color: '#5A2A2A', wrap: true },
        { type: 'separator', margin: 'md', color: '#F7B6CF' },
        ...lines.map((t) => ({ type: 'text', text: t, size: 'sm', color: '#5A2A2A', wrap: true, margin: 'sm' })),
      ],
    },
  };
  if (buttonLabel) {
    bubble.footer = {
      type: 'box', layout: 'vertical', backgroundColor: '#FFF0F5',
      contents: [{ type: 'button', style: 'primary', color, height: 'sm',
        action: { type: 'uri', label: buttonLabel, uri: buttonUri } }],
    };
  }
  return { type: 'flex', altText: title, contents: bubble };
}
