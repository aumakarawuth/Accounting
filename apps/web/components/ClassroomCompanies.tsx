'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson, type ApiError, type RoomCompany } from '@/lib/api';
import { th } from '@/i18n/th';

type RowState = { open?: boolean; to?: string; confirm?: boolean; busy?: boolean; note?: string; error?: string };

// บริษัทที่เปิดให้ห้อง สรุปตามชื่อ: เปลี่ยนชื่อทั้งห้อง หรือลบสำเนาที่ยังไม่มีงาน (คนที่ลงรายการแล้วเก็บไว้)
export function ClassroomCompanies({ classroomId, companies }: { classroomId: string; companies: RoomCompany[] }) {
  const router = useRouter();
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const set = (name: string, s: RowState) => setRows((x) => ({ ...x, [name]: s }));
  const btn = 'min-h-11 rounded-doc border border-ink px-3 text-sm disabled:border-rule disabled:text-ink2';
  if (companies.length === 0) return null;

  // ข้อความผลลัพธ์ผูกกับชื่อใหม่หลังเปลี่ยนชื่อ (แถวเดิมหายไปตอนรีเฟรช)
  async function run(name: string, work: () => Promise<{ note: string; key?: string }>) {
    set(name, { ...rows[name], busy: true, error: undefined });
    try {
      const { note, key } = await work();
      setRows((x) => ({ ...x, [name]: {}, [key ?? name]: { note } }));
      router.refresh();
    } catch (e) {
      set(name, { ...rows[name], busy: false, error: (e as ApiError).message });
    }
  }

  return (
    <section aria-label={th.teacher.roomCompanies} className="flex flex-col">
      <h3 className="text-sm font-semibold text-ink2">{th.teacher.roomCompanies}</h3>
      <ul className="border-t border-rule">
        {companies.map((c) => {
          const st = rows[c.name] ?? {};
          const open = st.open || !!st.confirm;
          return (
            <li key={c.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule py-2">
              <span>{c.name}</span>
              <span className="text-sm text-ink2">
                {c.mode === 'submit' ? th.submission.modeSubmit : th.submission.modePractice} · {th.teacher.companyStats(c.students, c.withWork)}
              </span>
              <button type="button" className={`${btn} ml-auto`} aria-expanded={open} aria-label={th.admin.manageFor(c.name)}
                onClick={() => set(c.name, open ? {} : { open: true, to: c.name })}>
                {th.admin.manage}
              </button>
              {open && (
                <div className="flex basis-full flex-wrap items-center gap-2">
                  <input aria-label={th.teacher.newCompanyName(c.name)} maxLength={120} value={st.to ?? c.name}
                    onChange={(e) => set(c.name, { ...st, to: e.target.value })}
                    className="h-11 min-w-0 flex-1 rounded-doc border border-rule-input bg-paper px-3 text-base" />
                  <button type="button" className={btn} disabled={st.busy || !(st.to ?? '').trim() || (st.to ?? '').trim() === c.name}
                    onClick={() => run(c.name, async () => {
                      const to = (st.to ?? '').trim();
                      const r = await postJson<{ renamed: number }>(`/classrooms/${classroomId}/companies/rename`, { from: c.name, to });
                      return { note: th.teacher.renamed(r.renamed), key: to };
                    })}>
                    {th.teacher.saveName}
                  </button>
                  <button type="button" className={`${btn} border-red text-red ${st.confirm ? 'bg-red text-paper' : ''} disabled:bg-disabled`} disabled={st.busy}
                    onClick={() => st.confirm
                      ? run(c.name, async () => {
                        const r = await postJson<{ deleted: number; kept: number }>(`/classrooms/${classroomId}/companies/delete`, { name: c.name });
                        return { note: th.teacher.companyDeleted(r.deleted, r.kept) };
                      })
                      : set(c.name, { ...st, confirm: true })}>
                    {st.confirm ? th.teacher.confirmDeleteCompany : th.teacher.deleteCompany}
                  </button>
                </div>
              )}
              {(st.note || st.error) && (
                <p role={st.error ? 'alert' : 'status'} className={`basis-full text-sm ${st.error ? 'neg' : ''}`}>{st.error ?? st.note}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
