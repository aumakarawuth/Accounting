'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson, type ApiError, type Classroom } from '@/lib/api';
import { th } from '@/i18n/th';
import { nextSlipKey, PasswordSlips, type Slip } from './PasswordSlips';
import { OpenCompanies } from './OpenCompanies';
import { ClassroomCompanies } from './ClassroomCompanies';
import { JoinCodePanel } from './JoinCodePanel';
import { StudentImport } from './StudentImport';

type RowState = { open?: boolean; pw?: string; confirm?: boolean; confirmDelete?: boolean; busy?: boolean; note?: string; error?: string };

// รีเซ็ตรหัส: กดสองจังหวะ (ปุ่มเปลี่ยนเป็น "ยืนยัน" ในที่เดิม ไม่ใช้ popup) รหัสชั่วคราวไปรวมที่ใบรหัสผ่านด้านล่าง
export function TeacherClassrooms({ rooms }: { rooms: Classroom[] }) {
  const router = useRouter();
  const [state, setState] = useState<Record<string, RowState>>({});
  const [importing, setImporting] = useState<string | null>(null);
  const [slips, setSlips] = useState<Slip[]>([]);
  const set = (id: string, s: RowState) => setState((x) => ({ ...x, [id]: s }));
  const btn = 'min-h-11 rounded-doc border border-ink px-3 text-sm';
  const addSlips = (s: Slip[]) => setSlips((x) => [...x, ...s]);

  async function reset(room: Classroom, s: Classroom['students'][number]) {
    if (state[s.id]?.busy) return;
    if (!state[s.id]?.confirm) return set(s.id, { confirm: true });
    set(s.id, { ...state[s.id], confirm: true, busy: true }); // กันกดยืนยันซ้ำระหว่างรอ (จะได้รหัสสองชุด)
    try {
      const r = await postJson<{ tempPassword: string }>(`/teacher/students/${s.id}/reset-password`, state[s.id]?.pw?.trim() ? { password: state[s.id]!.pw!.trim() } : {});
      set(s.id, { note: th.teacher.tempPassword(r.tempPassword) });
      addSlips([{ key: nextSlipKey(), idLabel: th.slips.studentCode, id: s.studentCode, name: s.name, room: room.name, temp: r.tempPassword }]);
    } catch (e) {
      set(s.id, { error: (e as ApiError).message });
    }
  }
  async function remove(id: string) {
    if (state[id]?.busy) return;
    if (!state[id]?.confirmDelete) return set(id, { confirmDelete: true });
    set(id, { confirmDelete: true, busy: true });
    try {
      await postJson(`/teacher/students/${id}/delete`, {});
      set(id, {});
      router.refresh();
    } catch (e) {
      set(id, { error: (e as ApiError).message });
    }
  }
  async function kick(id: string) {
    try {
      const r = await postJson<{ revoked: number }>(`/teacher/students/${id}/revoke-sessions`, {});
      set(id, { note: th.teacher.kicked(r.revoked) });
    } catch (e) {
      set(id, { error: (e as ApiError).message });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-6 print:hidden">
        {rooms.map((room) => (
          <section key={room.id} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-[17px] font-semibold">
                {room.name} <span className="ml-2 font-normal text-ink2">{th.teacher.studentCount(room.students.length)}</span>
              </h2>
              <button type="button" className={`${btn} ml-auto`} aria-expanded={importing === room.id}
                onClick={() => setImporting(importing === room.id ? null : room.id)}>
                {importing === room.id ? th.import.close : th.import.open}
              </button>
            </div>
            <JoinCodePanel classroomId={room.id} initial={room.joinCode} />
            {importing === room.id && (
              <StudentImport classroomId={room.id} roomName={room.name} existingCodes={room.students.map((s) => s.studentCode)} onIssued={addSlips} />
            )}
            {room.students.length > 0 && <OpenCompanies classroomId={room.id} />}
            <ClassroomCompanies classroomId={room.id} companies={room.companies} />
            {room.students.length === 0 ? (
              <p className="text-ink2">{th.teacher.noStudents}</p>
            ) : (
              <ul aria-label={th.teacher.studentList} className="border-t border-rule-strong bg-paper">
                {room.students.map((s) => {
                  const st = state[s.id] ?? {};
                  // ปุ่มรีเซ็ต ออกจากระบบ ลบ ซ่อนไว้ใต้ "จัดการ" (ห้อง 40 คนเคยมี 120 ปุ่ม) · เปิดค้างระหว่างรอยืนยัน
                  const open = st.open || !!st.confirm || !!st.confirmDelete;
                  return (
                    <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule px-4 py-2.5">
                      <span className="font-num">{s.studentCode}</span>
                      <span className="min-w-0 flex-1">{s.name}</span>
                      <span className={`text-sm ${s.companies === 0 ? 'text-ink2' : ''}`}>{th.teacher.companyCount(s.companies)}</span>
                      <button type="button" className={btn} aria-expanded={open} aria-label={th.admin.manageFor(s.name)}
                        onClick={() => set(s.id, open ? {} : { open: true })}>
                        {th.admin.manage}
                      </button>
                      {open && <>
                      {st.confirm && (
                        <input aria-label={th.admin.newPassword} placeholder={th.admin.newPasswordHint} className="h-11 w-44 rounded-doc border border-rule-input bg-paper px-3 text-base"
                          value={st.pw ?? ''} onChange={(e) => set(s.id, { ...st, pw: e.target.value })} />
                      )}
                      <button type="button" disabled={st.busy} className={`${btn} ${st.confirm ? 'bg-ink text-paper' : ''} disabled:bg-disabled disabled:text-ink2`} onClick={() => reset(room, s)}>
                        {st.confirm ? th.teacher.confirmReset : th.teacher.resetPassword}
                      </button>
                      <button type="button" className={btn} onClick={() => kick(s.id)}>{th.teacher.kickDevice}</button>
                      <button type="button" disabled={st.busy} className={`${btn} border-red text-red ${st.confirmDelete ? 'bg-red text-paper' : ''} disabled:bg-disabled disabled:text-ink2`} onClick={() => remove(s.id)}>
                        {st.confirmDelete ? th.teacher.confirmDeleteStudent : th.teacher.deleteStudent}
                      </button>
                      </>}
                      {(st.note || st.error) && (
                        <p role="status" className={`basis-full text-sm ${st.error ? 'neg' : ''}`}>{st.note ?? st.error}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ))}
      </div>
      <PasswordSlips slips={slips} onClear={() => setSlips([])} />
    </div>
  );
}
