'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson, type AdminClassroom, type ApiError, type PurgeResult, type Staff } from '@/lib/api';
import { th } from '@/i18n/th';
import type { Slip } from '../PasswordSlips';
import { StudentImport } from '../StudentImport';

type Purge = { confirm: string; deleteStudents: boolean; busy?: boolean; error?: string };
const errText = (err: unknown) => {
  const e = err as ApiError;
  return e.code === 'server' ? th.error.server(e.ref ?? '-') : e.message;
};

export function AdminClassrooms({ rooms, teachers, onIssued }: { rooms: AdminClassroom[]; teachers: Staff[]; onIssued: (s: Slip[]) => void }) {
  const router = useRouter();
  const [form, setForm] = useState({ name: '', teacherId: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [rowMsg, setRowMsg] = useState<Record<string, string>>({});
  // เปิดได้ทีละห้อง: ตัวเลือกครู (ทุกคน) แสดงเฉพาะห้องที่กดจัดการ เดิมทุกแถวมี select ครูทุกคน (ห้อง × ครู option)
  const [open, setOpen] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [purge, setPurge] = useState<Purge>({ confirm: '', deleteStudents: true });
  const [done, setDone] = useState<string | null>(null);
  const input = 'h-11 w-full rounded-doc border border-rule-input bg-paper px-3 text-base';
  const btn = 'min-h-11 rounded-doc border border-ink px-3 text-sm';
  const cell = 'border border-rule px-3 py-2';

  const toggle = (id: string) => {
    setOpen(open === id ? null : id);
    setPurge({ confirm: '', deleteStudents: true });
  };

  const purgeRoom = async (r: AdminClassroom) => {
    setPurge((p) => ({ ...p, busy: true, error: undefined }));
    try {
      const res = await postJson<PurgeResult>(`/admin/classrooms/${r.id}/purge`, { confirmName: purge.confirm, deleteStudents: purge.deleteStudents });
      setDone(th.admin.purge.done(r.name, res.companies, res.entries, res.studentsDeleted, res.studentsKept));
      setOpen(null);
      if (importing === r.id) setImporting(null);
      setPurge({ confirm: '', deleteStudents: true });
      router.refresh();
    } catch (err) {
      setPurge((p) => ({ ...p, busy: false, error: errText(err) }));
    }
  };

  return (
    <section className="flex flex-col gap-3 print:hidden">
      <h2 className="text-[17px] font-semibold">{th.admin.classrooms}</h2>
      {teachers.length === 0 ? (
        <p className="text-ink2">{th.admin.noTeachers}</p>
      ) : (
        <form
          className="grid gap-3 border border-rule-strong bg-paper p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            setMsg(null);
            try {
              await postJson('/admin/classrooms', form);
              setMsg({ ok: true, text: th.admin.saved });
              setForm({ name: '', teacherId: '' });
              router.refresh();
            } catch (err) {
              setMsg({ ok: false, text: (err as ApiError).message });
            }
          }}
        >
          <label className="flex flex-col gap-1 text-sm">{th.admin.classroomName}
            <input className={input} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-sm">{th.admin.teacher}
            <select className={input} required value={form.teacherId} onChange={(e) => setForm({ ...form, teacherId: e.target.value })}>
              <option value="" disabled>{th.admin.chooseTeacher}</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <button type="submit" className="min-h-11 rounded-doc bg-ink px-4 font-medium text-paper">{th.admin.addClassroom}</button>
          {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm sm:col-span-3 ${msg.ok ? '' : 'neg'}`}>{msg.text}</p>}
        </form>
      )}
      {done && <p role="status" className="text-sm">{done}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse bg-paper text-[15px]">
          <thead className="bg-band text-left text-sm">
            <tr>
              <th className={`${cell} font-medium`}>{th.admin.classroomName}</th>
              <th className={`${cell} font-medium`}>{th.admin.teacher}</th>
              <th className={`${cell} text-right font-medium`}>{th.admin.students}</th>
              <th className={`${cell} text-right font-medium`}>{th.admin.companies}</th>
              <th className={cell} />
            </tr>
          </thead>
          <tbody>
            {rooms.map((r) => {
              const isOpen = open === r.id;
              const matches = purge.confirm.trim() !== '' && purge.confirm.trim() === r.name.trim();
              return [
                <tr key={r.id}>
                  <td className={cell}>{r.name}</td>
                  <td className={cell}>
                    {r.teacherName}
                    {rowMsg[r.id] && <p role="status" className="mt-1 text-sm">{rowMsg[r.id]}</p>}
                  </td>
                  <td className={`${cell} num`}>{r.students}</td>
                  <td className={`${cell} num`}>{r.companies}</td>
                  <td className={cell}>
                    <button type="button" className={btn} aria-expanded={isOpen} aria-label={th.admin.manageFor(r.name)} onClick={() => toggle(r.id)}>
                      {th.admin.manage}
                    </button>
                  </td>
                </tr>,
                isOpen && (
                  <tr key={`${r.id}-manage`}>
                    <td className={`${cell} bg-band`} colSpan={5}>
                      {/* ตารางกว้างกว่าจอมือถือ (เลื่อนแนวนอนในกรอบ): จำกัดความกว้างแผงให้อยู่ในจอที่เห็น ไม่ต้องเลื่อนหาข้อความ */}
                      <div className="sticky left-0 flex max-w-[calc(100vw-4rem)] flex-col gap-4 py-1">
                        <div className="flex flex-wrap items-end gap-3">
                          <label className="flex min-w-56 flex-col gap-1 text-sm">{th.admin.changeTeacher}
                            <select
                              className="h-11 rounded-doc border border-rule-input bg-paper px-2 text-base"
                              defaultValue={r.teacherId}
                              onChange={async (e) => {
                                try {
                                  await postJson(`/admin/classrooms/${r.id}/teacher`, { teacherId: e.target.value });
                                  setRowMsg((x) => ({ ...x, [r.id]: th.admin.saved }));
                                  router.refresh();
                                } catch (err) {
                                  setRowMsg((x) => ({ ...x, [r.id]: errText(err) }));
                                }
                              }}
                            >
                              {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                          </label>
                          <button type="button" className={`${btn} bg-paper`} aria-expanded={importing === r.id}
                            onClick={() => setImporting(importing === r.id ? null : r.id)}>
                            {importing === r.id ? th.import.close : th.import.open}
                          </button>
                        </div>
                        <div role="group" aria-label={th.admin.purge.title} className="flex flex-col gap-2 border border-red bg-paper p-3">
                          <h3 className="font-semibold text-red">{th.admin.purge.title}</h3>
                          <p className="text-sm">{th.admin.purge.help(r.companies, r.students)}</p>
                          <label className="flex min-h-11 items-center gap-2 text-sm">
                            <input type="checkbox" className="size-5 shrink-0 text-base accent-ink" checked={purge.deleteStudents}
                              onChange={(e) => setPurge({ ...purge, deleteStudents: e.target.checked })} />
                            {th.admin.purge.deleteStudents}
                          </label>
                          <label className="flex flex-col gap-1 text-sm">{th.admin.purge.confirmLabel(r.name)}
                            <input className={`${input} max-w-md`} autoComplete="off" value={purge.confirm}
                              onChange={(e) => setPurge({ ...purge, confirm: e.target.value, error: undefined })} />
                          </label>
                          <div>
                            <button type="button" disabled={!matches || purge.busy}
                              className="min-h-11 rounded-doc bg-red px-4 font-medium text-paper disabled:bg-disabled disabled:text-ink2"
                              onClick={() => purgeRoom(r)}>
                              {purge.busy ? th.admin.purge.busy : th.admin.purge.submit}
                            </button>
                          </div>
                          {purge.error && <p role="alert" className="neg text-sm">{purge.error}</p>}
                        </div>
                      </div>
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
      {importing && (
        <StudentImport
          classroomId={importing}
          roomName={rooms.find((r) => r.id === importing)?.name ?? ''}
          onIssued={onIssued}
        />
      )}
    </section>
  );
}
