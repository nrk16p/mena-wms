import type { AtmsProgress, SwLine, SwRequest, SwReturn } from "@/lib/store-withdraw/types"
import type { HubReq, PendingReq } from "./summary-dialog"

// รูปแบบที่ /api/store-withdraw/queue ส่งมาหลัง JSON (วันที่เป็นสตริง ISO)
export type QReturn = Omit<SwReturn, "createdAt" | "atms"> & { createdAt: string; atms: Omit<AtmsProgress, "lastCheckAt" | "startedAt"> & { lastCheckAt: string | null; startedAt: string | null } }
export type QItem = Omit<SwRequest, "createdAt" | "updatedAt" | "returns" | "atms" | "lines" | "summaryDueAt" | "summary" | "settleGroups" | "hubWd" | "hubPr" | "hubIssuedAt" | "hubStatus" | "hubRestoredAt" | "hubWdBusyAt"> & PendingReq & HubReq & {
  atms: QReturn["atms"]
  lines: SwLine[]
  createdAt: string
  updatedAt: string
  returns: QReturn[]
  itemType: "request" | "return"
  attachCount?: number
  return?: QReturn
}
export type QKeyed = { id: number | null; code: string; pick_to: string; user: string; remark: string; created_at: string; approved: boolean }
export type QData = {
  /** HANDED_OUT = Mobile/PM ที่ของออกไปแล้วรอช่างสรุป (ไคลเอนต์เก่าที่ไม่รู้จักช่องนี้ไม่เป็นไร) */
  columns: { NEW: QItem[]; PREPARING: QItem[]; READY: QItem[]; DONE_TODAY: QItem[]; HANDED_OUT?: QItem[] }
  atmsKeyed: QKeyed[]
}
export type LinkStatus = { linked: boolean; atmsUsername?: string; branch?: string }

export const itemKey = (i: QItem) => (i.itemType === "return" && i.return ? `${i.no}:${i.return.rid}` : i.no)

export async function api(url: string, init?: { method?: string; body?: unknown }) {
  let r: Response
  try {
    r = await fetch(url, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    })
  } catch {
    // เน็ตหลุด/เซิร์ฟเวอร์ไม่ตอบ: fetch โยน TypeError ภาษาอังกฤษ ("Failed to fetch") — แปลงเป็นข้อความที่คนหน้างานอ่านรู้เรื่อง
    throw Object.assign(new Error("เชื่อมต่อไม่ได้ เช็กอินเทอร์เน็ตแล้วลองใหม่"), { status: 0 })
  }
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(j.error || "ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง"), { status: r.status })
  return j
}
