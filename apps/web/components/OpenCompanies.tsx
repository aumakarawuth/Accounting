'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson, type ApiError } from '@/lib/api';
import { th } from '@/i18n/th';
import { defaultEntity, entityBody, entityError, EntityFields } from './EntityFields';

// เปิดบริษัทจำลองให้ห้อง บรรทัดละ 1 ชื่อ: ทุกคนได้ทุกชื่อ หรือคนละ 1 ชื่อแบบสุ่มกระจายเท่ากัน
// กดซ้ำได้ คนที่มีบริษัทแล้วไม่ถูกสร้างซ้ำ (คนเข้าห้องทีหลังได้บริษัทตอนกดครั้งถัดไป)
export function OpenCompanies({ classroomId }: { classroomId: string }) {
  const router = useRouter();
  const id = useId();
  const [name, setName] = useState<string>(th.teacher.companyNameDefault);
  const [mode, setMode] = useState<'practice' | 'submit'>('submit');
  const [oneEach, setOneEach] = useState(false);
  const names = name.split('\n').map((n) => n.trim()).filter(Boolean);
  const [entity, setEntity] = useState(defaultEntity);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="flex flex-wrap items-end gap-3 border border-rule-strong bg-paper p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const bad = entityError(entity);
        if (bad) { setMsg({ ok: false, text: bad }); return; }
        setBusy(true);
        setMsg(null);
        try {
          const r = await postJson<{ created: number; existing: number }>(`/classrooms/${classroomId}/companies`,
            { names, oneEach: names.length > 1 && oneEach, mode, entity: entityBody(entity) });
          setMsg({ ok: true, text: th.teacher.opened(r.created, r.existing) });
          router.refresh();
        } catch (err) {
          setMsg({ ok: false, text: (err as ApiError).message });
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor={id} className="flex min-w-0 flex-1 flex-col gap-1 text-sm max-sm:basis-full">
        {th.teacher.openCompaniesName}
        <textarea id={id} required rows={Math.min(6, Math.max(1, names.length + (name.endsWith('\n') ? 1 : 0)))}
          className="min-h-11 rounded-doc border border-rule-input bg-paper px-3 py-2 text-base" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {names.length > 1 && (
        <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm max-sm:basis-full">{th.teacher.distribute}
          <select value={oneEach ? 'one' : 'all'} onChange={(e) => setOneEach(e.target.value === 'one')} className="h-11 w-full min-w-0 rounded-doc border border-rule-input bg-paper px-2 text-base">
            <option value="all">{th.teacher.distributeAll}</option>
            <option value="one">{th.teacher.distributeOne}</option>
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm max-sm:basis-full">{th.submission.mode}
        <select value={mode} onChange={(e) => setMode(e.target.value as 'practice' | 'submit')} className="h-11 rounded-doc border border-rule-input bg-paper px-2 text-base">
          <option value="submit">{th.submission.modeSubmit}</option>
          <option value="practice">{th.submission.modePractice}</option>
        </select>
      </label>
      <div className="basis-full"><EntityFields value={entity} onChange={setEntity} /></div>
      <button type="submit" disabled={busy} className="min-h-11 rounded-doc bg-ink px-4 font-medium text-paper disabled:bg-disabled disabled:text-ink2">
        {th.teacher.openSubmit}
      </button>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`basis-full text-sm ${msg.ok ? '' : 'neg'}`}>{msg.text}</p>}
    </form>
  );
}
