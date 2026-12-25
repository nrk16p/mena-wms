"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { Search, Plus, Pencil, Trash2, X, Wrench, Check, ChevronDown, Flag, Table as TableIcon, Copy, Link2, Megaphone, ClipboardList, Maximize2, Minimize2, Factory, Loader2 } from "lucide-react"
import { GarageCombobox, type Garage } from "@/components/garage-combobox"
import { GarageLoadTab } from "@/components/garage-load-tab"
import { RepairLinePanel, type LineBuild, type LineMessage } from "@/components/repair-line-panel"
import type { RepairPlan } from "@/lib/repair-plan"
import { swalConfirm, swalDeleteConfirm, swalToast, swalError } from "@/lib/swal"
import { ImageUpload } from "@/components/image-upload"
import type { SkuImage } from "@/lib/media"
import {
  REPAIR_STATUSES,
  REPAIR_STATUS_VALUES,
  PARTS_STATUSES,
  JOB_TYPE_GARAGE,
  JOB_TYPE_PARTS,
  jobTypeOf,
  isDoneStatus,
  jobStartDate,
  statusesFor,
  doneStatusFor,
  requiredFieldsFor,
  REPAIR_STATUS_SLA_DAYS,
  REPAIR_SLA_NOTE,
  WARRANTY_OPTIONS,
  statusMeta,
  buildRepairSummary,
  buildNoPrByOwner,
  buildDailySummaryText,
  buildNoPrOverviewText,
  buildQuoteWaitText,
  buyerOfFleet,
  BUYERS,
  BUYER_FLEET_HINT,
  QUOTE_WAIT_STATUSES,
  ownerLabel,
  fleetsOfOwner,
  type DailySummary,
  mapUrl,
  compareStage,
  stageEtaRequired,
  validateStageEta,
  validateJobUpdate,
  QUICK_NOTES,
  stageEtaOverdueDays,
  stageOfRepair,
  stageOfNextStep,
  REPAIR_STAGES,
  type RepairExternal,
  type RepairField,
  badDateError, dateYearHint,
} from "@/lib/repair-external"
import { bkkToday, bkkDate as bkkDateOf, daysSince } from "@/lib/bkk-time"

type Mode = "active" | "done"
// สถานะที่เลือกได้ในตัวกรอง (ตัดสถานะปิดงานออก) — แยกต่อประเภทงาน
const ACTIVE_STATUSES       = REPAIR_STATUSES.filter((s) => !isDoneStatus(s.value))
const PARTS_ACTIVE_STATUSES = PARTS_STATUSES.filter((s) => !isDoneStatus(s.value))
// รถซ่อมเสร็จแล้วแต่ยังไม่ได้เปิด PR — กลุ่มที่ต้องไล่ตามเป็นประจำ จึงมีปุ่มคัดลอกรายชื่อของตัวเอง
const DONE_NO_PR_STATUS = "รถเสร็จ(ไม่มี PR)"

// สีทึบต่อสถานะ (progress bar + accent การ์ด kanban)
const BAR_COLORS: Record<string, string> = {
  "แจ้งซ่อมอู่นอก":         "#9ca3af",
  "รถเข้าซ่อมอู่นอก":     "#3b82f6",
  "จัดทำใบเสนอราคา":   "#0891b2",
  "รอใบเสนอราคา":     "#06b6d4",
  "รอ PR":            "#eab308",
  "รอ PR อนุมัติ":      "#f59e0b",
  "ซ่อมไม่มีกำหนด":    "#f97316",
  "ซ่อมมีกำหนดเสร็จ":  "#14b8a6",
  "รถเสร็จ(ไม่มี PR)": "#84cc16",
  "รถเสร็จ":          "#22c55e",
  "รถเสร็จ(เคลมอู่)":  "#6366f1",
  "ชะลองานซ่อม":      "#64748b",
  "รถยุติการซ่อม":    "#e11d48",
  // อะไหล่ลงคัน
  "รอดำเนินการ":      "#9ca3af",
  "สั่งซื้อแล้ว-รอของ": "#f97316",
  "ของถึง-รอลงคัน":   "#14b8a6",
  "ลงคันเสร็จ":       "#22c55e",
}
const barColor = (s: string) => BAR_COLORS[s] ?? "#9ca3af"

// คอลัมน์ตารางโปร่ง (1a): อายุงาน / รถ / อาการ / อู่ / สถานะ·เอกสาร / จัดการ
// 5 คอลัมน์ (ไม่มี "จัดการ" — คลิกแถวเพื่อแก้ไข/ลบจากในฟอร์ม): อายุ | รถ | อาการ+อู่ | สถานะ·เอกสาร | กำหนด
const TABLE_GRID = "110px 1.7fr 2.9fr 2fr 130px"

type Comment = {
  _id: string
  parentId: string | null
  text: string
  /** "update" = อัพเดทงาน (มีสถานะติดมาด้วย) · ไม่มี = ความคิดเห็นเก่าก่อนบังคับสถานะ */
  kind?: string
  status?: string
  statusFrom?: string
  stageEta?: string
  by: string
  byEmail: string
  at: string
  editedAt?: string
  /** server ตัดสินให้: true เมื่อคนที่เปิดหน้าเป็นเจ้าของความคิดเห็นนี้ */
  canEdit?: boolean
}

type LogChange = { field: string; label: string; from: string; to: string }
type LogEntry = {
  _id: string
  action: "create" | "update" | "delete"
  by: string
  byEmail: string
  at: string
  statusChange?: { from: string; to: string }
  changes?: LogChange[]
  /** มีค่า = การเปลี่ยนสถานะนี้มาจาก "อัพเดทงาน" ซึ่งไทม์ไลน์แสดงเป็นการ์ดข้อความอยู่แล้ว */
  noteId?: string
}

type Stats = {
  counts: Record<string, number>
  countsByType?: Record<string, Record<string, number>>
  total: number
  overdue: number
  slaBreached: number
  noPr: number
  /** งานไม่มี PR แยกตามคนสร้าง (ปุ่มต่อคนบนแถบสถานะ) */
  noPrByOwner?: { owner: string; count: number; avgDays: number; maxDays: number }[]
  avgDays: number
  avgByStatus: Record<string, number>
  agingBuckets: { lt8: number; d8_14: number; gte15: number }
  fleetDist: { fleet: string; count: number }[]
  garageDist?: { garage: string; count: number; lt8: number; d8_14: number; gte15: number; maxDays: number; avgDays: number }[]
  garageDupes?: { names: string[]; total: number }[]
}

const EMPTY_STATS: Stats = { counts: {}, total: 0, overdue: 0, slaBreached: 0, noPr: 0, avgDays: 0, avgByStatus: {}, agingBuckets: { lt8: 0, d8_14: 0, gte15: 0 }, fleetDist: [], garageDist: [], garageDupes: [] }

// "วันนี้" ตามเวลาไทย — เรียกทุกครั้งที่ render (ค่าคงที่ระดับ module จะค้างเมื่อเปิดหน้าข้ามวัน)
const todayStr = () => bkkToday()

// ข้อความ error ที่โชว์ผู้ใช้ — เน็ตหลุด/เซิร์ฟเวอร์ไม่ตอบ fetch จะโยน TypeError ภาษาอังกฤษ ("Failed to fetch") ให้ใช้ข้อความไทยแทน
const errText = (e: unknown, fallback: string) =>
  e instanceof TypeError ? "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจเน็ตแล้วลองใหม่อีกครั้ง"
  : e instanceof Error && e.message ? e.message
  : fallback

// คัดลอกข้อความไปคลิปบอร์ด + toast (ข้ามค่าว่าง/"—")
async function copyValue(v: string) {
  const val = (v ?? "").trim()
  if (!val || val === "—") return
  try { await navigator.clipboard.writeText(val); swalToast("success", `คัดลอก ${val} แล้ว`) }
  catch { swalError("คัดลอกไม่สำเร็จ") }
}

const fmtDateTime = (s: string) => {
  if (!s) return "—"
  const d = new Date(s)
  if (isNaN(d.getTime())) return s
  return d.toLocaleString("th-TH", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
}

// แสดงค่าฟิลด์ใน log ให้อ่านง่าย (ว่าง → "(ว่าง)")
const showVal = (v: string) => (v === "" || v == null ? "(ว่าง)" : v)

/* ── ไทม์ไลน์รวม: ประวัติสถานะ · Mena-Next · ความคิดเห็น อยู่เส้นเดียวกัน ──
 * เดิมเป็น 3 กล่องแยก ทำให้ปะติดปะต่อลำดับเหตุการณ์ข้ามระบบไม่ได้
 * เรียงใหม่→เก่า (ข้อความตอบกลับยังเรียงเก่า→ใหม่ใต้ความคิดเห็นหลัก เพราะเป็นบทสนทนา) */
type FeedKind = "status" | "next" | "note"
const FEED_TABS: { id: "all" | FeedKind; label: string }[] = [
  { id: "all",    label: "ทั้งหมด" },
  { id: "status", label: "สถานะ WMS" },
  { id: "next",   label: "Mena-Next" },
  { id: "note",   label: "ความคิดเห็น" },
]
const FEED_DOT: Record<FeedKind, string> = { status: "#1B8C4B", next: "#6366F1", note: "#B07D12" }
const FEED_LABEL: Record<FeedKind, string> = { status: "WMS", next: "Mena-Next", note: "ความคิดเห็น" }
// ไอคอนในหมุดไทม์ไลน์ — แยกตาม f.kind (ละเอียดกว่า FeedKind เพราะ "field" กับ "status" มาจากกลุ่มเดียวกัน)
const FEED_ICON: Record<string, string> = { status: "🔧", field: "✏️", next: "🔗", note: "💬" }
const FEED_TAG: Record<FeedKind, string> = {
  status: "bg-[#ECFDF3] text-[#1B8C4B] dark:bg-emerald-900/25 dark:text-emerald-300",
  next:   "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-900/25 dark:text-indigo-300",
  note:   "bg-[#FDF3DD] text-[#B07D12] dark:bg-amber-900/25 dark:text-amber-300",
}

// จำนวนวันตั้งแต่วันรับแจ้ง → วันนี้ (นับตามปฏิทินไทย ไม่ใช่ช่วง 24 ชม.)
const ageDays = (s: string): number | null => daysSince(s)

// mapUrl ย้ายไป lib/repair-external.ts แล้ว — ข้อความสรุปส่งไลน์ต้องตีความพิกัดแบบเดียวกับหน้าเว็บ

// สีตามช่วงอายุงาน (bucket) สำหรับ pill/ตัวเลข
const agingBucket = (days: number): { text: string; bg: string } =>
  days >= 15 ? { text: "#DC2626", bg: "#FEECEC" } :
  days >= 8  ? { text: "#B07D12", bg: "#FEF7E6" } :
               { text: "#1B8C4B", bg: "#ECFDF3" }

// SLA: เหลือกฎเดียว — "รอ PR" ค้างได้ไม่เกิน 24 ชม. นับจากเวลาที่เข้าสถานะ
// รายการใหม่มี statusSinceAt (เวลาเต็ม) → นับชั่วโมงจริง · รายการเก่ามีแต่วันที่ → ประมาณเป็นวัน×24
const slaInfo = (r: RepairExternal): { hours: number; limitH: number; over: boolean } | null => {
  const limitDays = REPAIR_STATUS_SLA_DAYS[r.status]
  if (!limitDays) return null
  let hours: number
  if (r.statusSinceAt) {
    hours = Math.max(0, Math.floor((Date.now() - Date.parse(r.statusSinceAt)) / 3600000))
  } else {
    const d = ageDays(r.statusSince || jobStartDate(r))
    if (d === null) return null
    hours = d * 24
  }
  const limitH = limitDays * 24
  return { hours, limitH, over: hours > limitH }
}

const EMPTY: Omit<RepairExternal, "_id"> = {
  jobType: JOB_TYPE_GARAGE,
  receivedDate: "", garageInDate: "", dueDate: "", completedDate: "", mrNo: "", symptom: "", plate: "", fleetNo: "",
  driverName: "", driverPhone: "", breakdownLocation: "", cementStatus: "", drivableStatus: "",
  fleet: "", plant: "",
  garage: "", status: REPAIR_STATUS_VALUES[0], waitingQuote: "", prCode: "", poCode: "",
  note: "", repairPrice: 0, warranty: "", quotationDetail: "",
  negotiationScope: "ทั้งหมด", negotiationItem: "",
  offerPrice: 0, negotiatedPrice: 0, offerWarranty: "",
  statusSince: "",
  stageEta: "",
}

// ช่องในฟอร์มที่ผู้ใช้แก้เองได้ — ใช้นับว่า "แก้ไปกี่ช่อง" ก่อนกดอัพเดทงาน
// (สถานะ/วันคาดนับแยก · statusSince ระบบตั้งเอง · รูปแนบอยู่ใน state แยกจาก form)
const FORM_FIELD_KEYS = (Object.keys(EMPTY) as (keyof typeof EMPTY)[])
  .filter((k) => k !== "status" && k !== "stageEta" && k !== "statusSince")
// เทียบด้วย URL ด้วย — PDF ทุกไฟล์ mediaId = 0 ถ้าเทียบแค่ mediaId สลับ PDF แล้วจะไม่ถูกบันทึก
const imagesKey = (a?: SkuImage[]) => JSON.stringify((a ?? []).map((i) => `${i.mediaId}|${i.webpUrl}`))

const fmtNum = (n: number) =>
  (n ?? 0).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// dd/mm/yy (ปีย่อ 2 หลัก) — สำหรับตารางแบบกระชับ
const fmtDateShort = (s: string) => {
  if (!s) return "—"
  const d = new Date(s)
  if (isNaN(d.getTime())) return s
  return d.toLocaleDateString("th-TH", { day: "2-digit", month: "2-digit", year: "2-digit" })
}

// เตือนทันทีใต้ช่องวันที่เมื่อปีผิด (ผู้ใช้ขอ 22/09/2569 หลังเคส F014 ปี 0259 / ใบที่พิมพ์ปี 2569)
// พ.ศ. = สีเหลือง (บันทึกได้ ระบบแปลงให้) · ปีเป็นไปไม่ได้ = สีแดง (บันทึกไม่ได้)
function DateYearHint({ value }: { value: string }) {
  const h = dateYearHint(value)
  if (!h) return null
  return (
    <p className={`mt-1 text-[11.5px] font-semibold leading-snug ${h.tone === "bad" ? "text-rose-600 dark:text-rose-300" : "text-amber-600 dark:text-amber-300"}`}>
      ⚠ {h.text}
    </p>
  )
}
const dateBadCls = (v: string) => (dateYearHint(v)?.tone === "bad" ? " !border-rose-400 ring-1 ring-rose-300" : "")

/** ช่อง PR/PO เก็บได้หลายเลขในสตริงเดียว คั่นด้วย , (ผู้ใช้สั่ง 23/09/2569 ให้ PR มีหลายอันเหมือน PO) */
const splitCodes = (v: string) => v.split(",").map((c) => c.trim()).filter(Boolean)

const inputCls =
  "w-full rounded-[11px] border border-[#E2E8E4] dark:border-white/10 bg-white dark:bg-[#0f1117] px-3 py-2 text-[13px] text-gray-900 dark:text-white placeholder:text-gray-400 focus:border-[#1B8C4B] focus:outline-none focus:ring-1 focus:ring-[#1B8C4B]"
const labelCls = "mb-0.5 block text-[11px] font-medium text-gray-500 dark:text-gray-400"

// สถานะรายวันล่าสุดของรถ (A/B/BA/...) จาก mena-intelligence performance_vehicle_daily
type DailyStatus = { status: string; label: string; group: string; date: string; streak_days?: number; streak_capped?: boolean; last_bba_date?: string | null; back_to_work_date?: string | null }
// ผลวิเคราะห์ความสอดคล้อง งานซ่อม ↔ สถานะรถรายวันจริง
type JobAlert = { kind: "update_needed" | "waiting_real"; text: string; title: string }
const DAILY_GROUP_CLS: Record<string, string> = {
  working: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  repair:  "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
  idle:    "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  unknown: "bg-gray-100 text-gray-500 dark:bg-white/10 dark:text-gray-400",
}

// สถานะงานอู่นอกที่ "รถควรอยู่อู่" — ถ้าสถานะรายวันของรถเป็นกลุ่มทำงาน (A/AX/...) = ข้อมูลขัดแย้ง
// (ไม่รวม "แจ้งซ่อมอู่นอก" เพราะรถอาจยังวิ่งงานอยู่ก่อนเข้าอู่ · ไม่รวมงานอะไหล่ลงคันเพราะรถวิ่งได้ระหว่างรอของ)
const IN_GARAGE_STATUSES = new Set(["รถเข้าซ่อมอู่นอก", "รอใบเสนอราคา", "รอ PR", "ซ่อมไม่มีกำหนด", "ซ่อมมีกำหนดเสร็จ"])

// ── ข้อมูลเทียบจาก /api/repair-external/atms-board (ATMS open-jobs × รถจอดจริง × WMS) ──
const atmsKey = (s: string) => (s ?? "").replace(/[\s.]/g, "").trim().toUpperCase()
type AtmsWmsRef  = { id: string; status: string; mrNo: string; mrMatch: "match" | "mismatch" | "empty" }
type AtmsPending = {
  plate: string; trucknum: string; days: number; since: string; subStatus: string; plant: string
  mrCode: string; mrId: number; step: string; stepAt: string; vendor: string; severity: string
  prAmount: number; expectedDone: string; wms: AtmsWmsRef | null
  /** เฉพาะแถวที่ยังขาด: ใบที่ปิดล่าสุดใน WMS ของคันนี้ (คนละรอบกับ Mena-Next) */
  lastClosed?: AtmsClosedRef
}
type AtmsClosedRef = { id: string; mrNo: string; status: string; closedAt: string; closedBy: string }
/** คนกดตัดคันนี้ออกจากการเทียบชั่วคราว (แย๊กโม่ / ซ่อมเสร็จ) — until = วันสุดท้ายที่ยังตัดอยู่ */
type AtmsSkipRef = { id: string; reason: string; by: string; at: string; until: string }
type AtmsBoard = {
  ok: boolean
  fetchedAt: string
  pending: AtmsPending[]
  missing: AtmsPending[]
  /** Mena-Next ยังขึ้นว่าจอดซ่อม แต่ใบงานรอบเดียวกันใน WMS ปิดไปแล้ว — ไม่นับเป็นขาด */
  closedInWms?: (AtmsPending & { closed: AtmsClosedRef & { matchedBy: "mr" | "since" | "recent" } })[]
  /** กดตัดออกจากการนับชั่วคราว 2 วัน — ไม่อยู่ใน pending/missing */
  skipped?: (AtmsPending & { skip: AtmsSkipRef })[]
  waitingButParked: { id: string; plate: string; fleetNo: string; days: number; since: string; plant: string }[]
  openNotParked: { id: string; plate: string; fleetNo: string; status: string; receivedDate: string; dueDate: string; atmsStep: string }[]
  prFill: { id: string; plate: string; fleetNo: string; status: string; mrCode: string; prCodes: string[]; poCodes: string[]; poEmpty: boolean; mrConflict: boolean; wmsMr: string }[]
  /** ชื่ออู่ใน WMS ไม่ตรงกับ Mena-Next (ทั้งคู่อ้างชื่อ ATMS) — เติม/แก้ตาม Mena-Next ได้ */
  garageFill?: { id: string; plate: string; fleetNo: string; status: string; wmsGarage: string; wmsLinked: boolean; nextGarage: string; kind: "empty" | "spelling" | "different"; hold?: string; mrCode: string; mrConflict: boolean; wmsMr: string }[]
  /** ใบงานที่ยังเปิดอยู่ ผูกอู่กับ ATMS (garageAtmsId) แล้วกี่ใบ */
  garageLinked?: { linked: number; total: number }
  /** รอบนี้ปรับอู่ใน WMS ตาม Mena-Next อัตโนมัติ (MR ตรงกัน) */
  garageFollowed?: { id: string; from: string; to: string }[]
  byKey: Record<string, { parkedDays: number | null; since: string; step: string; stepAt: string; vendor: string; mrCode: string; mrId: number }>
}
// รายการจาก /maintenance-requests (ATMS) — เก็บเฉพาะ field ที่ใช้แสดง timeline
type AtmsTlItem = {
  code?: string
  branch_name?: string
  mechanic_name?: string
  tasks?: { problem?: string; maintenance_type?: string }[]
  purchase_requests?: {
    pr_code?: string; amount?: number; is_approved?: number
    purchase_orders?: { po_code?: string; supplier?: string; received_status?: string }[]
  }[]
  timeline_events?: { kind?: string; source?: string; at?: string; label?: string; action_by?: string; uid?: string }[]
}

/** ระดับการขยาย modal รายละเอียด — เพิ่มทั้งฟอนต์ ระยะห่าง และรูปพร้อมกันด้วย CSS zoom
 *  (ไล่แก้คลาส text-[11px] ทีละจุดในไฟล์ 3,000+ บรรทัดพลาดแน่ และรูป/ระยะห่างก็ไม่โตตาม) */
const MODAL_ZOOMS = [1, 1.15, 1.3, 1.5]
const MODAL_ZOOM_KEY = "repair-external:modal-zoom"
const MODAL_FULL_KEY = "repair-external:modal-full"

export function RepairExternalPage({ mode = "active" }: { mode?: Mode }) {
  const isDone = mode === "done"
  const [rows, setRows]       = useState<RepairExternal[]>([])
  // สถานะรายวันต่อทะเบียน — โหลด batch หลังได้รายการงาน
  const [dailyStatus, setDailyStatus] = useState<Record<string, DailyStatus>>({})
  // กรองเฉพาะรายการสถานะขัดแย้ง (งานซ่อมไม่ปิดแต่รถวิ่งงาน)
  const [conflictOnly, setConflictOnly] = useState(false)
  const [garages, setGarages] = useState<Garage[]>([])
  // ติ๊ก "อัปเดต Mena-Next ด้วย" ในหน้ารายละเอียด — ยิงย้ายอู่หลังบันทึกสำเร็จ
  // ติ๊กไว้ให้ตั้งแต่เปิด (เป้าหมาย: ฝั่งไหนเปลี่ยน อีกฝั่งต้องเปลี่ยนด้วย — ผู้ใช้ 07/10/2569) เอาออกเองได้
  const [pushNext, setPushNext] = useState(true)
  const [garageSyncBusy, setGarageSyncBusy] = useState("")
  // อู่ที่ Mena-Next แสดงตอนเปิดใบงาน — ไว้เทียบก่อนบันทึกว่าระหว่างเปิดฟอร์ม Mena-Next เปลี่ยนไปหรือยัง
  const [nextAtOpen, setNextAtOpen] = useState<string | null>(null)
  const openIdRef = useRef<string | null>(null)
  const [loading, setLoading] = useState(true)

  // ดึงสถานะรายวันของทุกทะเบียนในหน้า (ผ่าน proxy → mena-intelligence, cache 5 นาที) — fail-soft
  useEffect(() => {
    const plates = [...new Set(rows.map((r) => r.plate).filter(Boolean))].slice(0, 100)
    // ไม่มีทะเบียน = ไม่ต้องถาม · ค่าเก่าค้างได้ เพราะอ่านตามทะเบียนของแถวที่แสดงอยู่เท่านั้น
    if (!plates.length) return
    // กันผลรอบเก่ามาทับรอบใหม่ — เปลี่ยนตัวกรองเร็ว ๆ คำตอบกลับมาไม่เรียงลำดับ
    let alive = true
    fetch(`/api/repair-external/daily-status?plates=${encodeURIComponent(plates.join(","))}`)
      .then((res) => res.json())
      .then((d) => { if (alive) setDailyStatus(d?.statuses ?? {}) })
      .catch(() => {})
    return () => { alive = false }
  }, [rows])

  // ── เทียบกับ ATMS + รถจอดจริง (fleet) — โหลดตอนเข้าหน้า cache ฝั่ง server 5 นาที (fail-soft) ──
  const [atms, setAtms]         = useState<AtmsBoard | null>(null)
  const [atmsOpen, setAtmsOpen] = useState(false)
  const loadAtmsBoard = useCallback(() => {
    fetch("/api/repair-external/atms-board")
      .then((res) => res.json())
      .then((d) => { if (d?.ok) setAtms(d) })
      .catch(() => {})
  }, [])
  useEffect(() => { if (!isDone) loadAtmsBoard() }, [isDone, loadAtmsBoard])
  // key เทียบทะเบียน/เบอร์รถ — ตัดช่องว่างและจุด (ให้ตรงกับ normKey ฝั่ง server)
  const atmsOf = (r: RepairExternal) =>
    atms?.byKey[atmsKey(r.plate)] ?? (r.fleetNo ? atms?.byKey[atmsKey(r.fleetNo)] : undefined)

  // ── กรองตามการ์ด "🔧 อู่นอก WMS / Mena-Next" (เช่น 38 / 39) ──
  // 39 = คันที่จอดซ่อมจริง + มีงานอู่นอกเปิดใน Mena-Next · 38 = ในนั้นที่จับคู่กับรายการ WMS ได้
  // ใช้ p.wms.id (= _id ของแถวนี้) ที่ฝั่ง server จับคู่ไว้แล้ว (ทะเบียนก่อน ไม่เจอค่อยเบอร์รถ)
  const nextMatchedIds = useMemo(
    () => new Set((atms?.pending ?? []).map((p) => p.wms?.id).filter(Boolean) as string[]),
    [atms],
  )
  // "" = ไม่กรอง | matched/unmatched = มีคู่ใน Mena-Next มั้ย | same/diff = ขั้นตอนงานตรงกันมั้ย
  const [nextFilter, setNextFilter] = useState<"" | "matched" | "unmatched" | "same" | "diff">("")
  // เฉพาะงานที่เลยวันคาดพ้นขั้นแล้วยังไม่ขยับสถานะ
  const [etaOverdueOnly, setEtaOverdueOnly] = useState(false)
  const etaOverdueOf = (r: RepairExternal) => stageEtaOverdueDays(r, bkkDate())
  // เทียบขั้นตอนงานกับ Mena-Next — "" = เทียบไม่ได้ (ไม่มีคู่ / step ที่ยังไม่รู้จัก / งานอะไหล่ลงคัน)
  const stageCmpOf = (r: RepairExternal): "same" | "diff" | "" => {
    const step = atmsOf(r)?.step ?? ""
    if (!step) return ""
    const c = compareStage(r, step)
    return c === "unknown" ? "" : c
  }
  // เทียบได้เฉพาะงานอู่นอก — atms-board ไม่ครอบคลุมงานอะไหล่ลงคัน
  const nextComparable = (r: RepairExternal) => jobTypeOf(r) !== JOB_TYPE_PARTS

  // ── ยืนยันตรวจเช็คประจำวัน — จดเวลา+ผู้เช็คต่อรายการ badge เขียวเมื่อเช็คแล้ววันนี้ ──
  // วันเวลาไทย (+7) — ใช้ helper กลางจาก lib/bkk-time
  const bkkDate = (iso?: string) => (iso ? bkkDateOf(iso) : bkkToday())
  const checkedToday = (r: RepairExternal) => !!r.lastCheckedAt && bkkDate(r.lastCheckedAt) === bkkDate()
  // สถานะที่ไม่ต้องเช็คประจำวัน — งานแขวนยาว/รอปิดเอกสาร ไม่นับและไม่โชว์ปุ่ม
  const NO_DAILY_CHECK = new Set(["ซ่อมไม่มีกำหนด", "รถเสร็จ(ไม่มี PR)"])
  const needsDailyCheck = (r: RepairExternal) => !isDoneStatus(r.status) && !NO_DAILY_CHECK.has(r.status)
  const [uncheckedOnly, setUncheckedOnly] = useState(false)
  const [checking, setChecking] = useState<string | null>(null)
  async function confirmCheck(r: RepairExternal) {
    setChecking(r._id)
    try {
      const res = await fetch(`/api/repair-external/${r._id}/check`, { method: "POST" })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.ok) throw new Error(d.error || "ยืนยันไม่สำเร็จ")
      const patch = (x: RepairExternal): RepairExternal => ({
        ...x,
        lastCheckedAt: d.lastCheckedAt,
        lastCheckedBy: d.lastCheckedBy,
        dailyChecks: (x.dailyChecks ?? []).some((c) => c.date === d.date)
          ? x.dailyChecks
          : [...(x.dailyChecks ?? []), { date: d.date, by: d.lastCheckedBy, at: d.lastCheckedAt }],
      })
      setRows((rs) => rs.map((x) => (x._id === r._id ? patch(x) : x)))
      setEditRow((er) => (er && er._id === r._id ? patch(er) : er))
      swalToast("success", `✅ เช็คแล้ว — ${r.fleetNo || r.plate}`)
    } catch (e) {
      swalError(errText(e, "ยืนยันไม่สำเร็จ"))
    } finally {
      setChecking(null)
    }
  }

  // filters
  const [q, setQ]               = useState("")
  // deep link: /repair-external?q=<ทะเบียน|เบอร์รถ|MR> — ใช้แชร์ลิงก์ให้ทีมเปิดมาเจอคันนั้นทันที
  useEffect(() => {
    // setState ใน callback ไม่ใช่ตัว effect (กติกา lint ของรีโป)
    const t = setTimeout(() => {
      try {
        const uq = new URLSearchParams(window.location.search).get("q")
        if (uq) setQ(uq)
      } catch { /* ignore */ }
    }, 0)
    return () => clearTimeout(t)
  }, [])
  const [fType, setFType]       = useState("")   // "" = ทั้งหมด | อู่นอก | อะไหล่ลงคัน
  const [fStatus, setFStatus]   = useState("")
  const [fGarage, setFGarage]   = useState("")
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo]     = useState("")

  // ขนาดตัวอักษร/เต็มจอ ของ modal — จอในโรงซ่อมมีหลายขนาด บางเครื่องอ่านตัวเล็กไม่ออก (ผู้ใช้ขอ 25/08/2026)
  // ตั้งค่าไว้แล้วจำข้ามการเปิดรายการถัดไป จะได้ไม่ต้องกดใหม่ทุกใบ
  // อ่านค่าตอน useState ได้เลย ไม่ต้องรอ effect — ฝั่ง server localStorage เป็น undefined จึง throw แล้วตกไป
  // ใช้ค่าเริ่มต้น ส่วนฝั่งเบราว์เซอร์ได้ค่าที่เก็บไว้ · ไม่เกิด hydration mismatch เพราะตอน hydrate modal ยังปิดอยู่
  // (open = false) ปุ่มพวกนี้จึงไม่ถูก render ออกมาให้เทียบกันตั้งแต่แรก
  const [modalZoom, setModalZoom] = useState<number>(() => {
    try { const z = Number(localStorage.getItem(MODAL_ZOOM_KEY)); return MODAL_ZOOMS.includes(z) ? z : 1 }
    catch { return 1 }   // private mode / โดนปิด site data — ใช้ค่าเริ่มต้นไป ไม่ต้องพัง
  })
  const [modalFull, setModalFull] = useState<boolean>(() => {
    try { return localStorage.getItem(MODAL_FULL_KEY) === "1" } catch { return false }
  })
  // เลือกระดับตรง ๆ — เดิมกดเพิ่ม/ลดทีละขั้นแล้วอ่านค่าปัจจุบันจากตัวเลข % ซึ่งบอกไม่ได้ว่ามีกี่ระดับ
  // และไปสุดทางหรือยัง · ชิปเรียงกันเห็นครบทุกระดับพร้อมกัน กดข้ามไปเลยได้
  function pickZoom(next: number) {
    setModalZoom(() => {
      try { localStorage.setItem(MODAL_ZOOM_KEY, String(next)) } catch { /* ไม่บันทึกก็ยังใช้งานรอบนี้ได้ */ }
      return next
    })
  }
  function toggleFull() {
    setModalFull((cur) => {
      try { localStorage.setItem(MODAL_FULL_KEY, cur ? "0" : "1") } catch { /* เหมือนกับ bumpZoom */ }
      return !cur
    })
  }

  // modal
  const [open, setOpen]     = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  // เปิดรายการเดิม = แก้ในหน้าได้เลย แล้วกด "อัพเดทงาน" ครั้งเดียว (ผู้ใช้ขอ 17/09/2026 —
  // เดิมต้องกด แก้ไขข้อมูล → บันทึกการแก้ไข แล้วเปิดหน้าต่างอัพเดทงานแยกอีกรอบ)
  // ข้อความ "เกิดอะไรขึ้น" ของอัพเดทงานในหน้ารายละเอียด
  const [updNote, setUpdNote] = useState("")
  const [form, setForm]     = useState<Omit<RepairExternal, "_id">>(EMPTY)
  // เบอร์โทรอู่ของใบที่เปิดอยู่ — ชุดเดียวกับหน้าหาอู่ /vendors/map (ผู้ใช้สั่ง 22/10/2569)
  // คีย์ = ชื่ออู่ · "" = ไม่มีเบอร์/จับคู่ไม่ได้ · ไม่มีคีย์ = ยังไม่ได้ถาม
  const [garagePhones, setGaragePhones] = useState<Record<string, string>>({})
  const phoneGarage = editId ? (form.garage ?? "").trim() : ""
  useEffect(() => {
    if (!phoneGarage || phoneGarage in garagePhones) return
    const ac = new AbortController()
    // หน่วงนิด กันยิงถี่ตอนเปลี่ยนอู่ในฟอร์ม · setState อยู่ใน callback ไม่ใช่ตัว effect (กติกา lint ของรีโป)
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/garages/phone?name=${encodeURIComponent(phoneGarage)}`, { signal: ac.signal })
        if (!res.ok) return   // โหลดไม่ได้ ≠ ไม่มีเบอร์ — ไม่จำผลไว้ เปิดใบใหม่จะถามอีกรอบ
        const d = await res.json()
        setGaragePhones((m) => ({ ...m, [phoneGarage]: String(d?.phone ?? "").trim() }))
      } catch { /* ถูกยกเลิก/เน็ตพัง — ไม่โชว์เบอร์ ไม่กวนงานหลัก */ }
    }, 250)
    return () => { clearTimeout(t); ac.abort() }
  }, [phoneGarage, garagePhones])
  const [saving, setSaving] = useState(false)
  const [origStatus, setOrigStatus] = useState("")  // สถานะเดิมของรายการ (ล็อกถ้ารถเสร็จ)
  const [editRow, setEditRow] = useState<RepairExternal | null>(null)  // record ที่กำลังแก้ (ใช้กับปุ่มประวัติ/ลบในฟอร์ม)
  const [formImages, setFormImages] = useState<SkuImage[]>([])
  const [formNegImages, setFormNegImages] = useState<SkuImage[]>([])  // หลักฐานการต่อรอง
  const [formQuotImages, setFormQuotImages] = useState<SkuImage[]>([])  // ใบเสนอราคา (PDF/รูป)
  const [vdRef, setVdRef] = useState("")  // วันที่ข้อมูล fleet/plant (จาก vehicle_daily)

  // comments (drawer)
  const [comments, setComments]   = useState<Comment[]>([])
  const [cmtLoading, setCmtLoading] = useState(false)
  const [posting, setPosting]     = useState(false)
  // เหตุผลที่บันทึกไม่สำเร็จ — ค้างไว้ท้ายโมดัล (popup เด้งแล้วหาย จับไม่ทันว่าทำไมโมดัลไม่ปิด)
  const [saveErr, setSaveErr]     = useState<string | null>(null)

  // Timeline ATMS ใน modal (โหลดเมื่อกด) — เฉพาะงานอู่นอก
  const [atmsTl, setAtmsTl]               = useState<AtmsTlItem[] | null>(null)
  const [atmsTlLoading, setAtmsTlLoading] = useState(false)
  const [atmsTlErr, setAtmsTlErr]         = useState("")

  // log drawer
  const [logEntries, setLogEntries] = useState<LogEntry[]>([])
  const [logLoading, setLogLoading] = useState(false)

  // view + สรุปสถานะ
  const [view, setView]   = useState<"table" | "garage">("table")
  // แท็บ "ภาระอู่" อ่านจาก Mena-Next ล้วน ๆ — ตัวกรอง/การ์ดสรุปที่คำนวณจากใบงาน WMS ไม่เกี่ยวจึงซ่อนทั้งหมด
  const showWms = !isDone && view !== "garage"
  // แผนซ่อม: bump เพื่อให้แท็บแผนโหลดใหม่หลังผูกใบงาน · ref เก็บ id แผนที่กำลังแปลงเป็นใบงาน
  const [planRefreshKey, setPlanRefreshKey] = useState(0)
  const planLinkRef = useRef<string | null>(null)
  const [stats, setStats] = useState<Stats>(EMPTY_STATS)

  // ตัวกรอง ฟลีท + ค้างเกิน SLA
  const [fFleet, setFFleet]     = useState("")
  const [fBuyer, setFBuyer]     = useState("")   // ผู้รับผิดชอบฝั่งจัดซื้อ (เนส/ต่าย) — กรองฝั่ง client จากฟลีท
  const [slaOnly, setSlaOnly]   = useState(false)
  const [noPrOnly, setNoPrOnly] = useState(false)
  // ปุ่มคัดลอก "ไม่มี PR" ของคนไหนกำลังโหลดอยู่
  const [lineOpen, setLineOpen]       = useState(false)  // แผงส่งไลน์
  const [moreFilters, setMoreFilters] = useState(false)  // แถวตัวกรองเพิ่มเติม (ยุบไว้)
  const [fleetOptions, setFleetOptions] = useState<string[]>([])

  // เลขรอบของการโหลดรายการ — พิมพ์ค้นหา/เปลี่ยนตัวกรองเร็ว ๆ คำตอบรอบเก่าอาจกลับมาทีหลังแล้วทับผลรอบใหม่
  const loadSeq = useRef(0)
  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    setLoading(true)
    const p = new URLSearchParams()
    p.set("scope", mode)
    if (q)        p.set("q", q)
    if (fType)      p.set("type", fType)
    if (fStatus)    p.set("status", fStatus)
    if (fGarage)    p.set("garage", fGarage)
    if (fFleet)     p.set("fleet", fFleet)
    if (dateFrom) p.set("dateFrom", dateFrom)
    if (dateTo)   p.set("dateTo", dateTo)
    try {
      const res  = await fetch(`/api/repair-external?${p.toString()}`)
      const data = await res.json().catch(() => null)
      if (seq !== loadSeq.current) return
      if (!res.ok) throw new Error(data?.error || "")
      setRows(Array.isArray(data) ? data : [])
    } catch (e) {
      if (seq !== loadSeq.current) return
      swalError(`โหลดรายการไม่สำเร็จ — ${errText(e, "ลองกดรีเฟรชหน้าอีกครั้ง")}`)
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [mode, q, fType, fStatus, fGarage, fFleet, dateFrom, dateTo])

  // ช่องอู่และตัวกรอง = รายชื่อ ATMS เท่านั้น (ชุดเดียวกับ Mena-Next) — ชื่อที่ตั้งเองไม่ขึ้นให้เลือกแล้ว
  // (ผู้ใช้สั่ง 07/10/2569) ใบงานเก่าที่ยังใช้ชื่อเดิมไปจับคู่ที่หน้า /garages
  const loadGarages = useCallback(async () => {
    try {
      const a = await fetch("/api/garages/atms").then((r) => r.json()).catch(() => ({}))
      setGarages((Array.isArray(a?.garages) ? a.garages : [])
        .map((g: { atmsId: number; name: string; type: string }) => ({ _id: String(g.atmsId), name: g.name, type: g.type })))
    } catch { /* ignore */ }
  }, [])

  const loadStats = useCallback(async () => {
    try {
      const res  = await fetch(`/api/repair-external/stats?scope=${mode}${fType ? `&type=${encodeURIComponent(fType)}` : ""}${fBuyer ? `&buyer=${encodeURIComponent(fBuyer)}` : ""}`)
      const data = await res.json()
      // รวมกับค่าว่างก่อน — ถ้า API ตอบมาไม่ครบช่อง (เช่นไม่มี agingBuckets/fleetDist) หน้าจะไม่พัง
      setStats(data && typeof data === "object" && data.counts
        ? { ...EMPTY_STATS, ...data, agingBuckets: { ...EMPTY_STATS.agingBuckets, ...(data.agingBuckets ?? {}) }, fleetDist: Array.isArray(data.fleetDist) ? data.fleetDist : [] }
        : EMPTY_STATS)
    } catch { /* ignore */ }
  }, [mode, fType, fBuyer])

  const loadFleets = useCallback(async () => {
    try {
      const res  = await fetch("/api/vehicle-daily?fleets=1")
      const data = await res.json()
      setFleetOptions(Array.isArray(data) ? data : [])
    } catch { /* ignore */ }
  }, [])

  // เรียกผ่าน setTimeout แบบเดียวกับ load ด้านล่าง — setState อยู่ใน callback ไม่ใช่ตัว effect (กติกา lint ของรีโป)
  useEffect(() => { const t = setTimeout(loadGarages, 0); return () => clearTimeout(t) }, [loadGarages])
  useEffect(() => { const t = setTimeout(loadStats, 0);   return () => clearTimeout(t) }, [loadStats])
  useEffect(() => { const t = setTimeout(loadFleets, 0);  return () => clearTimeout(t) }, [loadFleets])
  // เปิดรายการจากลิงก์แชร์ ?id= (ครั้งเดียวตอนโหลด)
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id")
    if (id) openById(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // เติม ฟลีท/แพล้นท์ อัตโนมัติเมื่อทะเบียนเปลี่ยน (พิมพ์เอง/เลือกก็ได้) — debounce
  // ใบเดิมที่ยังไม่ได้แก้ทะเบียน/เบอร์รถ → เติมเฉพาะช่องที่ว่าง ไม่ทับฟลีท/แพล้นท์ที่บันทึกไว้
  // (เดิมเปิดใบไหนก็ทับด้วยข้อมูลรถวันนี้ ใบที่รถย้ายฟลีทไปแล้วจึงขึ้นว่า "แก้ 1 ช่อง" ทั้งที่ไม่ได้แตะ)
  const savedPlate   = editRow ? (editRow.plate ?? "").trim() : null
  const savedFleetNo = editRow ? (editRow.fleetNo ?? "").trim() : null
  useEffect(() => {
    if (!open || !form.plate.trim()) return
    const keep = savedPlate !== null && form.plate.trim() === savedPlate
    const t = setTimeout(() => fillVehicleDaily(form.plate, keep), 400)
    return () => clearTimeout(t)
  }, [open, form.plate, savedPlate])
  // ค้นหาจากเบอร์รถ → เติมทะเบียน/ฟลีท/แพล้นท์ — debounce
  useEffect(() => {
    if (!open || !form.fleetNo.trim()) return
    const keep = savedFleetNo !== null && form.fleetNo.trim() === savedFleetNo
    const t = setTimeout(() => fillByFleetNo(form.fleetNo, keep), 400)
    return () => clearTimeout(t)
  }, [open, form.fleetNo, savedFleetNo])
  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  async function loadComments(id: string) {
    setCmtLoading(true)
    try {
      const res  = await fetch(`/api/repair-external/${id}/comment`)
      const data = await res.json()
      setComments(Array.isArray(data) ? data : [])
    } catch { setComments([]) } finally { setCmtLoading(false) }
  }
  async function saveComment(commentId: string, text: string): Promise<boolean> {
    const targetId = editId
    if (!targetId || !text.trim()) return false
    setPosting(true)
    try {
      const res = await fetch(`/api/repair-external/${targetId}/comment`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commentId, text: text.trim() }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || "")
      await loadComments(targetId)
      return true
    } catch (e) {
      swalError(errText(e, "แก้ไขความคิดเห็นไม่สำเร็จ"))
      return false
    } finally {
      setPosting(false)
    }
  }

  // ลบความคิดเห็น — ลบข้อความหลักจะพาข้อความตอบกลับไปด้วย จึงบอกจำนวนก่อนยืนยัน
  async function deleteComment(c: Comment) {
    const targetId = editId
    if (!targetId) return
    const replies = comments.filter((r) => r.parentId === c._id).length
    const ok = await swalDeleteConfirm(
      replies > 0 ? `ลบความคิดเห็นนี้ พร้อมข้อความตอบกลับอีก ${replies} ข้อความ?` : "ลบความคิดเห็นนี้?"
    )
    if (!ok.isConfirmed) return
    setPosting(true)
    try {
      const res = await fetch(`/api/repair-external/${targetId}/comment`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commentId: c._id }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || "")
      await loadComments(targetId)
      swalToast("success", "ลบความคิดเห็นแล้ว")
    } catch (e) {
      swalError(errText(e, "ลบความคิดเห็นไม่สำเร็จ"))
    } finally {
      setPosting(false)
    }
  }

  function openAdd() {
    planLinkRef.current = null
    setEditId(null)
    setEditRow(null)
    setFormImages([]); setFormNegImages([]); setFormQuotImages([]); setVdRef(""); setOrigStatus("")
    // ประเภทเริ่มต้นตาม tab ที่กรองอยู่ (เปลี่ยนได้ใน step 1)
    const jt = fType === JOB_TYPE_PARTS ? JOB_TYPE_PARTS : JOB_TYPE_GARAGE
    setForm({
      ...EMPTY,
      jobType: jt,
      receivedDate: bkkToday(),
      status: isDone ? doneStatusFor(jt) : statusesFor(jt)[0].value,
    })
    setOpen(true)
  }

  // "รถเข้าอู่แล้ว" จากแผนเข้าซ่อม — หลังบันทึกสำเร็จ save() จะ PATCH ผูก linkedRepairId
  // กลับไปที่แผนและเปลี่ยนสถานะแผนเป็น "เข้าอู่แล้ว" ผ่าน planLinkRef
  // · แผนที่ผูกใบงานเดิม → เปิดแก้ใบงานนั้น (สร้างใหม่ไม่ได้ — ติดกฎกันซ้ำ 1 งาน active/คัน)
  // · แผนลอย → สร้างใบงานใหม่ prefill จากแผน
  async function openAddFromPlan(p: RepairPlan) {
    const today = bkkToday()
    if (p.linkedRepairId) {
      try {
        const res = await fetch(`/api/repair-external/${p.linkedRepairId}`)
        if (!res.ok) throw new Error()
        const job: RepairExternal = await res.json()
        if (isDoneStatus(job.status)) { swalError("ใบงานที่ผูกกับแผนนี้ปิดงานไปแล้ว"); return }
        openEdit(job)
        planLinkRef.current = p._id  // ต้องตั้งหลัง openEdit (openEdit ล้างค่า ref)
        setForm((f) => ({
          ...f,
          status: f.status === REPAIR_STATUS_VALUES[0] ? "รถเข้าซ่อมอู่นอก" : f.status,
          garageInDate: f.garageInDate || today,
          garage: f.garage || p.garage,
        }))
      } catch { swalError("ไม่พบใบงานที่ผูกกับแผนนี้") }
      return
    }
    planLinkRef.current = p._id
    setEditId(null)
    setEditRow(null)
    setFormImages([]); setFormNegImages([]); setFormQuotImages([]); setVdRef(""); setOrigStatus("")
    setForm({
      ...EMPTY,
      jobType: JOB_TYPE_GARAGE,
      plate: p.plate,
      fleetNo: p.fleetNo,
      symptom: p.repairItems,
      garage: p.garage,
      note: p.note,
      receivedDate: today,
      garageInDate: today,
      dueDate: p.plannedOutDate || "",
      status: "รถเข้าซ่อมอู่นอก",
    })
    setOpen(true)
  }

  // สร้างรายการใหม่จากงานอู่นอกใน ATMS ที่ยังไม่มีในระบบ — prefill จากข้อมูลจริง (คนตรวจแล้วกดบันทึกเอง)
  function openAddFromAtms(m: AtmsPending) {
    planLinkRef.current = null
    setEditId(null)
    setEditRow(null)
    setFormImages([]); setFormNegImages([]); setFormQuotImages([]); setVdRef(""); setOrigStatus("")
    const today = bkkToday()
    setForm({
      ...EMPTY,
      jobType: JOB_TYPE_GARAGE,
      plate: m.plate,
      fleetNo: m.trucknum,
      mrNo: m.mrCode,
      garage: m.vendor,
      plant: m.plant,
      receivedDate: m.since || today,
      garageInDate: m.since || today,   // รถจอดอยู่อู่แล้ว → เข้าอู่ตั้งแต่วันเริ่มจอด
      dueDate: m.expectedDone || "",
      status: "รถเข้าซ่อมอู่นอก",
    })
    setOpen(true)
  }

  // ตัดคันที่ขาดออกจากการนับชั่วคราว 2 วัน — งานแย๊กโม่ หรือซ่อมเสร็จแล้วแต่ Mena-Next ยังขึ้นจอด
  const [skipBusy, setSkipBusy] = useState("")
  async function skipFromAtms(m: AtmsPending, reason: "แย๊กโม่" | "ซ่อมเสร็จ") {
    const name = m.trucknum || m.plate
    const r = await swalConfirm(
      `${name}: ${reason} — ตัดออกจากการนับ 2 วัน?`,
      "ไม่นับว่าขาดในระบบ 2 วัน ถ้าพ้นแล้ว Mena-Next ยังขึ้นว่าจอดซ่อมอยู่ จะกลับมาอยู่ในรายการขาดอีก (MR เปลี่ยน = รอบใหม่ กลับมาทันที)",
    )
    if (!r.isConfirmed) return
    setSkipBusy(m.plate)
    try {
      const res = await fetch("/api/repair-external/atms-board/skip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plate: m.plate, trucknum: m.trucknum, mrCode: m.mrCode, since: m.since, reason }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.ok) throw new Error(d.error || "บันทึกไม่สำเร็จ")
      swalToast("success", `ตัด ${name} (${reason}) ถึง ${fmtDateShort(d.until)}`)
      loadAtmsBoard()
    } catch (e) {
      swalError(errText(e, "บันทึกไม่สำเร็จ"))
    } finally {
      setSkipBusy("")
    }
  }
  async function cancelSkip(m: AtmsPending & { skip: AtmsSkipRef }) {
    const name = m.trucknum || m.plate
    const r = await swalConfirm(`ยกเลิกการตัด ${name}?`, "คันนี้จะกลับไปนับว่าขาดในระบบทันที")
    if (!r.isConfirmed) return
    setSkipBusy(m.plate)
    try {
      const res = await fetch(`/api/repair-external/atms-board/skip?id=${encodeURIComponent(m.skip.id)}`, { method: "DELETE" })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.ok) throw new Error(d.error || "ยกเลิกไม่สำเร็จ")
      swalToast("success", `${name} กลับมานับแล้ว`)
      loadAtmsBoard()
    } catch (e) {
      swalError(errText(e, "ยกเลิกไม่สำเร็จ"))
    } finally {
      setSkipBusy("")
    }
  }

  // เปิดแก้ไขรายการพร้อมเติม mrNo จาก ATMS (กรณี WMS ไม่มี MR หรือ MR ไม่ตรง) — คนตรวจแล้วกดบันทึกเอง
  function openEditFillMr(wmsId: string, mrCode: string) {
    const r = rows.find((x) => x._id === wmsId)
    if (!r) { swalError("ไม่พบรายการในหน้านี้ — ลองล้างตัวกรองก่อน"); return }
    openEdit(r)
    setForm((f) => ({ ...f, mrNo: mrCode }))
  }

  // เปิดแก้ไขพร้อมเติม PR (และ PO ถ้ายังว่าง) จาก purchase_links ของ ATMS — คนตรวจแล้วกดบันทึกเอง
  function openEditFillPr(p: AtmsBoard["prFill"][number]) {
    const r = rows.find((x) => x._id === p.id)
    if (!r) { swalError("ไม่พบรายการในหน้านี้ — ลองล้างตัวกรองก่อน"); return }
    openEdit(r)
    setForm((f) => ({
      ...f,
      prCode: f.prCode?.trim() ? f.prCode : p.prCodes.join(","),
      poCode: f.poCode?.trim() ? f.poCode : p.poCodes.join(","),
      mrNo:   f.mrNo?.trim()   ? f.mrNo   : p.mrCode,
    }))
  }

  // เปลี่ยนประเภทงานในฟอร์ม (เฉพาะตอนสร้างใหม่) — รีเซ็ตสถานะเป็นขั้นแรกของ workflow ประเภทนั้น
  function setJobType(jt: string) {
    setForm((f) => ({ ...f, jobType: jt, status: isDone ? doneStatusFor(jt) : statusesFor(jt)[0].value }))
  }
  // เปิดแก้ไขพร้อมเติมอู่ตาม Mena-Next (กรณี MR คนละใบ ต้องให้คนตรวจก่อน) — คนกดบันทึกเอง
  function openEditFillGarage(p: NonNullable<AtmsBoard["garageFill"]>[number]) {
    const r = rows.find((x) => x._id === p.id)
    if (!r) { swalError("ไม่พบรายการในหน้านี้ — ลองล้างตัวกรองก่อน"); return }
    openEdit(r)
    setForm((f) => ({ ...f, garage: p.nextGarage }))
  }

  // ใช้ชื่ออู่ตาม Mena-Next/ATMS กับใบงาน (ทีละใบ หรือทั้งหมดที่ MR ไม่ขัดกัน) — server หาคู่เองจาก Mena-Next
  async function syncGarageFromNext(ids: string[], label: string) {
    if (!ids.length) return
    if (ids.length > 1) {
      const r = await swalConfirm(`ใช้ชื่ออู่ตาม Mena-Next ${ids.length} ใบ?`, "เปลี่ยนชื่ออู่ในใบงาน WMS ให้ตรงกับ Mena-Next (ชื่อตาม ATMS) · บันทึกในประวัติของแต่ละใบ")
      if (!r.isConfirmed) return
    }
    setGarageSyncBusy(label)
    try {
      const res = await fetch("/api/repair-external/garage-sync", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.ok) throw new Error(d.error || "อัปเดตชื่ออู่ไม่สำเร็จ")
      const skip = (d.skipped ?? []) as { id: string; reason: string }[]
      swalToast(d.updated ? "success" : "info", `อัปเดตชื่ออู่ ${d.updated} ใบ${skip.length ? ` · ข้าม ${skip.length} (${skip[0].reason})` : ""}`)
      load(); loadAtmsBoard()
    } catch (e) {
      swalError(errText(e, "อัปเดตชื่ออู่ไม่สำเร็จ"))
    } finally {
      setGarageSyncBusy("")
    }
  }

  function openEdit(r: RepairExternal) {
    planLinkRef.current = null
    setPushNext(true)
    setEditId(r._id)
    setEditRow(r)
    setUpdNote("")
    setFormImages(r.images ?? []); setFormNegImages(r.negotiationImages ?? []); setFormQuotImages(r.quotationImages ?? []); setVdRef(""); setOrigStatus(r.status)
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { _id, ...rest } = r
    setForm({ ...EMPTY, ...rest })
    setComments([])
    setSaveErr(null)
    setAtmsTl(null); setAtmsTlErr("")
    loadComments(r._id)
    loadLog(r)
    // ดึง Mena-Next ให้เลย ไม่ต้องรอกดปุ่ม — fail-soft ถ้า ATMS ล่มก็ยังเปิดฟอร์มได้ปกติ
    if (jobTypeOf(r) !== JOB_TYPE_PARTS) loadAtmsTimeline(r)
    openIdRef.current = r._id
    setNextAtOpen(null)
    if (jobTypeOf(r) !== JOB_TYPE_PARTS && r.mrNo?.trim()) void syncGarageOnOpen(r)
    setOpen(true)
  }

  // เปิดใบงาน → อ่านอู่ปัจจุบันใน Mena-Next ของใบนี้ (สด) · ต่างกัน = ปรับ WMS ตาม Mena-Next ทันที (กติกาเดียวกับรอบ sync)
  // ผู้ใช้จึงไม่เห็นอู่เก่าเลย แม้รอบ sync 2 นาทียังไม่มาถึง · ไม่แตะช่องอู่ถ้าผู้ใช้เริ่มแก้ไปแล้ว
  async function syncGarageOnOpen(r: RepairExternal) {
    try {
      const d = await fetch(`/api/repair-external/${r._id}/next-garage?apply=1`).then((x) => x.json())
      if (openIdRef.current !== r._id || !d?.ok || !d.found) return
      setNextAtOpen(d.nextVendor)
      if (d.applied) {
        setEditRow((prev) => (prev && prev._id === r._id ? { ...prev, garage: d.garage } : prev))
        setForm((f) => (f.garage === r.garage ? { ...f, garage: d.garage } : f))
        swalToast("info", `Mena-Next เปลี่ยนอู่เป็น “${d.garage}” — อัปเดตใบงานให้แล้ว`)
        load()
      }
    } catch { /* อ่าน Mena-Next ไม่ได้ — เปิดฟอร์มต่อได้ตามปกติ */ }
  }

  // โหลด timeline ATMS ของคันนี้ (ปีปัจจุบัน + mr_id ถ้ารู้)
  // รับ record มาได้ เพราะตอนเรียกจาก openEdit ค่าใน form ยังไม่ทันอัปเดต
  async function loadAtmsTimeline(rec?: RepairExternal) {
    const plate = (rec?.plate ?? form.plate).trim()
    if (!plate) return
    setAtmsTlLoading(true); setAtmsTlErr("")
    try {
      const src = rec ?? editRow
      const a = src ? atmsOf(src) : undefined
      const p = new URLSearchParams({ plate })
      if (a?.mrId) p.set("mr", String(a.mrId))
      const res = await fetch(`/api/repair-external/atms-timeline?${p.toString()}`)
      // ตอบกลับเป็นหน้า HTML (เช่น 502) → json() พัง ได้ข้อความอังกฤษดิบ ๆ — ใช้ข้อความไทยแทน
      const d = await res.json().catch(() => null)
      if (!d?.ok) throw new Error(d?.error || "Mena-Next ไม่ตอบ ลองใหม่อีกครั้ง")
      setAtmsTl(d.data?.items ?? [])
    } catch (e) {
      setAtmsTlErr(errText(e, "Mena-Next ไม่ตอบ ลองใหม่อีกครั้ง"))
    } finally {
      setAtmsTlLoading(false)
    }
  }

  // เปิดรายการจากลิงก์แชร์ (?id=) — ดึงรายการเดียวแล้วเปิดหน้าแก้ไข
  async function openById(id: string) {
    try {
      const res = await fetch(`/api/repair-external/${id}`)
      // ลิงก์แชร์ของใบที่ถูกลบ/พิมพ์ id ผิด — เดิมเงียบหาย ผู้ใช้ไม่รู้ว่าทำไมไม่เปิด
      if (res.status === 404 || res.status === 400) { swalError("ไม่พบรายการนี้ — อาจถูกลบไปแล้ว หรือลิงก์ไม่ครบ"); return }
      if (!res.ok) throw new Error()
      const r = await res.json()
      if (r?._id) openEdit(r)
    } catch {
      // เดิมเงียบ — หลังอัพเดทงานแล้วดึงใบใหม่ไม่ได้ ผู้ใช้ไม่รู้ว่าที่เห็นอยู่เป็นค่าเก่า
      swalError("เปิดรายการไม่สำเร็จ ลองกดใหม่อีกครั้ง")
    }
  }

  // เติม ฟลีท/แพล้นท์ จาก atms.vehicle_daily ตามทะเบียน
  // keep = ใบเดิมที่ทะเบียนยังเหมือนที่บันทึกไว้ → เติมเฉพาะช่องว่าง
  async function fillVehicleDaily(plate: string, keep = false) {
    if (!plate.trim()) return
    try {
      const res = await fetch(`/api/vehicle-daily?plate=${encodeURIComponent(plate.trim())}`)
      if (!res.ok) return
      const d   = await res.json()
      if (d && (d.fleet || d.plant)) {
        setForm((f) => ({
          ...f,
          fleet: keep ? (f.fleet || d.fleet || "") : (d.fleet || f.fleet),
          plant: keep ? (f.plant || d.plant || "") : (d.plant || f.plant),
          ...(d.fleetNo && !f.fleetNo ? { fleetNo: d.fleetNo } : {}),
        }))
        setVdRef(d.date || "")
      } else {
        setVdRef("")
      }
    } catch { /* ignore */ }
  }

  // ค้นหาจาก "เบอร์รถ" → เติมทะเบียน/ฟลีท/แพล้นท์
  async function fillByFleetNo(fleetNo: string, keep = false) {
    if (!fleetNo.trim()) return
    try {
      const res = await fetch(`/api/vehicle-daily?fleetNo=${encodeURIComponent(fleetNo.trim())}`)
      if (!res.ok) return
      const d   = await res.json()
      if (d && (d.plate || d.fleet || d.plant)) {
        setForm((f) => ({
          ...f,
          fleet: keep ? (f.fleet || d.fleet || "") : (d.fleet || f.fleet),
          plant: keep ? (f.plant || d.plant || "") : (d.plant || f.plant),
          ...(d.plate && !f.plate ? { plate: d.plate } : {}),
        }))
        setVdRef(d.date || "")
      }
    } catch { /* ignore */ }
  }

  // ตัวเลขของรายงานประจำวัน — ดึงสดทุกครั้งที่กด ใช้ร่วมกันสองข้อความ (สรุป / ไม่มี PR)
  async function loadDailySummary(): Promise<DailySummary> {
    try {
      const res = await fetch("/api/repair-external/daily-summary")
      if (!res.ok) throw new Error()
      return await res.json()
    } catch { throw new Error("โหลดข้อมูลสรุปไม่สำเร็จ") }
  }

  // รายงานสรุปประจำวัน (ข้อความส่งไลน์)
  async function buildDailyReportText(): Promise<LineBuild> {
    if (typeof window === "undefined") return { empty: "เปิดบนเบราว์เซอร์เพื่อสร้างข้อความ" }
    return { text: buildDailySummaryText(await loadDailySummary(), { origin: window.location.origin }) }
  }

  // รายชื่อรถที่ยังไม่มี PR ทั้งหมด — ข้อความแยกจากรายงานสรุป (ผู้ใช้ขอให้ส่งคนละข้อความ)
  async function buildNoPrOverview(): Promise<LineBuild> {
    if (typeof window === "undefined") return { empty: "เปิดบนเบราว์เซอร์เพื่อสร้างข้อความ" }
    return { text: buildNoPrOverviewText(await loadDailySummary(), { origin: window.location.origin }) }
  }

  // รถรอราคา แยกคนจัดซื้อ → ฟลีท (buyer ว่าง = ทุกคน) — ชุดเดียวกับบรรทัด "รอราคา" ของรายงาน
  async function buildQuoteWait(buyer?: string): Promise<LineBuild> {
    if (typeof window === "undefined") return { empty: "เปิดบนเบราว์เซอร์เพื่อสร้างข้อความ" }
    return { text: buildQuoteWaitText(await loadDailySummary(), { origin: window.location.origin, buyer }) }
  }

  // คัดลอกรายชื่อรถที่ซ่อมเสร็จแล้วแต่ยังไม่มี PR (ส่งไลน์ให้ไปเปิด PR)
  // ยิง API ใหม่ทุกครั้ง ไม่อ่านจาก rows บนจอ — rows ถูกกรองมาจากเซิร์ฟเวอร์ตามตัวกรองที่ตั้งค้างไว้
  // ถ้าตอนนั้นกรองสถานะอื่นอยู่จะได้ 0 คัน ทั้งที่การ์ดข้าง ๆ ยังโชว์จำนวนจริง
  async function buildDoneNoPrText(): Promise<LineBuild> {
    let list: RepairExternal[] = []
    try {
      const p   = new URLSearchParams({ scope: "active", status: DONE_NO_PR_STATUS })
      const res = await fetch(`/api/repair-external?${p.toString()}`)
      // โหลดพัง ≠ ไม่มีรถค้าง — เดิมได้ข้อความ "ไม่มี… 🎉" ทั้งที่ยังไม่รู้ผลจริง
      if (!res.ok) throw new Error()
      const d   = await res.json()
      list = Array.isArray(d) ? d : []
    } catch { throw new Error("โหลดข้อมูลไม่สำเร็จ") }
    if (!list.length) return { empty: `ตอนนี้ไม่มี${DONE_NO_PR_STATUS} 🎉` }

    const ages = list.map((r) => ageDays(jobStartDate(r))).filter((d): d is number => d !== null)
    const avg  = ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 0
    const lines: string[] = [
      `${statusMeta(DONE_NO_PR_STATUS).emoji} ${DONE_NO_PR_STATUS} — ${list.length} คัน (เฉลี่ย ${avg} วัน)`,
      "━━━━━━━━━━━━━━",
    ]
    list.forEach((r, i) => {
      const sla = slaInfo(r)
      const age = ageDays(jobStartDate(r))
      lines.push(`${i + 1}. 🚚 ${r.plate || "-"}${r.fleetNo ? ` (${r.fleetNo})` : ""}${r.fleet ? ` · ${r.fleet}` : ""}`)
      // อาการพิมพ์ขึ้นบรรทัดใหม่ได้ — ยุบเป็นบรรทัดเดียว ไม่งั้นเลขลำดับในไลน์เหลื่อมกันทั้งก้อน
      if (r.symptom) lines.push(`   🔧 ${r.symptom.replace(/\s*\n+\s*/g, " / ")}`)
      const meta: string[] = []
      if (r.garage) meta.push(`🏭 ${r.garage}`)
      if (age !== null) meta.push(`🕐 ${age} วัน`)
      if (r.dueDate) meta.push(`📅 ${fmtDateShort(r.dueDate)}`)
      if (sla?.over) meta.push(`⏱️ รอ PR ค้าง ${sla.hours} ชม. (เกิน 24 ชม.)`)
      if (meta.length) lines.push(`   ${meta.join("  ")}`)
      const doc: string[] = []
      if (r.prCode) doc.push(`PR ${splitCodes(r.prCode).join(", ")}`)
      else doc.push("⚠ ยังไม่มี PR")
      if (r.poCode) doc.push(`PO ${splitCodes(r.poCode).join(", ")}`)
      if (r.repairPrice > 0) doc.push(`💰 ${fmtNum(r.repairPrice)}`)
      if (doc.length) lines.push(`   ${doc.join("  ")}`)
    })
    return { text: lines.join("\n") }
  }

  // งานที่ยังไม่มี PR ของคนสร้างคนนี้ → คัดลอกส่งไลน์ (ปุ่มต่อคนบนแถบสถานะ · รวมทุกคนยาวเกินข้อความเดียว)
  // ดึงรายการสดตอนกด ขอบเขตเดียวกับตัวเลขใน dropdown (งานยังไม่ปิด + ประเภทที่เลือก) ไม่ขึ้นกับตัวกรองอื่นบนจอ
  // /no-pr เติมวันที่ PR ถูกลบครั้งล่าสุดมาให้ — นับ "ไม่มี PR กี่วัน" ได้ถูก
  async function buildNoPrText(owner: string): Promise<LineBuild> {
    let d: unknown
    try {
      const p = new URLSearchParams()
      if (fType) p.set("type", fType)
      const res = await fetch(`/api/repair-external/no-pr?${p.toString()}`)
      if (!res.ok) throw new Error()
      d = await res.json()
    } catch { throw new Error("โหลดข้อมูลไม่สำเร็จ") }
    const g = buildNoPrByOwner(Array.isArray(d) ? d : [], { today: bkkToday(), origin: window.location.origin })
      .find((x) => x.creator === owner)
    // คนนี้เคลียร์ PR ครบระหว่างที่หน้าเปิดอยู่ — ตัวเลขบนแผงยังเป็นของรอบก่อน จึงรีเฟรชสรุปให้
    if (!g) { loadStats(); return { empty: `${ownerLabel(owner)} ไม่มีงานค้าง PR แล้ว 🎉` } }
    return { text: g.text }
  }

  // คัดลอกข้อความ "ตามงาน" (ส่งไลน์) — ใช้ข้อมูลรถจอดจริง (fleet) + ATMS ถ้าดึงได้
  // 🔴 = รถจอดจริงแล้วแต่ WMS ยัง "แจ้งซ่อมอู่นอก" · 🟢 = WMS ว่ายังซ่อมแต่รถไม่จอดแล้ว · 🆕 = งาน ATMS ที่ยังไม่มีในระบบ
  async function buildFollowUpReal(): Promise<LineBuild | null> {
    if (typeof window === "undefined") return null
    let b: AtmsBoard
    try {
      const res = await fetch("/api/repair-external/atms-board")
      const d = await res.json()
      if (!d?.ok) return null   // เทียบไม่ได้ → ให้ผู้เรียกไปใช้เกณฑ์สำรอง
      b = d as AtmsBoard
      setAtms(b)
    } catch { return null }

    const fmtThaiDay = (s: string) => {
      const d = new Date(s)
      return isNaN(d.getTime()) ? s : d.toLocaleDateString("th-TH", { day: "numeric", month: "short" })
    }
    const total = b.waitingButParked.length + b.openNotParked.length + b.missing.length
    if (!total) return { empty: "สถานะตรงกันหมด ไม่มีงานที่ต้องตามตอนนี้ 🎉" }

    const linkOf = (v: string) => `${window.location.origin}/repair-external?q=${encodeURIComponent(v)}`
    const lines: string[] = [`📢 งานซ่อมอู่นอก ${total} รายการ สถานะในระบบไม่ตรงกับรถจริงครับ (เช็คกับข้อมูลรถจอดจริง ${fmtThaiDay(b.fetchedAt.slice(0, 10))})`]
    let n = 0
    if (b.waitingButParked.length) {
      lines.push("", `🔴 ${b.waitingButParked.length} คันนี้ รถจอดอยู่อู่แล้ว แต่ในระบบยังเขียนว่า "แจ้งซ่อมอู่นอก"`, "→ ฝากกดเข้าไปเปลี่ยนสถานะให้ตรงหน่อยครับ", "")
      for (const w of [...b.waitingButParked].sort((a, x) => x.days - a.days)) {
        lines.push(`${++n}. ${w.fleetNo || w.plate} — จอดมา ${w.days} วัน${w.days >= 45 ? "‼️" : ""}${w.plant ? ` (${w.plant})` : ""}`)
        lines.push(linkOf(w.fleetNo || w.plate))
      }
    }
    if (b.openNotParked.length) {
      lines.push("", `🟢 ${b.openNotParked.length} คันนี้ ไม่อยู่ในรายการรถจอดซ่อมแล้ว แต่งานยังไม่ได้ปิด`, "→ รบกวนเช็คว่าออกอู่จริงไหม ถ้าซ่อมเสร็จแล้วฝากปิดงานด้วยครับ (ใส่วันเสร็จ = วันที่ออกอู่)", "")
      for (const w of b.openNotParked) {
        const done = w.atmsStep === "รถซ่อมเสร็จสิ้น" ? " (Mena-Next ปิดว่าเสร็จสิ้นแล้ว)" : ""
        lines.push(`${++n}. ${w.fleetNo || w.plate} — สถานะค้างที่ "${w.status}"${done}`)
        lines.push(linkOf(w.fleetNo || w.plate))
      }
    }
    if (b.missing.length) {
      lines.push("", `🆕 ${b.missing.length} คันนี้ จอดซ่อมอู่นอกอยู่จริง แต่ยังไม่มีรายการในระบบเลย`, "→ ฝากเปิดรายการในระบบด้วยครับ (มีปุ่มสร้างอัตโนมัติในแถบเทียบ Mena-Next)", "")
      for (const m of b.missing) {
        lines.push(`${++n}. ${m.trucknum || m.plate} — จอดมา ${m.days} วัน${m.days >= 45 ? "‼️" : ""} ${m.mrCode}${m.vendor ? ` (${m.vendor})` : ""}`)
      }
    }
    lines.push("", "📌 กดลิงก์ → เจอรถคันนั้นเลย → กดที่รายการ → แก้สถานะ → บันทึก จบ", "ขอบคุณครับ 🙏")
    return { text: lines.join("\n") }
  }

  // fallback เดิม (ใช้เมื่อ API เทียบล่ม) — 🔴 = ค้างสถานะแรกของ workflow · 🟢 = เลยกำหนดเสร็จ
  async function buildFollowUpText(): Promise<LineBuild> {
    if (typeof window === "undefined") return { empty: "เปิดบนเบราว์เซอร์เพื่อสร้างข้อความ" }
    const real = await buildFollowUpReal()
    if (real) return real
    let list: RepairExternal[] = []
    try {
      const p = new URLSearchParams({ scope: "active" })
      if (fType) p.set("type", fType)
      const res  = await fetch(`/api/repair-external?${p.toString()}`)
      if (!res.ok) throw new Error()
      const data = await res.json()
      list = Array.isArray(data) ? data : []
    } catch { throw new Error("โหลดข้อมูลไม่สำเร็จ") }

    // วันนี้ตามเวลาไทย — เดิมใช้นาฬิกาเครื่อง เครื่องที่ตั้งโซนเวลาอื่นจะนับ "เลยกำหนด" คลาดไปหนึ่งวัน
    const today = bkkToday()
    const fmtThaiDay = (s: string) => {
      const d = new Date(s)
      return isNaN(d.getTime()) ? s : d.toLocaleDateString("th-TH", { day: "numeric", month: "short" })
    }
    const red = list
      .filter((r) => r.status === statusesFor(jobTypeOf(r))[0].value)
      .sort((a, b) => (ageDays(jobStartDate(b)) ?? 0) - (ageDays(jobStartDate(a)) ?? 0))
    const green = list
      .filter((r) => !red.includes(r) && r.dueDate && r.dueDate < today)
      .sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1))
    if (!red.length && !green.length) return { empty: "ไม่มีงานที่ต้องตามตอนนี้ 🎉" }

    const keyOf  = (r: RepairExternal) => r.fleetNo?.trim() || r.plate || "-"
    const linkOf = (r: RepairExternal) => `${window.location.origin}/repair-external?q=${encodeURIComponent(keyOf(r))}`
    const lines: string[] = [`📢 งานซ่อม ${red.length + green.length} คัน สถานะในระบบน่าจะไม่ตรงครับ (${fmtThaiDay(today)})`]
    let n = 0
    if (red.length) {
      const names = [...new Set(red.map((r) => r.status))].join("/")
      lines.push("", `🔴 ${red.length} คันนี้ ในระบบยังเขียนว่า "${names}"`, "→ ถ้ารถเข้าอู่แล้ว ฝากกดเข้าไปเปลี่ยนสถานะให้ตรงหน่อยครับ", "")
      red.forEach((r) => {
        const age = ageDays(jobStartDate(r)) ?? 0
        lines.push(`${++n}. ${keyOf(r)} — จอดมา ${age} วัน${age >= 45 ? "‼️" : ""}${r.symptom ? ` (${r.symptom})` : ""}${r.poCode ? " มี PO แล้ว" : ""}`)
        lines.push(linkOf(r))
      })
    }
    if (green.length) {
      lines.push("", `🟢 ${green.length} คันนี้ เลยกำหนดเสร็จแล้ว แต่งานยังไม่ได้ปิด`, "→ ถ้าซ่อมเสร็จแล้ว ฝากปิดงานด้วยครับ (ใส่วันเสร็จ = วันที่ออกอู่)", "")
      green.forEach((r) => {
        const over = Math.max(1, Math.floor((Date.parse(today) - Date.parse(r.dueDate)) / 86400000))
        lines.push(`${++n}. ${keyOf(r)} — กำหนดเสร็จ ${fmtThaiDay(r.dueDate)} เลยมา ${over} วัน${r.mrNo ? "" : " (ยังไม่มี MR — เช็คด้วยว่าซ่อมจริงไหม)"}`)
        lines.push(linkOf(r))
      })
    }
    lines.push("", "📌 กดลิงก์ → เจอรถคันนั้นเลย → กดที่รายการ → แก้สถานะ → บันทึก จบ", "ขอบคุณครับ 🙏")
    return { text: lines.join("\n") }
  }

  function copyShareLink() {
    if (!editId || typeof window === "undefined") return
    const url = `${window.location.origin}/repair-external?id=${editId}`
    navigator.clipboard?.writeText(url).then(
      () => swalToast("success", "คัดลอกลิงก์แชร์แล้ว"),
      () => swalError("คัดลอกไม่สำเร็จ"),
    )
  }

  // คัดลอกสรุปส่งกลุ่มไลน์ — ยี่ห้อ/รุ่นไม่ได้เก็บในใบแจ้งซ่อม จึงดึงจากทะเบียนรถตอนกด
  // (หาไม่เจอก็ยังคัดลอกได้ แค่บรรทัดแรกไม่มีสเปครถ)
  async function copyCarSummary() {
    let brand = "", model = ""
    const plate = form.plate.trim()
    if (plate) {
      try {
        const res  = await fetch(`/api/vehicles?q=${encodeURIComponent(plate)}&limit=20`)
        const list = await res.json()
        const hit  = Array.isArray(list)
          ? list.find((v: { plate?: string }) => String(v.plate ?? "").trim() === plate)
          : null
        if (hit) { brand = String(hit.brand ?? ""); model = String(hit.model ?? "") }
      } catch { /* ไม่มีสเปครถก็ยังสรุปได้ */ }
    }
    const link = editId && typeof window !== "undefined" ? `${window.location.origin}/repair-external?id=${editId}` : ""
    const text = buildRepairSummary({ ...form, brand, model, link })
    if (!text) { swalError("ยังไม่มีข้อมูลพอให้สรุป"); return }
    navigator.clipboard?.writeText(text).then(
      () => swalToast("success", "คัดลอกสรุปแล้ว — วางในไลน์ได้เลย"),
      () => swalError("คัดลอกไม่สำเร็จ"),
    )
  }

  async function save() {
    setSaveErr(null)
    const fail = (msg: string) => { setSaveErr(msg); swalError(msg) }
    if (!form.plate.trim())  { fail("กรุณาระบุทะเบียนรถ"); return }
    if (!form.status)        { fail("กรุณาเลือกสถานะ"); return }
    // ทุกครั้งที่เข้าสถานะใหม่ ต้องบอกว่าคาดจะพ้นขั้นนั้นเมื่อไหร่ (สถานะปิดงานไม่ต้อง)
    // ไม่บังคับตอนแก้ field อื่นโดยไม่แตะสถานะ — จะกวนคนที่แค่มาเติมเลข PR
    if (form.status !== origStatus) {
      const etaErr = validateStageEta(form.status, form.stageEta)
      if (etaErr) { fail(etaErr); return }
    }
    // บังคับกรอกให้ครบ "เฉพาะตอนปิดงาน" (รถเสร็จ/ลงคันเสร็จ — สถานะกลางไม่มี PR/PO ได้)
    if (isDoneStatus(form.status)) {
      const missing = requiredFieldsFor(form.status, jobTypeOf(form)).filter((r) => !String(form[r.field] ?? "").trim())
      if (missing.length) {
        fail(`ปิดงานเป็น “${form.status}” ต้องกรอกให้ครบก่อน: ${missing.map((m) => m.label).join(" · ")}`)
        return
      }
    }
    const dateErr = badDateError(form as unknown as Record<string, unknown>)
    if (dateErr) { fail(dateErr); return }
    setSaving(true)
    try {
      const res    = await fetch("/api/repair-external", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, images: formImages, negotiationImages: formNegImages, quotationImages: formQuotImages }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || "บันทึกไม่สำเร็จ")
      }
      // สร้างจากแผนเข้าซ่อม → ผูก linkedRepairId กลับไปที่แผน + สถานะแผนเป็น "เข้าอู่แล้ว"
      if (planLinkRef.current) {
        const created = await res.json().catch(() => null)
        if (created?._id) await linkPlan(created._id)
      }
      swalToast("success", "เพิ่มรายการแล้ว")
      load(); loadStats(); loadAtmsBoard()
      setOpen(false)
    } catch (e) {
      fail(errText(e, "บันทึกไม่สำเร็จ"))
    } finally {
      setSaving(false)
    }
  }

  // แผนเข้าซ่อมที่กด "รถเข้าอู่แล้ว" → ผูกใบงานกลับไปที่แผน (ทั้งสร้างใหม่และอัพเดทใบเดิม)
  async function linkPlan(repairId: string) {
    const planId = planLinkRef.current
    planLinkRef.current = null
    if (!planId) return
    await fetch(`/api/repair-plans/${planId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ planStatus: "เข้าอู่แล้ว", linkedRepairId: repairId }),
    }).catch(() => null)
    setPlanRefreshKey((k) => k + 1)
  }

  async function remove(r: RepairExternal) {
    const ok = await swalDeleteConfirm(`ลบรายการซ่อมของ ${r.plate || "รถคันนี้"}?`)
    if (!ok.isConfirmed) return
    setSaving(true)   // กันกดซ้ำ/กดอัพเดทงานระหว่างกำลังลบ
    try {
      const res = await fetch(`/api/repair-external/${r._id}`, { method: "DELETE" })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error || "")
      }
      swalToast("success", "ลบแล้ว")
      setOpen(false)   // ลบได้จากในฟอร์มเท่านั้น — ปิดฟอร์มหลังลบ
      load(); loadStats(); loadAtmsBoard()
    } catch (e) {
      swalError(`ลบไม่สำเร็จ — ${errText(e, "ลองใหม่อีกครั้ง")}`)
    } finally {
      setSaving(false)
    }
  }

  // โหลดประวัติมาแสดงในฟอร์มแก้ไข (ไม่ใช้ drawer แยกแล้ว)
  async function loadLog(r: RepairExternal) {
    setLogLoading(true)
    setLogEntries([])
    try {
      const res  = await fetch(`/api/repair-external/${r._id}/log`)
      const data = await res.json()
      setLogEntries(Array.isArray(data) ? data : [])
    } catch {
      swalError("โหลดประวัติไม่สำเร็จ")
    } finally {
      setLogLoading(false)
    }
  }

  // ── ประกอบไทม์ไลน์รวมจาก 3 แหล่ง เรียงตามเวลาจริง ──
  const [feedTab, setFeedTab] = useState<"all" | FeedKind>("all")
  type FeedItem =
    | { kind: "status"; key: string; at: string; by: string; e: LogEntry; eta: string }
    | { kind: "field";  key: string; at: string; by: string; e: LogEntry }
    | { kind: "next";   key: string; at: string; by: string; code: string; label: string; branch: string; problem: string }
    | { kind: "note";   key: string; at: string; by: string; c: Comment }
  // "แก้ไข field" นับเป็นฝั่ง WMS เหมือนการเปลี่ยนสถานะ — แท็บเดียวกัน
  const feedKindOf = (f: FeedItem): FeedKind => (f.kind === "field" ? "status" : f.kind)

  const feedItems: FeedItem[] = (() => {
    const out: FeedItem[] = []
    for (const e of logEntries) {
      const by = e.by || e.byEmail || ""
      // เปลี่ยนสถานะที่มาจาก "อัพเดทงาน" มีการ์ดข้อความแสดงอยู่แล้ว (ผูกด้วย noteId) ไม่ต้องขึ้นซ้ำ
      if ((e.statusChange || e.action === "create") && !e.noteId) {
        // วันคาดที่ตั้งไว้ตอนเข้าสถานะนั้น (ถ้าบันทึกไว้ในรอบเดียวกัน)
        const eta = (e.changes ?? []).find((c) => c.field === "stageEta")?.to ?? ""
        out.push({ kind: "status", key: `s-${e._id}`, at: e.at, by, e, eta })
      }
      if ((e.changes ?? []).some((c) => c.field !== "status" && c.field !== "stageEta")) {
        out.push({ kind: "field", key: `f-${e._id}`, at: e.at, by, e })
      }
    }
    // Mena-Next ให้เหตุการณ์ตามทะเบียน/MR ของรถ ซึ่งอาจเป็นรอบซ่อมก่อนหน้าที่ปิดไปแล้ว
    // (เคส TH1157 23/09/2569: ใบใหม่ยังไม่มี MR แต่ไทม์ไลน์ขึ้น 14 เหตุการณ์ของรอบ 2–21/09)
    // ผู้ใช้เลือก: กรองด้วยวันที่สร้างใบ — เอาเฉพาะเหตุการณ์ตั้งแต่วันเปิดใบเป็นต้นไป
    // ev.at เป็นเวลาไทยแบบไม่มี timezone จึงเทียบวันเป็นสตริงตรง ๆ ได้
    const openedDate = bkkDateOf(editRow?.createdAt ?? "") || jobStartDate(editRow ?? {})
    for (const [i, it] of (atmsTl ?? []).entries()) {
      const problem = (it.tasks ?? []).map((t) => t.problem).filter(Boolean).join(" · ")
      for (const [j, ev] of (it.timeline_events ?? []).entries()) {
        if (!ev.at) continue
        if (openedDate && String(ev.at).slice(0, 10) < openedDate) continue
        out.push({
          kind: "next", key: `n-${i}-${j}`, at: ev.at,
          by: ev.action_by || it.mechanic_name || "",
          code: it.code ?? "", label: ev.label ?? "", branch: it.branch_name ?? "", problem,
        })
      }
    }
    // ตอบกลับแสดงซ้อนใต้ความคิดเห็นหลัก ไม่แยกเป็นรายการในสาย
    for (const c of comments) if (!c.parentId) out.push({ kind: "note", key: `c-${c._id}`, at: c.at, by: "", c })
    // ใหม่→เก่า — เหตุการณ์ล่าสุดอยู่บนสุด ไม่ต้องเลื่อนหา
    return out.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
  })()
  const feedShown = feedTab === "all" ? feedItems : feedItems.filter((f) => feedKindOf(f) === feedTab)

  // "ยังไม่เช็ควันนี้" ต้องนับด้วย — เดิมไม่นับ กรองแล้วว่างจะขึ้นว่า "ยังไม่มีรายการซ่อม" และไม่มีปุ่มล้าง
  const hasFilter = q || fType || fStatus || fGarage || fFleet || fBuyer || slaOnly || noPrOnly || conflictOnly || uncheckedOnly || nextFilter || etaOverdueOnly || dateFrom || dateTo
  function clearFilters() {
    setQ(""); setFType(""); setFStatus(""); setFGarage(""); setFFleet(""); setFBuyer(""); setSlaOnly(false); setNoPrOnly(false); setConflictOnly(false); setUncheckedOnly(false); setNextFilter(""); setEtaOverdueOnly(false); setDateFrom(""); setDateTo("")
  }

  // วิเคราะห์ความสอดคล้อง งานซ่อม ↔ สถานะรถรายวันจริง (เฉพาะงานอู่นอกที่ยังไม่ปิด)
  // กติกา:
  //  • "แจ้งซ่อมอู่นอก" + รถเป็น A ตลอด ไม่เคย B/BA ตั้งแต่รับแจ้ง → รอเข้าซ่อมจริง (info)
  //  • "แจ้งซ่อมอู่นอก" + รถเป็น B/BA อยู่ → เข้าอู่แล้ว ควรอัพเดทเป็น "รถเข้าซ่อมอู่นอก"
  //  • งานที่รถควรอยู่อู่ + รถกลับมาวิ่ง (เคย B/BA แล้วเปลี่ยนเป็น A) → ซ่อมเสร็จแล้วยังไม่อัพเดทงาน
  const jobAlertOf = (r: RepairExternal): JobAlert | null => {
    const ds = dailyStatus[r.plate]
    if (!ds || jobTypeOf(r) === JOB_TYPE_PARTS || isDoneStatus(r.status)) return null
    const age = ageDays(jobStartDate(r))
    // เคยเป็น B/BA หลังวันรับแจ้งไหม (YYYY-MM-DD เทียบ string ตรงๆ ได้)
    const everBbaSinceJob = !!ds.last_bba_date && !!r.receivedDate && ds.last_bba_date >= r.receivedDate

    if (r.status === "แจ้งซ่อมอู่นอก") {
      if (ds.group === "working" && everBbaSinceJob)
        return {
          kind: "update_needed",
          text: `เคยเข้าอู่แล้ว ออกอู่กลับมาวิ่งตั้งแต่ ${ds.back_to_work_date ?? ds.date} — อัพเดทสถานะงาน?`,
          title: `รถอยู่อู่ (B/BA) ถึง ${ds.last_bba_date} แล้วกลับมาวิ่งตั้งแต่ ${ds.back_to_work_date ?? "-"} — งานอาจซ่อมเสร็จแล้ว กรุณาตรวจสอบ/ปิดงาน`,
        }
      if ((ds.streak_days ?? 0) > 0)
        return {
          kind: "update_needed",
          text: `รถเข้าอู่แล้ว (${ds.status} ${ds.streak_days} วัน) — อัพเดทเป็น "รถเข้าซ่อมอู่นอก"?`,
          title: `สถานะรายวันเป็น ${ds.status} ต่อเนื่อง ${ds.streak_days} วัน แต่งานยังสถานะ "แจ้งซ่อมอู่นอก"`,
        }
      if (ds.group === "working")
        return {
          kind: "waiting_real",
          text: `รอเข้าซ่อมจริง — รอมา ${age ?? "-"} วัน (รถยังวิ่งงาน)`,
          title: `ตั้งแต่รับแจ้ง ${r.receivedDate || "-"} รถไม่เคยเป็น B/BA — ยังรอคิวเข้าอู่จริง`,
        }
      return null
    }

    if (IN_GARAGE_STATUSES.has(r.status) && ds.group === "working") {
      if (everBbaSinceJob)
        return {
          kind: "update_needed",
          text: `ซ่อมเสร็จแล้ว? ออกอู่กลับมาวิ่งตั้งแต่ ${ds.back_to_work_date ?? ds.date}`,
          title: `รถอยู่อู่ (B/BA) ถึง ${ds.last_bba_date} แล้วกลับมาวิ่งงานตั้งแต่ ${ds.back_to_work_date ?? "-"} — ถ้าซ่อมเสร็จแล้วกรุณาปิดงาน/อัพเดทสถานะ (แนะนำใส่วันเสร็จ = ${ds.back_to_work_date ?? ds.last_bba_date})`,
        }
      // เคย B/BA แต่ "ก่อน" วันรับแจ้ง = รอบซ่อมก่อนหน้า จบไปแล้ว — งานนี้อาจเปิดซ้ำ/เปิดช้า หรือซ่อมเสร็จไปแล้ว
      if (ds.last_bba_date)
        return {
          kind: "update_needed",
          text: `รถออกอู่ตั้งแต่ ${ds.back_to_work_date ?? ds.last_bba_date} (ก่อนวันรับแจ้ง) — งานนี้ซ่อมเสร็จแล้ว?`,
          title: `รถอยู่อู่ (B/BA) ล่าสุดถึง ${ds.last_bba_date} และกลับมาวิ่งตั้งแต่ ${ds.back_to_work_date ?? "-"} ซึ่งก่อนวันรับแจ้ง ${r.receivedDate || "-"} — งานนี้อาจซ่อมเสร็จไปแล้วหรือเปิดงานซ้ำ กรุณาตรวจสอบ/ปิดงาน`,
        }
      return {
        kind: "update_needed",
        text: "รถวิ่งงานตลอด ไม่เคยเข้าอู่ (90 วัน) — ตรวจสอบสถานะงาน",
        title: `งานสถานะ "${r.status}" (รถควรอยู่อู่) แต่รถไม่เคยเป็น B/BA เลยในรอบ 90 วัน — สถานะงานหรือสถานะรายวันอาจลงผิด`,
      }
    }
    return null
  }
  const alertRows = rows.filter((r) => jobAlertOf(r)?.kind === "update_needed")

  // กรองฝั่ง client — ค้างเกิน SLA และ/หรือ รอใบเสนอราคาที่ไม่มี PR
  let displayRows = rows
  if (slaOnly)  displayRows = displayRows.filter((r) => slaInfo(r)?.over)
  if (noPrOnly) displayRows = displayRows.filter((r) => !r.prCode?.trim())
  if (fBuyer)   displayRows = displayRows.filter((r) => buyerOfFleet(r.fleet) === fBuyer)
  if (uncheckedOnly) displayRows = displayRows.filter((r) => needsDailyCheck(r) && !checkedToday(r))
  if (conflictOnly) displayRows = displayRows.filter((r) => jobAlertOf(r)?.kind === "update_needed")
  if (nextFilter === "matched")   displayRows = displayRows.filter((r) => nextMatchedIds.has(r._id))
  if (nextFilter === "unmatched") displayRows = displayRows.filter((r) => nextComparable(r) && !nextMatchedIds.has(r._id))
  if (nextFilter === "same")      displayRows = displayRows.filter((r) => stageCmpOf(r) === "same")
  if (nextFilter === "diff")      displayRows = displayRows.filter((r) => stageCmpOf(r) === "diff")
  if (etaOverdueOnly) displayRows = displayRows.filter((r) => etaOverdueOf(r) > 0)

  // รถซ้ำในกลุ่มที่ยัง "ไม่เสร็จ" — ซ้ำเมื่อ "ทะเบียน หรือ เบอร์รถ" ตรงกัน (ต้องเหลือคันละ 1 รายการ)
  // นับเฉพาะงานอู่นอก: อะไหล่ลงคันเปิดได้หลายใบต่อคัน และซ้ำกับใบอู่นอกได้ ไม่ใช่ของผิด
  const { isDup, dupList } = (() => {
    const pCnt: Record<string, number> = {}, fCnt: Record<string, number> = {}
    const counted = (r: RepairExternal) => jobTypeOf(r) !== JOB_TYPE_PARTS && !isDoneStatus(r.status)
    for (const r of rows) {
      if (!counted(r)) continue
      const p = (r.plate || "").trim();   if (p) pCnt[p] = (pCnt[p] || 0) + 1
      const f = (r.fleetNo || "").trim(); if (f) fCnt[f] = (fCnt[f] || 0) + 1
    }
    const isDup = (r: RepairExternal) => {
      if (!counted(r)) return false
      const p = (r.plate || "").trim(), f = (r.fleetNo || "").trim()
      return (!!p && pCnt[p] > 1) || (!!f && fCnt[f] > 1)
    }
    const dupList = Array.from(new Set(
      rows.filter((r) => isDup(r))
        .map((r) => (r.plate || r.fleetNo || "").trim()).filter(Boolean)
    ))
    return { isDup, dupList }
  })()

  // ฟิลด์ที่ต้องกรอก "สะสม" ตามสถานะ (รวมสถานะก่อนหน้าที่ข้ามมา) — สำหรับ hint/ไฮไลต์/validate
  const formJobType  = jobTypeOf(form)
  const isParts      = formJobType === JOB_TYPE_PARTS
  const statusLocked = isDoneStatus(origStatus)  // ปิดงานแล้ว เปลี่ยนสถานะไม่ได้

  // ── พับหมวดในฟอร์ม — หัวข้อเห็นครบตลอด กดกางเฉพาะหมวดที่จะแก้ ──
  // เก็บเฉพาะหมวดที่ผู้ใช้กดเอง ที่เหลือใช้ค่าเริ่มต้นตามเนื้อหา (หมวดที่ยังว่างพับเก็บให้)
  const [secToggled, setSecToggled] = useState<Record<string, boolean>>({})
  const secOpen = (k: string, dflt: boolean) => secToggled[k] ?? dflt
  const toggleSec = (k: string, dflt: boolean) =>
    setSecToggled((v) => ({ ...v, [k]: !(v[k] ?? dflt) }))
  const quoteHasData = !!(form.quotationDetail?.trim() || formQuotImages.length)
  const moneyHasData = !!(form.repairPrice || form.warranty || form.note?.trim() || form.offerPrice || form.negotiatedPrice || formNegImages.length)
  // ปุ่มลูกศรท้ายหัวข้อ — หมุนตามสถานะพับ/กาง
  const secChevron = (isOpen: boolean) => (
    <ChevronDown size={16} className={`ml-auto shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} />
  )

  // เปลี่ยนสถานะ = ต้องให้คำสัญญาใหม่ ล้างวันคาดของขั้นเดิมทิ้งกันเผลอใช้ค่าเก่า
  // กลับไปสถานะเดิม = คืนค่าที่บันทึกไว้ ไม่ต้องกรอกซ้ำ
  function changeStatus(next: string) {
    setForm((f) => ({
      ...f,
      status: next,
      stageEta: next === origStatus ? (editRow?.stageEta ?? "") : "",
    }))
  }
  // วันคาดที่ยังไม่ได้ตอบ — ใช้ทั้งไฮไลต์ช่องกรอกและกันบันทึก
  const stageEtaMissing = stageEtaRequired(form.status) && !form.stageEta.trim()
  // บังคับกรอกข้อมูลครบ "เฉพาะตอนจะปิดงาน" — สถานะกลางไม่บังคับ (ไม่มี PR/PO ได้)
  const reqFields    = isDoneStatus(form.status) ? requiredFieldsFor(form.status, formJobType) : []
  const reqFieldSet  = new Set(reqFields.map((r) => r.field))
  const missingReq   = reqFields.filter((r) => !String(form[r.field] ?? "").trim())
  const isReq = (f: RepairField) => reqFieldSet.has(f)
  const reqCls = (f: RepairField) =>
    isReq(f) && !String(form[f] ?? "").trim() ? " ring-1 ring-amber-400 border-amber-400" : ""


  // 🎯 วันคาดว่าจะพ้นสถานะนี้ — ผูกกับ "ขั้น" คนละตัวกับวันกำหนดเสร็จของงานทั้งใบ
  // ใบเดิมแสดงในกล่องอัพเดทงานบนสุด · ใบใหม่แสดงในหมวดสถานะ
  const stageEtaBlock = stageEtaRequired(form.status) && (() => {
      const overdue = stageEtaOverdueDays(form, bkkDate())
      const addDays = (n: number) => {
        const d = new Date(Date.parse(bkkDate()) + n * 86400000)
        return d.toISOString().slice(0, 10)
      }
      const tone = stageEtaMissing
        ? "border-[#F7CFCF] bg-[#FEECEC] dark:border-red-900/40 dark:bg-red-950/20"
        : "border-[#E4D5FB] bg-[#FAF5FF] dark:border-violet-500/30 dark:bg-violet-500/10"
      return (
        <div className={`mt-2 rounded-xl border p-3 ${tone}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[12.5px] font-semibold text-[#7C3AED] dark:text-violet-300">
              🎯 คาดว่าจะพ้นสถานะ “{form.status}” เมื่อไหร่ <span className="text-[#DC2626]">*</span>
            </label>
            {overdue > 0 && (
              <span className="rounded-full bg-[#DC2626] px-2 py-0.5 text-[11px] font-bold text-white">เลยคาดมา {overdue} วัน</span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {[{ n: 1, l: "พรุ่งนี้" }, { n: 3, l: "อีก 3 วัน" }, { n: 7, l: "อีก 7 วัน" }].map((p) => (
              <button
                key={p.n}
                type="button"
                onClick={() => setForm((f) => ({ ...f, stageEta: addDays(p.n) }))}
                className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition ${form.stageEta === addDays(p.n) ? "border-[#7C3AED] bg-[#EDE9FE] text-[#7C3AED] dark:bg-violet-500/20" : "border-[#E2E8E4] dark:border-white/10 text-[#5B7568] dark:text-gray-300 hover:bg-white dark:hover:bg-white/5"}`}
              >
                {p.l}
              </button>
            ))}
            <input
              type="date"
              value={form.stageEta}
              onChange={(e) => setForm({ ...form, stageEta: e.target.value })}
              className={"ml-auto rounded-lg border border-[#E2E8E4] dark:border-white/10 bg-white dark:bg-[#0f1117] px-2.5 py-1.5 text-[12.5px] text-gray-900 dark:text-white focus:border-[#1B8C4B] focus:outline-none" + dateBadCls(form.stageEta)}
            />
          </div>
          <DateYearHint value={form.stageEta} />
          <p className="mt-1.5 text-[11px] leading-relaxed text-[#7C3AED]/75 dark:text-violet-300/70">
            {stageEtaMissing
              ? (editId ? "ยังไม่ได้ระบุ — ต้องตอบเมื่อเปลี่ยนสถานะหรือพิมพ์อัพเดท (แก้แค่ช่องข้อมูลไม่ติด)" : "ยังไม่ได้ระบุ — บันทึกไม่ได้จนกว่าจะตอบ")
              : "เก็บติดกับขั้นนี้ ไม่ใช่งานทั้งใบ · เปลี่ยนสถานะครั้งหน้าต้องตั้งใหม่ · ค่าเดิมเก็บไว้ในประวัติ"}
          </p>
        </div>
      )
    })()

  // ── อู่ในฟอร์ม เทียบ ATMS / Mena-Next ──
  const gKey = (x: string) => (x ?? "").replace(/\s+/g, " ").trim().toLowerCase()
  const formNext = atms?.byKey[atmsKey(form.plate)] ?? (form.fleetNo ? atms?.byKey[atmsKey(form.fleetNo)] : undefined)
  const formGarageInAtms = !!form.garage && garages.some((g) => gKey(g.name) === gKey(form.garage))
  const formNextVendor = formNext?.vendor ?? ""
  const formGarageDiffNext = !!formNextVendor && gKey(formNextVendor) !== gKey(form.garage)
  // ยิงย้ายอู่ไป Mena-Next ได้เมื่อ: ใบเดิม · อู่ผูก ATMS · MR ตรงกับงานที่เปิดใน Mena-Next · อู่ต่างกัน
  const canPushNext = !!editId && !isParts && formGarageInAtms && formGarageDiffNext &&
    !!form.mrNo.trim() && !!formNext?.mrCode && atmsKey(form.mrNo) === atmsKey(formNext.mrCode)

  // ── อัพเดทงานในหน้ารายละเอียด: เทียบกับค่าที่บันทึกไว้ว่ามีอะไรจะบันทึกบ้าง ──
  const dirtyFields: string[] = editId && editRow ? [
    ...FORM_FIELD_KEYS.filter((k) => {
      const a = form[k], b = editRow[k] ?? EMPTY[k]
      return typeof EMPTY[k] === "number" ? Number(a) !== Number(b) : String(a ?? "").trim() !== String(b ?? "").trim()
    }),
    ...(imagesKey(formImages) !== imagesKey(editRow.images) ? ["images"] : []),
    ...(imagesKey(formQuotImages) !== imagesKey(editRow.quotationImages) ? ["quotationImages"] : []),
    ...(imagesKey(formNegImages) !== imagesKey(editRow.negotiationImages) ? ["negotiationImages"] : []),
  ] : []
  const statusDirty = !!editId && form.status !== origStatus
  const etaDirty    = !!editId && form.stageEta.trim() !== String(editRow?.stageEta ?? "").trim()
  const noteTyped   = updNote.trim().length > 0
  const isDirty     = dirtyFields.length > 0 || statusDirty || etaDirty || noteTyped
  // ข้อความบังคับ ยกเว้นแก้แค่ช่องข้อมูล (กติกาเดียวกับ validateJobUpdate)
  const noteRequired = statusDirty || etaDirty || dirtyFields.length === 0
  const updateSummary = [
    dirtyFields.length ? `แก้ ${dirtyFields.length} ช่อง` : "",
    statusDirty ? "เปลี่ยนสถานะ" : etaDirty ? "วันคาด" : "",
    noteTyped ? "ข้อความ" : "",
    pushNext && canPushNext ? "ย้ายอู่ Mena-Next" : "",
  ].filter(Boolean).join(" + ")

  // กันกด "อัพเดทงาน" ซ้ำ — ก่อนตั้ง saving ยังมีช่วงรอเช็คอู่ใน Mena-Next ที่ปุ่มยังกดได้
  // กดสองทีในช่วงนั้นจะยิงอัพเดทสองรอบ ได้ความคิดเห็น/ประวัติซ้ำ
  const submitBusy = useRef(false)
  async function submitUpdate() {
    if (submitBusy.current) return
    submitBusy.current = true
    try { await submitUpdateOnce() } finally { submitBusy.current = false }
  }

  // อัพเดทงาน (ใบเดิม) — ช่องที่แก้ + สถานะ + วันคาด + ข้อความ บันทึกในคำขอเดียว
  async function submitUpdateOnce() {
    if (!editId || !editRow) return
    setSaveErr(null)
    const fail = (msg: string) => { setSaveErr(msg); swalError(msg) }
    if (!form.plate.trim()) { fail("กรุณาระบุทะเบียนรถ"); return }
    const wantPush = pushNext && canPushNext
    // ไม่ได้แก้อะไรในใบงาน แต่ติ๊กส่งอู่ไป Mena-Next → ยิงอย่างเดียว
    if (!isDirty && wantPush) { setSaving(true); try { await pushGarageToNext(editId) } finally { setSaving(false) } openById(editId); return }
    if (!isDirty) { fail("ยังไม่มีอะไรเปลี่ยน — แก้ช่องข้อมูล เปลี่ยนสถานะ หรือพิมพ์ว่าเกิดอะไรขึ้นก่อน"); return }
    const fields = { ...form, images: formImages, negotiationImages: formNegImages, quotationImages: formQuotImages }
    const bad = validateJobUpdate({
      status: form.status, stageEta: form.stageEta, note: updNote,
      current: editRow as unknown as Record<string, unknown>, fields, fieldsChanged: dirtyFields.length > 0,
    })
    if (bad) { fail(bad.error); return }
    const dateErr = badDateError(fields as unknown as Record<string, unknown>, editRow as unknown as Record<string, unknown>)
    if (dateErr) { fail(dateErr); return }
    // ก่อนบันทึกอู่: ระหว่างเปิดฟอร์ม มีคนไปเปลี่ยนอู่ใน Mena-Next หรือเปล่า — ถามก่อน ไม่ทับกันแบบไม่รู้ตัว
    if ((dirtyFields.includes("garage") || wantPush) && nextAtOpen !== null) {
      const d = await fetch(`/api/repair-external/${editId}/next-garage`).then((x) => x.json()).catch(() => null)
      if (d?.ok && d.found && gKey(d.nextVendor) !== gKey(nextAtOpen) && gKey(d.nextVendor) !== gKey(form.garage)) {
        const r = await swalConfirm(
          `Mena-Next เพิ่งเปลี่ยนอู่เป็น “${d.nextVendor}”`,
          `ระหว่างที่คุณเปิดฟอร์มนี้ มีคนเปลี่ยนอู่ใน Mena-Next · กดยืนยัน = ใช้อู่ที่คุณเลือก (“${form.garage || "-"}”)${wantPush ? " และส่งทับไปที่ Mena-Next" : ""} · ยกเลิก = กลับไปตรวจก่อน`,
        )
        if (!r.isConfirmed) { setNextAtOpen(d.nextVendor); return }
      }
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/repair-external/${editId}/update`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: form.status, stageEta: form.stageEta, note: updNote.trim(), ...(dirtyFields.length ? { fields } : {}) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "อัพเดทไม่สำเร็จ")
      // บันทึกแล้ว — ล้างข้อความ + ถือสถานะใหม่เป็นสถานะเดิมทันที ถ้าดึงใบใหม่ไม่สำเร็จ จะได้ไม่กดซ้ำจนได้ข้อความ/ประวัติซ้ำ
      setUpdNote("")
      setOrigStatus(form.status)
      await linkPlan(editId)
      if (wantPush) await pushGarageToNext(editId)
      else swalToast("success", data.statusChanged ? `อัพเดทเป็น “${form.status}” แล้ว` : "อัพเดทงานแล้ว")
      load(); loadStats(); loadAtmsBoard()
      // อยู่ในใบเดิมต่อ — ดึงค่าล่าสุด + ไทม์ไลน์ใหม่ (ล้างข้อความที่พิมพ์ไว้ด้วย)
      openById(editId)
    } catch (e) {
      fail(errText(e, "อัพเดทไม่สำเร็จ"))
    } finally {
      setSaving(false)
    }
  }

  // ส่งอู่ของใบงาน (ที่บันทึกแล้ว) ไป Mena-Next = ย้ายอู่ของงานที่ MR ตรงกัน · ไม่สำเร็จ ใบงาน WMS ยังบันทึกอยู่
  async function pushGarageToNext(id: string) {
    try {
      const res = await fetch(`/api/repair-external/${id}/push-next-garage`, { method: "POST" })
      const d = await res.json().catch(() => ({}))
      if (d.kept) { swalError(d.error); setPushNext(false); loadAtmsBoard(); return }
      if (!res.ok || !d.ok) throw new Error(d.error || "ส่งไป Mena-Next ไม่สำเร็จ")
      swalToast("success", d.skipped ? "บันทึกแล้ว · อู่ใน Mena-Next ตรงกันอยู่แล้ว" : "บันทึกแล้ว + ย้ายอู่ใน Mena-Next แล้ว")
      setPushNext(false)
      loadAtmsBoard()
    } catch (e) {
      swalError(`บันทึกใน WMS แล้ว แต่ส่งอู่ไป Mena-Next ไม่สำเร็จ — ${errText(e, "ไม่ทราบสาเหตุ")} · อู่ใน WMS จะถูกเปลี่ยนกลับตาม Mena-Next จนกว่าจะส่งสำเร็จ (ลองกดอัพเดทงานอีกครั้ง)`)
    }
  }

  // ปิดหน้ารายละเอียดทั้งที่ยังมีที่แก้ค้าง → ถามก่อนทิ้ง
  async function requestClose() {
    if (editId && isDirty) {
      const r = await swalConfirm("ปิดโดยไม่อัพเดทงาน?", "ที่แก้ไว้ยังไม่ได้บันทึก จะหายไป")
      if (!r.isConfirmed) return
    }
    // ใบใหม่ที่เริ่มกรอกแล้ว — กดยกเลิก/ปิดพลาดทีเดียวข้อมูลหายหมด จึงถามก่อนเหมือนใบเดิม
    if (!editId && (form.symptom.trim() || form.driverName.trim() || form.breakdownLocation.trim() || formImages.length || formQuotImages.length)) {
      const r = await swalConfirm("ปิดโดยไม่บันทึก?", "ที่กรอกไว้ในใบใหม่นี้จะหายไป")
      if (!r.isConfirmed) return
    }
    setOpen(false)
  }

  // ชุดสถานะของ chips/สรุป ตาม tab ประเภทที่เลือก (ทั้งหมด = อู่นอก + สถานะเฉพาะของอะไหล่ลงคัน)
  const chipStatuses =
    fType === JOB_TYPE_PARTS  ? PARTS_ACTIVE_STATUSES :
    fType === JOB_TYPE_GARAGE ? ACTIVE_STATUSES :
    [...ACTIVE_STATUSES, ...PARTS_ACTIVE_STATUSES.filter((p) => !ACTIVE_STATUSES.some((g) => g.value === p.value))]

  // ข้อความส่งกลุ่มไลน์ของหน้านี้ทั้งหมด — เดิมเป็นปุ่มคัดลอกกระจายบนแถบสถานะ
  const lineMessages: LineMessage[] = [
    { key: "daily", emoji: "📌", label: "รายงานสรุปประจำวัน", group: "ข้อความรวม",
      meta: `ค้าง ${stats.total} คัน`,
      hint: "คงค้างต้นวัน/รับแจ้งใหม่/เสร็จวันนี้/คงค้างสิ้นวัน + สถานะที่ค้าง + ไม่มี PR แยกผู้รับผิดชอบ + งานที่ต้องเร่งตาม",
      build: buildDailyReportText },
    { key: "noprAll", emoji: "📋", label: "ไม่มี PR — แยกผู้รับผิดชอบ/ฟลีท", group: "ข้อความรวม",
      meta: `${stats.noPr} คัน`,
      hint: "รายชื่อรถที่ยังไม่มี PR ทั้งหมด จัดกลุ่มตามผู้รับผิดชอบแล้วแยกฟลีท (ข้อความแยกจากรายงานสรุป)",
      build: buildNoPrOverview },
    { key: "doneNoPr", emoji: "🏁", label: DONE_NO_PR_STATUS, group: "ข้อความรวม",
      meta: `${stats.counts[DONE_NO_PR_STATUS] || 0} คัน`,
      hint: "รถซ่อมเสร็จแล้วแต่ยังไม่มี PR — ส่งให้ไปเปิด PR (ดึงสดทั้งหมด ไม่ขึ้นกับตัวกรองบนหน้า)",
      build: buildDoneNoPrText },
    { key: "followUp", emoji: "📢", label: "ตามงาน", group: "ข้อความรวม",
      hint: "สถานะในระบบไม่ตรงกับรถจริง — รถจอดอยู่แต่ยังรอประเมิน / ไม่จอดแล้วแต่ยังไม่ปิดงาน / จอดจริงแต่ยังไม่มีในระบบ",
      build: buildFollowUpText },
    { key: "quoteWait", emoji: "🔧", label: "รอราคา — จัดซื้อทุกคน", group: "รอราคา — แยกจัดซื้อ",
      meta: "แยกคุณเนส / คุณต่าย → ฟลีท",
      hint: `รถ${QUOTE_WAIT_STATUSES.join(" + ")} จัดกลุ่มตามคนจัดซื้อ แล้วแยกฟลีท — รายคัน: เบอร์รถ · วันคาดเสนอราคาเสร็จ · อาการย่อ`,
      build: () => buildQuoteWait() },
    ...BUYERS.map((b) => ({
      key:   `quoteWait:${b}`,
      emoji: "🧾",
      label: `รอราคา — คุณ${b}`,
      group: "รอราคา — แยกจัดซื้อ",
      meta:  BUYER_FLEET_HINT[b],
      hint:  `รถรอราคาของคุณ${b} แยกฟลีท — รายคัน: เบอร์รถ · วันคาดเสนอราคาเสร็จ · อาการย่อ`,
      build: () => buildQuoteWait(b),
    })),
    ...(stats.noPrByOwner ?? []).map((g) => ({
      key:   `nopr:${g.owner}`,
      emoji: "👤",
      label: ownerLabel(g.owner),
      group: "ไม่มี PR — ส่งรายผู้รับผิดชอบ",
      meta:  `${g.count} คัน · นานสุด ${g.maxDays} วัน${fleetsOfOwner(g.owner).length ? ` · ${fleetsOfOwner(g.owner).join(" / ")}` : ""}`,
      hint:  `งานที่ยังไม่มี PR ของ ${ownerLabel(g.owner)} (มีลิงก์ใบงานทุกคัน)`,
      build: () => buildNoPrText(g.owner),
    })),
  ]
  // ตัวกรองที่ยุบไว้ — กางเองถ้ามีตัวไหนเปิดค้าง ไม่ให้กรองอยู่แบบมองไม่เห็น
  const extraFilterCount = (uncheckedOnly ? 1 : 0) + (etaOverdueOnly ? 1 : 0) + (nextFilter ? 1 : 0)
  const showMoreFilters  = moreFilters || extraFilterCount > 0

  return (
    <div className="w-full px-4 py-6" style={{ fontFamily: "'IBM Plex Sans Thai', sans-serif" }}>
      {/* แผงส่งไลน์ — render เมื่อเปิด ปิดแล้ว unmount ให้ข้อความเก่าไม่ค้างรอบหน้า */}
      {lineOpen && <RepairLinePanel onClose={() => setLineOpen(false)} messages={lineMessages} />}
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1B8C4B]/10 text-[#1B8C4B]">
            {isDone ? <Flag size={20} /> : <Wrench size={20} />}
          </div>
          <div>
            <h1 className="text-lg font-bold text-[#14271C] dark:text-white" style={{ fontFamily: "'Mitr', sans-serif" }}>
              {isDone ? "งานเสร็จ" : "อู่นอก & อะไหล่ลงคัน"}
            </h1>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {isDone ? "รายการที่ปิดงานแล้ว (รถเสร็จ / ลงคันเสร็จ)" : "งานซ่อมอู่นอก + สั่งซื้ออะไหล่ลงคัน ที่กำลังดำเนินการ"} · {loading ? "กำลังโหลด..." : displayRows.length !== rows.length ? `แสดง ${displayRows.length} จาก ${rows.length} รายการ` : `${rows.length} รายการ`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!isDone && (
            <div className="inline-flex rounded-lg border border-gray-200 dark:border-white/10 p-0.5">
              <button
                onClick={() => setView("table")}
                aria-pressed={view === "table"}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${view === "table" ? "bg-[#1B8C4B] text-white" : "text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"}`}
              >
                <TableIcon size={14} /> ตาราง
              </button>
              <button
                onClick={() => setView("garage")}
                aria-pressed={view === "garage"}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${view === "garage" ? "bg-[#1B8C4B] text-white" : "text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"}`}
              >
                <Factory size={14} /> ภาระอู่
              </button>
            </div>
          )}
          <button
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B8C4B] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0F6A3C] transition-colors"
          >
            <Plus size={16} /> เพิ่มรายการ
          </button>
        </div>
      </div>

      {/* Insight strip (1a) */}
      {showWms && (() => {
        const ab = stats.agingBuckets
        const abTotal = ab.lt8 + ab.d8_14 + ab.gte15
        const seg = (n: number, color: string) => (n && abTotal ? <div style={{ width: `${(n / abTotal) * 100}%`, background: color }} /> : null)
        const breachedPlates = rows.filter((r) => slaInfo(r)?.over).map((r) => r.plate).filter(Boolean).slice(0, 4)
        return (
          <div className="mb-3 grid gap-3 lg:grid-cols-[220px_210px_235px_1fr]">
            {/* รถทั้งหมด */}
            <div className="rounded-2xl border border-[#EEF2F0] dark:border-white/8 bg-white dark:bg-[#151a10] p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#9AA8A0]">รถทั้งหมด</p>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-[34px] font-semibold leading-none text-[#14271C] dark:text-white" style={{ fontFamily: "'Mitr', sans-serif" }}>{stats.total}</span>
                <span className="text-xs text-[#9AA8A0]">คัน</span>
              </div>
              <p className="mt-1.5 text-[11px] text-gray-400">เฉลี่ยซ่อม {stats.avgDays} วัน/คัน</p>
            </div>
            {/* ค้างเกินกำหนด (SLA) — ตรงกับปุ่มกรอง ⏱️ */}
            <button
              onClick={() => setSlaOnly((v) => !v)}
              title="คลิกเพื่อดูเฉพาะรายการที่ค้างเกินกำหนด"
              className={`rounded-2xl border p-4 text-left transition ${slaOnly ? "border-[#DC2626] ring-2 ring-[#DC2626]/30" : "border-[#F7CFCF] dark:border-red-900/40"} bg-[#FEECEC] dark:bg-red-950/20`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#B4534F] dark:text-red-400">⏱️ ค้างเกินกำหนด</p>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="text-[34px] font-semibold leading-none text-[#DC2626]" style={{ fontFamily: "'Mitr', sans-serif" }}>{stats.slaBreached}</span>
                <span className="text-xs text-[#B4534F] dark:text-red-400">คัน</span>
              </div>
              <p className="mt-1.5 truncate text-[11px] text-[#B4534F] dark:text-red-400">
                {breachedPlates.length ? breachedPlates.join(", ") : "ไม่มีรายการค้างเกินกำหนด"}
              </p>
            </button>
            {/* อู่นอก WMS เทียบ Mena-Next (รถจอดซ่อมจริง) — คลิกตัวเลขเพื่อกรองเฉพาะคันที่ตรงกัน · คลิกบรรทัดล่างเพื่อดูรายการที่ขาด */}
            <div
              className={`rounded-2xl border p-4 text-left transition ${
                nextFilter === "matched"
                  ? "border-indigo-500 ring-2 ring-indigo-500/30 bg-indigo-50/70 dark:border-indigo-400 dark:bg-indigo-900/20"
                  : atms && atms.missing.length > 0
                    ? "border-indigo-300 bg-indigo-50/70 dark:border-indigo-500/40 dark:bg-indigo-900/15"
                    : "border-[#EEF2F0] dark:border-white/8 bg-white dark:bg-[#151a10]"
              }`}
            >
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#9AA8A0]">🔧 อู่นอก WMS / Mena-Next</p>
              <button
                type="button"
                onClick={() => setNextFilter((v) => (v === "matched" ? "" : "matched"))}
                disabled={!atms}
                title={atms ? "คลิกเพื่อกรองเฉพาะคันที่มีทั้งใน WMS และ Mena-Next" : "กำลังโหลดข้อมูล Mena-Next..."}
                className="mt-1.5 flex items-baseline gap-1.5 disabled:cursor-default"
              >
                {atms ? (
                  <>
                    <span className="text-[34px] font-semibold leading-none text-[#14271C] dark:text-white" style={{ fontFamily: "'Mitr', sans-serif" }}>{atms.pending.filter((p) => p.wms).length}</span>
                    <span className="text-[20px] font-semibold leading-none text-[#9AA8A0]" style={{ fontFamily: "'Mitr', sans-serif" }}>/ {atms.pending.length}</span>
                    <span className="text-xs text-[#9AA8A0]">คัน</span>
                  </>
                ) : (
                  <span className="text-[34px] font-semibold leading-none text-gray-300 dark:text-gray-600" style={{ fontFamily: "'Mitr', sans-serif" }}>…</span>
                )}
              </button>
              {atms && (
                <button
                  type="button"
                  onClick={() => {
                    setAtmsOpen(true)
                    setTimeout(() => document.getElementById("atms-compare")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50)
                  }}
                  title="เปิดแถบเทียบ Mena-Next"
                  className="mt-1.5 block text-left text-[11px] hover:underline"
                >
                  {atms.missing.length > 0
                    ? <span className="font-bold text-rose-600 dark:text-rose-300">ขาดในระบบ {atms.missing.length} คัน — คลิกดูรายการ</span>
                    : <span className="text-[#1B8C4B]">ครบทุกคันตามรถจอดซ่อมจริง ✓</span>}
                  {(atms.skipped?.length ?? 0) > 0 && <span className="text-slate-500 dark:text-slate-400"> · ตัดชั่วคราว {atms.skipped!.length}</span>}
                </button>
              )}
              {nextFilter === "matched" && (
                <p className="mt-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">กำลังกรอง: เฉพาะคันที่ตรงกับ Mena-Next</p>
              )}
            </div>
            {/* การกระจายตามอายุงาน */}
            <div className="rounded-2xl border border-[#EEF2F0] dark:border-white/8 bg-white dark:bg-[#151a10] p-4">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#9AA8A0]">การกระจายตามวันซ่อม</p>
                <span className="text-xs text-gray-400">รวม {abTotal} คัน · ค้างเกิน SLA {stats.slaBreached}</span>
              </div>
              <div className="mt-2.5 flex h-3 overflow-hidden rounded-full bg-gray-100 dark:bg-white/10">
                {seg(ab.lt8, "#1B8C4B")}{seg(ab.d8_14, "#E8A317")}{seg(ab.gte15, "#DC2626")}
              </div>
              <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
                {[
                  { c: "#1B8C4B", label: "0–7 วัน", n: ab.lt8 },
                  { c: "#E8A317", label: "8–14 วัน", n: ab.d8_14 },
                  { c: "#DC2626", label: "15+ วัน", n: ab.gte15 },
                ].map((r) => (
                  <span key={r.label} className="inline-flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: r.c }} />
                    {r.label} <span className="font-semibold text-[#14271C] dark:text-white">{r.n}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        )
      })()}

      {/* Search + filter bar (1a) — แนวตั้ง บนลงล่าง (ตัวกรองของใบงาน — ซ่อนในมุมมองแผนซ่อม) */}
      {(isDone || view !== "garage") && (
      <div className="mb-3 flex flex-col gap-2">
        <div className="relative">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="ค้นหางานซ่อม"
            placeholder="ค้นหา MR / ทะเบียน / เบอร์รถ / อาการ / PR / PO"
            className={inputCls + " pl-9"}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[140px] flex-1">
            <GarageCombobox value={fGarage} garages={garages} onChange={setFGarage} filterMode placeholder="🏭 ทุกอู่" />
          </div>
          <div className="min-w-[140px] flex-1">
            <FilterCombobox value={fFleet} options={stats.fleetDist.map((f) => f.fleet)} onChange={setFFleet} placeholder="🚚 ทุกฟลีท" />
          </div>
          {/* ผู้รับผิดชอบฝั่งจัดซื้อ — กรองจากฟลีทของรถ ไม่ได้เก็บเป็นฟิลด์ในใบงาน */}
          <div className="min-w-[140px] flex-1">
            <FilterCombobox value={fBuyer} options={[...BUYERS]} onChange={setFBuyer} placeholder="🧾 จัดซื้อทุกคน" />
          </div>
          {hasFilter && (
            <button onClick={clearFilters} className="inline-flex shrink-0 items-center gap-1 rounded-[11px] border border-[#E2E8E4] dark:border-white/10 px-3.5 py-2.5 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5">
              <X size={13} /> ล้าง
            </button>
          )}
        </div>
      </div>
      )}

      {/* Type filter tabs — อู่นอก / อะไหล่ลงคัน */}
      {showWms && (
        <div className="mb-3 flex w-full flex-wrap items-center gap-1.5">
          <span className="mr-0.5 text-xs font-medium text-[#9AA8A0]">ประเภท:</span>
          {[
            { value: "",              label: "ทั้งหมด",        emoji: "" },
            { value: JOB_TYPE_GARAGE, label: JOB_TYPE_GARAGE,  emoji: "🔧" },
            { value: JOB_TYPE_PARTS,  label: JOB_TYPE_PARTS,   emoji: "🔩" },
          ].map((t) => {
            const active = fType === t.value
            return (
              <button
                key={t.value || "all"}
                onClick={() => { setFType(t.value); setFStatus("") }}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition ${active ? "bg-[#1B8C4B] text-white" : "border border-[#E2E8E4] dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-[#F0FDF4] dark:hover:bg-white/5"}`}
              >
                {t.emoji && <span>{t.emoji}</span>}{t.label}
              </button>
            )
          })}
        </div>
      )}

      {/* Status filter chips — แยกกลุ่มตามประเภทงาน (อู่นอก / อะไหล่ลงคัน) นับแยกประเภทจริง */}
      {showWms && (() => {
        const cbt = stats.countsByType
        const cnt = (jt: string, status: string) => cbt?.[jt]?.[status] ?? 0
        // แถว chips ของประเภทหนึ่ง — คลิก chip = กรองทั้งประเภท+สถานะ
        // การ์ดสถานะ: แท่งแนวตั้ง + ไอคอนในกล่องสี + ป้าย + จำนวน · กดที่การ์ด = กรองประเภท+สถานะนั้น
        // เลื่อนแนวนอนได้เมื่อการ์ดเกินความกว้าง — ไม่ยุบ ไม่ตัดป้ายทิ้ง (บทเรียนจาก grid-cols-6 ที่หายบนมือถือ)
        // เรียงตามลำดับขั้นของงาน ไม่เรียงตามจำนวน — จะได้เห็นว่างานไปกองอยู่ช่วงไหนของสายพาน
        const barRow = (jt: string, emoji: string, list: typeof ACTIVE_STATUSES) => {
          const max   = Math.max(1, ...list.map((s) => cnt(jt, s.value)))
          const total = list.reduce((a, s) => a + cnt(jt, s.value), 0)
          const typeActive = fType === jt && !fStatus
          return (
            <section className="min-w-0 overflow-hidden rounded-xl border border-[#EEF2F0] dark:border-white/8 bg-white dark:bg-[#151a10] p-3" aria-label={`สถานะ${jt}`}>
              <button
                onClick={() => { setFType(typeActive ? "" : jt); setFStatus("") }}
                title={`ดูเฉพาะ${jt}ทั้งหมด`}
                className={`mb-2.5 flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[13px] font-semibold transition ${typeActive ? "bg-[#14271C] text-white" : "text-[#14271C] dark:text-white hover:bg-gray-50 dark:hover:bg-white/5"}`}
              >
                <span>{emoji} {jt}</span>
                <span className={`ml-auto text-xs tabular-nums ${typeActive ? "opacity-80" : "text-[#9AA8A0]"}`}>รวม {total} คัน</span>
              </button>
              <div className="flex min-w-0 items-stretch gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
                {list.map((st) => {
                  const n      = cnt(jt, st.value)
                  const active = fStatus === st.value && fType === jt
                  const color  = barColor(st.value)
                  // แท่งขั้นต่ำ 12% เมื่อมีของ — 1 คันจากฐาน 25 คิดตรง ๆ ได้ 4% ซึ่งมองแทบไม่เห็น
                  const pct    = n > 0 ? Math.max(12, (n / max) * 100) : 0
                  return (
                    <button
                      key={jt + st.value}
                      onClick={() => {
                        if (active) { setFStatus(""); setFType("") }
                        else { setFStatus(st.value); setFType(jt) }
                      }}
                      aria-pressed={active}
                      aria-label={`${st.value} ${n} คัน`}
                      title={`${st.value} — ${n} คัน (กดเพื่อกรอง)`}
                      className={`flex w-[5.75rem] shrink-0 flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 text-center transition ${
                        active ? "border-[#1B8C4B] bg-[#F0FDF4] dark:bg-emerald-900/20"
                        : n === 0 ? "border-[#F1F5F3] bg-[#FAFCFB] dark:border-white/5 dark:bg-white/[0.02]"
                        : "border-[#E2E8E4] dark:border-white/10 bg-white dark:bg-transparent hover:border-[#C6CFC9] hover:bg-gray-50 dark:hover:bg-white/5"}`}
                    >
                      {/* รางสูงเท่ากันทุกใบ ให้เทียบความสูงแท่งกันได้ด้วยตา */}
                      <span className="flex h-14 w-full items-end justify-center">
                        <span className="flex h-full w-5 items-end justify-center rounded-t-md bg-[#F1F5F3] dark:bg-white/5">
                          {n > 0 && (
                            <span className="w-full rounded-t-md transition-[height]"
                              style={{ height: `${pct}%`, background: color }} />
                          )}
                        </span>
                      </span>
                      <span className="flex size-9 items-center justify-center rounded-lg text-base"
                        style={n === 0 ? undefined : { background: `${color}1F`, color }}>
                        <span className={n === 0 ? "opacity-40 grayscale" : ""}>{st.emoji}</span>
                      </span>
                      <span className={`line-clamp-2 min-h-[2rem] text-[11px] font-medium leading-tight ${n === 0 ? "text-[#9AA8A0]" : "text-[#14271C] dark:text-gray-200"}`}>
                        {st.value}
                      </span>
                      <span className="text-xs font-bold tabular-nums" style={{ color: n === 0 ? "#9AA8A0" : color }}>
                        {n} คัน
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>
          )
        }

        return (
          <div className="mb-4 space-y-2">
            {/* แถวบน: สรุป + ตัวกรองพิเศษ */}
            <div className="flex w-full flex-wrap items-center gap-1.5">
              <span className="mr-0.5 text-xs font-medium text-[#9AA8A0]">สถานะ:</span>
              <button
                onClick={() => setLineOpen(true)}
                title="รวมข้อความสำหรับส่งกลุ่มไลน์ไว้ที่เดียว — สรุปสถานะ / รถเสร็จ(ไม่มี PR) / ตามงาน / ไม่มี PR รายคน (เห็นข้อความก่อนคัดลอก)"
                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#BFE3CD] bg-[#F0FDF4] px-2.5 py-1 text-xs font-semibold text-[#1B8C4B] transition hover:bg-[#DCFCE7] dark:border-emerald-900/40 dark:bg-emerald-950/20 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
              >
                <Megaphone size={12} /> ส่งไลน์
              </button>
              <button
                onClick={() => { setFStatus(""); setFType("") }}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${!fStatus && !fType ? "bg-[#14271C] text-white" : "border border-[#E2E8E4] dark:border-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"}`}
              >
                ทั้งหมด <span className="opacity-70">{stats.total} คัน</span>
              </button>
              <button
                onClick={() => setSlaOnly((v) => !v)}
                title={REPAIR_SLA_NOTE}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${slaOnly ? "bg-[#DC2626] text-white" : "border border-[#F7CFCF] text-[#DC2626] hover:bg-[#FEECEC] dark:border-red-900/40 dark:hover:bg-red-950/20"}`}
              >
                ⏱️ ค้างเกินกำหนด <span className="opacity-80">{stats.slaBreached} คัน</span>
              </button>
              <button
                onClick={() => setNoPrOnly((v) => !v)}
                title="รายการที่ยังไม่มี PR (ทุกสถานะ)"
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${noPrOnly ? "bg-[#B07D12] text-white" : "border border-[#FDE9BE] text-[#B07D12] hover:bg-[#FDF3DD] dark:border-amber-900/40 dark:hover:bg-amber-950/20"}`}
              >
                🔍 ไม่มี PR <span className="opacity-80">{stats.noPr} คัน</span>
              </button>
              <button
                onClick={() => setMoreFilters((v) => !v)}
                title="ตัวกรองเพิ่มเติม — ยังไม่เช็ควันนี้ / เลยวันคาด / เทียบกับ Mena-Next"
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${extraFilterCount > 0
                  ? "bg-[#37473E] text-white"
                  : "border border-[#E2E8E4] text-gray-600 hover:bg-gray-50 dark:border-white/10 dark:text-gray-300 dark:hover:bg-white/5"}`}
              >
                🎛️ ตัวกรองเพิ่มเติม{extraFilterCount > 0 ? ` (${extraFilterCount})` : ""}
                <ChevronDown size={12} className={showMoreFilters ? "rotate-180 transition" : "transition"} />
              </button>
            </div>
            {/* ตัวกรองที่ใช้นาน ๆ ครั้ง — ยุบไว้ให้แถบบนสั้น · กางเองเมื่อมีตัวไหนเปิดค้าง
                (ถ้าไม่กางจะกลายเป็นกรองอยู่แบบมองไม่เห็นว่ากรองด้วยอะไร) */}
            {showMoreFilters && (
              <div className="flex w-full flex-wrap items-center gap-1.5 rounded-xl bg-[#F6FAF7] px-2 py-1.5 dark:bg-white/5">
                <span className="mr-0.5 text-xs font-medium text-[#9AA8A0]">ตัวกรองเพิ่มเติม:</span>
                <button
                  onClick={() => setUncheckedOnly((v) => !v)}
                  title="รายการที่ยังไม่ได้กดยืนยันตรวจเช็คในวันนี้"
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${uncheckedOnly ? "bg-[#0E7490] text-white" : "border border-[#BEE8F1] text-[#0E7490] hover:bg-[#F0FBFD] dark:border-cyan-900/40 dark:text-cyan-300 dark:hover:bg-cyan-950/20"}`}
                >
                  ☑️ ยังไม่เช็ควันนี้ <span className="opacity-80">{rows.filter((r) => needsDailyCheck(r) && !checkedToday(r)).length} คัน</span>
                </button>
                <button
                  onClick={() => setEtaOverdueOnly((v) => !v)}
                  title="เลยวันที่เคยบอกไว้ว่าจะพ้นสถานะนี้ แต่สถานะยังไม่ขยับ"
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${etaOverdueOnly ? "bg-[#7C3AED] text-white" : "border border-[#E4D5FB] text-[#7C3AED] hover:bg-[#FAF5FF] dark:border-violet-500/40 dark:text-violet-300 dark:hover:bg-violet-950/20"}`}
                >
                  ⏰ เลยวันคาด <span className="opacity-80">{rows.filter((r) => etaOverdueOf(r) > 0).length} คัน</span>
                </button>
                {atms && (
                  <>
                    <button
                      onClick={() => setNextFilter((v) => (v === "matched" ? "" : "matched"))}
                      title="เฉพาะคันที่มีทั้งใน WMS และ Mena-Next (รถจอดซ่อมจริง + มีงานอู่นอกเปิด) — ตัวเลขซ้ายของการ์ด 🔧 อู่นอก WMS / Mena-Next"
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${nextFilter === "matched" ? "bg-indigo-600 text-white" : "border border-indigo-200 text-indigo-600 hover:bg-indigo-50 dark:border-indigo-500/40 dark:text-indigo-300 dark:hover:bg-indigo-950/30"}`}
                    >
                      🔗 ตรงกับ Mena-Next <span className="opacity-80">{rows.filter((r) => nextMatchedIds.has(r._id)).length} คัน</span>
                    </button>
                    <button
                      onClick={() => setNextFilter((v) => (v === "unmatched" ? "" : "unmatched"))}
                      title="งานอู่นอกใน WMS ที่ Mena-Next ไม่มี (รถไม่ได้จอดซ่อมแล้ว หรือไม่มีงานเปิด) — ตรวจว่าปิดงานได้หรือยัง"
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${nextFilter === "unmatched" ? "bg-rose-600 text-white" : "border border-rose-200 text-rose-600 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-300 dark:hover:bg-rose-950/30"}`}
                    >
                      ⚠️ ไม่พบใน Mena-Next <span className="opacity-80">{rows.filter((r) => nextComparable(r) && !nextMatchedIds.has(r._id)).length} คัน</span>
                    </button>
                    <button
                      onClick={() => setNextFilter((v) => (v === "same" ? "" : "same"))}
                      title="ขั้นตอนงานใน WMS ตรงกับ Mena-Next (เทียบเป็นขั้น ไม่ได้เทียบข้อความ — คำสองระบบไม่เหมือนกัน)"
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${nextFilter === "same" ? "bg-[#1B8C4B] text-white" : "border border-[#BFE3CD] text-[#1B8C4B] hover:bg-[#F0FDF4] dark:border-emerald-900/40 dark:text-emerald-300 dark:hover:bg-emerald-950/20"}`}
                    >
                      ✅ สถานะตรง <span className="opacity-80">{rows.filter((r) => stageCmpOf(r) === "same").length} คัน</span>
                    </button>
                    <button
                      onClick={() => setNextFilter((v) => (v === "diff" ? "" : "diff"))}
                      title="ขั้นตอนงานคนละขั้นกับ Mena-Next — ฝั่งใดฝั่งหนึ่งยังไม่อัปเดต"
                      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium transition ${nextFilter === "diff" ? "bg-[#B07D12] text-white" : "border border-[#FDE9BE] text-[#B07D12] hover:bg-[#FDF3DD] dark:border-amber-900/40 dark:text-amber-300 dark:hover:bg-amber-950/20"}`}
                    >
                      ⚠️ สถานะไม่ตรง <span className="opacity-80">{rows.filter((r) => stageCmpOf(r) === "diff").length} คัน</span>
                    </button>
                  </>
                )}
              </div>
            )}
            {/* กราฟสถานะสองประเภท — เรียงข้างกันบนจอกว้าง ซ้อนบนจอแคบ
                min-w-0 บนตัว grid ต้องมี ไม่งั้นการ์ดข้างในดันความกว้างจนล้นจอแทนที่จะเลื่อนในแถบตัวเอง
                (ซ่อนกราฟที่ไม่เกี่ยวเมื่อกรองประเภทอยู่) */}
            <div className="grid min-w-0 gap-2 md:grid-cols-2">
              {(fType === "" || fType === JOB_TYPE_GARAGE) && barRow(JOB_TYPE_GARAGE, "🔧", ACTIVE_STATUSES)}
              {(fType === "" || fType === JOB_TYPE_PARTS)  && barRow(JOB_TYPE_PARTS, "🔩", PARTS_ACTIVE_STATUSES)}
            </div>
          </div>
        )
      })()}

      {/* ── เทียบอัตโนมัติกับ ATMS + รถจอดจริง — โฟกัสงานอู่นอกที่ "ขาด" จากระบบ ── */}
      {showWms && (atms || alertRows.length > 0) && (() => {
        const inWms = atms ? atms.pending.filter((p) => p.wms) : []
        const mrIssues = inWms.filter((p) => p.wms!.mrMatch !== "match" && p.mrCode)
        const prFill = atms?.prFill ?? []
        const garageFill = atms?.garageFill ?? []
        // กดทีเดียวได้เฉพาะ "อู่เดียวกันแค่สะกดต่าง / WMS ยังว่าง" — คนละอู่ต้องตัดสินทีละคัน (อาจเป็น Mena-Next ที่ผิด)
        const garageBulk = garageFill.filter((g) => !g.mrConflict && g.kind !== "different").map((g) => g.id)
        const hasIssue = (atms?.missing.length ?? 0) > 0 || mrIssues.length > 0 || prFill.length > 0 || garageFill.length > 0 || alertRows.length > 0
        return (
          <div id="atms-compare" className={`mb-4 rounded-[12px] border px-3 py-2 text-[12px] ${hasIssue ? "border-indigo-300 bg-indigo-50/70 text-indigo-900 dark:border-indigo-500/40 dark:bg-indigo-900/15 dark:text-indigo-200" : "border-[#D8EFE0] bg-[#F0FDF4] text-[#14532D] dark:border-emerald-500/30 dark:bg-emerald-900/10 dark:text-emerald-200"}`}>
            {/* บรรทัดเดียวจบ — ตัวเลขเทียบ Mena-Next และจำนวนงานที่สถานะไม่ตรง เคยเป็นสองแถบซ้อนกัน
                กินพื้นที่เหนือตารางเกือบ 200px · คำอธิบายยาว ๆ ย้ายไปอยู่ใน title ให้ hover อ่านแทน
                flex-wrap ไว้เพื่อให้จอแคบตกบรรทัดแทนที่จะโดนตัดหาย */}
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {atms && (
                <>
                  <span className="font-bold" title={`ข้อมูล Mena-Next อัพเดท ${fmtDateTime(atms.fetchedAt)}`}>🔎 เทียบ Mena-Next</span>
                  <span>อู่นอกจริง <b>{atms.pending.length}</b></span>
                  <span>· ในระบบ <b>{inWms.length}</b></span>
                  {atms.missing.length > 0
                    ? <span className="font-bold text-rose-600 dark:text-rose-300">· ขาด {atms.missing.length}</span>
                    : <span>· ครบ ✓</span>}
                  {(atms.closedInWms?.length ?? 0) > 0 && (
                    <span className="opacity-70" title="ปิดงานใน WMS แล้ว แต่ Mena-Next ยังขึ้นว่ารถจอดซ่อม — ไม่ต้องสร้างรายการใหม่">
                      · ปิดแล้วรอ Mena-Next {atms.closedInWms!.length}
                    </span>
                  )}
                  {(atms.skipped?.length ?? 0) > 0 && (
                    <span className="opacity-70" title="กดตัดออกจากการนับชั่วคราว 2 วัน (แย๊กโม่ / ซ่อมเสร็จ) — ไม่นับเป็นขาด">
                      · ตัดชั่วคราว {atms.skipped!.length}
                    </span>
                  )}
                  {mrIssues.length > 0 && <span className="text-amber-700 dark:text-amber-300">· MR ไม่ตรง {mrIssues.length}</span>}
                  {prFill.length > 0 && <span className="text-amber-700 dark:text-amber-300">· ไม่มี PR {prFill.length}</span>}
                  {garageFill.length > 0 && <span className="text-amber-700 dark:text-amber-300">· อู่ไม่ตรง {garageFill.length}</span>}
                  {(atms.garageFollowed?.length ?? 0) > 0 && (
                    <span className="opacity-70" title={atms.garageFollowed!.map((f) => `${f.from || "(ว่าง)"} → ${f.to}`).join("\n")}>
                      · อู่ปรับตาม Mena-Next {atms.garageFollowed!.length}
                    </span>
                  )}
                  {atms.garageLinked && atms.garageLinked.total > 0 && (
                    <span className="opacity-70" title="ใบงานที่ยังเปิดอยู่ ที่อู่ผูกกับรหัส ATMS แล้ว (ชื่อชุดเดียวกับ Mena-Next)">
                      · อู่ผูก ATMS {atms.garageLinked.linked}/{atms.garageLinked.total}
                    </span>
                  )}
                </>
              )}
              {alertRows.length > 0 && (
                <span className="font-semibold text-amber-700 dark:text-amber-300"
                  title="เช่น รถกลับมาวิ่งแล้วแต่ยังไม่ปิดงาน หรือรถเข้าอู่แล้วแต่งานยัง&quot;แจ้งซ่อมอู่นอก&quot; — กดปุ่มข้าง ๆ เพื่อกรองดูเฉพาะรายการเหล่านี้">
                  {atms ? "· " : ""}⚠ สถานะไม่ตรง {alertRows.length}
                </span>
              )}
              <span className="ml-auto flex shrink-0 items-center gap-1.5">
                {alertRows.length > 0 && (
                  <button
                    onClick={() => setConflictOnly((v) => !v)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${conflictOnly ? "border-amber-500 bg-amber-500 text-white" : "border-amber-400 text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/30"}`}
                  >
                    {conflictOnly ? "แสดงทั้งหมด" : "เฉพาะขัดแย้ง"}
                  </button>
                )}
                {atms && (
                  <button
                    onClick={() => setAtmsOpen((v) => !v)}
                    className="rounded-lg border border-current/30 px-2.5 py-1 text-[11px] font-bold hover:bg-white/50 dark:hover:bg-white/10"
                  >
                    {atmsOpen ? "ซ่อน" : "รายละเอียด"}
                  </button>
                )}
              </span>
            </div>

            {atms && atmsOpen && (
              <div className="mt-3 space-y-3 border-t border-current/10 pt-3">
                {/* งานที่ขาด — สร้างได้ทีละคัน (prefill ให้ครบ) */}
                {atms.missing.length > 0 && (
                  <div>
                    <p className="mb-1.5 font-bold text-rose-700 dark:text-rose-300">❌ จอดซ่อมอู่นอกจริง แต่ยังไม่มีรายการในระบบ ({atms.missing.length} คัน)</p>
                    <div className="space-y-1">
                      {atms.missing.map((m) => (
                        <div key={m.mrCode + m.plate} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-white/70 dark:bg-white/5 px-3 py-1.5">
                          <b className="min-w-[52px]">{m.trucknum || "—"}</b>
                          <span>{m.plate}</span>
                          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-900/30 dark:text-rose-300">จอด {m.days} วัน</span>
                          <span className="text-[12px] opacity-80">{m.mrCode} · {m.step || "-"}</span>
                          {m.vendor && <span className="text-[12px] opacity-60">🏭 {m.vendor}</span>}
                          <span className="ml-auto flex shrink-0 gap-1.5">
                            {/* ไม่ต้องเปิดใบ — ตัดออกจากการนับ 2 วัน (ผู้ใช้สั่ง 02/10/2569) */}
                            {(["แย๊กโม่", "ซ่อมเสร็จ"] as const).map((reason) => (
                              <button
                                key={reason}
                                onClick={() => skipFromAtms(m, reason)}
                                disabled={skipBusy === m.plate}
                                title={`${reason} — ไม่นับว่าขาดในระบบ 2 วัน`}
                                className="rounded-lg border border-slate-300 px-2.5 py-1 text-[12px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:border-white/20 dark:text-slate-300 dark:hover:bg-white/10"
                              >
                                {reason}
                              </button>
                            ))}
                            <button
                              onClick={() => openAddFromAtms(m)}
                              className="rounded-lg bg-[#1B8C4B] px-2.5 py-1 text-[12px] font-bold text-white hover:bg-[#0F6A3C]"
                            >
                              <Plus size={12} className="mr-0.5 inline" /> สร้างรายการ
                            </button>
                          </span>
                          {/* มีใบเก่าที่ปิดไปแล้ว แต่ไม่ใช่รอบเดียวกับ Mena-Next — บอกไว้ให้รู้ว่าไม่ได้ลืมปิดงาน (เคส TH1380) */}
                          {m.lastClosed && (
                            <div className="basis-full text-[11.5px] text-slate-500 dark:text-slate-400">
                              ใบล่าสุดใน WMS: {m.lastClosed.mrNo || "ไม่มี MR"} · {m.lastClosed.status}
                              {m.lastClosed.closedAt ? ` ${fmtDateShort(m.lastClosed.closedAt)}` : ""}
                              {m.lastClosed.closedBy ? ` โดย ${m.lastClosed.closedBy}` : ""}
                              {" "}— คนละรอบกับ Mena-Next ({m.mrCode || "-"}) ต้องเปิดใบใหม่
                              <button type="button" onClick={() => openById(m.lastClosed!.id)} className="ml-1.5 font-semibold underline hover:text-slate-700 dark:hover:text-slate-200">ดูใบเก่า</button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* ปิดงานใน WMS แล้ว (MR เดียวกัน) แต่ Mena-Next ยังไม่อัปเดตรถ — แจ้งให้รู้เฉย ๆ ไม่ต้องสร้างใบ */}
                {(atms.closedInWms?.length ?? 0) > 0 && (
                  <div>
                    <p className="mb-1.5 font-bold text-slate-600 dark:text-slate-300">✅ ปิดงานใน WMS แล้ว — Mena-Next ยังขึ้นว่าจอดซ่อม ({atms.closedInWms!.length} คัน)</p>
                    <p className="-mt-1 mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">MR ตรงกัน หรือจัดซื้อปิดงานไม่เกิน 2 วัน = ฝั่งจัดซื้อจบแล้ว รอ Mena-Next อัปเดต</p>
                    <div className="space-y-1">
                      {atms.closedInWms!.map((m) => {
                        const sm = statusMeta(m.closed.status)
                        const mrDiff = m.closed.matchedBy === "recent" && atmsKey(m.closed.mrNo) !== atmsKey(m.mrCode)
                        return (
                          <div key={m.closed.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-white/70 dark:bg-white/5 px-3 py-1.5 text-slate-600 dark:text-slate-300">
                            <b className="min-w-[52px]">{m.trucknum || "—"}</b>
                            <span>{m.plate}</span>
                            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${sm.cls}`}>{sm.emoji} {m.closed.status}</span>
                            <span className="text-[12px] opacity-80">{m.mrCode}</span>
                            <span className="text-[12px] opacity-80">
                              ปิดโดย {m.closed.closedBy || "—"}{m.closed.closedAt ? ` · ${fmtDateShort(m.closed.closedAt)}` : ""}
                            </span>
                            <span className="text-[12px] opacity-60">Mena-Next: {m.step || "-"} · จอด {m.days} วัน</span>
                            <span className="ml-auto flex shrink-0 gap-1.5">
                              {mrDiff && (
                                <button
                                  onClick={() => openAddFromAtms(m)}
                                  className="rounded-lg border border-amber-400 px-2.5 py-1 text-[12px] font-bold text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/30"
                                >
                                  <Plus size={12} className="mr-0.5 inline" /> สร้างรายการ
                                </button>
                              )}
                              <button
                                onClick={() => openById(m.closed.id)}
                                className="rounded-lg border border-slate-300 px-2.5 py-1 text-[12px] font-bold hover:bg-slate-100 dark:border-white/20 dark:hover:bg-white/10"
                              >
                                เปิดรายการ
                              </button>
                            </span>
                            {/* นับว่าจบเพราะเพิ่งปิด แต่ MR คนละเลข — อาจเป็นรถเข้าซ่อมรอบใหม่ (เคส TH1380) */}
                            {mrDiff && (
                              <div className="basis-full text-[11.5px] font-semibold text-amber-700 dark:text-amber-300">
                                ⚠ MR ไม่ตรง: WMS {m.closed.mrNo || "ไม่มี MR"} / Mena-Next {m.mrCode || "-"} — ถ้ารถเข้าซ่อมรอบใหม่ ให้กดสร้างรายการ (พ้น 2 วันจะกลับไปอยู่ ❌)
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
                {/* กดตัดออกชั่วคราว (แย๊กโม่ / ซ่อมเสร็จ) — ไม่นับเป็นขาด จนพ้นกำหนดหรือ MR เปลี่ยน */}
                {(atms.skipped?.length ?? 0) > 0 && (
                  <div>
                    <p className="mb-1.5 font-bold text-slate-600 dark:text-slate-300">⏸ ตัดออกชั่วคราว ({atms.skipped!.length} คัน)</p>
                    <p className="-mt-1 mb-1.5 text-[11px] text-slate-500 dark:text-slate-400">ไม่นับว่าขาดในระบบ 2 วันนับจากวันที่กด — พ้นแล้ว Mena-Next ยังจอดอยู่จะกลับไปอยู่ ❌</p>
                    <div className="space-y-1">
                      {atms.skipped!.map((m) => (
                        <div key={m.skip.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-white/70 dark:bg-white/5 px-3 py-1.5 text-slate-600 dark:text-slate-300">
                          <b className="min-w-[52px]">{m.trucknum || "—"}</b>
                          <span>{m.plate}</span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700 dark:bg-white/10 dark:text-slate-200">{m.skip.reason}</span>
                          <span className="text-[12px] opacity-80">
                            โดย {m.skip.by || "—"}{m.skip.at ? ` · ${fmtDateShort(bkkDateOf(m.skip.at))}` : ""} · ตัดถึง {fmtDateShort(m.skip.until)}
                          </span>
                          <span className="text-[12px] opacity-60">Mena-Next: {m.mrCode} · {m.step || "-"} · จอด {m.days} วัน</span>
                          <button
                            onClick={() => cancelSkip(m)}
                            disabled={skipBusy === m.plate}
                            className="ml-auto shrink-0 rounded-lg border border-slate-300 px-2.5 py-1 text-[12px] font-bold hover:bg-slate-100 disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/10"
                          >
                            ยกเลิก
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* MR ว่าง/ไม่ตรง — เติมจาก ATMS ได้ */}
                {mrIssues.length > 0 && (
                  <div>
                    <p className="mb-1.5 font-bold text-amber-700 dark:text-amber-300">⚠ เลข MR ในระบบว่างหรือไม่ตรงกับ Mena-Next ({mrIssues.length} คัน)</p>
                    <div className="space-y-1">
                      {mrIssues.map((p) => (
                        <div key={p.wms!.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-white/70 dark:bg-white/5 px-3 py-1.5">
                          <b className="min-w-[52px]">{p.trucknum || "—"}</b>
                          <span>{p.plate}</span>
                          <span className="text-[12px] opacity-80">Mena-Next: {p.mrCode}</span>
                          <span className="text-[12px] opacity-60">{p.wms!.mrMatch === "empty" ? "ระบบยังไม่มี MR" : `ระบบใส่ ${p.wms!.mrNo}`}</span>
                          <button
                            onClick={() => openEditFillMr(p.wms!.id, p.mrCode)}
                            className="ml-auto shrink-0 rounded-lg border border-amber-400 px-2.5 py-1 text-[12px] font-bold text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/30"
                          >
                            เติม MR
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* ไม่มี PR ในระบบ — ATMS มี purchase_links ให้เติม */}
                {prFill.length > 0 && (
                  <div>
                    <p className="mb-1.5 font-bold text-amber-700 dark:text-amber-300">🧾 ไม่มีเลข PR ในระบบ — Mena-Next มีให้เติม ({prFill.length} คัน)</p>
                    <div className="space-y-1">
                      {prFill.map((p) => (
                        <div key={p.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-white/70 dark:bg-white/5 px-3 py-1.5">
                          <b className="min-w-[52px]">{p.fleetNo || "—"}</b>
                          <span>{p.plate}</span>
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-white/10 dark:text-gray-300">{p.status}</span>
                          <span className="text-[12px] opacity-80">PR: {p.prCodes.join(", ")}</span>
                          {p.poCodes.length > 0 && <span className="text-[12px] opacity-60">PO: {p.poCodes.join(", ")}</span>}
                          {p.mrConflict && (
                            <span
                              className="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-900/30 dark:text-rose-300"
                              title={`MR ในระบบ = ${p.wmsMr} แต่ MR งานค้างปัจจุบันใน Mena-Next = ${p.mrCode} — อาจเป็นคนละรอบซ่อม PR นี้อาจไม่ใช่ของงานในระบบ ตรวจ Timeline ก่อนเติม`}
                            >
                              ⚠ MR คนละใบ ({p.wmsMr}) — ตรวจก่อนเติม
                            </span>
                          )}
                          <button
                            onClick={() => openEditFillPr(p)}
                            className="ml-auto shrink-0 rounded-lg border border-amber-400 px-2.5 py-1 text-[12px] font-bold text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/30"
                          >
                            เติม PR{p.poEmpty && p.poCodes.length > 0 ? "+PO" : ""}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {/* ชื่ออู่ไม่ตรงกับ Mena-Next — ทั้งสองระบบใช้ชื่อซัพพลายเออร์ ATMS ชุดเดียวกัน */}
                {garageFill.length > 0 && (
                  <div>
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <p className="font-bold text-amber-700 dark:text-amber-300">🏭 ชื่ออู่ไม่ตรงกับ Mena-Next ({garageFill.length} คัน)</p>
                      {garageBulk.length > 0 && (
                        <button
                          onClick={() => void syncGarageFromNext(garageBulk, "all")}
                          disabled={!!garageSyncBusy}
                          className="ml-auto shrink-0 rounded-lg bg-amber-600 px-2.5 py-1 text-[12px] font-bold text-white hover:bg-amber-700 disabled:opacity-60"
                          title="ใช้ชื่ออู่ตาม Mena-Next กับคันที่เป็นอู่เดียวกันแค่สะกดต่าง หรือ WMS ยังไม่ระบุอู่ · คันที่น่าจะคนละอู่ / MR คนละใบ ต้องตัดสินทีละคัน"
                        >
                          {garageSyncBusy === "all" ? "กำลังอัปเดต..." : `ใช้ตาม Mena-Next ทั้งหมด (${garageBulk.length})`}
                        </button>
                      )}
                    </div>
                    <div className="space-y-1">
                      {garageFill.map((g) => (
                        <div key={g.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-white/70 dark:bg-white/5 px-3 py-1.5">
                          <b className="min-w-[52px]">{g.fleetNo || "—"}</b>
                          <span>{g.plate}</span>
                          <span className="text-[12px] opacity-60">WMS: {g.wmsGarage || "ยังไม่ระบุอู่"}{g.wmsGarage && !g.wmsLinked ? " (ชื่อเดิม)" : ""}</span>
                          <span className="text-[12px] opacity-60">→</span>
                          <span className="text-[12px] font-semibold">Mena-Next: {g.nextGarage}</span>
                          {g.hold && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[11px] font-bold text-slate-700 dark:bg-white/10 dark:text-slate-200" title={g.hold}>
                              ⏸ หยุด sync อัตโนมัติ — ตรวจแล้วแก้อู่เองเพื่อปลด
                            </span>
                          )}
                          {g.kind === "different" && !g.mrConflict && (
                            <span className="rounded bg-orange-100 px-1.5 py-0.5 text-[11px] font-bold text-orange-700 dark:bg-orange-900/30 dark:text-orange-300"
                              title="ชื่อไม่คล้ายกัน — อาจเป็นคนละอู่จริง ตรวจว่าฝั่งไหนถูก: WMS ผิด → ใช้ตาม Mena-Next · Mena-Next ผิด → เปิดใบงานแล้วติ๊กอัปเดต Mena-Next">
                              น่าจะคนละอู่
                            </span>
                          )}
                          {g.mrConflict && (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-900/30 dark:text-rose-300"
                              title={`MR ในระบบ = ${g.wmsMr} แต่งานที่เปิดใน Mena-Next = ${g.mrCode} — อาจเป็นคนละรอบซ่อม ตรวจก่อนเปลี่ยน`}>
                              ⚠ MR คนละใบ ({g.wmsMr})
                            </span>
                          )}
                          {g.kind === "different" && !g.mrConflict && (
                            <button onClick={() => { const r = rows.find((x) => x._id === g.id); if (r) openEdit(r); else swalError("ไม่พบรายการในหน้านี้ — ลองล้างตัวกรองก่อน") }}
                              className="ml-auto shrink-0 rounded-lg border border-indigo-300 px-2.5 py-1 text-[12px] font-bold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-500/40 dark:text-indigo-300 dark:hover:bg-indigo-900/30"
                              title="WMS ถูก Mena-Next ผิด — เปิดใบงาน แล้วติ๊ก &quot;อัปเดต Mena-Next ด้วย&quot;">
                              WMS ถูก
                            </button>
                          )}
                          {g.mrConflict ? (
                            <button onClick={() => openEditFillGarage(g)}
                              className="ml-auto shrink-0 rounded-lg border border-amber-400 px-2.5 py-1 text-[12px] font-bold text-amber-700 hover:bg-amber-100 dark:text-amber-300 dark:hover:bg-amber-900/30">
                              เปิดตรวจ
                            </button>
                          ) : (
                            <button onClick={() => void syncGarageFromNext([g.id], g.id)} disabled={!!garageSyncBusy}
                              className={(g.kind === "different" ? "" : "ml-auto ") + "shrink-0 rounded-lg border border-amber-400 px-2.5 py-1 text-[12px] font-bold text-amber-700 hover:bg-amber-100 disabled:opacity-60 dark:text-amber-300 dark:hover:bg-amber-900/30"}>
                              {garageSyncBusy === g.id ? "..." : "ใช้ตาม Mena-Next"}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                    <p className="mt-1 text-[11px] opacity-70">คันที่ MR ตรงกัน ระบบปรับตาม Mena-Next ให้เองแล้ว · ที่เหลือคือ MR ว่าง/คนละใบ · ถ้าอู่ใน WMS ถูก แต่ Mena-Next ผิด → เปิดใบงาน เลือกอู่ที่ถูก แล้วกดอัพเดทงาน (ระบบส่งไป Mena-Next ให้)</p>
                  </div>
                )}
                {!hasIssue && <p className="opacity-80">รถค้างซ่อมอู่นอกทุกคันมีรายการในระบบครบ และเลข MR/PR/อู่ ตรงกันทั้งหมด 🎉</p>}
              </div>
            )}
          </div>
        )
      })()}

      {/* เตือนทะเบียนซ้ำ — รถ 1 คันต้องมีรายการที่ยังไม่เสร็จได้แค่ 1 รายการ */}
      {showWms && dupList.length > 0 && (
        <div className="mb-4 flex items-start gap-2 rounded-[12px] border border-red-300 bg-red-50 px-4 py-3 text-[13px] text-red-700 dark:border-red-500/40 dark:bg-red-900/20 dark:text-red-300">
          <span className="mt-0.5 shrink-0">⚠</span>
          <span>
            <b>พบรถซ้ำ {dupList.length} คัน</b> (ทะเบียนหรือเบอร์รถตรงกัน) — รถ 1 คันควรมีรายการซ่อมที่ยัง<b>ไม่เสร็จ</b>ได้แค่ 1 รายการ กรุณา<b>ลบให้เหลือคันละ 1 รายการ</b>
            <span className="ml-1 opacity-80">({dupList.join(", ")})</span>
          </span>
        </div>
      )}

      {/* Roomy table (1a) */}
      {(view === "table" || isDone) && (
        <div className="overflow-x-auto rounded-[16px] border border-[#EEF2F0] dark:border-white/8 bg-white dark:bg-[#151a10]">
          <div className="min-w-[920px]">
            {/* header */}
            <div className="sticky top-0 z-10 grid gap-3 border-b border-[#EEF2F0] dark:border-white/8 bg-[#F6FAF7] dark:bg-[#1a1f16] px-4 py-2.5 text-[10.5px] font-bold uppercase tracking-wide text-[#9AA8A0]" style={{ gridTemplateColumns: TABLE_GRID }}>
              <div>อายุงาน</div><div>รถ</div><div>อาการ / รายการอะไหล่ · อู่</div><div>สถานะ · เอกสาร</div><div>📅 กำหนด</div>
            </div>
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="grid gap-3 border-b border-[#F1F5F2] dark:border-white/5 px-4 py-3.5" style={{ gridTemplateColumns: TABLE_GRID }}>
                  <div className="h-6 w-10 animate-pulse rounded bg-gray-100 dark:bg-white/5" />
                  <div className="space-y-1.5"><div className="h-3.5 w-20 animate-pulse rounded bg-gray-100 dark:bg-white/5" /><div className="h-2.5 w-14 animate-pulse rounded bg-gray-100 dark:bg-white/5" /></div>
                  <div className="space-y-1.5"><div className="h-3 w-full animate-pulse rounded bg-gray-100 dark:bg-white/5" /><div className="h-3 w-2/3 animate-pulse rounded bg-gray-100 dark:bg-white/5" /></div>
                  <div className="h-5 w-24 animate-pulse rounded-md bg-gray-100 dark:bg-white/5" />
                  <div className="h-3 w-16 animate-pulse rounded bg-gray-100 dark:bg-white/5" />
                </div>
              ))
            ) : displayRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F0FDF4] dark:bg-[#1B8C4B]/10 text-[#1B8C4B]">
                  {hasFilter ? <Search size={22} /> : <Wrench size={22} />}
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#14271C] dark:text-white">{hasFilter ? "ไม่พบรายการตามตัวกรอง" : "ยังไม่มีรายการซ่อม"}</p>
                  <p className="mt-0.5 text-xs text-[#9AA8A0]">{hasFilter ? "ลองปรับคำค้นหรือล้างตัวกรอง" : "เริ่มบันทึกงานซ่อมรถที่ส่งอู่ภายนอก"}</p>
                </div>
                {hasFilter ? (
                  <button onClick={clearFilters} className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8E4] dark:border-white/10 px-3.5 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"><X size={14} /> ล้างตัวกรอง</button>
                ) : (
                  <button onClick={openAdd} className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B8C4B] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0F6A3C]"><Plus size={15} /> เพิ่มรายการ</button>
                )}
              </div>
            ) : displayRows.map((r) => {
              const sm = statusMeta(r.status)
              const sla = slaInfo(r)
              const days = ageDays(jobStartDate(r))
              const bkt  = days !== null ? agingBucket(days) : null
              const urgent = (days ?? 0) >= 15
              // งานที่ปิดแล้วไม่ต้องขึ้น "เลยกำหนด!" (หน้างานเสร็จเคยแดงทุกแถวที่ปิดหลังวันกำหนด)
              const dueOverdue = !isDoneStatus(r.status) && !!r.dueDate && r.dueDate < todayStr()
              return (
                <div
                  key={r._id}
                  role="button"
                  tabIndex={0}
                  aria-label={`เปิดรายการ ${r.fleetNo || r.plate || ""}`.trim()}
                  onClick={() => openEdit(r)}
                  // กด Enter/Space ที่แถวเพื่อเปิด — เฉพาะตอนโฟกัสอยู่ที่แถวเอง ไม่ใช่ปุ่ม/ลิงก์ข้างใน
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openEdit(r) }
                  }}
                  // พื้นชมพูอ่อนเฉพาะโหมดสว่าง — เดิมใส่เป็น style ตรง ๆ โหมดมืดจึงได้พื้นเกือบขาวกับตัวหนังสือขาว อ่านไม่ออก
                  className={`group grid cursor-pointer items-start gap-3 border-b border-[#F1F5F2] dark:border-white/5 px-4 py-4 transition-colors hover:bg-[#F6FAF7] dark:hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1B8C4B] ${urgent ? "bg-[#FFFBFB] dark:bg-red-950/10" : ""}`}
                  style={{ gridTemplateColumns: TABLE_GRID }}
                >
                  {/* อายุงาน — ตัวเลขใหญ่ สีตามความช้า */}
                  <div
                    className="flex gap-2.5"
                    title={
                      jobStartDate(r) && jobStartDate(r) !== r.receivedDate
                        ? `นับจากวันที่รถเข้าอู่ ${fmtDateShort(r.garageInDate)} (เก่ากว่าวันรับแจ้ง ${fmtDateShort(r.receivedDate)} — รายการนี้คีย์ย้อนหลัง)`
                        : `นับจากวันรับแจ้ง ${fmtDateShort(r.receivedDate)}`
                    }
                  >
                    <div className="w-1.5 shrink-0 self-stretch rounded-full" style={{ background: bkt?.text ?? "#9ca3af" }} />
                    <div>
                      <div className="text-[26px] font-semibold leading-none" style={{ fontFamily: "'Mitr', sans-serif", color: bkt?.text ?? "#9ca3af" }}>{days ?? "—"}</div>
                      <div className="mt-1 text-[11px] text-[#9AA8A0]">วัน</div>
                      {jobStartDate(r) && jobStartDate(r) !== r.receivedDate && (
                        <div className="mt-0.5 text-[10px] leading-tight text-[#9AA8A0]">จากวันเข้าอู่</div>
                      )}
                    </div>
                  </div>
                  {/* รถ */}
                  <div className="min-w-0">
                    <div className="truncate text-[17px] font-bold text-[#14271C] dark:text-white" title={r.fleetNo || r.plate}>{r.fleetNo || r.plate || "—"}</div>
                    {r.fleetNo && r.plate && <div className="text-[13px] font-medium text-[#5B7568]">{r.plate}</div>}
                    {/* สถานะรายวันล่าสุดของรถ (จาก mena-intelligence) */}
                    {dailyStatus[r.plate] && (
                      <div
                        className={`mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold ${DAILY_GROUP_CLS[dailyStatus[r.plate].group] ?? DAILY_GROUP_CLS.unknown}`}
                        title={`สถานะรถรายวันล่าสุด ${dailyStatus[r.plate].date} · ค้างซ่อม (B/BA ต่อเนื่อง) ${dailyStatus[r.plate].streak_days ?? 0} วัน · อายุงาน ${days ?? "-"} วัน`}
                      >
                        📊 {dailyStatus[r.plate].status}
                        {dailyStatus[r.plate].label && <span className="font-medium">{dailyStatus[r.plate].label}</span>}
                        {(dailyStatus[r.plate].streak_days ?? 0) > 0 && (
                          <span className="font-semibold">· ค้างซ่อม {dailyStatus[r.plate].streak_days}{dailyStatus[r.plate].streak_capped ? "+" : ""} วัน</span>
                        )}
                        <span className="font-normal opacity-70">· ถึง {dailyStatus[r.plate].date.slice(5)}</span>
                      </div>
                    )}
                    {/* ข้อมูล ATMS + รถจอดจริง (real-time จาก fleet) */}
                    {(() => {
                      const a = atmsOf(r)
                      if (!a || jobTypeOf(r) === JOB_TYPE_PARTS) return null
                      // ขั้นตอนไม่ตรง = เปลี่ยนเป็นสีเหลือง พร้อมบอกว่าแต่ละฝั่งอยู่ขั้นไหน
                      const cmp   = stageCmpOf(r)
                      const stageNote = cmp
                        ? ` · WMS "${r.status}" = ขั้น ${REPAIR_STAGES[stageOfRepair(r)]} · Mena-Next "${a.step}" = ขั้น ${REPAIR_STAGES[stageOfNextStep(a.step)]}${cmp === "diff" ? " (คนละขั้น)" : " (ตรงกัน)"}`
                        : ""
                      return (
                        <div
                          className={`mt-1 inline-flex flex-wrap items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold ${cmp === "diff" ? "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300" : "bg-indigo-50 text-indigo-700 dark:bg-indigo-900/25 dark:text-indigo-300"}`}
                          title={`Mena-Next: ${a.mrCode || "-"}${a.vendor ? " · อู่ " + a.vendor : ""}${a.stepAt ? " · อัพเดท " + a.stepAt : ""}${a.since ? " · จอดตั้งแต่ " + a.since : ""}${stageNote}`}
                        >
                          {cmp === "diff" ? "⚠️" : "🛠"} {a.step || "Mena-Next"}
                          {a.parkedDays !== null && <span className="font-semibold">· จอดจริง {a.parkedDays} วัน</span>}
                        </div>
                      )
                    })()}
                    {(() => {
                      const al = jobAlertOf(r)
                      if (!al) return null
                      return al.kind === "update_needed" ? (
                        <div className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-400 dark:bg-amber-900/30 dark:text-amber-300" title={al.title}>
                          ⚠ {al.text}
                        </div>
                      ) : (
                        <div className="mt-1 inline-flex items-center gap-1 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-900/30 dark:text-sky-300" title={al.title}>
                          ℹ️ {al.text}
                        </div>
                      )
                    })()}
    {/* ป้ายประเภทงาน — ระบุชัดทั้งสองแบบ */}
                    {jobTypeOf(r) === JOB_TYPE_PARTS
                      ? <div className="mt-1 inline-flex items-center gap-1 rounded bg-[#EEF2FF] px-1.5 py-0.5 text-[11px] font-bold text-[#3b5bdb] dark:bg-blue-900/25 dark:text-blue-300">🔩 อะไหล่ลงคัน</div>
                      : <div className="mt-1 inline-flex items-center gap-1 rounded bg-[#FFF3E8] px-1.5 py-0.5 text-[11px] font-bold text-[#C2410C] dark:bg-orange-900/25 dark:text-orange-300">🔧 อู่นอก</div>}
                    {isDup(r) && <div className="mt-1 inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-bold text-red-700 dark:bg-red-900/30 dark:text-red-300">⚠ ทะเบียนซ้ำ — ต้องลบ</div>}
                    {(r.fleet || r.plant) && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {r.fleet && <span className="rounded bg-[#EAF6EE] px-1.5 py-0.5 text-[11px] font-medium text-[#0F6A3C] dark:bg-[#1B8C4B]/15 dark:text-[#4ade80]" title={`ฟลีท: ${r.fleet}`}>🚚 {r.fleet}</span>}
                        {r.plant && <span className="rounded bg-[#EEF2FF] px-1.5 py-0.5 text-[11px] font-medium text-[#3b5bdb] dark:bg-blue-900/25 dark:text-blue-300" title={`แพล้นท์: ${r.plant}`}>🏭 {r.plant}</span>}
                      </div>
                    )}
                    {(r.driverName || r.driverPhone) && (
                      <div className="mt-1 text-[12px] text-[#5B7568] dark:text-gray-400">
                        👤 {r.driverName || "—"}
                        {r.driverPhone && <a href={`tel:${r.driverPhone.replace(/[^0-9+]/g, "")}`} onClick={(e) => e.stopPropagation()} className="ml-1.5 font-medium text-[#1B8C4B] hover:underline">📞 {r.driverPhone}</a>}
                      </div>
                    )}
                    {r.mrNo && <div className="mt-1 font-mono text-[11.5px] text-[#9AA8A0]"><CopyText value={r.mrNo} /></div>}
                  </div>
                  {/* อาการ + อู่ (รวมช่องเดียว — พื้นที่กว้าง อ่านสบาย) */}
                  <div className="min-w-0">
                    <div className="line-clamp-3 text-[14px] leading-[1.55] text-[#37473E] dark:text-gray-200" title={r.symptom}>{r.symptom || "—"}</div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="text-[13px] font-medium text-[#5B7568] dark:text-gray-400">🏭 {r.garage || "ยังไม่ระบุอู่"}</span>
                      {r.drivableStatus === "วิ่งไม่ได้" && <span className="rounded bg-[#DC2626] px-2 py-0.5 text-[11px] font-bold text-white">🛑 วิ่งไม่ได้</span>}
                      {r.drivableStatus === "วิ่งได้" && <span className="rounded bg-[#ECFDF3] px-2 py-0.5 text-[11px] font-medium text-[#1B8C4B]">✓ วิ่งได้</span>}
                      {r.cementStatus === "มีปูน" && <span className="rounded bg-[#DC2626] px-2 py-0.5 text-[11px] font-bold text-white">⚠ มีปูน</span>}
                      {r.cementStatus === "ไม่มีปูน" && <span className="rounded bg-[#ECFDF3] px-2 py-0.5 text-[11px] font-medium text-[#1B8C4B]">✓ ไม่มีปูน</span>}
                      {r.breakdownLocation && (mapUrl(r.breakdownLocation)
                        ? <a href={mapUrl(r.breakdownLocation)!} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="rounded bg-[#FEECEC] px-2 py-0.5 text-[11px] font-semibold text-[#DC2626] hover:underline">📍 จุดรถเสีย</a>
                        : <span className="rounded bg-[#FEECEC] px-2 py-0.5 text-[11px] font-medium text-[#DC2626]" title={r.breakdownLocation}>📍 {r.breakdownLocation.slice(0, 30)}{r.breakdownLocation.length > 30 ? "…" : ""}</span>)}
                      {r.repairPrice > 0 && <span className="rounded bg-[#ECFDF3] px-2 py-0.5 text-[12px] font-semibold text-[#1B8C4B]">฿ {fmtNum(r.repairPrice)}</span>}
                      {r.warranty && <span className="rounded bg-[#F1F5F2] px-2 py-0.5 text-[11px] font-medium text-[#5B7568]">🛡 {r.warranty}</span>}
                    </div>
                  </div>
                  {/* สถานะ · เอกสาร — chip ใหญ่ + progress ตามขั้น workflow */}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12.5px] font-semibold ${sm.cls}`}><span>{sm.emoji}</span>{sm.value}</span>
                      {!!r.waitingQuote && <span className="rounded-lg bg-cyan-100 px-2 py-1 text-[11.5px] font-semibold text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300">🔍 รอใบเสนอราคา</span>}
                      {sla?.over && <span className="rounded bg-[#FEECEC] px-1.5 py-0.5 text-[11px] font-semibold text-[#DC2626]">⏱️ ค้าง {sla.hours} ชม. (เกิน 24 ชม.)</span>}
                    </div>
                    {(() => {
                      const flow = statusesFor(jobTypeOf(r))
                      const idx  = flow.findIndex((x) => x.value === r.status)
                      return (
                        <div className="mt-1.5 flex max-w-[220px] gap-0.5" title={`ขั้นที่ ${idx + 1} จาก ${flow.length}`}>
                          {flow.map((_, i) => (
                            <span key={i} className="h-1.5 flex-1 rounded-full" style={{ background: i <= idx ? barColor(r.status) : "#E5E7EB" }} />
                          ))}
                        </div>
                      )
                    })()}
                    {/* ยืนยันตรวจเช็คประจำวัน — กดได้จากตารางเลย ไม่ต้องเปิด modal (ยกเว้นสถานะที่ไม่ต้องเช็ค) */}
                    {!isDone && needsDailyCheck(r) && (
                      <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
                        {checkedToday(r) ? (
                          <span
                            className="inline-flex items-center gap-1 rounded bg-[#ECFDF3] px-1.5 py-0.5 text-[11px] font-semibold text-[#1B8C4B] dark:bg-emerald-900/25 dark:text-emerald-300"
                            title={`ยืนยันโดย ${r.lastCheckedBy || "-"} · ${fmtDateTime(r.lastCheckedAt!)}`}
                          >
                            ✅ เช็คแล้ววันนี้
                          </span>
                        ) : (
                          <button
                            onClick={() => confirmCheck(r)}
                            disabled={checking === r._id}
                            title={r.lastCheckedAt ? `เช็คล่าสุด ${fmtDateTime(r.lastCheckedAt)} โดย ${r.lastCheckedBy || "-"}` : "ยังไม่เคยยืนยันตรวจเช็ค"}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#BEE8F1] dark:border-cyan-900/40 px-2 py-0.5 text-[11px] font-semibold text-[#0E7490] dark:text-cyan-300 transition hover:bg-[#F0FBFD] dark:hover:bg-cyan-950/20 disabled:opacity-50"
                          >
                            {checking === r._id ? "กำลังบันทึก..." : "☑️ ยืนยันเช็ควันนี้"}
                          </button>
                        )}
                      </div>
                    )}
                    {etaOverdueOf(r) > 0 && (
                      <div className="mt-1.5 mr-1 inline-flex items-center gap-1 rounded bg-[#F3E8FF] px-1.5 py-0.5 text-[11px] font-bold text-[#7C3AED] dark:bg-violet-900/25 dark:text-violet-300" title={`เคยบอกว่าจะพ้นสถานะ "${r.status}" ภายใน ${fmtDateShort(r.stageEta)}`}>⏰ เลยคาด {etaOverdueOf(r)} วัน</div>
                    )}
                    {!r.prCode?.trim() && (
                      <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-[#FDF3DD] px-1.5 py-0.5 text-[11px] font-semibold text-[#B07D12] dark:bg-amber-900/25 dark:text-amber-300">⚠ ยังไม่มี PR</div>
                    )}
                    {(r.quotationDetail?.trim() || (r.quotationImages?.length ?? 0) > 0) && (
                      <div className="mt-1.5 ml-1 inline-flex items-center gap-1 rounded bg-[#E6F7FB] px-1.5 py-0.5 text-[11px] font-semibold text-[#0E7490] dark:bg-cyan-900/25 dark:text-cyan-300">🧾 มีใบเสนอราคา{(r.quotationImages?.length ?? 0) > 0 ? ` (${r.quotationImages!.length} ไฟล์)` : ""}</div>
                    )}
                    {(r.prCode || r.poCode) && (
                      <div className="mt-1.5 flex flex-wrap gap-1 font-mono text-[11.5px] text-[#5B7568]">
                        {r.prCode && splitCodes(r.prCode).map((pr, i) => (
                          <span key={i} className="inline-flex items-center gap-1 rounded bg-[#F6FAF7] dark:bg-white/5 px-1.5 py-0.5">PR <CopyText value={pr} /></span>
                        ))}
                        {r.poCode && splitCodes(r.poCode).map((po, i) => (
                          <span key={i} className="inline-flex items-center gap-1 rounded bg-[#F6FAF7] dark:bg-white/5 px-1.5 py-0.5">PO <CopyText value={po} /></span>
                        ))}
                      </div>
                    )}
                  </div>
                  {/* กำหนด */}
                  <div className="min-w-0 text-[12.5px]">
                    {r.dueDate
                      ? <div className={dueOverdue ? "font-bold text-[#DC2626]" : "font-medium text-[#37473E] dark:text-gray-300"}>📅 {fmtDateShort(r.dueDate)}{dueOverdue && <div className="text-[11px] font-semibold">เลยกำหนด!</div>}</div>
                      : <span className="text-[#C6D0CA]">—</span>}
                    {isDone && r.completedDate && <div className="mt-1 text-[12px] font-semibold text-[#1B8C4B]">🏁 {fmtDateShort(r.completedDate)}</div>}
                    {/* ตรวจเช็คประจำวันล่าสุด — เมื่อไหร่ โดยใคร */}
                    {!isDone && r.lastCheckedAt && (
                      <div
                        className={`mt-1.5 text-[11px] leading-snug ${checkedToday(r) ? "text-[#1B8C4B]" : "text-[#9AA8A0]"}`}
                        title={`ตรวจเช็คล่าสุด ${fmtDateTime(r.lastCheckedAt)} โดย ${r.lastCheckedBy || "-"}`}
                      >
                        ☑️ เช็คล่าสุด {fmtDateTime(r.lastCheckedAt)}
                        <div className="truncate">โดย {r.lastCheckedBy || "-"}</div>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Kanban board — แยกบอร์ดต่อประเภทงาน (workflow คนละชุด) */}
      {/* แผนซ่อม — gantt วางแผนรถเข้าอู่นอกล่วงหน้า (หลายแผนต่อทะเบียนได้) */}
      {view === "garage" && !isDone && <GarageLoadTab />}

      {/* Modal — ฟอร์มหน้าเดียว (บนลงล่าง) header/footer ตรึง เนื้อหาเลื่อน */}
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-sm">
          {/* Drawer แนบขอบขวา เต็มความสูง เนื้อหาเลื่อนต่อเนื่อง (เดิมเป็นการ์ดลอยกลางจอ)
              ที่ยังต้องระวังเรื่อง zoom เหมือนเดิม: ค่า % เบราว์เซอร์แปลงให้เข้ากับ zoom แล้ว (ห้ามหารซ้ำ)
              แต่หน่วยสัมบูรณ์อย่าง rem ไม่ถูกแปลง ต้องหารด้วย zoom เอง — ไม่งั้นตั้ง ก+++ แล้ว drawer
              กว้างเกินจอ · ความสูงใช้ 100% ของ overlay จึงปลอดภัยทุกระดับ ไม่ต้องแตะ */}
          <div
            className="drawer-in flex h-full flex-col border-l border-[#EEF2F0] dark:border-white/10 bg-white dark:bg-[#151a10] shadow-2xl"
            style={{
              zoom: modalZoom === 1 ? undefined : modalZoom,
              width: "100%",
              maxWidth: modalFull ? "100%" : `calc(52rem / ${modalZoom})`,
              height: "100%",
            }}
          >
            {/* flex-wrap ทั้งสองชั้น — บนจอแคบ drawer กว้างเท่าจอ ปุ่มชุดนี้ (แก้ไข/คัดลอก 2 ปุ่ม/
                ชิปขนาด 4 ตัว/เต็มจอ/ปิด) รวมกันเกิน 500px ถ้าไม่ตกบรรทัดจะหลุดออกนอกขอบแล้วกดไม่ได้
                วัดจริงที่จอ 390px ก่อนแก้: ขอบขวาของแถบปุ่มอยู่ที่ 543px */}
            <div className="flex flex-wrap items-center justify-between gap-y-2 border-b border-[#EEF2F0] dark:border-white/8 px-3 py-3 sm:px-5 sm:py-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <h2 className="text-[17px] font-semibold text-[#14271C] dark:text-white" style={{ fontFamily: "'Mitr', sans-serif" }}>
                  {isParts ? "รายการอะไหล่ลงคัน" : "รายการแจ้งซ่อม"}
                </h2>
                {editId && (
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${isParts ? "bg-[#EEF2FF] text-[#3b5bdb] dark:bg-blue-900/25 dark:text-blue-300" : "bg-[#F1F5F2] dark:bg-white/10 text-[#5B7568] dark:text-gray-300"}`}>
                    {isParts ? "🔩" : "🔧"} {formJobType}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {editId && (
                  <button onClick={copyShareLink} title="คัดลอกลิงก์แชร์รายการนี้" className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8E4] dark:border-white/10 px-2.5 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 transition hover:bg-[#F0FDF4] hover:text-[#1B8C4B] dark:hover:bg-white/5">
                    <Link2 size={14} /> คัดลอกลิงก์
                  </button>
                )}
                {editId && (
                  <button onClick={copyCarSummary} title="คัดลอกสรุปรายการนี้เป็นข้อความสำหรับส่งกลุ่มไลน์" className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8E4] dark:border-white/10 px-2.5 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 transition hover:bg-[#F0FDF4] hover:text-[#1B8C4B] dark:hover:bg-white/5">
                    <ClipboardList size={14} /> คัดลอกสรุปรถ
                  </button>
                )}
                {/* ขยายตัวอักษร / เต็มจอ — ค่าที่ตั้งไว้จำข้ามการเปิดรายการถัดไป (ผู้ใช้ขอ 25/08/2026) */}
                <div className="ml-1 inline-flex items-center gap-0.5 rounded-lg border border-[#E2E8E4] dark:border-white/10 bg-[#F6FAF7] dark:bg-white/5 p-0.5"
                  role="group" aria-label="ขนาดตัวอักษรในหน้าต่างนี้">
                  {MODAL_ZOOMS.map((z, i) => (
                    <button
                      key={z}
                      onClick={() => pickZoom(z)}
                      aria-pressed={modalZoom === z}
                      title={`ขนาด ${Math.round(z * 100)}%`}
                      className={`rounded px-1.5 py-0.5 text-[11px] font-bold transition ${modalZoom === z
                        ? "bg-[#1B8C4B] text-white shadow-sm"
                        : "text-gray-600 dark:text-gray-300 hover:bg-white hover:text-[#14271C] dark:hover:bg-white/10"}`}
                    >
                      ก{"+".repeat(i)}
                    </button>
                  ))}
                </div>
                <button
                  onClick={toggleFull}
                  title={modalFull ? "ย่อกลับขนาดปกติ" : "ขยายเต็มจอ"}
                  aria-label={modalFull ? "ย่อกลับขนาดปกติ" : "ขยายเต็มจอ"}
                  className="rounded-lg border border-[#E2E8E4] dark:border-white/10 p-1.5 text-gray-600 dark:text-gray-300 transition hover:bg-[#F0FDF4] hover:text-[#1B8C4B] dark:hover:bg-white/5"
                >
                  {modalFull ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
                <button onClick={() => void requestClose()} title="ปิด" aria-label="ปิดหน้าต่าง" className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5">
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* แถบสรุป — สิ่งที่ต้องรู้ทันทีอยู่บนสุดตลอด ไม่ว่าจะเลื่อนฝั่งไหน */}
            {editId && (() => {
              const today   = bkkDate()
              const etaOver = stageEtaOverdueDays(form, today)
              const dueOver = !!form.dueDate && form.dueDate < today && !isDoneStatus(form.status)
              const cell = "bg-white dark:bg-[#151a10] px-3.5 py-2"
              const cap  = "text-[10px] font-medium uppercase tracking-wide text-[#9AA8A0]"
              // สูงสุด 3 คอลัมน์ ไม่ใช่ 6 — drawer ถูกจำกัดที่ 52rem (832px) ต่อให้จอ 4K ก็ไม่กว้างกว่านี้
              // 6 คอลัมน์จึงได้ช่องละ ~138px เสมอ หัก px-3.5 สองข้างเหลือเนื้อที่ 110px ขณะที่
              // "⏳ แจ้งซ่อมอู่นอก" ต้องการ 117px = โดน truncate ตัดทิ้งทุกจอ (วัดจริง 01/09/2026)
              // 3 คอลัมน์ได้ช่องละ ~277px เหลือเฟือ และอ่านเป็น 2 แถวง่ายกว่าแถวเดียว 6 ช่องแน่น ๆ
              return (
                <div className="grid shrink-0 grid-cols-2 gap-px border-b border-[#EEF2F0] dark:border-white/8 bg-[#EEF2F0] dark:bg-white/8 sm:grid-cols-3">
                  <div className={cell}>
                    <p className={cap}>รถ</p>
                    <p className="truncate text-[15px] font-bold leading-tight text-[#14271C] dark:text-white" style={{ fontFamily: "'Mitr', sans-serif" }}>{form.fleetNo || form.plate || "—"}</p>
                    {form.fleetNo && form.plate && <p className="truncate text-[11px] text-[#5B7568] dark:text-gray-400">{form.plate}</p>}
                  </div>
                  <div className={cell}>
                    <p className={cap}>สถานะ</p>
                    <p className="truncate text-[13px] font-bold leading-tight text-[#14271C] dark:text-white">{statusMeta(form.status).emoji} {form.status || "—"}</p>
                    <p className="text-[11px] text-[#5B7568] dark:text-gray-400">
                      มา {ageDays(form.statusSince || jobStartDate(form)) ?? "-"} วัน
                      {!!form.waitingQuote && <span className="ml-1 font-semibold text-[#0E7490] dark:text-cyan-300">· รอใบเสนอราคา</span>}
                    </p>
                  </div>
                  <div className={cell}>
                    <p className={cap}>คาดพ้นขั้นนี้</p>
                    <p className={`text-[13px] font-bold leading-tight ${etaOver > 0 ? "text-[#DC2626]" : form.stageEta ? "text-[#7C3AED] dark:text-violet-300" : "text-[#C6CFC9]"}`}>
                      {form.stageEta ? fmtDateShort(form.stageEta) : "ยังไม่ระบุ"}
                    </p>
                    {etaOver > 0 && <p className="text-[11px] font-semibold text-[#DC2626]">เลยมา {etaOver} วัน</p>}
                  </div>
                  <div className={cell}>
                    <p className={cap}>{isParts ? "กำหนดของถึง" : "กำหนดเสร็จ"}</p>
                    <p className={`text-[13px] font-bold leading-tight ${dueOver ? "text-[#DC2626]" : form.dueDate ? "text-[#14271C] dark:text-white" : "text-[#C6CFC9]"}`}>
                      {form.dueDate ? fmtDateShort(form.dueDate) : "—"}
                    </p>
                    {dueOver && <p className="text-[11px] font-semibold text-[#DC2626]">เลยกำหนด</p>}
                  </div>
                  <div className={cell}>
                    <p className={cap}>ฟลีท · แพล้นท์</p>
                    <p className="truncate text-[13px] font-semibold leading-tight text-[#14271C] dark:text-white">{form.fleet || "—"}</p>
                    <p className="truncate text-[11px] text-[#5B7568] dark:text-gray-400">{form.plant || "—"}</p>
                  </div>
                  <div className={cell}>
                    <p className={cap}>{isParts ? "อู่ / ร้าน" : "อู่ซ่อม"}</p>
                    <p className="truncate text-[13px] font-semibold leading-tight text-[#14271C] dark:text-white" title={form.garage}>{form.garage || "—"}</p>
                    {/* เบอร์โทรอู่ใต้ชื่อ (ผู้ใช้สั่ง 22/10/2569) — แหล่งเดียวกับหน้าหาอู่ กดแล้วโทรได้เลยบนมือถือ */}
                    {!!form.garage?.trim() && (() => {
                      const ph = garagePhones[form.garage.trim()]
                      if (ph === undefined) return <p className="text-[11px] text-[#C6CFC9]">…</p>
                      if (!ph) return <p className="truncate text-[11px] text-[#9AA8A0]">ยังไม่มีเบอร์</p>
                      const tel = ((ph.match(/0\d[\d\- ]{7,12}/) ?? [""])[0]).replace(/\D/g, "")
                      return tel.length >= 9
                        ? <a href={`tel:${tel}`} title={`โทร ${ph}`} className="block truncate text-[12px] font-semibold text-[#1B8C4B] hover:underline dark:text-emerald-300">📞 {ph}</a>
                        : <p className="truncate text-[12px] text-[#5B7568] dark:text-gray-400" title={ph}>📞 {ph}</p>
                    })()}
                    <p className="truncate font-mono text-[11px] text-[#5B7568] dark:text-gray-400" title={form.mrNo}>{form.mrNo || "ไม่มี MR"}</p>
                  </div>
                </div>
              )
            })()}

            {/* body — คอลัมน์เดียว เลื่อนต่อเนื่องทั้งก้อน (เปลี่ยนจาก 2 คอลัมน์เลื่อนแยกกัน 01/09/2026)
                drawer กว้างสุด 52rem ถ้าแบ่งสองคอลัมน์จะเหลือฝั่งละ ~400px ซึ่งแคบเกินสำหรับข้อความไทย
                และ "เลื่อนแยกกัน" ทำให้ต้องเลือกว่าจะเลื่อนกล่องไหน — ใน drawer ควรเลื่อนทีเดียวจบ
                กล่องลูกจึงต้องไม่ตั้ง overflow-y ของตัวเองอีก ไม่งั้นเกิดสกอลล์ซ้อนสกอลล์ */}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              <div className="min-w-0 space-y-2 px-3.5 py-3">
              {/* ── ✍️ อัพเดทงาน (ใบเดิม) — สถานะ + วันคาด + ข้อความ อยู่บนสุด · ช่องด้านล่างแก้ได้เลย
                  แล้วกดปุ่มอัพเดทงานท้ายหน้าต่างครั้งเดียว บันทึกทั้งหมดพร้อมกัน ── */}
              {editId && (
                <section className="overflow-hidden rounded-xl border border-[#C9B5F7] dark:border-violet-500/40 bg-white dark:bg-[#151a10]">
                  <div className="flex flex-wrap items-baseline gap-x-2 border-b border-[#E4D5FB] dark:border-violet-500/30 bg-[#F3E8FF] dark:bg-violet-500/15 px-3 py-1.5">
                    <span className="text-[13.5px] font-bold text-[#7C3AED] dark:text-violet-300" style={{ fontFamily: "'Mitr', sans-serif" }}>✍️ อัพเดทงาน</span>
                    <span className="text-[11px] text-[#7C3AED]/70 dark:text-violet-300/70">แก้ช่องไหนก็ได้ในหน้านี้ แล้วกด “อัพเดทงาน” ด้านล่างครั้งเดียว</span>
                  </div>
                  <div className="space-y-2.5 p-3">
                    <div>
                      <label className={labelCls}>สถานะ</label>
                      <div className="flex flex-wrap gap-1.5">
                        {statusesFor(formJobType).map((st) => {
                          const on   = form.status === st.value
                          const same = st.value === origStatus
                          return (
                            <button
                              key={st.value}
                              type="button"
                              onClick={() => changeStatus(st.value)}
                              disabled={statusLocked && !same}
                              className={`rounded-full border px-2.5 py-1.5 text-[12px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${on
                                ? "border-[#1B8C4B] bg-[#1B8C4B] text-white"
                                : "border-[#E2E8E4] dark:border-white/10 text-[#5B7568] dark:text-gray-300 hover:bg-[#F6FAF7] dark:hover:bg-white/5"}`}
                            >
                              {st.emoji} {st.value}
                              {same && <span className={`ml-1 text-[10px] font-bold ${on ? "text-white/80" : "text-[#9AA8A0]"}`}>· ขั้นเดิม</span>}
                            </button>
                          )
                        })}
                      </div>
                      {statusLocked && <p className="mt-1 text-[11px] text-[#9AA8A0]">🔒 ปิดงานแล้ว ({origStatus}) — เปลี่ยน/ย้อนสถานะไม่ได้ แต่ยังแก้ช่องข้อมูลได้</p>}
                    </div>
                    {stageEtaBlock}
                    <div>
                      <label className={labelCls}>
                        เกิดอะไรขึ้น {noteRequired
                          ? <span className="text-[#DC2626]">*</span>
                          : <span className="text-[10px] font-normal text-gray-400">(แก้แค่ช่องข้อมูล ไม่ต้องพิมพ์ก็ได้)</span>}
                      </label>
                      <div className="mb-1.5 flex flex-wrap gap-1.5">
                        {QUICK_NOTES.map((qn) => (
                          <button
                            key={qn}
                            type="button"
                            onClick={() => setUpdNote((n) => (n.trim() ? `${n.trim()} · ${qn}` : qn))}
                            className="rounded-lg border border-[#E2E8E4] dark:border-white/10 px-2 py-1 text-[11.5px] text-[#5B7568] dark:text-gray-300 transition hover:bg-[#F6FAF7] dark:hover:bg-white/5"
                          >
                            + {qn}
                          </button>
                        ))}
                      </div>
                      <textarea
                        rows={2}
                        value={updNote}
                        onChange={(e) => setUpdNote(e.target.value)}
                        placeholder="เล่าสั้น ๆ ว่าคืบหน้าถึงไหน / ติดอะไรอยู่"
                        className={inputCls + " resize-y"}
                      />
                    </div>
                    {missingReq.length > 0 && (
                      <p className="rounded-md bg-[#FDF3DD] px-2 py-1 text-[11px] text-[#B07D12]">
                        ⚠ ปิดงานเป็น “{form.status}” ต้องกรอกให้ครบ: {missingReq.map((m) => m.label).join(", ")} (ช่องที่ไฮไลต์สีเหลืองด้านล่าง)
                      </p>
                    )}
                  </div>
                </section>
              )}
              {/* ── หมวด 1: ข้อมูลรถ (เขียว) ── */}
              <section className="overflow-hidden rounded-xl border border-[#D6EFDF] dark:border-[#1B8C4B]/30">
              <button type="button" onClick={() => toggleSec("vehicle", true)} className="flex w-full items-center gap-2 border-b border-[#D6EFDF] dark:border-[#1B8C4B]/30 bg-[#EAF6EE] dark:bg-[#1B8C4B]/15 px-3 py-1.5 text-left text-[13.5px] font-bold text-[#0F6A3C] dark:text-[#4ade80]" style={{ fontFamily: "'Mitr', sans-serif" }}>🚚 ข้อมูลรถ{secChevron(secOpen("vehicle", true))}</button>
              {secOpen("vehicle", true) && (
                <div className="grid grid-cols-6 gap-x-3 gap-y-2.5 p-3">
                  {/* ประเภทงาน — เลือกได้เฉพาะตอนสร้างใหม่ (แก้ไขเปลี่ยนประเภทไม่ได้ เพราะ workflow คนละชุด) */}
                  {!editId && (
                    <div className="col-span-6 sm:col-span-2">
                      <label className={labelCls}>ประเภทงาน</label>
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { value: JOB_TYPE_GARAGE, emoji: "🔧", title: "ซ่อมอู่นอก",     desc: "ส่งรถซ่อมที่อู่ภายนอก" },
                          { value: JOB_TYPE_PARTS,  emoji: "🔩", title: "อะไหล่ลงคัน",    desc: "สั่งซื้ออะไหล่มาลงคัน" },
                        ].map((t) => {
                          const active = formJobType === t.value
                          return (
                            <button
                              key={t.value}
                              type="button"
                              onClick={() => setJobType(t.value)}
                              className={`rounded-xl border-2 px-3 py-3 text-left transition ${active ? "border-[#1B8C4B] bg-[#F0FDF4] dark:bg-[#1B8C4B]/10" : "border-[#E2E8E4] dark:border-white/10 hover:border-[#1B8C4B]/40"}`}
                            >
                              <span className="flex items-center gap-1.5 text-[14px] font-bold text-[#14271C] dark:text-white">{t.emoji} {t.title}{active && <Check size={14} className="text-[#1B8C4B]" />}</span>
                              <span className="mt-0.5 block text-[11px] text-[#9AA8A0]">{t.desc}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                  <div className="col-span-6 sm:col-span-2">
                    <label className={labelCls}>ทะเบียนรถ <span className="font-bold text-[#DC2626]">*</span></label>
                    <PlateCombobox
                      plate={form.plate}
                      onChange={(plate, fleetNo) => setForm((f) => ({ ...f, plate, ...(fleetNo !== undefined ? { fleetNo } : {}) }))}
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <label className={labelCls}>เบอร์รถ <span className="text-[10px] font-normal text-gray-400">(auto · พิมพ์เพื่อค้นหาได้)</span></label>
                    <FleetNoCombobox
                      fleetNo={form.fleetNo}
                      onChange={(fleetNo, plate) => setForm((f) => ({ ...f, fleetNo, ...(plate !== undefined ? { plate } : {}) }))}
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <label className={labelCls}>วันที่รับแจ้ง</label>
                    <input type="date" value={form.receivedDate} onChange={(e) => setForm({ ...form, receivedDate: e.target.value })} className={inputCls + dateBadCls(form.receivedDate)} />
                    <DateYearHint value={form.receivedDate} />
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <label className={labelCls} title={vdRef ? `อ้างอิงข้อมูลรถ ณ วันที่ ${vdRef} (atms.vehicle_daily)` : undefined}>ฟลีท <span className="text-[10px] font-normal text-gray-400">(auto{vdRef ? ` · ${vdRef}` : ""})</span></label>
                    <input list="fleet-options" value={form.fleet} onChange={(e) => setForm({ ...form, fleet: e.target.value })} className={inputCls + " bg-[#F6FAF7] dark:bg-white/5"} placeholder="ฟลีท — พิมพ์หรือเลือก" />
                    <datalist id="fleet-options">
                      {fleetOptions.map((f) => <option key={f} value={f} />)}
                    </datalist>
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <label className={labelCls} title={vdRef ? `อ้างอิงข้อมูลรถ ณ วันที่ ${vdRef} (atms.vehicle_daily)` : undefined}>แพล้นท์ <span className="text-[10px] font-normal text-gray-400">(auto)</span></label>
                    <input value={form.plant} onChange={(e) => setForm({ ...form, plant: e.target.value })} className={inputCls + " bg-[#F6FAF7] dark:bg-white/5"} placeholder="แพล้นท์" />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelCls}>👤 ชื่อคนขับ</label>
                    <input value={form.driverName} onChange={(e) => setForm({ ...form, driverName: e.target.value })} className={inputCls} placeholder="ชื่อ-นามสกุล คนขับ" />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelCls}>📞 เบอร์โทรคนขับ</label>
                    <input type="tel" value={form.driverPhone} onChange={(e) => setForm({ ...form, driverPhone: e.target.value })} className={inputCls} placeholder="เช่น 081-234-5678" />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelCls}>🚦 สภาพรถ</label>
                    <div className="inline-flex w-full rounded-[11px] border border-[#E2E8E4] dark:border-white/10 p-0.5">
                      {["วิ่งได้", "วิ่งไม่ได้"].map((ds) => {
                        const active = form.drivableStatus === ds
                        return (
                          <button
                            key={ds}
                            type="button"
                            onClick={() => setForm({ ...form, drivableStatus: active ? "" : ds })}
                            className={`flex-1 rounded-md px-3 py-2 text-sm font-semibold transition ${active ? (ds === "วิ่งไม่ได้" ? "bg-[#DC2626] text-white" : "bg-[#1B8C4B] text-white") : "text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"}`}
                          >
                            {ds === "วิ่งไม่ได้" ? "🛑 วิ่งไม่ได้" : "✓ วิ่งได้"}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelCls}>🥣 ปูนในโม่</label>
                    <div className="inline-flex w-full rounded-[11px] border border-[#E2E8E4] dark:border-white/10 p-0.5">
                      {["มีปูน", "ไม่มีปูน"].map((cs) => {
                        const active = form.cementStatus === cs
                        return (
                          <button
                            key={cs}
                            type="button"
                            onClick={() => setForm({ ...form, cementStatus: active ? "" : cs })}
                            className={`flex-1 rounded-md px-3 py-2 text-sm font-semibold transition ${active ? (cs === "มีปูน" ? "bg-[#DC2626] text-white" : "bg-[#1B8C4B] text-white") : "text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"}`}
                          >
                            {cs === "มีปูน" ? "⚠ มีปูน" : "✓ ไม่มีปูน"}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <div className="col-span-6">
                    <label className={labelCls}>📍 พิกัดที่รถเสีย <span className="text-[10px] font-normal text-gray-400">(วางลิงก์ Google Maps / lat,long / หรือพิมพ์อธิบาย)</span></label>
                    <input value={form.breakdownLocation} onChange={(e) => setForm({ ...form, breakdownLocation: e.target.value })} className={inputCls} placeholder="เช่น https://maps.app.goo.gl/... หรือ 13.7563,100.5018 หรือ ถ.บางนา-ตราด กม.18" />
                    {mapUrl(form.breakdownLocation) && (
                      <a href={mapUrl(form.breakdownLocation)!} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-[#1B8C4B] hover:underline">
                        📍 เปิดแผนที่
                      </a>
                    )}
                  </div>
                  <div className="col-span-6">
                    <label className={labelCls}>ไฟล์แนบ <span className="text-[10px] font-normal text-gray-400">(รูป / เอกสาร)</span></label>
                    <ImageUpload initial={formImages} onChange={setFormImages} />
                  </div>
                </div>
              )}

              </section>

              {/* ── หมวด 2: งานซ่อม (ส้ม) / อะไหล่ (น้ำเงิน) ── */}
              <section className={`overflow-hidden rounded-xl border ${isParts ? "border-[#C7D6FB] dark:border-blue-500/30" : "border-[#F8D8C2] dark:border-orange-500/30"}`}>
              <button type="button" className={`flex w-full items-center gap-2 border-b px-3 py-1.5 text-left text-[13.5px] font-bold ${isParts ? "border-[#C7D6FB] dark:border-blue-500/30 bg-[#EEF2FF] dark:bg-blue-500/15 text-[#3b5bdb] dark:text-blue-300" : "border-[#F8D8C2] dark:border-orange-500/30 bg-[#FFF3E8] dark:bg-orange-500/15 text-[#C2410C] dark:text-orange-300"}`} style={{ fontFamily: "'Mitr', sans-serif" }} onClick={() => toggleSec("repair", true)}>{isParts ? "🔩 อะไหล่" : "🔧 งานซ่อม"}{secChevron(secOpen("repair", true))}</button>
              {secOpen("repair", true) && (
                <div className="grid grid-cols-6 gap-x-3 gap-y-2.5 p-3">
                  <div className="col-span-6">
                    <label className={labelCls}>{isParts ? "รายการอะไหล่ที่สั่ง" : "รายละเอียดอาการ"}</label>
                    <textarea value={form.symptom} onChange={(e) => setForm({ ...form, symptom: e.target.value })} rows={3} className={inputCls} placeholder={isParts ? "อะไหล่ที่สั่งซื้อ / จำนวน / สเปก" : "อาการที่พบ / สิ่งที่ต้องซ่อม"} />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelCls}>{isParts ? "ร้านค้า / ผู้ขาย" : "อู่"}</label>
                    <GarageCombobox value={form.garage} garages={garages} onChange={(name) => setForm({ ...form, garage: name })} noCreate
                      emptyHint="ไม่มีใน ATMS — ให้จัดซื้อเพิ่มซัพพลายเออร์ใน ATMS ก่อน (ขึ้นในรายการวันถัดไป)" />
                    {/* ชื่ออู่ชุดเดียวกับ Mena-Next = ชื่อซัพพลายเออร์ใน ATMS */}
                    {!!form.garage && !formGarageInAtms && garages.length > 0 && (
                      <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-300">⚠ ชื่อที่ตั้งเอง ไม่อยู่ใน ATMS — เลือกใหม่จากรายการให้ตรงกับ Mena-Next</p>
                    )}
                    {!isParts && formGarageDiffNext && (
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-indigo-700 dark:text-indigo-300">
                        <span>Mena-Next: {formNextVendor}</span>
                        <button type="button" onClick={() => setForm({ ...form, garage: formNextVendor })}
                          className="rounded border border-indigo-300 px-1.5 py-0.5 font-semibold hover:bg-indigo-50 dark:border-indigo-500/40 dark:hover:bg-indigo-900/30">
                          ใช้ตาม Mena-Next
                        </button>
                      </p>
                    )}
                    {canPushNext && (
                      <label className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1.5 text-[11.5px] text-amber-800 dark:border-amber-500/40 dark:bg-amber-900/20 dark:text-amber-200">
                        <input type="checkbox" checked={pushNext} onChange={(e) => setPushNext(e.target.checked)} className="mt-0.5" />
                        <span>อัปเดต Mena-Next ด้วย — ย้ายอู่ของงาน {formNext?.mrCode} เป็นอู่นี้ <span className="opacity-70">(Mena-Next บันทึกเป็น &quot;ย้ายอู่&quot; · ส่งตอนกดอัพเดทงาน)</span>
                          {!pushNext && <b className="mt-0.5 block text-rose-600 dark:text-rose-300">ไม่ติ๊ก = อู่ใน WMS จะถูกเปลี่ยนกลับตาม Mena-Next อัตโนมัติ (สองระบบต้องตรงกัน)</b>}</span>
                      </label>
                    )}
                  </div>
                  {!isParts && (
                    <div className="col-span-6 sm:col-span-3">
                      <label className={labelCls}>วันที่รถเข้าอู่ซ่อม {isReq("garageInDate") && <span className="text-amber-500">*</span>}</label>
                      <input type="date" value={form.garageInDate} onChange={(e) => setForm({ ...form, garageInDate: e.target.value })} className={inputCls + reqCls("garageInDate") + dateBadCls(form.garageInDate)} />
                    <DateYearHint value={form.garageInDate} />
                    </div>
                  )}
                  <div className="col-span-6">
                    <label className={labelCls}>เลขใบแจ้งซ่อม MR</label>
                    <input value={form.mrNo} onChange={(e) => setForm({ ...form, mrNo: e.target.value })} className={inputCls} placeholder="เช่น MR-2568-0001" />
                  </div>
                </div>
              )}

              </section>

              {/* ── หมวด 2.5: ใบเสนอราคา (ฟ้า) — รายละเอียด + แนบ PDF/รูป ── */}
              <section className="overflow-hidden rounded-xl border border-[#BEE7F2] dark:border-cyan-500/30">
                <button type="button" onClick={() => toggleSec("quote", quoteHasData)} className="flex w-full items-center gap-2 border-b border-[#BEE7F2] dark:border-cyan-500/30 bg-[#E6F7FB] dark:bg-cyan-500/15 px-3 py-1.5 text-left text-[13.5px] font-bold text-[#0E7490] dark:text-cyan-300" style={{ fontFamily: "'Mitr', sans-serif" }}>
                  🧾 ใบเสนอราคา
                  {!quoteHasData && <span className="text-[11px] font-medium opacity-70">ยังไม่มีข้อมูล</span>}
                  {secChevron(secOpen("quote", quoteHasData))}
                </button>
                {secOpen("quote", quoteHasData) && (
                <div className="space-y-2.5 p-3">
                  <div>
                    <label className={labelCls}>รายละเอียดใบเสนอราคา</label>
                    <textarea value={form.quotationDetail} onChange={(e) => setForm({ ...form, quotationDetail: e.target.value })} rows={3} className={inputCls} placeholder="เช่น รายการที่เสนอ / ราคา / เงื่อนไข / หมายเหตุจากอู่" />
                  </div>
                  <div>
                    <label className={labelCls}>แนบใบเสนอราคา <span className="text-[10px] font-normal text-gray-400">(PDF หรือรูปภาพ)</span></label>
                    <ImageUpload key={(editId ?? "new") + "-quot"} initial={formQuotImages} onChange={setFormQuotImages} />
                  </div>
                </div>
                )}
              </section>

              {/* ── หมวด 2.6: ราคา · การต่อรอง (เหลือง) ──
                  ย้ายออกจากแผงสถานะ ให้คอลัมน์ขวาเหลือ "สถานะ" ล้วน อ่านปุ๊บรู้ปั๊บ
                  ของพวกนี้กรอกนาน ๆ ครั้ง ไม่ควรกินที่ในกระดานที่ต้องมองตลอด */}
              <section className="overflow-hidden rounded-xl border border-[#FDE9BE] dark:border-amber-500/30">
                <button type="button" onClick={() => toggleSec("money", moneyHasData)} className="flex w-full items-center gap-2 border-b border-[#FDE9BE] dark:border-amber-500/30 bg-[#FDF3DD] dark:bg-amber-500/15 px-3 py-1.5 text-left text-[13.5px] font-bold text-[#B07D12] dark:text-amber-300" style={{ fontFamily: "'Mitr', sans-serif" }}>
                  💰 ราคา · การต่อรอง
                  {!moneyHasData && <span className="text-[11px] font-medium opacity-70">ยังไม่มีข้อมูล</span>}
                  {secChevron(secOpen("money", moneyHasData))}
                </button>
                {secOpen("money", moneyHasData) && (
                <div className="grid grid-cols-6 gap-x-3 gap-y-2.5 p-3">
                  <div className="col-span-6 sm:col-span-2">
                    <label className={labelCls}>{isParts ? "ราคาอะไหล่ (บาท)" : "ราคาซ่อม (บาท)"}</label>
                    <input type="number" min={0} step="0.01" value={form.repairPrice || ""} onChange={(e) => setForm({ ...form, repairPrice: Number(e.target.value) })} className={inputCls} placeholder="0.00" />
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <label className={labelCls}>รับประกัน</label>
                    <select value={form.warranty} onChange={(e) => setForm({ ...form, warranty: e.target.value })} className={inputCls}>
                      <option value="">— ไม่ระบุ —</option>
                      {WARRANTY_OPTIONS.map((w) => (<option key={w} value={w}>{w}</option>))}
                      {form.warranty && !WARRANTY_OPTIONS.includes(form.warranty) && (<option value={form.warranty}>{form.warranty}</option>)}
                    </select>
                  </div>
                  <div className="col-span-6">
                    <label className={labelCls}>หมายเหตุ</label>
                    <textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} rows={2} className={inputCls} placeholder="หมายเหตุเพิ่มเติม" />
                  </div>

                  {/* ── การต่อรอง ── */}
                  <div className="col-span-6 rounded-xl border border-[#EEF2F0] dark:border-white/8 bg-[#F9FCFA] dark:bg-white/[0.02] p-3">
                    <div className="mb-2.5 flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">💬 การต่อรอง</p>
                      <div className="inline-flex rounded-lg border border-[#E2E8E4] dark:border-white/10 p-0.5">
                        {["ทั้งหมด", "ระบุสินค้า/บริการ"].map((sc) => (
                          <button
                            key={sc}
                            type="button"
                            onClick={() => setForm({ ...form, negotiationScope: sc, ...(sc === "ทั้งหมด" ? { negotiationItem: "" } : {}) })}
                            className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${form.negotiationScope === sc ? "bg-[#1B8C4B] text-white" : "text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"}`}
                          >
                            {sc}
                          </button>
                        ))}
                      </div>
                    </div>
                    {form.negotiationScope === "ระบุสินค้า/บริการ" && (
                      <div className="mb-3">
                        <label className={labelCls}>ระบุสินค้า / บริการที่ต่อรอง <span className="text-[10px] font-normal text-gray-400">(หลายอันได้)</span></label>
                        <TagInput value={form.negotiationItem} onChange={(v) => setForm({ ...form, negotiationItem: v })} placeholder="พิมพ์สินค้า/บริการ แล้วกด Enter" />
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-x-3 gap-y-2.5 sm:grid-cols-3">
                      <div>
                        <label className={labelCls}>ราคาเสนอครั้งแรก (บาท)</label>
                        <input type="number" min={0} step="0.01" value={form.offerPrice || ""} onChange={(e) => setForm({ ...form, offerPrice: Number(e.target.value) })} className={inputCls} placeholder="0.00" />
                      </div>
                      <div>
                        <label className={labelCls}>ราคาต่อรอง (บาท)</label>
                        <input type="number" min={0} step="0.01" value={form.negotiatedPrice || ""} onChange={(e) => setForm({ ...form, negotiatedPrice: Number(e.target.value) })} className={inputCls} placeholder="0.00" />
                      </div>
                      <div>
                        <label className={labelCls}>ประกันเสนอครั้งแรก</label>
                        <select value={form.offerWarranty} onChange={(e) => setForm({ ...form, offerWarranty: e.target.value })} className={inputCls}>
                          <option value="">— ไม่ระบุ —</option>
                          {WARRANTY_OPTIONS.map((w) => <option key={w} value={w}>{w}</option>)}
                          {form.offerWarranty && !WARRANTY_OPTIONS.includes(form.offerWarranty) && <option value={form.offerWarranty}>{form.offerWarranty}</option>}
                        </select>
                      </div>
                    </div>
                    {form.offerPrice > 0 && form.negotiatedPrice > 0 && form.negotiatedPrice < form.offerPrice && (
                      <p className="mt-2 text-[11px] font-medium text-[#1B8C4B]">✓ ต่อรองลดได้ ฿{fmtNum(form.offerPrice - form.negotiatedPrice)} ({Math.round((1 - form.negotiatedPrice / form.offerPrice) * 100)}%)</p>
                    )}
                    <div className="mt-3">
                      <label className={labelCls}>แนบหลักฐานการต่อรอง <span className="text-[10px] font-normal text-gray-400">(ใบเสนอราคา / แชท / เอกสาร)</span></label>
                      <ImageUpload initial={formNegImages} onChange={setFormNegImages} />
                    </div>
                  </div>
                </div>
                )}
              </section>

              </div>

              {/* ── ขวา: แผงสถานะ + ไทม์ไลน์ · กว้างคงที่ ตรึงไว้ไม่เลื่อนหายไปกับฟอร์ม ── */}
              <div className="flex min-w-0 flex-col gap-2 border-t border-[#EEF2F0] dark:border-white/8 bg-[#FBFDFC] dark:bg-white/[0.015] px-3.5 py-3">
              {/* ── หมวด 3: สถานะ · เอกสาร (ม่วง) ── */}
              <section className="flex shrink-0 flex-col overflow-hidden rounded-xl border border-[#E4D5FB] dark:border-violet-500/30 bg-white dark:bg-[#151a10] shadow-sm">
              <button type="button" onClick={() => toggleSec("status", true)} className="flex w-full items-center gap-2 border-b border-[#E4D5FB] dark:border-violet-500/30 bg-[#F3E8FF] dark:bg-violet-500/15 px-3 py-1.5 text-left text-[13.5px] font-bold text-[#7C3AED] dark:text-violet-300" style={{ fontFamily: "'Mitr', sans-serif" }}>📋 สถานะ · เอกสาร{secChevron(secOpen("status", true))}</button>
              {secOpen("status", true) && (
                <div className="grid grid-cols-6 gap-x-3 gap-y-2.5 p-3">
                  <div className="col-span-6">
                    {!editId && (<>
                      <label className={labelCls}>สถานะ</label>
                      <select value={form.status} onChange={(e) => changeStatus(e.target.value)} className={inputCls}>
                        {statusesFor(formJobType).map((s) => (<option key={s.value} value={s.value}>{s.emoji} {s.value}</option>))}
                      </select>
                    </>)}
                    {/* tickbox รอใบเสนอราคา (เฉพาะอู่นอก) — แทนสถานะเดิมที่ถูกถอดจาก workflow */}
                    {!isParts && (
                      <label className={`${editId ? "" : "mt-2 "}inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#BEE8F1] dark:border-cyan-500/30 bg-[#F0FBFD] dark:bg-cyan-500/10 px-3 py-2 text-[13px] font-medium text-[#0E7490] dark:text-cyan-300`}>
                        <input
                          type="checkbox"
                          checked={!!form.waitingQuote}
                          onChange={(e) => setForm({ ...form, waitingQuote: e.target.checked ? "รอใบเสนอราคา" : "" })}
                          className="h-4 w-4 accent-[#0891B2]"
                        />
                        🔍 รอใบเสนอราคา
                      </label>
                    )}
                    {!editId && stageEtaBlock}
                    {!editId && missingReq.length > 0 && (
                      <p className="mt-1 rounded-md bg-[#FDF3DD] px-2 py-1 text-[11px] text-[#B07D12]">
                        ⚠ สถานะนี้ต้องกรอกให้ครบก่อนบันทึก: {missingReq.map((m) => m.label).join(", ")}
                      </p>
                    )}
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelCls}>รหัส PR {isReq("prCode") && <span className="text-amber-500">*</span>} <span className="text-[10px] font-normal text-gray-400">(หลายอันได้)</span></label>
                    <TagInput value={form.prCode} onChange={(v) => setForm({ ...form, prCode: v })} placeholder="พิมพ์รหัส PR แล้วกด Enter" invalid={isReq("prCode") && !form.prCode.trim()} mono />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelCls}>รหัส PO {isReq("poCode") && <span className="text-amber-500">*</span>} <span className="text-[10px] font-normal text-gray-400">(หลายอันได้)</span></label>
                    <TagInput value={form.poCode} onChange={(v) => setForm({ ...form, poCode: v })} placeholder="พิมพ์รหัส PO แล้วกด Enter" invalid={isReq("poCode") && !form.poCode.trim()} mono />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelCls}>{isParts ? "กำหนดของถึง" : "วันกำหนดเสร็จ"} {isReq("dueDate") && <span className="text-amber-500">*</span>}</label>
                    <input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} className={inputCls + reqCls("dueDate") + dateBadCls(form.dueDate)} />
                    <DateYearHint value={form.dueDate} />
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className={labelCls}>{isParts ? "วันที่ลงคันเสร็จ" : "วันที่ซ่อมเสร็จ"} {isReq("completedDate") && <span className="text-amber-500">*</span>}</label>
                    <input type="date" value={form.completedDate} onChange={(e) => setForm({ ...form, completedDate: e.target.value })} className={inputCls + reqCls("completedDate") + dateBadCls(form.completedDate)} />
                    <DateYearHint value={form.completedDate} />
                  </div>
                </div>
              )}

              </section>


              {/* ── 🕓 ไทม์ไลน์รวม — ประวัติสถานะ + Mena-Next + ความคิดเห็น เรียงตามเวลาจริง ──
                  เดิมแยกเป็น 3 กล่อง ต้องเลื่อนกลับไปกลับมาเพื่อปะติดปะต่อว่าเกิดอะไรก่อนหลัง */}
              {editId && (
                <section className="flex flex-col overflow-hidden rounded-xl border border-[#EEF2F0] dark:border-white/10 bg-white dark:bg-[#151a10]">
                  <div className="border-b border-[#EEF2F0] dark:border-white/10 bg-[#F6FAF7] dark:bg-white/5 px-4 py-2.5">
                    <p className="text-[15px] font-bold text-[#37473E] dark:text-gray-200" style={{ fontFamily: "'Mitr', sans-serif" }}>🕓 ไทม์ไลน์ · ความคิดเห็น</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {FEED_TABS.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setFeedTab(t.id)}
                          className={`rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition ${feedTab === t.id ? "border-[#14271C] bg-[#14271C] text-white" : "border-[#E2E8E4] dark:border-white/10 text-[#5B7568] dark:text-gray-300 hover:bg-white dark:hover:bg-white/5"}`}
                        >
                          {t.label} <span className="opacity-70">{feedItems.filter((f) => t.id === "all" || feedKindOf(f) === t.id).length}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-3.5 p-4">
                    {/* Mena-Next โหลดเมื่อกด — ยิง API ภายนอกทุกครั้งที่เปิดฟอร์มจะช้าเกินไป */}
                    {!isParts && (atmsTl === null || atmsTlLoading) && (
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-900/15 px-3 py-2">
                        <span className="text-[11.5px] text-indigo-700 dark:text-indigo-300">
                          {atmsTlLoading ? "กำลังดึงเหตุการณ์จาก Mena-Next..." : "ยังไม่มีเหตุการณ์จาก Mena-Next"}
                        </span>
                        <button type="button" onClick={() => loadAtmsTimeline()} disabled={atmsTlLoading || !form.plate.trim()} className="shrink-0 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
                          {atmsTlLoading ? "กำลังโหลด..." : "ลองใหม่"}
                        </button>
                      </div>
                    )}
                    {atmsTlErr && <p className="text-[11.5px] text-red-500">โหลด Mena-Next ไม่สำเร็จ: {atmsTlErr}</p>}

                    {logLoading || cmtLoading ? (
                      <p className="py-6 text-center text-xs text-gray-400">กำลังโหลด...</p>
                    ) : feedShown.length === 0 ? (
                      <p className="py-6 text-center text-xs text-gray-400">ยังไม่มีเหตุการณ์ในมุมมองนี้</p>
                    ) : (
                      feedShown.map((f) => (
                        <div key={f.key} className="flex gap-2 pb-3 last:pb-0">
                          {/* หมุดวงกลม + เส้นเชื่อม — ring สีพื้นทำให้วงกลมดูลอยเหนือเส้น ไม่ใช่ถูกเส้นผ่ากลาง
                              เดิมเป็นจุดทึบ 2.5px ซึ่งเล็กจนไล่สายตาตามลำดับเหตุการณ์ไม่ติด */}
                          <div className="flex w-7 shrink-0 flex-col items-center">
                            <span className="flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] leading-none ring-2 ring-white dark:ring-[#151a10]"
                              style={{ background: `${FEED_DOT[feedKindOf(f)]}1F`, color: FEED_DOT[feedKindOf(f)] }}>
                              {FEED_ICON[f.kind] ?? "•"}
                            </span>
                            <span className="mt-1 w-px flex-1 bg-[#EEF2F0] dark:bg-white/10" />
                          </div>
                          <div className="min-w-0 flex-1">
                            {/* วัน-เวลาอยู่นอกการ์ด เหมือนหัวข้อของเหตุการณ์ · เนื้อหาอยู่ในการ์ดขาว
                                แยกสองชั้นแบบนี้ทำให้กวาดสายตาหา "เมื่อไหร่" ได้โดยไม่ต้องอ่านเนื้อใน */}
                            <p className="text-[11px] tabular-nums text-[#9AA8A0]">
                              {fmtDateTime(f.at)}{f.by ? ` · ${f.by}` : ""}
                            </p>
                            <div className="mt-1 rounded-lg border border-[#EEF2F0] dark:border-white/10 bg-white dark:bg-white/[0.03] px-2.5 py-2 shadow-sm">
                            <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${FEED_TAG[feedKindOf(f)]}`}>{FEED_LABEL[feedKindOf(f)]}</span>

                            {f.kind === "status" && (
                              <div className="mt-1">
                                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-bold ${statusMeta(f.e.statusChange?.to ?? "").cls}`}>
                                  {statusMeta(f.e.statusChange?.to ?? "").emoji} {f.e.statusChange?.to || "—"}
                                </span>
                                <span className="ml-1.5 text-[11.5px] text-[#5B7568] dark:text-gray-400">
                                  {f.e.action === "create" ? "เปิดรายการ" : `จาก ${showVal(f.e.statusChange?.from ?? "")}`}
                                </span>
                                {f.eta && (
                                  <div className="mt-1 inline-flex items-center gap-1 rounded bg-[#F3E8FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#7C3AED] dark:bg-violet-900/25 dark:text-violet-300">
                                    🎯 คาดพ้นขั้นนี้ {fmtDateShort(f.eta)}
                                  </div>
                                )}
                              </div>
                            )}

                            {f.kind === "field" && (
                              <div className="mt-1 space-y-0.5">
                                {(f.e.changes ?? []).filter((c) => c.field !== "status").map((c) => (
                                  <p key={c.field} className="text-[11.5px] leading-relaxed text-[#5B7568] dark:text-gray-400">
                                    <b className="font-semibold text-[#37473E] dark:text-gray-300">{c.label}</b>: {showVal(c.from)} → <b className="font-semibold text-[#14271C] dark:text-white">{showVal(c.to)}</b>
                                  </p>
                                ))}
                              </div>
                            )}

                            {f.kind === "next" && (
                              <div className="mt-1">
                                <p className="text-[12.5px] leading-relaxed text-[#37473E] dark:text-gray-300">
                                  {f.code && <b className="font-mono font-semibold">{f.code}</b>} {f.label}
                                </p>
                                {f.problem && <p className="mt-0.5 text-[11.5px] leading-relaxed text-[#5B7568] dark:text-gray-400">🔧 {f.problem}</p>}
                                {f.branch && <p className="mt-0.5 text-[10.5px] text-[#9AA8A0]">{f.branch}</p>}
                              </div>
                            )}

                            {f.kind === "note" && (
                              <div className="mt-1.5">
                                {f.c.kind === "update" && f.c.status && (
                                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-bold ${statusMeta(f.c.status).cls}`}>
                                      {statusMeta(f.c.status).emoji} {f.c.status}
                                    </span>
                                    <span className="text-[11.5px] text-[#5B7568] dark:text-gray-400">
                                      {f.c.statusFrom && f.c.statusFrom !== f.c.status ? `จาก ${f.c.statusFrom}` : "ยังอยู่ขั้นเดิม"}
                                    </span>
                                    {f.c.stageEta && (
                                      <span className="inline-flex items-center gap-1 rounded bg-[#F3E8FF] px-1.5 py-0.5 text-[10.5px] font-bold text-[#7C3AED] dark:bg-violet-900/25 dark:text-violet-300">
                                        🎯 คาดพ้นขั้นนี้ {fmtDateShort(f.c.stageEta)}
                                      </span>
                                    )}
                                  </div>
                                )}
                                {f.c.kind === "external" && (
                                  <span className="mb-1 inline-flex items-center gap-1 rounded bg-[#E0F2FE] px-1.5 py-0.5 text-[10.5px] font-bold text-[#0369A1] dark:bg-sky-900/25 dark:text-sky-300">
                                    🔗 จาก Mena-Next
                                  </span>
                                )}
                                <CommentRow c={f.c} onSave={saveComment} onDelete={deleteComment} busy={posting} />
                                {comments.filter((r) => r.parentId === f.c._id).length > 0 && (
                                  <div className="ml-4 mt-2 space-y-2 border-l-2 border-[#EEF2F0] dark:border-white/10 pl-3">
                                    {comments.filter((r) => r.parentId === f.c._id).map((rc) => (
                                      <CommentRow key={rc._id} c={rc} reply onSave={saveComment} onDelete={deleteComment} busy={posting} />
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                </section>
              )}
              </div>
            </div>

            {/* บันทึกไม่ผ่านเพราะอะไร — ค้างไว้จนกว่าจะกดบันทึกใหม่ */}
            {saveErr && (
              <div className="flex items-start gap-2 border-t border-[#F7CFCF] bg-[#FEECEC] px-5 py-2.5 text-[12.5px] text-[#B42318] dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">
                <span className="font-bold">บันทึกไม่สำเร็จ:</span>
                <span className="min-w-0 flex-1">{saveErr}</span>
                <button type="button" onClick={() => setSaveErr(null)} title="ซ่อนข้อความ" aria-label="ซ่อนข้อความ" className="shrink-0 rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/30"><X size={14} /></button>
              </div>
            )}

            {/* footer ตรึงล่าง — ลบได้จากที่นี่ที่เดียว (ตารางไม่มีปุ่มลบแล้ว) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF2F0] dark:border-white/8 px-5 py-3.5">
              <div>
                {editId && editRow && (
                  <button onClick={() => remove(editRow)} disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg border border-[#F3C1C1] dark:border-red-900/40 px-3.5 py-2 text-sm font-medium text-[#DC2626] hover:bg-[#FEECEC] dark:hover:bg-red-950/20 disabled:opacity-50">
                    <Trash2 size={15} /> ลบรายการ
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {editId ? (
                  <>
                    <button onClick={() => void requestClose()} className="rounded-lg border border-gray-200 dark:border-white/10 px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5">ปิด</button>
                    <button
                      onClick={() => void submitUpdate()}
                      disabled={saving || (!isDirty && !(pushNext && canPushNext))}
                      title={isDirty || (pushNext && canPushNext) ? updateSummary : "ยังไม่มีอะไรเปลี่ยน"}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B8C4B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#0F6A3C] disabled:opacity-50"
                    >
                      {saving ? <Loader2 size={15} className="animate-spin" /> : "✍️"} {saving ? "กำลังอัพเดท..." : "อัพเดทงาน"}
                      {!saving && updateSummary && <span className="font-normal opacity-85">· {updateSummary}</span>}
                    </button>
                  </>
                ) : (
                  <>
                    <button onClick={() => void requestClose()} disabled={saving} className="rounded-lg border border-gray-200 dark:border-white/10 px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-60">ยกเลิก</button>
                    <button onClick={save} disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B8C4B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#0F6A3C] disabled:opacity-60">{saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} {saving ? "กำลังบันทึก..." : "บันทึก"}</button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

/* ── ทะเบียนรถ combobox: ค้นหาจาก atms.vehicle_daily (ล่าสุด), เลือกแล้วเติมเบอร์รถให้ ── */
type Vehicle = { plate: string; fleetNo?: string; fleet?: string; vehicleType?: string }

function PlateCombobox({
  plate, onChange,
}: {
  plate: string
  onChange: (plate: string, fleetNo?: string) => void
}) {
  const [open, setOpen]       = useState(false)
  const [text, setText]       = useState(plate)
  const [opts, setOpts]       = useState<Vehicle[]>([])
  const [loading, setLoading] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  // sync ข้อความในช่องเมื่อค่าจากภายนอกเปลี่ยน (เช่น เปิด modal ใหม่) — ปรับตอน render แทน effect
  const [prevPlate, setPrevPlate] = useState(plate)
  if (plate !== prevPlate) { setPrevPlate(plate); setText(plate) }

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDoc)
    return () => document.removeEventListener("mousedown", onDoc)
  }, [])

  // ค้นหาแบบ debounce · ช่องว่างไม่ต้องค้น (รายการซ่อนอยู่แล้ว) · loading ตั้งตอนพิมพ์
  // alive กันผลค้นหารอบเก่ากลับมาทีหลังแล้วทับคำที่พิมพ์ล่าสุด
  useEffect(() => {
    if (!open) return
    const query = text.trim()
    if (!query) return
    let alive = true
    const t = setTimeout(async () => {
      try {
        const res  = await fetch(`/api/vehicle-daily?q=${encodeURIComponent(query)}&limit=20`)
        const data = await res.json()
        if (alive) setOpts(Array.isArray(data) ? data : [])
      } catch { if (alive) setOpts([]) } finally { if (alive) setLoading(false) }
    }, 200)
    return () => { alive = false; clearTimeout(t) }
  }, [text, open])

  return (
    <div ref={boxRef} className="relative">
      <input
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setText(e.target.value); setOpen(true); setLoading(!!e.target.value.trim()); onChange(e.target.value) }}
        className={inputCls}
        placeholder="พิมพ์เพื่อค้นหา เช่น สบ 1234"
        autoComplete="off"
      />
      {open && text.trim() && (
        <div className="absolute z-[60] mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0f1117] shadow-lg py-1">
          {loading && <p className="px-3 py-2 text-xs text-gray-400">กำลังค้นหา...</p>}
          {!loading && opts.length === 0 && (
            <p className="px-3 py-2 text-xs text-gray-400">ไม่พบทะเบียนใน vehicle_daily — ใช้ค่าที่พิมพ์ได้เลย</p>
          )}
          {opts.map((v) => (
            <button
              key={v.plate}
              type="button"
              onClick={() => { onChange(v.plate, v.fleetNo ?? ""); setText(v.plate); setOpen(false) }}
              className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm text-gray-700 dark:text-gray-200 hover:bg-[#F0FDF4] dark:hover:bg-white/5"
            >
              <span className="font-medium">{v.plate}</span>
              <span className="shrink-0 text-xs text-gray-400">
                {v.fleetNo ? `เบอร์ ${v.fleetNo}` : ""}{v.fleet ? ` · ${v.fleet}` : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* ── เบอร์รถ combobox: ค้นหาจาก vehicle_master, เลือกแล้วเติมทะเบียนให้ ── */
function FleetNoCombobox({
  fleetNo, onChange,
}: {
  fleetNo: string
  onChange: (fleetNo: string, plate?: string) => void
}) {
  const [open, setOpen]       = useState(false)
  const [text, setText]       = useState(fleetNo)
  const [opts, setOpts]       = useState<Vehicle[]>([])
  const [loading, setLoading] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  const [prevFleetNo, setPrevFleetNo] = useState(fleetNo)
  if (fleetNo !== prevFleetNo) { setPrevFleetNo(fleetNo); setText(fleetNo) }

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDoc)
    return () => document.removeEventListener("mousedown", onDoc)
  }, [])

  // ค้นหาแบบ debounce แล้วเหลือเฉพาะที่มีเบอร์รถ
  useEffect(() => {
    if (!open) return
    const query = text.trim()
    if (!query) return
    let alive = true
    const t = setTimeout(async () => {
      try {
        const res  = await fetch(`/api/vehicle-daily?q=${encodeURIComponent(query)}&limit=20`)
        const data = await res.json()
        if (alive) setOpts(Array.isArray(data) ? (data as Vehicle[]).filter((v) => v.fleetNo?.trim()) : [])
      } catch { if (alive) setOpts([]) } finally { if (alive) setLoading(false) }
    }, 200)
    return () => { alive = false; clearTimeout(t) }
  }, [text, open])

  return (
    <div ref={boxRef} className="relative">
      <input
        value={text}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setText(e.target.value); setOpen(true); setLoading(!!e.target.value.trim()); onChange(e.target.value) }}
        className={inputCls + " bg-[#F6FAF7] dark:bg-white/5"}
        placeholder="พิมพ์เพื่อค้นหา เช่น ME042"
        autoComplete="off"
      />
      {!open && text.trim() && <Check size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#1B8C4B]" />}
      {open && text.trim() && (
        <div className="absolute z-[60] mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0f1117] shadow-lg py-1">
          {loading && <p className="px-3 py-2 text-xs text-gray-400">กำลังค้นหา...</p>}
          {!loading && opts.length === 0 && (
            <p className="px-3 py-2 text-xs text-gray-400">ไม่พบเบอร์รถใน vehicle_daily — ใช้ค่าที่พิมพ์ได้เลย</p>
          )}
          {opts.map((v) => (
            <button
              key={v.plate}
              type="button"
              onClick={() => { onChange(v.fleetNo ?? "", v.plate); setText(v.fleetNo ?? ""); setOpen(false) }}
              className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm text-gray-700 dark:text-gray-200 hover:bg-[#F0FDF4] dark:hover:bg-white/5"
            >
              <span className="font-medium">{v.fleetNo}</span>
              <span className="shrink-0 text-xs text-gray-400">
                {v.plate}{v.fleet ? ` · ${v.fleet}` : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* ── ข้อความคลิกเพื่อคัดลอก (MR/PR/PO) ── */
function CopyText({ value }: { value: string }) {
  const v = (value ?? "").trim()
  if (!v) return <span className="text-gray-300 dark:text-gray-600">—</span>
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); copyValue(v) }}
      title={`คัดลอก ${v}`}
      className="group inline-flex max-w-full items-center gap-1 truncate rounded transition hover:text-[#1B8C4B] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#1B8C4B]"
    >
      <span className="truncate">{v}</span>
      <Copy aria-hidden size={11} className="shrink-0 opacity-0 transition group-hover:opacity-60" />
    </button>
  )
}

/* ── การ์ดความคิดเห็น 1 รายการ (ผู้เขียน + เวลา + ข้อความ) ── */
function CommentRow({
  c, reply, onSave, onDelete, busy,
}: {
  c: Comment
  reply?: boolean
  /** คืน true เมื่อบันทึกสำเร็จ — ใช้ปิดโหมดแก้ไข */
  onSave: (commentId: string, text: string) => Promise<boolean>
  onDelete: (c: Comment) => void
  busy?: boolean
}) {
  const name    = c.by || c.byEmail || "ไม่ระบุ"
  const initial = name.charAt(0).toUpperCase()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft]     = useState(c.text)
  return (
    <div className="flex gap-2">
      <div className={`flex shrink-0 items-center justify-center rounded-full bg-[#1B8C4B] font-bold text-white ${reply ? "h-6 w-6 text-[10px]" : "h-7 w-7 text-xs"}`}>
        {initial}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="text-xs font-semibold text-gray-800 dark:text-gray-100">{name}</span>
          <span className="text-[10px] text-gray-400">{fmtDateTime(c.at)}</span>
          {c.editedAt && (
            <span className="text-[10px] text-gray-400" title={`แก้ไขล่าสุด ${fmtDateTime(c.editedAt)}`}>· แก้ไขแล้ว</span>
          )}
          {/* ปุ่มโผล่เฉพาะความคิดเห็นของตัวเอง — canEdit มาจาก server */}
          {c.canEdit && !editing && (
            <span className="ml-auto flex shrink-0 items-center gap-0.5">
              <button type="button" onClick={() => { setDraft(c.text); setEditing(true) }} title="แก้ไข" aria-label="แก้ไขความคิดเห็น" className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-[#1B8C4B] dark:hover:bg-white/5">
                <Pencil size={11} />
              </button>
              <button type="button" onClick={() => onDelete(c)} title="ลบ" aria-label="ลบความคิดเห็น" className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-[#DC2626] dark:hover:bg-white/5">
                <Trash2 size={11} />
              </button>
            </span>
          )}
        </div>
        {editing ? (
          <div className="mt-1">
            <textarea
              autoFocus
              rows={3}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="w-full resize-y rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0f1117] px-2.5 py-1.5 text-sm focus:border-[#1B8C4B] focus:outline-none"
            />
            <div className="mt-1 flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy || !draft.trim() || draft.trim() === c.text}
                onClick={async () => { if (await onSave(c._id, draft)) setEditing(false) }}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1B8C4B] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#0F6A3C] disabled:opacity-50"
              >
                <Check size={12} /> บันทึก
              </button>
              <button type="button" onClick={() => setEditing(false)} className="rounded-lg px-2.5 py-1 text-xs font-medium text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-white/5">
                ยกเลิก
              </button>
            </div>
          </div>
        ) : (
          <p className="whitespace-pre-wrap break-words text-sm text-gray-700 dark:text-gray-300">{c.text}</p>
        )}
      </div>
    </div>
  )
}

/* ── Tag input: หลายค่าเป็นชิป (เก็บเป็น string คั่นด้วย ,) เช่น รหัส PO ── */
function TagInput({
  value, onChange, placeholder, invalid, mono,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  invalid?: boolean
  mono?: boolean
}) {
  const tags = value.split(",").map((t) => t.trim()).filter(Boolean)
  const [text, setText] = useState("")

  function add(t: string) {
    const v = t.trim()
    setText("")
    if (!v || tags.includes(v)) return
    onChange([...tags, v].join(","))
  }
  function removeAt(i: number) {
    onChange(tags.filter((_, j) => j !== i).join(","))
  }

  return (
    <div className={`flex flex-wrap items-center gap-1.5 rounded-[11px] border bg-white dark:bg-[#0f1117] px-2.5 py-2 focus-within:border-[#1B8C4B] focus-within:ring-1 focus-within:ring-[#1B8C4B] ${invalid ? "border-amber-400 ring-1 ring-amber-400" : "border-[#E2E8E4] dark:border-white/10"}`}>
      {tags.map((t, i) => (
        <span key={i} className={`inline-flex items-center gap-1 rounded-md bg-[#F0FDF4] dark:bg-[#1B8C4B]/15 px-2 py-0.5 text-xs font-medium text-[#1B8C4B] ${mono ? "font-mono" : ""}`}>
          {t}
          <button type="button" onClick={() => removeAt(i)} title={`เอา ${t} ออก`} aria-label={`เอา ${t} ออก`} className="text-[#1B8C4B]/60 hover:text-[#DC2626]"><X size={12} /></button>
        </span>
      ))}
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(text) }
          else if (e.key === "Backspace" && !text && tags.length) { removeAt(tags.length - 1) }
        }}
        onBlur={() => { if (text.trim()) add(text) }}
        placeholder={tags.length ? "" : placeholder}
        className="min-w-[110px] flex-1 border-0 bg-transparent p-0 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-0"
      />
    </div>
  )
}

/* ── combobox กรองแบบ autocomplete จาก string list (สร้างโดย/แก้ไขโดย) ── */
function FilterCombobox({
  value, options, onChange, placeholder,
}: {
  value: string
  options: string[]
  onChange: (v: string) => void
  placeholder: string
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDoc)
    return () => document.removeEventListener("mousedown", onDoc)
  }, [])

  const filtered = options.filter((o) => o.toLowerCase().includes(text.trim().toLowerCase()))

  return (
    <div ref={boxRef} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} className={inputCls + " flex items-center justify-between text-left"}>
        <span className={"truncate " + (value ? "text-gray-900 dark:text-white" : "text-gray-400")}>{value || placeholder}</span>
        <ChevronDown size={15} className="shrink-0 text-gray-400" />
      </button>
      {open && (
        <div className="absolute z-[60] mt-1 w-full rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0f1117] shadow-lg">
          <div className="p-2">
            <input
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="ค้นหา..."
              className="w-full rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-[#151a10] px-2.5 py-1.5 text-sm focus:border-[#1B8C4B] focus:outline-none"
            />
          </div>
          <div className="max-h-48 overflow-y-auto pb-1">
            <button type="button" onClick={() => { onChange(""); setText(""); setOpen(false) }} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-gray-400 hover:bg-gray-50 dark:hover:bg-white/5">
              <X size={12} /> {placeholder.replace(/^[^\s]+\s*/, "")}: ทั้งหมด
            </button>
            {filtered.map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => { onChange(o); setText(""); setOpen(false) }}
                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm text-gray-700 dark:text-gray-200 hover:bg-[#F0FDF4] dark:hover:bg-white/5"
              >
                <span className="truncate">{o}</span>
                {value === o && <Check size={14} className="shrink-0 text-[#1B8C4B]" />}
              </button>
            ))}
            {filtered.length === 0 && <p className="px-3 py-2 text-xs text-gray-400">ไม่พบรายชื่อ</p>}
          </div>
        </div>
      )}
    </div>
  )
}

