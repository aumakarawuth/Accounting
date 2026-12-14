'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { postJson, type ApiError } from '@/lib/api';
import { th } from '@/i18n/th';
import { PasswordInput } from './PasswordInput';

type Kind = 'student' | 'staff';

// จดจำชื่อผู้ใช้/รหัสนักเรียนในเครื่องนี้ (ไม่เก็บรหัสผ่าน) · เครื่องส่วนกลางเอาเครื่องหมายออกได้
const KEY = 'login:remember';
function readRemembered(): { kind: Kind; identifier: string } | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return v && typeof v.identifier === 'string' ? v : null; } catch { return null; }
}
function writeRemembered(v: { kind: Kind; identifier: string } | null) {
  try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* โหมดส่วนตัว */ }
}

function message(kind: Kind, e: ApiError): string {
  switch (e.code) {
    case 'bad_credentials':
      return (kind === 'student' ? th.login.wrongStudent : th.login.wrongStaff)(Number(e.left), Number(e.lockMinutes));
    case 'locked':
      return (kind === 'student' ? th.login.locked : th.login.lockedStaff)(Number(e.minutes));
    case 'rate_limited':
    case 'ip_limited':
      return th.error.rateLimited(Number(e.retryAfter ?? 60));
    case 'busy':
      return th.login.busy(Number(e.retryAfter ?? 5));
    case 'invalid':
      return kind === 'student' ? th.login.invalidStudent : th.login.invalidEmail;
    default:
      return th.error.server(e.ref ?? '-');
  }
}

/** next: หน้าที่จะกลับไปหลังเข้าสู่ระบบ (ต้องเป็น path ภายใน เช่น /join/ABC234) */
export function LoginForm({ kind, next }: { kind: Kind; next?: string }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(true);
  useEffect(() => {
    // อ่านหลัง hydrate (หน้าเข้าระบบสร้างไว้ล่วงหน้า ไม่มี localStorage ฝั่งเซิร์ฟเวอร์)
    const t = setTimeout(() => {
      const r = readRemembered();
      if (r && r.kind === kind) setIdentifier((cur) => cur || r.identifier);
    }, 0);
    return () => clearTimeout(t);
  }, [kind]);
  const input = 'h-12 w-full rounded-doc border bg-paper px-3 text-base max-sm:h-13';

  return (
    // method=post: ถ้ากดส่งก่อนสคริปต์โหลดเสร็จ (เน็ตช้า) เบราว์เซอร์ส่งแบบ GET → รหัสผ่านไปอยู่ใน URL/ประวัติ/log (พบจาก OWASP ZAP)
    <form
      method="post"
      className="flex w-full flex-col gap-4 px-5 py-6 sm:w-[420px] sm:border sm:border-rule-strong sm:bg-paper sm:px-8 sm:py-7"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const r = await postJson<{ mustChange: boolean }>('/auth/login', { kind, identifier, password });
          writeRemembered(remember ? { kind, identifier: identifier.trim() } : null);
          router.replace(r.mustChange ? '/change-password' : next?.startsWith('/') && !next.startsWith('//') ? next : '/');
          router.refresh();
        } catch (err) {
          setError(message(kind, err as ApiError));
          setBusy(false);
        }
      }}
    >
      <div className="border-b-2 border-ink pb-2.5">
        <h1 className="font-doc text-[22px] font-bold">{kind === 'student' ? th.login.title : th.login.staffTitle}</h1>
        <p className="text-sm text-ink2">{kind === 'student' ? th.login.studentHint : th.login.staffHint}</p>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        {kind === 'student' ? th.login.studentCode : th.login.email}
        <input
          name="identifier"
          className={`${input} ${kind === 'student' ? 'font-num' : ''} ${error ? 'border-red' : 'border-rule-input'}`}
          inputMode={kind === 'student' ? 'numeric' : 'text'}
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          required
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
        />
      </label>
      <PasswordInput
          label={th.login.password}
          name="password"
          className={`${input} ${error ? 'border-red' : 'border-rule-input'}`}
          autoComplete="current-password"
          required
          value={password}
          onChange={setPassword}
        />
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" className="h-5 w-5 text-base" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        {th.login.remember}
      </label>
      {error && <p role="alert" className="neg text-sm">{error}</p>}
      <button type="submit" disabled={busy} className="min-h-12 rounded-doc bg-ink px-5 font-medium text-paper disabled:bg-disabled disabled:text-ink2 max-sm:min-h-13">
        {busy ? th.login.signingIn : th.login.submit}
      </button>
      <p className="border-t border-rule pt-3 text-sm text-ink2">{kind === 'student' ? th.login.forgotStudent : th.login.forgotStaff}</p>
      <a href={kind === 'student' ? '/login/staff' : '/login'} className="flex min-h-11 items-center text-sm underline">
        {kind === 'student' ? th.login.staffLink : th.login.studentLink}
      </a>
    </form>
  );
}
