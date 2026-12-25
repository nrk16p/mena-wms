import Swal from "sweetalert2"

export function darkOpts(): { background?: string; color?: string } {
  if (typeof document === "undefined") return {}
  if (!document.documentElement.classList.contains("dark")) return {}
  return { background: "#0f1117", color: "#f9fafb" }
}

// กันข้อความจากผู้ใช้ (ชื่อสถานะ / รหัส SKU) ไปเป็น HTML ใน popup
function escHtml(v: string): string {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string)
}

export function swalConfirm(title: string, text?: string) {
  return Swal.fire({
    title,
    text,
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "ยืนยัน",
    cancelButtonText: "ยกเลิก",
    confirmButtonColor: "#ef4444",
    reverseButtons: true,
    ...darkOpts(),
  })
}

export function swalDeleteConfirm(text: string) {
  return swalConfirm("ยืนยันการลบ?", text)
}

export function swalToast(icon: "success" | "error" | "warning" | "info", title: string) {
  return Swal.fire({
    icon,
    title,
    ...darkOpts(),
  })
}

export function swalError(text: string) {
  return Swal.fire({
    icon: "error",
    title: "เกิดข้อผิดพลาด",
    text,
    ...darkOpts(),
  })
}

/** ถามวันที่ (YYYY-MM-DD) — ใช้ตอนลากการ์ดเปลี่ยนสถานะ ต้องบอกวันคาดพ้นขั้นใหม่
 *  min = วันนี้ กันเผลอใส่วันที่ผ่านไปแล้ว · ยกเลิก = ไม่เปลี่ยนสถานะ */
export function swalStageEtaInput(status: string, today: string, preset: string) {
  return Swal.fire<string>({
    title: "คาดว่าจะพ้นเมื่อไหร่?",
    html: `เปลี่ยนเป็นสถานะ <b>${escHtml(status)}</b><br><span style="font-size:.85rem;opacity:.7">ระบุวันที่คาดว่าจะพ้นขั้นนี้ไปขั้นถัดไป</span>`,
    input: "date",
    inputValue: preset,
    inputAttributes: { min: today },
    showCancelButton: true,
    confirmButtonText: "เปลี่ยนสถานะ",
    cancelButtonText: "ยกเลิก",
    confirmButtonColor: "#1B8C4B",
    reverseButtons: true,
    inputValidator: (v) => (v ? null : "กรุณาระบุวันที่"),
    ...darkOpts(),
  })
}

export function swalRejectInput(sku: string) {
  return Swal.fire<string>({
    title: "ปฏิเสธ SKU",
    html: `<code style="font-size:0.8rem;opacity:0.65">${escHtml(sku)}</code>`,
    input: "textarea",
    inputLabel: "เหตุผลการปฏิเสธ (ไม่บังคับ)",
    inputPlaceholder: "เช่น ซ้ำกับ SKU-XXX, ข้อมูลไม่ครบ, ยี่ห้อไม่ถูกต้อง...",
    inputAttributes: { rows: "3" },
    showCancelButton: true,
    confirmButtonText: "ยืนยันปฏิเสธ",
    confirmButtonColor: "#dc2626",
    cancelButtonText: "ยกเลิก",
    reverseButtons: true,
    ...darkOpts(),
  })
}

/** กล่องกรอกข้อความ 1 ช่อง — required = บังคับกรอก (ปุ่มยืนยันไม่ผ่านถ้าว่าง) · คืน value เมื่อกดยืนยัน */
export function swalTextInput(o: { title: string; html?: string; label: string; placeholder?: string; required?: boolean; confirmText: string; danger?: boolean }) {
  return Swal.fire<string>({
    title: o.title,
    html: o.html,
    input: "textarea",
    inputLabel: o.label,
    inputPlaceholder: o.placeholder,
    inputAttributes: { rows: "3", maxlength: "500" },
    inputValidator: o.required ? (v) => (String(v ?? "").trim() ? null : "กรุณาระบุ") : undefined,
    showCancelButton: true,
    confirmButtonText: o.confirmText,
    confirmButtonColor: o.danger ? "#dc2626" : "#0284c7",
    cancelButtonText: "ยกเลิก",
    reverseButtons: true,
    ...darkOpts(),
  })
}
