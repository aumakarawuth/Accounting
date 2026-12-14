import { th } from '@/i18n/th';

// แสดงทันทีที่กดเมนู (แถบบน/เมนูยังอยู่ เพราะ layout ไม่ถูกโหลดใหม่) แทนการค้างหน้าเดิมระหว่างรอเซิร์ฟเวอร์
// มี loading แล้ว Next โหลดล่วงหน้าส่วนนี้ของลิงก์ได้ การกดจึงเปลี่ยนหน้าทันที
export function PageLoading({ className = 'p-4' }: { className?: string }) {
  return (
    <div role="status" aria-live="polite" className={className}>
      <p className="text-[15px] text-ink2">{th.nav.pageLoading}</p>
      <div aria-hidden className="mt-4 space-y-3">
        <div className="h-6 w-1/2 animate-pulse rounded bg-band" />
        <div className="h-4 w-full animate-pulse rounded bg-band" />
        <div className="h-4 w-5/6 animate-pulse rounded bg-band" />
        <div className="h-4 w-2/3 animate-pulse rounded bg-band" />
      </div>
    </div>
  );
}
