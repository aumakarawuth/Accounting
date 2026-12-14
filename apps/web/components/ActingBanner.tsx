'use client';

import { useState } from 'react';
import { th } from '@/i18n/th';

/** แถบบนสุดระหว่างผู้ดูแลเข้าดูในฐานะครู: เตือนตลอดเวลา และกดกลับเป็นผู้ดูแลได้ทุกหน้า */
export function ActingBanner({ admin, teacher }: { admin: string; teacher: string }) {
  const [busy, setBusy] = useState(false);
  async function stop() {
    setBusy(true);
    await fetch('/api/auth/stop-acting', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    window.location.assign('/admin');
  }
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 bg-red px-4 py-2 text-sm text-paper print:hidden sm:px-6">
      <span className="min-w-0 flex-1">{th.admin.actingBanner(admin, teacher)}</span>
      <button type="button" disabled={busy} onClick={stop} className="min-h-11 rounded-doc border border-paper px-3 font-medium">{th.admin.stopActing}</button>
    </div>
  );
}
