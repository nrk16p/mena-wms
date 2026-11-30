// lib/ap-dd-sync.ts — ปุ่ม "ดึงใบนี้จาก ATMS" ในช่องค้นหาของ /ap-tracking
// ค้นเลข DD แล้วไม่เจอในฐานเลย = ใบใหม่ที่รอบดึงข้อมูลยังไม่ทัน (light ทุก 4 ชม.) หรือไม่มีใน ATMS จริง
// ปุ่มนี้สั่ง api-ncac pipeline atms_dd_one ดึงใบเดียว (~5-20 วิ) แทนรอบ light ทั้งก้อน (~12 นาที)
// ใช้ร่วมกันทั้ง route และหน้าเว็บ — ไม่ import อะไร

/** เลข DD เต็มใบ เช่น LBDD26111468 · ช่องค้นของ ATMS เป็นแบบขึ้นต้นด้วย จึงรับเฉพาะเลขครบ 8 หลัก */
export const DD_CODE_RX = /^[A-Z]{2}DD\d{8}$/

export function ddCodeOf(q: string): string {
  const c = q.trim().toUpperCase()
  return DD_CODE_RX.test(c) ? c : ""
}

/** กดซ้ำเลขเดิมได้ทุกกี่วินาที — กันคนกดรัวยิง ATMS */
export const DD_SYNC_COOLDOWN_SEC = 30
/** หน้าเว็บรอผลนานสุดเท่านี้ · ปกติจบใน 5-20 วิ (Render cold start อาจกินอีก ~30 วิ) */
export const DD_SYNC_WAIT_SEC = 90

export type DdSyncResult =
  | { status: "exists" }                          // มีในฐานอยู่แล้ว (ดัชนีค้นยังไม่ทันรอบ) — รีเฟรชให้แล้ว
  | { status: "started"; at: string }
  | { status: "busy" }                            // มีคนกำลังดึงใบอื่นอยู่ (ทั้งระบบรันได้ทีละใบ)
  | { status: "running" }                         // ยังไม่จบ
  | { status: "found"; receivedAt?: string }
  | { status: "not_found" }                       // ATMS ก็ไม่มีเลขนี้
  | { status: "error"; error?: string }
