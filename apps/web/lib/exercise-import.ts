// แปลงตาราง (CSV หรือ Excel) เป็นข้อโจทย์ในตัวแก้ชุดโจทย์
// หนึ่งแถว = หนึ่งบรรทัดเฉลย · ช่อง "ข้อ" ว่าง = บรรทัดต่อของข้อก่อนหน้า
// ตรวจความถูกต้องจริง (ยอดดุล รหัสบัญชี) ทำในตัวแก้ตามเดิม ที่นี่แจ้งเฉพาะแถวที่อ่านไม่ได้

import { isoToThai, thaiToIso } from './date';

export type ImportedItem = { date: string; narrative: string; points: string; lines: { code: string; debit: string; credit: string }[] };
export type ImportProblem = { row: number; kind: 'no_item' | 'bad_amount' | 'both_sides' };

export const TEMPLATE_HEADER = ['ข้อ', 'วันที่', 'รายการค้า', 'คะแนน', 'รหัสบัญชี', 'เดบิต', 'เครดิต'];
export const TEMPLATE_ROWS = [
  ['1', '01/10/2569', 'นำเงินสดมาลงทุนในกิจการ', '2', '1110', '50000', ''],
  ['', '', '', '', '3110', '', '50000'],
  ['2', '05/10/2569', 'ซื้อวัสดุสำนักงานเป็นเงินสด', '1', '1150', '1200', ''],
  ['', '', '', '', '1110', '', '1200'],
];

/** แม่แบบ CSV (UTF-8 มี BOM ให้ Excel เปิดภาษาไทยถูก) */
export function templateCsv(): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return '﻿' + [TEMPLATE_HEADER, ...TEMPLATE_ROWS].map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}

const COLS: [keyof typeof DEFAULT, RegExp][] = [
  ['item', /^(ข้อ|ข้อที่|no\.?|item)$/i],
  ['date', /วันที่|date/i],
  ['narrative', /รายการ|โจทย์|narrative|description/i],
  ['points', /คะแนน|points?|score/i],
  ['code', /รหัส|บัญชี|account|code/i],
  ['debit', /เดบิต|debit|dr\.?$/i],
  ['credit', /เครดิต|credit|cr\.?$/i],
];
const DEFAULT = { item: 0, date: 1, narrative: 2, points: 3, code: 4, debit: 5, credit: 6 };

/** วันที่: วว/ดด/ปปปป (พ.ศ. หรือ ค.ศ.), ปปปป-ดด-วว หรือเลขวันของ Excel (เซลล์รูปแบบวันที่) */
export function importDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    const n = Math.floor(Number(s));
    if (n > 20000 && n < 80000) return isoToThai(new Date(Date.UTC(1899, 11, 30) + n * 86_400_000).toISOString().slice(0, 10));
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (iso) return `${iso[3]!.padStart(2, '0')}/${iso[2]!.padStart(2, '0')}/${Number(iso[1]) < 2400 ? Number(iso[1]) + 543 : iso[1]}`;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) {
    const t = `${m[1]!.padStart(2, '0')}/${m[2]!.padStart(2, '0')}/${m[3]}`;
    return thaiToIso(t) ? isoToThai(thaiToIso(t)!) : t;
  }
  return s;
}

/** เงิน: ตัดจุลภาค ช่องว่าง และ ฿ · ว่างหรือ 0 = ไม่มี · อ่านไม่ได้ = null */
function amount(raw: string): string | null {
  const s = raw.replace(/[,\s฿]/g, '');
  if (s === '' || /^0+(\.0+)?$/.test(s)) return '';
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  if (f.length > 2 && /[1-9]/.test(f.slice(2))) return null;
  return f ? `${i}.${f.slice(0, 2).replace(/0+$/, '')}`.replace(/\.$/, '') : i!;
}

export function tableToItems(table: string[][]): { items: ImportedItem[]; problems: ImportProblem[] } {
  const first = (table[0] ?? []).map((c) => c.trim());
  const header = first.some((c) => /[ก-๙a-z]/i.test(c) && !/^\d/.test(c)) && !/^\d+$/.test(first[0] ?? 'x');
  const col = { ...DEFAULT };
  if (header) {
    const used = new Set<number>();
    for (const [key, re] of COLS) {
      const i = first.findIndex((c, k) => !used.has(k) && re.test(c));
      if (i >= 0) { col[key] = i; used.add(i); }
    }
  }
  const items: ImportedItem[] = [];
  const problems: ImportProblem[] = [];
  table.slice(header ? 1 : 0).forEach((cells, k) => {
    const row = k + (header ? 2 : 1);
    const get = (i: number) => (cells[i] ?? '').normalize('NFC').trim();
    const no = get(col.item), date = get(col.date), narrative = get(col.narrative), points = get(col.points);
    const code = get(col.code).replace(/\s/g, '');
    let cur = items[items.length - 1];
    if (no || !cur) {
      if (!no && !date && !narrative) { problems.push({ row, kind: 'no_item' }); return; }
      cur = { date: importDate(date), narrative, points: points.replace(/,/g, '') || '1', lines: [] };
      items.push(cur);
    } else {
      if (date && !cur.date) cur.date = importDate(date);
      if (narrative) cur.narrative = cur.narrative ? `${cur.narrative} ${narrative}` : narrative;
    }
    const debit = amount(get(col.debit)), credit = amount(get(col.credit));
    if (debit === null || credit === null) { problems.push({ row, kind: 'bad_amount' }); return; }
    if (debit && credit) { problems.push({ row, kind: 'both_sides' }); return; }
    if (code || debit || credit) cur.lines.push({ code, debit, credit });
  });
  for (const it of items) while (it.lines.length < 2) it.lines.push({ code: '', debit: '', credit: '' });
  return { items, problems };
}
