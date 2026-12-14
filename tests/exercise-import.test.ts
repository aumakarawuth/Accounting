import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { zip } from '../apps/web/lib/export/xlsx';
import { decodeCsv, parseCsv } from '../apps/web/lib/csv';
import { importDate, tableToItems, templateCsv } from '../apps/web/lib/exercise-import';
import { readXlsx } from '../apps/web/lib/xlsx-read';

const csv = (s: string) => tableToItems(parseCsv(decodeCsv(new TextEncoder().encode(s))).map((r) => r.cells));

describe('นำเข้าโจทย์จาก CSV', () => {
  it('แม่แบบอ่านกลับได้ 2 ข้อ เฉลยครบ', () => {
    const r = csv(templateCsv());
    expect(r.problems).toEqual([]);
    expect(r.items).toEqual([
      { date: '01/10/2569', narrative: 'นำเงินสดมาลงทุนในกิจการ', points: '2', lines: [{ code: '1110', debit: '50000', credit: '' }, { code: '3110', debit: '', credit: '50000' }] },
      { date: '05/10/2569', narrative: 'ซื้อวัสดุสำนักงานเป็นเงินสด', points: '1', lines: [{ code: '1150', debit: '1200', credit: '' }, { code: '1110', debit: '', credit: '1200' }] },
    ]);
  });

  it('คอลัมน์สลับที่ตามหัวตาราง จำนวนเงินมีจุลภาค ปี ค.ศ. เป็น พ.ศ.', () => {
    const r = csv('รหัสบัญชี,เดบิต,เครดิต,ข้อ,รายการค้า,วันที่\n1110,"1,250.50",,1,ขายสินค้า,3/10/2026\n4110,,"1,250.50",,,\n');
    expect(r.items[0]).toEqual({ date: '03/10/2569', narrative: 'ขายสินค้า', points: '1', lines: [{ code: '1110', debit: '1250.5', credit: '' }, { code: '4110', debit: '', credit: '1250.5' }] });
  });

  it('ไม่มีหัวตาราง ใช้ลำดับคอลัมน์ตามแม่แบบ', () => {
    expect(csv('1,01/10/2569,ข้อแรก,3,1110,100,\n,,,,3110,,100\n').items[0]!.points).toBe('3');
  });

  it('แถวที่อ่านไม่ได้แจ้งเลขแถว ไม่ทิ้งทั้งไฟล์', () => {
    const r = csv('ข้อ,วันที่,รายการค้า,คะแนน,รหัสบัญชี,เดบิต,เครดิต\n1,01/10/2569,ก,1,1110,abc,\n,,,,3110,,100\n,,,,1110,5,5\n');
    expect(r.problems).toEqual([{ row: 2, kind: 'bad_amount' }, { row: 4, kind: 'both_sides' }]);
    expect(r.items).toHaveLength(1);
  });

  it('วันที่แบบ Excel (เลขวัน) และ ปปปป-ดด-วว', () => {
    expect(importDate('46296')).toBe('01/10/2569');
    expect(importDate('2026-10-01')).toBe('01/10/2569');
    expect(importDate('1.10.2569')).toBe('01/10/2569');
  });
});

describe('อ่านไฟล์ .xlsx', () => {
  it('shared strings + ตัวเลข + เซลล์ข้าม', async () => {
    const enc = (s: string) => Buffer.from(s);
    const file = zip([
      ['[Content_Types].xml', enc('<Types/>')],
      ['xl/workbook.xml', enc('<workbook xmlns:r="r"><sheets><sheet name="โจทย์" sheetId="1" r:id="rId1"/></sheets></workbook>')],
      ['xl/_rels/workbook.xml.rels', enc('<Relationships><Relationship Id="rId1" Type="ws" Target="worksheets/sheet1.xml"/></Relationships>')],
      ['xl/sharedStrings.xml', enc('<sst><si><t>ข้อ</t></si><si><t>วันที่</t></si><si><r><t>รายการ</t></r><r><t>ค้า</t></r></si><si><t>ซื้อ &amp; ขาย</t></si></sst>')],
      ['xl/worksheets/sheet1.xml', enc('<worksheet><sheetData>'
        + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>'
        + '<row r="2"><c r="A2"><v>1</v></c><c r="B2" s="1"><v>46296</v></c><c r="C2" t="s"><v>3</v></c><c r="F2" t="inlineStr"><is><t>99</t></is></c></row>'
        + '</sheetData></worksheet>')],
    ]);
    expect(await readXlsx(file)).toEqual([['ข้อ', 'วันที่', 'รายการค้า'], ['1', '46296', 'ซื้อ & ขาย', '', '', '99']]);
    expect(deflateRawSync).toBeDefined();
  });

  it('ไฟล์ที่ไม่ใช่ zip โยน error', async () => {
    await expect(readXlsx(new TextEncoder().encode('hello'))).rejects.toThrow();
  });
});
