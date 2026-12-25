"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useSession } from "next-auth/react"
import { X } from "lucide-react"
import { swalConfirm, swalError, swalToast } from "@/lib/swal"
import {
  AP_DOC_FIELDS, AP_FILES_MAX, AP_LEGACY_DOC_FIELDS, AP_NO_FIELDS, AP_DOC_NO_RULE_KEYS, missingDocNos, AP_NO_MAX, AP_NOS_MAX, AP_TICK_FIELDS,
  AP_PAY_TYPES, AP_REVIEW_NOTE_MAX, AP_REVIEW_STATUSES, CREDIT_TERMS, apPaySchedule, apPayRecalc, isWeekendISO, longCreditCutoffBase,
  billingCutoff, ictDate, isShortCredit, payThursday, payThursdayChoices,
  AP_LOCKED_MSG, apLockedAfterPass,
  apDocLabel, apFilesByDoc, apItemVerification, apPaidConfirmed, apReviewMeta, apStatusMeta, apStatusOf, apTimeline,
  atmsDepositUrl, atmsPoUrl, cleanDocNos, readDocNos, docChecked,
  dueDateOf, isDocSetComplete, missingDocLabels, reviewNeedsNote, thaiDate, thaiDateTime, todayICT,
  upcomingPayThursdays,
  type ApDocKey, type ApDocNos, type ApDocs, type ApFile, type ApItems, type ApNoKey,
  type ApPayType, type ApReview, type ApReviewStatus,
  type ApSentType, type ApStatus, type ApTimelineStep,
} from "@/lib/ap-tracking"
import type { SkuImage } from "@/lib/media"
import { ImageUpload } from "@/components/image-upload"
import { ApFinanceRequestDialog } from "@/components/ap-finance-request"
import { isAccounting } from "@/lib/roles"
import { NUM, baht, mitr } from "@/components/ap-style"
import type { ApPay, ApRow } from "@/components/ap-types"
import {
  AP_TEMPLATE_DOCS, templateDocsForCheck, templateMissing, templateRequiredChecks,
  type ApDocTemplate, type ApTplDocKey,
} from "@/lib/ap-doc-template"
import { ApDocTemplateShareDialog } from "@/components/ap-doc-template-share"
import { ApDocTemplateEditor, putDocTemplate } from "@/components/ap-doc-template-editor"

type DepositItem = { parts_group?: string; item?: string; serial_no?: string; qty?: string; unit_price?: string; total?: string; remark?: string;
  scraped_at?: string }
type LogEntry = { action?: string; field?: string; detail?: string; by?: string; at?: string }
type Detail = {
  tracking: ({ log?: LogEntry[]; items?: ApItems; files?: ApFile[]; review?: ApReview; note?: string; pay?: ApPay | null }
    & Partial<ApDocNos>) | null
  items: DepositItem[]
  po: Record<string, unknown> | null
  // ยอด "รวมสุทธิ" ที่ดึงสดจากหน้าใบ DD ใน ATMS ตอนเปิดโมดัล (19/10/2026)
  // null = ดึงไม่ได้ (ATMS/NCAC ล่ม) → ใช้ยอดในตารางต่อ · ดู lib/ap-net-live
  live?: { netAmount: number | null; vatRate?: string | null; vatAmount?: string | null
    grandTotal?: string | null; source?: string; changed?: boolean } | null
  // แม่แบบเอกสารของผู้ขาย (ตัวช่วยบอกในหมวดชุดเอกสาร) · null = ผู้ขายนี้ยังไม่มีแม่แบบ
  docTemplate?: ApDocTemplate | null
  supplierCode?: string
  supplierTerm?: string
}
type Draft = Record<ApDocKey, boolean>
type Tab = "docs" | "money" | "log"

const TABS: { key: Tab; label: string }[] = [
  { key: "docs",  label: "เอกสารและรายการสินค้า" },
  { key: "money", label: "การเงิน" },
  { key: "log",   label: "ประวัติ" },
]

// ค่าตั้งต้นของช่องติ๊ก — อ่านผ่าน docChecked ตัวเดียวกับตารางและแม่แบบ
const draftOf = (docs: ApDocs): Draft =>
  Object.fromEntries(AP_TICK_FIELDS.map((f) => [f.key, docChecked(docs, f.key)])) as Draft

// draft (แค่ true/false) → รูปร่าง ApDocs เพื่อส่งให้กติกาตัวเดียวกับที่เซิร์ฟเวอร์ใช้ตรวจครบชุด
const docsOf = (d: Draft): ApDocs =>
  Object.fromEntries(AP_TICK_FIELDS.map((f) => [f.key, { checked: d[f.key], by: "", at: "" }])) as ApDocs

// ประวัติ 1 บรรทัดอ้างถึงอะไร — ช่องเอกสาร (รวมช่องเก่าที่ถอดออกแล้ว), รายการสินค้า, หรือไม่มีหัวข้อ
function logSubject(field?: string): string {
  if (!field) return ""
  if (field.startsWith("item:")) return `รายการ ${field.slice(5)}`
  if (["sent", "note", "file", "review"].includes(field)) return ""
  return apDocLabel(field)
}

// fetch ล้มระดับเครือข่ายโยน TypeError ("Failed to fetch") — แปลเป็นภาษาคนก่อนโชว์
const saveErrText = (e: unknown) => {
  if (e instanceof TypeError) return "บันทึกไม่สำเร็จ ต่อเซิร์ฟเวอร์ไม่ได้ เช็กอินเทอร์เน็ตแล้วลองใหม่"
  const msg = e instanceof Error ? e.message : ""
  return msg ? `บันทึกไม่สำเร็จ: ${msg}` : "บันทึกไม่สำเร็จ"
}

const filesKey = (files: ApFile[]) =>
  files.map((f) => `${f.webpUrl}|${f.docType ?? ""}`).sort().join("\n")

// เส้นทางสถานะ — ใบนี้เดินมาถึงไหนแล้ว ใครทำเมื่อไหร่ · อยู่ใต้หัวโมดัลจึงเห็นได้ทุกแท็บ
const STEP_DOT: Record<ApTimelineStep["state"], string> = {
  done:     "bg-emerald-500 border-emerald-500",
  current:  "bg-white border-emerald-500 dark:bg-[#161a23]",
  rejected: "bg-rose-500 border-rose-500",
  todo:     "bg-gray-200 border-gray-200 dark:bg-white/10 dark:border-white/10",
}
const STEP_TEXT: Record<ApTimelineStep["state"], string> = {
  done:     "text-gray-700 dark:text-gray-200",
  current:  "font-medium text-emerald-700 dark:text-emerald-400",
  rejected: "font-medium text-rose-600 dark:text-rose-400",
  todo:     "text-gray-400",
}

function ApTimelineBar({ steps }: { steps: ApTimelineStep[] }) {
  return (
    <ol className="flex flex-wrap items-start gap-x-1 gap-y-2 pt-3">
      {steps.map((s, i) => (
        <li key={s.key} className="flex items-start gap-1">
          {i > 0 && <span className="mt-[7px] mr-1 h-px w-6 bg-gray-200 dark:bg-white/10" />}
          <span className={`mt-[3px] h-2.5 w-2.5 shrink-0 rounded-full border-2 ${STEP_DOT[s.state]}`} />
          <span className="leading-tight">
            <span className={`block text-[11px] ${STEP_TEXT[s.state]}`}>{s.label}</span>
            <span className="block text-[10px] text-gray-400" title={s.by ? `โดย ${s.by}` : undefined}>
              {/* ช่วงแรกเป็นวันที่ทำ DD (YYYY-MM-DD) ไม่มีเวลา ช่วงอื่นเป็น timestamp จาก log */}
              {s.at ? (s.at.length === 10 ? thaiDate(s.at) : thaiDateTime(s.at)) : "—"}
            </span>
          </span>
        </li>
      ))}
    </ol>
  )
}

export function ApTrackingDetail({
  row, onClose, onSaved,
}: {
  row: ApRow
  onClose: () => void
  onSaved: (depositCode: string, patch: {
    docs: ApDocs; status: ApStatus; sentType: string; sentDate: string
    note: string; review?: { status: string; note: string }; pay?: ApPay | null
  }) => void
}) {
  // สิทธิ์แก้ผลตรวจ — ฝ่ายบัญชี (หรือแอดมิน) เท่านั้น · คนอื่นเห็นผลตรวจได้แต่กดไม่ได้
  // เซิร์ฟเวอร์ตรวจซ้ำอีกชั้น (403) การซ่อนปุ่มอย่างเดียวไม่ใช่การกันสิทธิ์
  const { data: session } = useSession()
  const canReview = isAccounting(session?.user?.email, session?.user?.employee?.department)

  const [tab, setTab]         = useState<Tab>("docs")
  const [data, setData]       = useState<Detail | null>(null)
  const [loading, setLoading] = useState(true)
  // โหลดรายละเอียดไม่ขึ้น — บอกตรง ๆ แทนการโชว์ "ไม่มีรายการสินค้า" ทั้งที่จริงคือโหลดไม่ได้
  const [loadError, setLoadError] = useState("")
  // baseline = สิ่งที่บันทึกไว้จริงในฐานข้อมูล · draft = สิ่งที่ผู้ใช้กำลังแก้ค้างไว้
  // เก็บ baseline เป็น state เอง เพื่อให้หลังบันทึกสำเร็จค่าใหม่กลายเป็นฐานเทียบทันที
  const [saved, setSaved]     = useState<ApDocs>(row.docs)
  const [draft, setDraft]     = useState<Draft>(() => draftOf(row.docs))
  // เลขที่เอกสารเก็บเป็นชุดต่อช่อง (4 ช่อง) — ช่องไหนไม่เคยกรอกก็ยังมีคีย์เป็น [] เสมอ
  const [savedNos, setSavedNos]     = useState<ApDocNos>(() => readDocNos(null))
  const [nos, setNos]               = useState<ApDocNos>(() => readDocNos(null))
  const [savedFiles, setSavedFiles] = useState<ApFile[]>([])
  const [files, setFiles]           = useState<ApFile[]>([])
  const [savedReview, setSavedReview] = useState<ApReview>({ status: "", note: "" })
  const [savedPay, setSavedPay] = useState<ApPay | null>(null)
  // ใบที่บัญชีตรวจผ่าน/จ่ายเงินแล้ว — จัดซื้อแก้อะไรไม่ได้อีก (ผู้ใช้สั่ง 13/10/2026)
  // ต้องให้บัญชีตีกลับก่อน ใบจึงกลับมาแก้ได้ · ฝ่ายบัญชีเองยังแก้ได้ตามเดิม
  // ปิดช่องที่นี่เพื่อให้คนเห็นว่าทำไมกดไม่ได้ — ตัวกันจริงคือ 409 จาก API
  const locked = !canReview && apLockedAfterPass({ review: savedReview, paid: row.paid ?? null })
  const lockTip = locked ? AP_LOCKED_MSG : undefined
  // เทียบค่าที่แช่ไว้กับสูตรปัจจุบัน (lib ตัวเดียวกับ scripts/backfill-ap-pay.ts)
  // null = ตรงกติกาวันนี้แล้ว · มีค่า = ใบนี้ค้างสูตรเก่า ต้องขึ้นธงเตือน
  const payOutdated = useMemo(
    () => apPayRecalc(savedPay, ictDate(row.sentMarkedAt ?? "")),
    [savedPay, row.sentMarkedAt],
  )
  // กล่องยืนยันตอนกดผ่าน — null = ไม่เปิด · เปิดพร้อมค่าตั้งต้น: คำขอจากจัดซื้อ + เทอมจาก master
  // manualDate = วันจ่ายที่บัญชีเลือกเองจากปฏิทิน ("" = ใช้วันที่ระบบคิด) — ได้ทุกแบบ (ผู้ใช้ขอ 22/09/2026)
  // mode "setPay" = กำหนดวันจ่ายให้ใบที่ผ่านแล้วแต่ยังไม่มีกำหนดจ่าย (ผ่านมาจากนำเข้าการตั้งเบิก) — กล่องเดียวกัน
  const [passConfirm, setPassConfirm] = useState<{ payType: ApPayType; creditTerm: string; payDate: string; manualDate: string; mode?: "setPay" } | null>(null)
  const payPickRef = useRef<HTMLInputElement>(null)
  const [financeOpen, setFinanceOpen] = useState(false)    // กล่องแจ้งการเงินขอนอกรอบ (ใบนี้ใบเดียว)
  const [resubmitNote, setResubmitNote] = useState("")     // สิ่งที่แก้ ก่อนส่งตรวจใหม่ (ลงประวัติ)
  const [resubmitting, setResubmitting] = useState(false)
  const [review, setReview]           = useState<ApReview>({ status: "", note: "" })
  const [savedNote, setSavedNote] = useState(row.note ?? "")
  const [note, setNote]           = useState(row.note ?? "")
  const [savedSent, setSavedSent] = useState({ type: row.sentType as ApSentType, date: row.sentDate })
  const [sent, setSent]           = useState({ type: row.sentType as ApSentType, date: row.sentDate })
  // วันตั้งต้นของ "ตามรอบ" — ปกติคือวันที่ทำ DD แต่เลือกเองได้ · เก็บฝั่งหน้าเว็บอย่างเดียว
  // สิ่งที่บันทึกลงฐานคือวันครบกำหนดที่คำนวณออกมา
  const [baseDate, setBaseDate] = useState(row.receivedAt)
  const [saving, setSaving]     = useState(false)

  const changed = useMemo(
    () => AP_TICK_FIELDS.map((f) => f.key).filter((k) => draft[k] !== docChecked(saved, k)),
    [draft, saved],
  )
  // เทียบหลังทำความสะอาด — พิมพ์แล้วลบจนเหลือค่าเดิมต้องไม่นับว่าแก้ · นับแยกทีละช่อง
  const nosChangedKeys = useMemo(
    () => AP_NO_FIELDS.map((f) => f.key)
      .filter((k) => cleanDocNos(nos[k]).join("|") !== cleanDocNos(savedNos[k]).join("|")),
    [nos, savedNos],
  )
  const filesChanged  = filesKey(files) !== filesKey(savedFiles)
  const sentChanged   = sent.type !== savedSent.type || sent.date !== savedSent.date
  const reviewChanged = review.status !== savedReview.status || review.note.trim() !== (savedReview.note ?? "").trim()
  const noteChanged   = note.trim() !== savedNote.trim()
  const dirtyCount = changed.length + nosChangedKeys.length
    + (filesChanged ? 1 : 0) + (sentChanged ? 1 : 0) + (reviewChanged ? 1 : 0) + (noteChanged ? 1 : 0)
  const dirty = dirtyCount > 0
  // โหลดครั้งแรกไม่สำเร็จ = ไม่รู้ค่าที่บันทึกไว้จริง · ห้ามบันทึก ไม่งั้นเลขที่/ไฟล์ที่มีอยู่อาจถูกทับ
  const loadFailed = !loading && !data

  // เครดิตสั้น (7D/15D) เดินสายรอบพฤหัส — ป้าย/ค่าตั้งต้นของ "ตามรอบ" ต่างจากเครดิตยาว
  const shortCredit = isShortCredit(row.creditTerm)

  const draftDocs   = useMemo(() => docsOf(draft), [draft])
  const draftStatus = apStatusOf(draftDocs, sent.date)
  const missing     = missingDocLabels(draftDocs)
  const fileCounts  = useMemo(() => apFilesByDoc(files), [files])
  // ติ๊กแล้วต้องมีเลขที่คู่กัน (ผู้ใช้สั่ง 10/12/2026) — นับช่องที่ไฟล์แนบใหม่จะติ๊กให้อัตโนมัติด้วย
  // ตรวจเฉพาะตอนมีการแก้ติ๊ก/ไฟล์/เลขคู่ติ๊ก ให้ตรงกับด่านฝั่ง API · ใบเก่าที่เปิดมาแก้อย่างอื่นไม่โดน
  const noGaps = useMemo(() => {
    const eff: ApDocs = { ...draftDocs }
    const had = new Set(savedFiles.map((f) => f.webpUrl))
    for (const f of files) {
      if (f.docType && !had.has(f.webpUrl)) eff[f.docType] = { checked: true, by: "", at: "" }
    }
    return missingDocNos(eff, nos)
  }, [draftDocs, files, savedFiles, nos])
  const docsTouched = changed.length > 0 || filesChanged || nosChangedKeys.some((k) => AP_DOC_NO_RULE_KEYS.includes(k))
  const noGapMsg = (k: ApNoKey) => noGaps.find((g) => g.no === k)?.message
  // แม่แบบของผู้ขาย — บอกว่าช่องไหน "ต้องมี" แต่ไม่ใช่กติกาครบชุด (ผู้ใช้เลือก 22/09/2026)
  const tplDocs     = useMemo(() => data?.docTemplate?.docs ?? [], [data])
  const hasTpl      = tplDocs.length > 0
  const tplRequired = useMemo(() => new Set(templateRequiredChecks(tplDocs)), [tplDocs])
  const tplMissing  = templateMissing(tplDocs, draftDocs)
  const [shareOpen, setShareOpen] = useState(false)
  // ตั้ง/แก้แม่แบบของผู้ขายจากในโมดัลเลย (ผู้ใช้ขอ 22/09/2026) — บันทึกทันทีที่ระดับผู้ขาย
  // ไม่รอปุ่มบันทึกของใบ DD เพราะแม่แบบใช้กับทุกใบของเจ้านี้ ไม่ใช่ข้อมูลของใบนี้ใบเดียว
  const [tplEdit, setTplEdit]     = useState(false)
  const [tplSaving, setTplSaving] = useState(false)
  const saveTpl = async (docs: ApTplDocKey[]) => {
    setTplSaving(true)
    try {
      // แก้ของเดิม → ใช้รหัสของแม่แบบที่เจอ (อาจเจอด้วยชื่อ) · ตั้งใหม่ → รหัสผู้ขายจาก ap_supplier
      const code = data?.docTemplate?.code || data?.supplierCode || ""
      const t = await putDocTemplate(code, data?.docTemplate?.name || row.supplier, docs)
      setData((d) => (d ? { ...d, docTemplate: t } : d))
      setTplEdit(false)
      swalToast("success", docs.length
        ? `บันทึกแม่แบบ ${row.supplier} · ใช้กับทุกใบของผู้ขายนี้`
        : `${row.supplier} · ไม่มีแม่แบบ`)
    } catch (e) {
      swalError(e instanceof Error ? e.message : "บันทึกแม่แบบไม่สำเร็จ")
    } finally {
      setTplSaving(false)
    }
  }
  const meta        = apStatusMeta(draftStatus)

  // ตัวเลือก "นอกรอบ" = พฤหัสที่ยังทันรอบ 4 ตัว (+ วันที่บันทึกไว้เดิม เผื่อเป็นพฤหัสที่ผ่านมาแล้ว)
  const thursdays = useMemo(() => {
    const list = upcomingPayThursdays(todayICT(), 4)
    return savedSent.type === "นอกรอบ" && savedSent.date && !list.includes(savedSent.date)
      ? [savedSent.date, ...list] : list
  }, [savedSent])

  const timeline = useMemo(
    () => apTimeline(data?.tracking?.log,
      { docs: saved, sentDate: savedSent.date, review: savedReview, receivedAt: row.receivedAt,
        paid: row.paid ?? null }),
    [data, saved, savedSent.date, savedReview, row.receivedAt, row.paid],
  )

  const depositItems = useMemo(() => data?.items ?? [], [data])
  // ระบบตรวจเองว่ารายการที่เก็บไว้ยังตรงกับ ATMS ไหม (แทนการติ๊กหลักฐานด้วยมือ)
  // — เทียบผลรวมรายการกับยอดหัวใบซึ่งถูกรีเฟรชทุกรอบ sync
  const verify = useMemo(() => apItemVerification(depositItems, row.amount), [depositItems, row.amount])

  // ── ยอดสุทธิที่ใช้ทั้งโมดัล = ของสดจาก ATMS ถ้าดึงได้ ไม่ใช่ของในตาราง ───────────
  // ตารางมาจาก deposit_header ที่ไปป์ไลน์เติมเป็นรอบ ใบที่ถูกแก้ VAT ทีหลังจะค้างยอดเดิม
  // (KKDD26090025 โชว์ 3,700 ทั้งที่ ATMS 3,959 — ผู้ใช้แจ้ง 19/10/2026)
  const liveNet  = data?.live?.netAmount ?? null
  const netShown = liveNet ?? row.netAmount
  // ต่างจากยอดในตาราง = ใบนี้ถูกแก้ใน ATMS หลังรอบ sync ล่าสุด บอกให้คนเห็น ไม่ใช่เปลี่ยนเงียบ
  const netStale = liveNet != null && Math.abs(liveNet - row.netAmount) >= 0.01
  // ยอดก่อน VAT ของสด — ATMS ส่งมาเป็นข้อความมีคอมมา · แปลงไม่ได้ถอยไปใช้ยอดในตาราง (ไม่ให้จอขึ้น NaN)
  const liveBase = liveNet != null && data?.live?.grandTotal
    ? Number(String(data.live.grandTotal).replace(/,/g, "")) : NaN
  const baseShown = Number.isFinite(liveBase) ? liveBase : row.amount

  // แก้ลิสต์เลขที่ทีละช่อง — ทุกตัวคืน object ใหม่ทั้งชุด ไม่แก้ของเดิมในที่ (React ต้องเห็นว่าเปลี่ยน)
  const setNoAt   = (key: ApNoKey, i: number, v: string) =>
    setNos((p) => ({ ...p, [key]: p[key].map((x, j) => (j === i ? v : x)) }))
  const addNo     = (key: ApNoKey) => setNos((p) => ({ ...p, [key]: [...p[key], ""] }))
  const removeNo  = (key: ApNoKey, i: number) =>
    setNos((p) => ({ ...p, [key]: p[key].filter((_, j) => j !== i) }))

  const loadDetail = useCallback(async (code: string, alive: () => boolean) => {
    try {
      // เน็ตหลุด (fetch โยน TypeError) → null · จับที่ promise ไม่ใช้ catch ของ try (กติกา lint setState ใน effect)
      const res = await fetch(`/api/ap-tracking/${encodeURIComponent(code)}`).catch(() => null)
      if (!res) { if (alive()) setLoadError("โหลดรายละเอียดใบไม่สำเร็จ เช็กอินเทอร์เน็ตแล้วลองใหม่"); return }
      const d   = await res.json().catch(() => ({}))
      if (!alive()) return
      if (!res.ok) { setLoadError(String(d?.error || "โหลดรายละเอียดใบไม่สำเร็จ ลองปิดแล้วเปิดใหม่")); return }
      setLoadError("")
      setData(d)
      const fl: ApFile[] = Array.isArray(d?.tracking?.files) ? d.tracking.files : []
      const dn: ApDocNos = readDocNos(d?.tracking)
      const rv: ApReview = {
        status: (d?.tracking?.review?.status ?? "") as ApReviewStatus,
        note: d?.tracking?.review?.note ?? "",
        by: d?.tracking?.review?.by, at: d?.tracking?.review?.at,
      }
      const nt = String(d?.tracking?.note ?? "")
      setSavedPay((d?.tracking?.pay ?? null) as ApPay | null)
      setSavedNos(dn);    setNos(dn)
      setSavedReview(rv); setReview(rv)
      setSavedNote(nt);   setNote(nt)
      setSavedFiles(fl);  setFiles(fl)
    } finally { if (alive()) setLoading(false) }
  }, [])

  // ── ยิง PATCH ผ่านด่าน "ยอดสุทธิต้องสดตอนตัดสินใจเรื่องเงิน" ───────────────────
  // เซิร์ฟเวอร์ดึงยอดจาก ATMS สดก่อนบันทึกทุกขั้นที่กระทบเงิน ถ้าไม่ตรงกับยอดที่หน้าจอโชว์
  // (netSeen) จะตอบ 409 + needsNetConfirm แทนการบันทึก — ถามผู้ใช้แล้วยิงซ้ำด้วย netConfirmed
  // เลือกถามแทนที่จะบันทึกให้เลย เพราะคนที่กดผ่าน/ส่งบัญชีตัดสินใจจากยอดที่เห็นบนจอ
  const patchDeposit = useCallback(async (body: Record<string, unknown>) => {
    const send = (b: Record<string, unknown>) =>
      fetch(`/api/ap-tracking/${encodeURIComponent(row.depositCode)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b),
      })
    let res = await send(body)
    let d = await res.json().catch(() => ({}))
    if (res.status === 409 && d?.needsNetConfirm) {
      const ok = await swalConfirm("ยอดรวมสุทธิใน ATMS เปลี่ยนแล้ว", String(d?.error ?? ""))
      if (!ok.isConfirmed) {
        loadDetail(row.depositCode, () => true)      // ดึงยอดใหม่มาโชว์ ผู้ใช้ค่อยตัดสินใจ
        return { res, d, aborted: true as const }
      }
      res = await send({ ...body, netConfirmed: true })
      d = await res.json().catch(() => ({}))
    }
    return { res, d, aborted: false as const }
  }, [row.depositCode, loadDetail])

  // ปุ่ม "โหลดใหม่" ในแถบแจ้งโหลดไม่สำเร็จ — ไม่ต้องปิดโมดัลแล้วเปิดใหม่
  const retryLoad = () => {
    setLoading(true); setLoadError("")
    void loadDetail(row.depositCode, () => true)
  }

  useEffect(() => {
    let ok = true
    loadDetail(row.depositCode, () => ok)
    return () => { ok = false }
  }, [row.depositCode, loadDetail])

  // ImageUpload คายรายการไฟล์ที่อัปโหลดเสร็จทุกครั้งที่ชุดเปลี่ยน (รวมตอน mount ที่ยังว่าง)
  // — ก่อนโหลดเสร็จต้องไม่รับ ไม่งั้นไฟล์ที่บันทึกไว้จะถูกล้างเป็น [] ตั้งแต่ยังไม่ทันเห็น
  const onUpload = useCallback((imgs: SkuImage[]) => {
    if (loading) return
    setFiles((prev) => {
      const typeByUrl = new Map(prev.map((f) => [f.webpUrl, f.docType]))
      return imgs.map((img) => ({ ...img, docType: typeByUrl.get(img.webpUrl) ?? "" }))
    })
  }, [loading])

  const requestClose = async () => {
    if (!dirty) return onClose()
    const r = await swalConfirm("ปิดโดยไม่บันทึก?", `มีการแก้ไขที่ยังไม่ได้บันทึก ${dirtyCount} รายการ — ปิดแล้วจะหายไป`)
    if (r.isConfirmed) onClose()
  }

  const resetAll = () => {
    setDraft(draftOf(saved)); setNos(savedNos); setFiles(savedFiles)
    setSent(savedSent); setReview(savedReview); setNote(savedNote)
  }

  // กดบันทึกโดยมีการเปลี่ยนผลตรวจเป็น "ผ่าน" → ต้องผ่านกล่องยืนยันกำหนดจ่ายก่อนเสมอ
  // (กติกาผู้ใช้: กดผ่าน = เริ่มกระบวนการจ่ายเงิน ต้องเห็นวันจ่ายก่อนยืนยัน)
  const requestSave = () => {
    if (reviewChanged && review.status === "ผ่าน") {
      setTab("money")
      setPassConfirm({
        payType: (AP_PAY_TYPES as string[]).includes(sent.type) ? (sent.type as ApPayType) : "ตามรอบ",
        creditTerm: row.creditTerm ?? "",
        payDate: payThursdayChoices(todayICT()).def,     // default = พฤหัสหน้า (ผู้ใช้สั่ง)
        manualDate: "",
      })
      return
    }
    save()
  }

  const openSetPay = () => {
    setPassConfirm({
      payType: (AP_PAY_TYPES as string[]).includes(sent.type) ? (sent.type as ApPayType) : "ตามรอบ",
      creditTerm: row.creditTerm ?? "",
      payDate: payThursdayChoices(todayICT()).def,
      manualDate: "",
      mode: "setPay",
    })
  }

  // กำหนดวันจ่ายทีหลัง — ยิงแยกจาก save() เพราะไม่ใช่การแก้ draft (ใบผ่านแล้ว ไม่มีอะไรค้างให้บันทึก)
  const setPayNow = async (o: { payType: ApPayType; creditTerm: string; payDate: string; manualDate?: string }) => {
    if (saving || loadFailed) return
    setSaving(true)
    try {
      const body: Record<string, unknown> = { setPay: true, payType: o.payType }
      if (o.creditTerm && o.creditTerm !== (row.creditTerm ?? "")) body.payCreditTerm = o.creditTerm
      if (o.payType === "นอกรอบ" && o.payDate) body.payDate = o.payDate
      if (o.manualDate) body.payDateManual = o.manualDate
      body.netSeen = netShown                        // ด่านยอดสด — ดู patchDeposit
      const { res, d, aborted } = await patchDeposit(body)
      if (aborted) return
      if (!res.ok) throw new Error(d?.error ?? "บันทึกไม่สำเร็จ")
      const payOut = (d.pay ?? null) as ApPay | null
      setSavedPay(payOut); setPassConfirm(null)
      onSaved(row.depositCode, {
        docs: d.docs as ApDocs, status: d.status as ApStatus, sentType: (d.sentType ?? "") as ApSentType, sentDate: String(d.sentDate ?? ""),
        note: String(d.note ?? ""), review: { status: d.review?.status ?? "", note: d.review?.note ?? "" }, pay: payOut,
      })
      loadDetail(row.depositCode, () => true)
      swalToast("success", "กำหนดวันจ่ายแล้ว")
    } catch (e) {
      swalError(saveErrText(e))
    } finally {
      setSaving(false)
    }
  }

  const save = async (passOpts?: { payType: ApPayType; creditTerm: string; payDate: string; manualDate?: string }) => {
    if (!dirty || saving || loadFailed) return
    if (docsTouched && noGaps.length) {
      setTab("docs"); swalError(noGaps.map((g) => g.message).join("\n")); return
    }
    if (reviewNeedsNote(review.status, review.note)) {
      setTab("money"); swalError("ตีกลับต้องระบุเหตุผลว่าไม่ผ่านเพราะอะไร"); return
    }
    if (sent.type && !sent.date) {
      setTab("money")
      swalError(sent.type === "ตามรอบ"
        ? "ยังไม่มีวันครบกำหนด — ตั้งเครดิตเทอมของซัพพลายเออร์ก่อน หรือระบุวันที่เอง"
        : "เลือกวันพฤหัสที่จะโอนก่อน")
      return
    }
    setSaving(true)
    try {
      // ส่งเฉพาะสิ่งที่เปลี่ยนจริง — ช่องติ๊ก/รายการเขียนแบบ dotted path ต่อคีย์ฝั่งเซิร์ฟเวอร์
      // จึงไม่ทับของที่คนอื่นเพิ่งบันทึกระหว่างที่เราเปิดโมดัลค้างไว้
      const body: Record<string, unknown> = {}
      if (changed.length) {
        const docsBody: Record<string, boolean> = Object.fromEntries(changed.map((k) => [k, draft[k]]))
        body.docs = docsBody
      }
      for (const k of nosChangedKeys) body[k] = cleanDocNos(nos[k])
      if (filesChanged)        body.files  = files
      if (reviewChanged)       body.review = { status: review.status, note: review.note.trim() }
      // ค่าที่ยืนยันในกล่องกำหนดจ่าย — เซิร์ฟเวอร์คิดวันจ่ายเองอีกรอบจากนาฬิกาของมัน (ตัวจริง)
      if (passOpts) {
        body.payType = passOpts.payType
        // ส่งเทอมเฉพาะตอนที่ต่างจาก master — ฝั่งเซิร์ฟเวอร์จะบันทึกกลับเข้า ap_supplier ให้ด้วย
        if (passOpts.creditTerm && passOpts.creditTerm !== (row.creditTerm ?? "")) body.payCreditTerm = passOpts.creditTerm
        // นอกรอบ: วันพฤหัสที่เลือก — เซิร์ฟเวอร์ตรวจกับตัวเลือกที่ทันรอบอีกชั้น
        if (passOpts.payType === "นอกรอบ" && passOpts.payDate) body.payDate = passOpts.payDate
        // วันจ่ายที่บัญชีเลือกเองจากปฏิทิน — เซิร์ฟเวอร์ตรวจ (ไม่ย้อนหลังกว่าวันกดผ่าน) แล้วทับวันที่กติกาคิด
        if (passOpts.manualDate) body.payDateManual = passOpts.manualDate
      }
      if (noteChanged)         body.note   = note.trim()
      if (sentChanged)       { body.sentType = sent.type; body.sentDate = sent.date }

      // ขั้นที่กระทบเงินต้องบอกเซิร์ฟเวอร์ว่าหน้าจอเห็นยอดสุทธิเท่าไร (ด่าน netSeen)
      if (sentChanged || passOpts || (reviewChanged && review.status === "ผ่าน")) body.netSeen = netShown
      const { res, d, aborted } = await patchDeposit(body)
      if (aborted) return
      if (!res.ok) throw new Error(d?.error ?? "บันทึกไม่สำเร็จ")

      // ยึดผลจากเซิร์ฟเวอร์เป็นความจริง (มี by/at ของคนติ๊กจริง + ช่องที่ถูกติ๊กอัตโนมัติจากไฟล์แนบ)
      const docsOut  = d.docs as ApDocs
      const filesOut = (d.files ?? []) as ApFile[]
      const nosOut   = readDocNos(d)
      const rvOut    = (d.review ?? { status: "", note: "" }) as ApReview
      const payOut   = (d.pay ?? null) as ApPay | null
      const noteOut  = String(d.note ?? "")
      const sentOut  = { type: (d.sentType ?? "") as ApSentType, date: String(d.sentDate ?? "") }
      setSaved(docsOut);       setDraft(draftOf(docsOut))
      setSavedFiles(filesOut); setFiles(filesOut)
      setSavedNos(nosOut);     setNos(nosOut)
      setSavedReview(rvOut);   setReview(rvOut)
      setSavedPay(payOut);     setPassConfirm(null)
      setSavedNote(noteOut);   setNote(noteOut)
      setSavedSent(sentOut);   setSent(sentOut)
      onSaved(row.depositCode, {
        docs: docsOut, status: d.status as ApStatus, sentType: sentOut.type, sentDate: sentOut.date,
        note: noteOut, review: { status: rvOut.status, note: rvOut.note }, pay: payOut,
      })
      loadDetail(row.depositCode, () => true)   // ดึง log รอบใหม่มาแสดง
      swalToast("success", `บันทึกแล้ว ${dirtyCount} รายการ`)
    } catch (e) {
      swalError(saveErrText(e))
    } finally {
      setSaving(false)
    }
  }

  // จัดซื้อกด "แก้ไขแล้ว ส่งตรวจใหม่" — เคลียร์ตีกลับกลับเป็นรอตรวจ (สิทธิ์แคบ เซิร์ฟเวอร์คุมอีกชั้น)
  const resubmit = async () => {
    if (resubmitting) return
    setResubmitting(true)
    try {
      const res = await fetch(`/api/ap-tracking/${encodeURIComponent(row.depositCode)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ review: { status: "", note: "" }, resubmitNote: resubmitNote.trim() }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d?.error ?? "ส่งตรวจใหม่ไม่สำเร็จ")
      const rvOut = (d.review ?? { status: "", note: "" }) as ApReview
      setSavedReview(rvOut); setReview(rvOut); setResubmitNote("")
      onSaved(row.depositCode, {
        docs: d.docs as ApDocs, status: d.status as ApStatus, sentType: d.sentType ?? "", sentDate: d.sentDate ?? "",
        note: String(d.note ?? ""), review: { status: rvOut.status, note: rvOut.note }, pay: d.pay ?? null,
      })
      loadDetail(row.depositCode, () => true)
      swalToast("success", "ส่งตรวจใหม่แล้ว — ใบกลับไปคิวบัญชีตรวจ")
    } catch (e) {
      swalError(e instanceof TypeError ? "ต่อเซิร์ฟเวอร์ไม่ได้ เช็กอินเทอร์เน็ตแล้วลองใหม่"
        : e instanceof Error ? e.message : "ส่งตรวจใหม่ไม่สำเร็จ")
    } finally { setResubmitting(false) }
  }

  const rvMeta = apReviewMeta(savedReview.status)

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={requestClose}>
      <div className="relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white dark:bg-[#161a23] sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}>

        {/* หัวติดบน — เลขใบ ยอดเงิน สถานะ อยู่ในสายตาตลอดเวลาที่เลื่อนดูข้างล่าง */}
        <div className="border-b border-gray-100 px-5 pt-4 dark:border-white/10">
          <div className="flex items-start gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-bold" style={mitr}>{row.depositCode}</span>
                {/* จ่ายแล้วชนะสถานะเอกสาร — ใบจ่ายจากไฟล์รอบโอนอาจยังไม่ครบชุด/ไม่เคยกดส่ง
                    แต่ป้ายต้องตรงกับแท็บ (apStage) ไม่ใช่ขึ้น "รอประกบ" */}
                {apPaidConfirmed(row.paid) ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-teal-100 px-2 py-0.5 text-xs text-teal-700 dark:bg-teal-900/30 dark:text-teal-300">
                    ✅ จ่ายแล้ว{row.paid?.date ? ` ${thaiDate(row.paid.date)}` : ""}
                  </span>
                ) : (
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${meta.cls}`}>
                    {meta.emoji} {meta.value}
                  </span>
                )}
                {savedReview.status && (
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${rvMeta.cls}`}>
                    {rvMeta.emoji} {rvMeta.label}
                  </span>
                )}
              </div>
              <div className="truncate text-sm text-gray-500" title={row.supplier}>{row.supplier}</div>
              <div className="text-xs text-gray-400">
                {row.warehouse} · รับของ {thaiDate(row.receivedAt)}
                {row.creditTerm ? ` · เครดิต ${row.creditTerm} ครบกำหนด ${thaiDate(row.dueDate)}` : " · ยังไม่ตั้งเครดิตเทอม"}
                {/* เปิดหน้าเอกสารตัวจริงใน ATMS — เช็คกับต้นทางได้โดยไม่ต้องไปค้นเอง */}
                {row.depositId != null && (
                  <> · <a href={atmsDepositUrl(row.depositId)} target="_blank" rel="noreferrer"
                    className="text-sky-700 underline-offset-2 hover:underline dark:text-sky-400">DD ใน ATMS ↗</a></>
                )}
                {row.poId != null && (
                  <> · <a href={atmsPoUrl(row.poId)} target="_blank" rel="noreferrer"
                    className="text-sky-700 underline-offset-2 hover:underline dark:text-sky-400">PO ใน ATMS ↗</a></>
                )}
              </div>
            </div>
            <div className="ml-auto text-right">
              {/* ยอดใหญ่ = "รวมสุทธิ" ที่ ATMS คิดไว้ในหน้าใบ DD (ไม่ได้คำนวณเอง) · ใบที่มีภาษี
                  กางให้เห็นว่าคิดมาจากอะไร เทียบกับหน้า DD ใน ATMS ได้ทุกบรรทัด */}
              <div className={`text-xl font-bold ${NUM}`}>{baht(netShown)}</div>
              {(liveNet != null ? Number(data?.live?.vatRate || 0) > 0 : row.vat) && (
                <div className={`text-[11px] text-gray-400 ${NUM}`}>
                  ก่อน VAT {baht(baseShown)}
                  {" + VAT "}{(liveNet != null ? data?.live?.vatRate : row.vatRate) || "?"}%{" "}
                  {baht(netShown - baseShown)}
                </div>
              )}
              {netStale && (
                <div className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  อัปเดตจาก ATMS แล้ว (ยอดเดิมในตาราง {baht(row.netAmount)})
                </div>
              )}
              <div className="text-xs text-gray-400">{row.purchaseOrder || "ไม่มี PO"}</div>
            </div>
            <button onClick={requestClose} aria-label="ปิด"
              className="rounded-lg p-1 hover:bg-gray-100 dark:hover:bg-white/10"><X className="h-5 w-5" /></button>
          </div>

          <ApTimelineBar steps={timeline} />

          <div className="mt-3 flex gap-1 overflow-x-auto">
            {TABS.map((t) => (
              <button key={t.key} onClick={() => setTab(t.key)}
                className={`whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2 text-sm transition ${tab === t.key
                  ? "border-emerald-600 font-medium text-emerald-700 dark:text-emerald-400"
                  : "border-transparent text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"}`}>
                {t.label}
                {t.key === "docs" && (depositItems.length > 0 || files.length > 0) && (
                  <span className="ml-1 text-[10px] text-gray-400">
                    {depositItems.length > 0 ? (verify.amountOk ? `${depositItems.length} รายการ` : "⚠️") : ""}
                    {files.length > 0 ? ` 📎${files.length}` : ""}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* เนื้อหาแท็บ — เลื่อนเฉพาะส่วนนี้ หัวกับปุ่มบันทึกอยู่กับที่ */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {loadError && (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-300">
              <span>⚠️ {loadError}{loadFailed ? " · ยังบันทึกใบนี้ไม่ได้จนกว่าจะโหลดสำเร็จ" : ""}</span>
              <button onClick={retryLoad} disabled={loading}
                className="ml-auto rounded-lg border border-rose-300 bg-white px-2 py-0.5 font-medium hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:bg-transparent dark:hover:bg-rose-900/20">
                {loading ? "กำลังโหลด…" : "โหลดใหม่"}
              </button>
            </div>
          )}
          {tab === "docs" && (
            <section className="space-y-2">
              <div className="text-xs text-gray-500">
                {row.purchaseOrder
                  ? <>PO {row.purchaseOrder} · ยอด <span className={NUM}>{row.poTotal.toLocaleString("th-TH")}</span> · กำหนดส่ง {thaiDate(row.poDue)} · {row.poStatus || "—"}{row.vehicle ? <> · 🚚 {row.vehicle}</> : null}
                    {row.prNote ? <div className="mt-0.5 text-[11px] text-gray-400">หมายเหตุ PR: {row.prNote}</div> : null}</>
                  : "ไม่มี PO ผูกกับใบนี้ในระบบ ATMS"}
              </div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold" style={mitr}>รายการสินค้า</h3>
                {depositItems.length > 0 && (
                  verify.amountOk ? (
                    <span className="text-xs text-emerald-700 dark:text-emerald-400">
                      ✅ ตรงกับ ATMS {verify.total}/{verify.total} รายการ
                      {verify.checkedAt ? <span className="text-gray-400"> · ตรวจ {thaiDateTime(verify.checkedAt)}</span> : null}
                    </span>
                  ) : (
                    <span className="text-xs font-medium text-rose-700 dark:text-rose-400">⚠️ ข้อมูลไม่ตรงกับ ATMS</span>
                  )
                )}
              </div>
              {verify.warning && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-300">
                  ⚠️ {verify.warning}
                  <div className="mt-0.5 text-[11px] text-rose-600/80 dark:text-rose-400/80">
                    เปิดใบใน ATMS เทียบก่อนส่งบัญชี — ระบบจะดึงรายการใหม่ให้เองในรอบ sync ถัดไป
                  </div>
                </div>
              )}
              {loading ? <div className="text-sm text-gray-400">กำลังโหลด…</div> : (
                <div className="overflow-x-auto rounded-xl border border-gray-200/80 dark:border-white/10">
                  <table className="min-w-full text-xs">
                    <thead className="bg-gray-50/80 text-gray-500 dark:bg-white/5">
                      <tr>
                        <th className="px-2 py-2 text-left font-medium">รายการ</th>
                        <th className="px-2 py-2 text-right font-medium">จำนวน</th>
                        <th className="px-2 py-2 text-right font-medium">ราคา/หน่วย</th>
                        <th className="px-2 py-2 text-right font-medium">รวม</th>
                        <th className="px-2 py-2 text-center font-medium" title="ระบบเทียบกับ ATMS ให้อัตโนมัติทุกรอบ sync">
                          ตรวจสอบ
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {depositItems.map((it, i) => {
                        const v = verify.rows[i]
                        return (
                          <tr key={i} className={`border-t border-gray-100 dark:border-white/5 ${v?.state === "mismatch" ? "bg-rose-50/60 dark:bg-rose-950/20" : ""}`}>
                            <td className="px-2 py-2">{it.item}</td>
                            <td className={`px-2 py-2 text-right ${NUM}`}>{it.qty}</td>
                            <td className={`px-2 py-2 text-right ${NUM}`}>{it.unit_price}</td>
                            <td className={`px-2 py-2 text-right ${NUM}`}>{it.total}</td>
                            <td className="px-2 py-2 text-center whitespace-nowrap">
                              {v?.state === "ok" ? (
                                <span className="text-emerald-600 dark:text-emerald-400"
                                  title={v.at ? `ตรวจกับ ATMS ${thaiDateTime(v.at)}` : "ตรงกับยอดใบ (ดึงมาก่อนระบบเก็บเวลาตรวจ)"}>
                                  ✅ <span className="text-[10px] text-gray-400">{v.at ? thaiDateTime(v.at) : "—"}</span>
                                </span>
                              ) : (
                                <span className="text-rose-600 dark:text-rose-400" title={verify.warning}>⚠️ ไม่ตรง</span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                      {depositItems.length === 0 && (
                        <tr><td colSpan={5} className="px-2 py-6 text-center text-gray-400">{loadFailed ? "โหลดรายการสินค้าไม่ได้" : "ไม่มีรายการสินค้าในระบบ"}</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {tab === "docs" && (
            <>
              <section className="space-y-2 border-t border-gray-100 pt-4 dark:border-white/10">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold" style={mitr}>ชุดเอกสาร</h3>
                  {!loading && !tplEdit && (hasTpl ? (
                    <>
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                        title={data?.docTemplate?.updatedBy ? `แก้ล่าสุด ${data.docTemplate.updatedBy}` : undefined}>
                        แม่แบบผู้ขาย · ต้องมี {tplRequired.size} ช่อง
                      </span>
                      <button onClick={() => setTplEdit(true)}
                        className="rounded-lg border border-gray-200/80 px-2 py-0.5 text-[11px] text-gray-600 hover:bg-gray-50 dark:border-white/10 dark:text-gray-300 dark:hover:bg-white/5">
                        แก้แม่แบบ
                      </button>
                      <button onClick={() => setShareOpen(true)}
                        className="rounded-lg border border-gray-200/80 px-2 py-0.5 text-[11px] text-gray-600 hover:bg-gray-50 dark:border-white/10 dark:text-gray-300 dark:hover:bg-white/5">
                        🖼 รูปส่งผู้ขาย
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="text-[11px] text-gray-400">ผู้ขายนี้ยังไม่มีแม่แบบเอกสาร</span>
                      <button onClick={() => setTplEdit(true)}
                        className="rounded-lg border border-emerald-600/40 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-900/20">
                        + ตั้งแม่แบบเอกสารของผู้ขายนี้
                      </button>
                    </>
                  ))}
                </div>
                {tplEdit && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 dark:border-emerald-900/40 dark:bg-emerald-950/20">
                    <div className="mb-2 text-xs font-medium text-gray-700 dark:text-gray-200">
                      เอกสารที่ <span className="text-emerald-700 dark:text-emerald-400">{row.supplier}</span> ต้องแนบเมื่อวางบิล
                    </div>
                    <ApDocTemplateEditor initial={tplDocs} saving={tplSaving}
                      note="บันทึกทันที และใช้กับทุกใบ DD ของผู้ขายนี้ — ไม่เกี่ยวกับปุ่มบันทึกของใบนี้"
                      onSave={saveTpl} onCancel={() => setTplEdit(false)} />
                  </div>
                )}
                <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                  {AP_DOC_FIELDS.map((f) => {
                    const mark = saved[f.key]
                    const n = fileCounts[f.key] ?? 0
                    const need = tplRequired.has(f.key)
                    // ช่องรวม (ถ้ามีแม่แบบหลายชนิดชี้ช่องเดียว) — บอกว่าผู้ขายเจ้านี้ส่งชนิดไหนมา · ตอนนี้ทุกช่อง 1:1 แล้ว
                    // ช่องที่มีชนิดเดียวไม่ต้องบอก (ชื่อซ้ำกับป้ายอยู่แล้ว)
                    const merged = AP_TEMPLATE_DOCS.filter((d) => d.check === f.key).length > 1
                    const kinds = need && merged ? templateDocsForCheck(tplDocs, f.key) : []
                    return (
                      <label key={f.key} title={lockTip}
                        className={`flex select-none items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${locked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-gray-50 dark:hover:bg-white/5"}`}>
                        <input type="checkbox" checked={draft[f.key]} disabled={locked}
                          onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.checked }))}
                          className="h-4 w-4 cursor-pointer accent-emerald-600 disabled:cursor-not-allowed" />
                        <span className={draft[f.key] !== docChecked(saved, f.key)
                          ? "font-medium text-amber-700 dark:text-amber-400"
                          : hasTpl && !need ? "text-gray-400" : ""}>
                          {f.label}
                          {kinds.length > 0 && (
                            <span className="block text-[10px] font-normal text-gray-400">{kinds.join(" + ")}</span>
                          )}
                        </span>
                        {need && (
                          <span className={`rounded px-1.5 py-px text-[10px] font-medium ${draft[f.key]
                            ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                            : "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"}`}>
                            ต้องมี
                          </span>
                        )}
                        {n > 0 && <span className="text-[10px] text-blue-600 dark:text-blue-400" title={`มีไฟล์แนบ ${n} ไฟล์`}>📎{n}</span>}
                        {mark?.checked && mark.by && (
                          <span className="ml-auto text-[10px] text-gray-400" title={`${mark.by} · ${thaiDateTime(mark.at || "")}`}>
                            {mark.by.split(" ")[0]}
                          </span>
                        )}
                      </label>
                    )
                  })}
                </div>
                {/* ช่องเก่า "บิล/ใบส่งของ" (ก่อนแยกบิลเงินสด/ใบส่งของ 12/10/2026) — โชว์เฉพาะใบที่เคยติ๊กไว้
                    หรือมีไฟล์แนบชนิดนั้น · ยังนับว่าครบชุด เอาติ๊กออกได้เมื่อย้ายไปช่องใหม่เรียบร้อยแล้ว */}
                {AP_LEGACY_DOC_FIELDS.filter((f) => docChecked(saved, f.key) || (fileCounts[f.key] ?? 0) > 0).map((f) => {
                  const n = fileCounts[f.key] ?? 0
                  const mark = saved[f.key]
                  return (
                    <label key={f.key} title={lockTip}
                      className={`flex select-none items-center gap-2 rounded-lg border border-dashed border-gray-200 px-2 py-1.5 text-sm dark:border-white/10 ${locked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-gray-50 dark:hover:bg-white/5"}`}>
                      <input type="checkbox" checked={draft[f.key]} disabled={locked}
                        onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.checked }))}
                        className="h-4 w-4 cursor-pointer accent-gray-400 disabled:cursor-not-allowed" />
                      <span className={draft[f.key] !== docChecked(saved, f.key) ? "font-medium text-amber-700 dark:text-amber-400" : "text-gray-500"}>
                        {f.label}
                        <span className="block text-[10px] font-normal text-gray-400">ช่องเก่า — ติ๊กช่องบิลเงินสด/ใบส่งของให้ตรงจริง แล้วเอาติ๊กนี้ออก</span>
                      </span>
                      {n > 0 && <span className="text-[10px] text-blue-600 dark:text-blue-400" title={`มีไฟล์แนบ ${n} ไฟล์`}>📎{n}</span>}
                      {mark?.checked && mark.by && (
                        <span className="ml-auto text-[10px] text-gray-400" title={`${mark.by} · ${thaiDateTime(mark.at || "")}`}>
                          {mark.by.split(" ")[0]}
                        </span>
                      )}
                    </label>
                  )
                })}
                <div className="text-xs">
                  {isDocSetComplete(draftDocs)
                    ? noGaps.length
                      ? <span className="text-rose-600 dark:text-rose-400">ยังขาดเลขที่เอกสาร: {noGaps.map((g) => apDocLabel(g.no)).join(", ")}</span>
                      : <span className="text-emerald-700 dark:text-emerald-400">ครบชุดแล้ว — ส่งบัญชีได้</span>
                    : <span className="text-gray-500">ยังขาด: {missing.join(", ")}</span>}
                </div>
                {/* แม่แบบเป็นตัวช่วยบอก ไม่บล็อกการส่งบัญชี — จึงใช้สีเหลืองเตือน ไม่ใช่แดง */}
                {hasTpl && (
                  <div className="text-xs">
                    {tplMissing.length
                      ? <span className="text-amber-700 dark:text-amber-400">⚠ ยังขาดตามแม่แบบผู้ขาย: {tplMissing.join(", ")}</span>
                      : <span className="text-emerald-700 dark:text-emerald-400">✓ ครบตามแม่แบบผู้ขาย</span>}
                  </div>
                )}
                {shareOpen && (
                  <ApDocTemplateShareDialog name={row.supplier} code={data?.supplierCode || data?.docTemplate?.code || ""}
                    docs={tplDocs} creditTerm={data?.supplierTerm || row.creditTerm || ""}
                    onClose={() => setShareOpen(false)} />
                )}
              </section>

              {/* เลขที่เอกสาร — ATMS ไม่มีให้ ต้องคีย์เอง · ช่องหนึ่งใส่ได้หลายเลข (ใบ DD ใบเดียว
                  อาจมีใบกำกับหลายใบ) · โครงช่องมาจาก AP_NO_FIELDS ที่เดียว เพิ่มช่องใหม่ไม่ต้องแก้ตรงนี้ */}
              <section className="space-y-2">
                <h3 className="text-sm font-bold" style={mitr}>เลขที่เอกสาร</h3>
                <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                  {/* เลข Voucher เป็นของฝั่งบัญชี — ย้ายไปแท็บการเงิน ใต้ช่องตรวจผ่าน (ผู้ใช้สั่ง 21/08/2026) */}
                  {AP_NO_FIELDS.filter((f) => f.key !== "voucherNos").map((f) => {
                    const list = nos[f.key]
                    const edited = nosChangedKeys.includes(f.key)
                    const gap = noGapMsg(f.key)
                    return (
                      <div key={f.key} className={`space-y-1 ${gap ? "rounded-lg border border-rose-400 bg-rose-50/60 p-2 dark:border-rose-500/60 dark:bg-rose-900/10" : ""}`}>
                        <div className={`text-xs font-medium ${edited ? "text-amber-700 dark:text-amber-400" : "text-gray-600 dark:text-gray-300"}`}>
                          {f.label}{list.length > 1 ? ` (${list.length})` : ""}
                          {gap && <span className="ml-1 text-rose-600 dark:text-rose-400">*</span>}
                        </div>
                        {gap && <div className="text-[11px] text-rose-600 dark:text-rose-400">{gap}</div>}
                        {list.map((v, i) => (
                          <div key={i} className="flex items-center gap-1">
                            <input value={v} maxLength={AP_NO_MAX} placeholder={f.label} disabled={locked} title={lockTip}
                              onChange={(e) => setNoAt(f.key, i, e.target.value)}
                              className={`min-w-0 flex-1 rounded-lg border px-2 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-60 dark:bg-white/5 ${edited ? "border-amber-400" : "border-gray-200/80 dark:border-white/10"}`} />
                            <button onClick={() => removeNo(f.key, i)} disabled={locked} title={lockTip ?? `ลบ${f.label}นี้`} aria-label={`ลบ${f.label}นี้`}
                              className="shrink-0 rounded-lg border border-gray-200/80 px-2 py-1 text-xs text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:hover:bg-rose-900/20">✕</button>
                          </div>
                        ))}
                        {list.length < AP_NOS_MAX && !locked && (
                          <button onClick={() => addNo(f.key)}
                            className="rounded-lg border border-dashed border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 dark:border-white/20 dark:text-gray-300 dark:hover:bg-white/5">
                            + เพิ่ม{f.short}
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>

              <section className="space-y-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold" style={mitr}>ไฟล์แนบ</h3>
                  <span className="text-xs text-gray-400">{files.length}/{AP_FILES_MAX} ไฟล์ · รูปหรือ PDF · ไม่บังคับ</span>
                </div>
                {/* key พลิกตอนโหลดเสร็จ → uploader เกิดใหม่พร้อมไฟล์ที่บันทึกไว้เป็นค่าตั้งต้น
                    ใบที่ล็อกแล้วไม่โชว์ uploader เลย — การแนบไฟล์ติ๊กช่องเอกสารให้อัตโนมัติ
                    จึงเป็นทางอ้อมเข้าช่องที่ล็อกไว้ (ไฟล์เดิมยังเปิดดูได้ตามปกติข้างล่าง) */}
                {locked
                  ? <div className="rounded-lg border border-dashed border-gray-200 px-3 py-2 text-xs text-gray-400 dark:border-white/10">{AP_LOCKED_MSG}</div>
                  : <ImageUpload key={loading ? "up-loading" : "up-ready"} initial={savedFiles} onChange={onUpload} max={AP_FILES_MAX} />}
                {files.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-xs text-gray-400">เลือกประเภทเอกสารของแต่ละไฟล์ — เลือกแล้วระบบติ๊กช่องนั้นให้</div>
                    {files.map((f) => (
                      <div key={f.webpUrl} className="flex items-center gap-2 text-xs">
                        <a href={f.webpUrl} target="_blank" rel="noreferrer"
                          className="flex-1 truncate text-blue-600 hover:underline" title={f.filename}>{f.filename}</a>
                        <select value={f.docType ?? ""} disabled={locked} title={lockTip}
                          onChange={(e) => setFiles((prev) => prev.map((x) =>
                            x.webpUrl === f.webpUrl ? { ...x, docType: e.target.value as ApDocKey | "" } : x))}
                          className={`rounded-lg border bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-white/5 ${f.docType ? "border-gray-200/80 dark:border-white/10" : "border-amber-400 text-amber-700 dark:text-amber-400"}`}>
                          <option value="">— เลือกประเภท —</option>
                          {AP_DOC_FIELDS.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                          {/* ช่องเก่า — มีไว้ให้ไฟล์ที่เคยเลือกชนิดเก่าไว้ยังโชว์ชนิดถูก (เลือกใหม่ได้ด้วย) */}
                          {AP_LEGACY_DOC_FIELDS.filter((d) => files.some((x) => x.docType === d.key))
                            .map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}

          {tab === "money" && (
            <>
              {/* จ่ายจริงแล้ว (จากทะเบียนการเงิน) — ใบจบวงจร ให้เห็นก่อนทุกอย่างในแท็บการเงิน */}
              {apPaidConfirmed(row.paid) ? (
                <section className="rounded-xl border border-teal-200 bg-teal-50/70 px-4 py-3 text-sm dark:border-teal-800 dark:bg-teal-900/20">
                  <div className="font-bold text-teal-800 dark:text-teal-300" style={mitr}>
                    ✅ จ่ายเงินแล้ว {thaiDate(row.paid!.date)}
                  </div>
                  <div className="mt-0.5 text-xs text-teal-700 dark:text-teal-300">
                    {row.paid!.paymentNos?.length ? <>เลข PV: <span className={NUM}>{row.paid!.paymentNos.join(", ")}</span> · </> : null}
                    {typeof row.paid!.amount === "number" && <>ยอดจ่าย <span className={NUM}>{baht(row.paid!.amount)}</span> บาท</>}
                    {row.paid!.sharedWith?.length ? <> · จ่ายรวมบิลเดียวกับ {row.paid!.sharedWith.join(", ")}</> : null}
                  </div>
                  {row.paid!.source === "payment-file" && (
                    <div className="mt-0.5 text-[10px] text-teal-600/70 dark:text-teal-400/70">ที่มา: ทะเบียนจ่ายของการเงิน (นำเข้าจากไฟล์)</div>
                  )}
                  {row.paid!.source === "round-file" && (
                    <div className="mt-0.5 text-[10px] text-teal-600/70 dark:text-teal-400/70">ที่มา: ไฟล์รอบโอนที่การเงินนำเข้า (ยังไม่มีเลข PV)</div>
                  )}
                </section>
              ) : null}

              {/* รอบการวางบิล — นอกรอบเหมือนเดิม · ตามรอบแยกสองสายตามเครดิตเทอมของใบ
                  (ผู้ใช้สั่ง 21/08/2026): เครดิตสั้น 7/15 วัน = รอบพฤหัสนับจากวันส่งเอกสาร ·
                  เครดิตยาว 30/60 วัน = ครบกำหนดนับจากวันทำ DD ตามเดิม */}
              <section className="space-y-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold" style={mitr}>รอบการวางบิล</h3>
                  {savedSent.date
                    ? <span className="text-xs text-emerald-700 dark:text-emerald-400">บันทึกไว้: {savedSent.type} {thaiDate(savedSent.date)}</span>
                    : <span className="text-xs text-gray-400">ยังไม่ได้ส่งบัญชี</span>}
                </div>
                {/* ใบที่ผ่าน/จ่ายแล้ว: โชว์รอบที่บันทึกไว้อย่างเดียว — กดส่งซ้ำหรือยกเลิกการส่งไม่ได้ */}
                {locked && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-900/20 dark:text-amber-300">
                    🔒 {AP_LOCKED_MSG}
                  </div>
                )}

                <label className="flex flex-wrap items-center gap-2 text-sm">
                  <input type="radio" name="apSent" disabled={locked} title={lockTip}
                    className="h-4 w-4 accent-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
                    checked={sent.type === "ตามรอบ"}
                    onChange={() => setSent({ type: "ตามรอบ", date: sent.type === "ตามรอบ" ? sent.date
                      : shortCredit ? payThursday(todayICT())
                      : (dueDateOf(baseDate, row.creditTerm) || row.dueDate || "") })} />
                  <span className="font-medium">📋 ตามรอบ{row.creditTerm ? ` (เครดิต ${row.creditTerm})` : ""}</span>
                  <span className="text-xs text-gray-500">
                    {shortCredit ? "จ่ายรอบพฤหัส — นับจากวันส่งเอกสารเข้าบัญชี (ปิดรอบวันอังคาร → จ่ายพฤหัสสัปดาห์ถัดไป)"
                      : row.creditTerm ? "นับจากวันที่ทำ DD ตัดรอบวันที่ 25" : "ยังไม่ตั้งเครดิตเทอม — ระบุวันครบกำหนดเอง"}
                  </span>
                </label>
                {/* เครดิตสั้น: โชว์พฤหัสที่ทันถ้าส่งวันนี้ — วันจริงบัญชียืนยันอีกทีตอนกดผ่าน */}
                {sent.type === "ตามรอบ" && shortCredit && (
                  <div className="flex flex-wrap items-center gap-2 pl-6 text-xs">
                    <span className="text-gray-500">
                      ส่งเอกสารวันนี้ → ปิดรอบ {thaiDate(billingCutoff(todayICT()))} → จ่าย
                    </span>
                    <input type="date" value={sent.date} disabled={locked} title={lockTip}
                      onChange={(e) => setSent({ type: "ตามรอบ", date: e.target.value })}
                      className="rounded-lg border border-gray-200/80 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-white/5" />
                    {sent.date && <span className="text-gray-400">({thaiDate(sent.date)})</span>}
                  </div>
                )}
                {sent.type === "ตามรอบ" && !shortCredit && (
                  <div className="flex flex-wrap items-center gap-2 pl-6 text-xs">
                    <span className="text-gray-500">นับจาก</span>
                    <input type="date" value={baseDate} disabled={locked} title={lockTip}
                      onChange={(e) => {
                        const b = e.target.value
                        setBaseDate(b)
                        const d = dueDateOf(b, row.creditTerm)
                        if (d) setSent({ type: "ตามรอบ", date: d })
                      }}
                      className="rounded-lg border border-gray-200/80 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-white/5" />
                    {baseDate !== row.receivedAt && !locked && (
                      <button onClick={() => {
                        setBaseDate(row.receivedAt)
                        const d = dueDateOf(row.receivedAt, row.creditTerm)
                        if (d) setSent({ type: "ตามรอบ", date: d })
                      }} className="text-blue-600 hover:underline">ใช้วันที่ทำ DD</button>
                    )}
                    <span className="text-gray-500">→ ครบกำหนด</span>
                    <input type="date" value={sent.date} disabled={locked} title={lockTip}
                      onChange={(e) => setSent({ type: "ตามรอบ", date: e.target.value })}
                      className="rounded-lg border border-gray-200/80 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-white/5" />
                    {sent.date && <span className="text-gray-400">({thaiDate(sent.date)})</span>}
                  </div>
                )}

                <label className="flex flex-wrap items-center gap-2 text-sm">
                  <input type="radio" name="apSent" disabled={locked} title={lockTip}
                    className="h-4 w-4 accent-emerald-600 disabled:cursor-not-allowed disabled:opacity-50"
                    checked={sent.type === "นอกรอบ"}
                    onChange={() => setSent({ type: "นอกรอบ", date: sent.type === "นอกรอบ" ? sent.date : (thursdays[0] ?? "") })} />
                  <span className="font-medium">💸 นอกรอบ</span>
                  <span className="text-xs text-gray-500">โอนทุกวันพฤหัส</span>
                  {sent.type === "นอกรอบ" && (
                    <select value={sent.date} disabled={locked} title={lockTip}
                      onChange={(e) => setSent({ type: "นอกรอบ", date: e.target.value })}
                      className="rounded-lg border border-gray-200/80 bg-white px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-white/5">
                      {thursdays.map((d, i) => (
                        <option key={d} value={d}>{thaiDate(d)}{i === 0 ? " (พฤหัสนี้)" : i === 1 ? " (พฤหัสหน้า)" : ""}</option>
                      ))}
                    </select>
                  )}
                </label>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {!isDocSetComplete(draftDocs) && sent.type && (
                    <span className="text-rose-600">ส่งบัญชีไม่ได้จนกว่าเอกสารจะครบชุด — ยังขาด: {missing.join(", ")}</span>
                  )}
                  {/* ขอนอกรอบต้องอีเมลแจ้งการเงินด้วยทุกครั้ง — สร้างข้อความให้จากใบนี้เลย */}
                  {sent.type === "นอกรอบ" && (
                    <button onClick={() => setFinanceOpen(true)}
                      className="rounded-lg border border-emerald-300 px-2.5 py-1 text-xs text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-900/20">
                      ✉️ แจ้งการเงิน
                    </button>
                  )}
                  {sent.date && !locked && (
                    <button onClick={() => setSent({ type: "", date: "" })} className="ml-auto text-rose-600 hover:underline">
                      ยกเลิกการส่งบัญชี
                    </button>
                  )}
                </div>
              </section>

              {/* บัญชีตรวจเอกสาร — ตีกลับต้องบอกเหตุผล (บังคับทั้งที่นี่และฝั่ง API) */}
              <section className="space-y-2 border-t border-gray-100 pt-4 dark:border-white/10">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold" style={mitr}>บัญชีตรวจเอกสาร</h3>
                  {savedReview.by && (
                    <span className="text-xs text-gray-400">
                      ล่าสุดโดย {savedReview.by}{savedReview.at ? ` · ${thaiDateTime(savedReview.at)}` : ""}
                    </span>
                  )}
                  {!canReview && (
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] text-gray-500 dark:bg-white/10 dark:text-gray-400">
                      เฉพาะฝ่ายบัญชีแก้ไขได้
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(["", ...AP_REVIEW_STATUSES] as ApReviewStatus[]).map((st) => {
                    const m = apReviewMeta(st)
                    const on = review.status === st
                    return (
                      <button key={st || "none"} onClick={() => setReview((r) => ({ ...r, status: st }))}
                        disabled={!canReview}
                        title={canReview ? undefined : "เฉพาะฝ่ายบัญชีแก้ไขได้"}
                        className={`rounded-lg border px-3 py-1.5 text-xs transition disabled:cursor-not-allowed disabled:opacity-50 ${on ? `${m.cls} border-transparent ring-2 ring-offset-1 dark:ring-offset-[#161a23]` : "border-gray-200/80 hover:bg-gray-50 dark:border-white/10 dark:hover:bg-white/5"}`}>
                        {m.emoji} {st || "ยังไม่ตรวจ"}
                      </button>
                    )
                  })}
                </div>
                {/* ใบถูกตีกลับ — จัดซื้อแก้เอกสารแล้วส่งกลับเข้าคิวตรวจได้เอง ไม่ต้องรอบัญชีมาเคลียร์ให้
                    (เซิร์ฟเวอร์เปิดสิทธิ์เฉพาะทรานสิชัน ไม่ผ่าน → รอตรวจ เท่านั้น) */}
                {savedReview.status === "ไม่ผ่าน" && (
                  <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2.5 dark:border-rose-900 dark:bg-rose-900/15">
                    <div className="text-xs text-rose-700 dark:text-rose-300">
                      <b>เหตุผลที่ตีกลับ:</b> {savedReview.note || "—"}
                      {savedReview.by && <span className="text-rose-400"> · โดย {savedReview.by}{savedReview.at ? ` · ${thaiDateTime(savedReview.at)}` : ""}</span>}
                    </div>
                    <textarea value={resubmitNote} rows={2} maxLength={AP_REVIEW_NOTE_MAX}
                      onChange={(e) => setResubmitNote(e.target.value)}
                      placeholder="สิ่งที่แก้ไข (บันทึกลงประวัติ) เช่น แนบใบกำกับฉบับแก้แล้ว"
                      className="w-full rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs dark:border-rose-900 dark:bg-white/5" />
                    <button onClick={resubmit} disabled={resubmitting}
                      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50">
                      {resubmitting ? "กำลังส่ง…" : "📤 แก้ไขแล้ว — ส่งตรวจใหม่"}
                    </button>
                  </div>
                )}

                {/* ผ่านแล้วแต่ยังไม่มีกำหนดจ่าย — ผ่านมาจากนำเข้าการตั้งเบิก (นำเข้าไม่คิดวันจ่าย · ผู้ใช้สั่ง 01/10/2026) */}
                {!savedPay && savedReview.status === "ผ่าน" && !row.paid?.date && !row.paid?.paymentNos?.length && (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
                    <span>⚠️ ผ่านแล้ว แต่ยังไม่กำหนดวันจ่าย</span>
                    {canReview && (
                      <button onClick={openSetPay} disabled={saving}
                        className="ml-auto rounded-lg bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50">
                        📅 กำหนดวันจ่าย
                      </button>
                    )}
                  </div>
                )}
                {row.nextRound && !savedReview.status && (
                  <div className="rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:bg-sky-900/20 dark:text-sky-300">
                    ⏳ บัญชีตอบ: <b>รอรอบเครดิตถัดไป</b>{row.nextRound.note ? ` · ${row.nextRound.note}` : ""}
                    <span className="text-sky-500"> · โดย {row.nextRound.by}</span>
                  </div>
                )}
                {row.paid?.beforePass && (
                  <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
                    ⚠️ <b>จ่ายก่อนผ่าน</b> — การเงินจ่ายใบนี้ก่อนบัญชีกดผ่านในระบบ (จากนำเข้ารายงานจ่ายชำระ)
                  </div>
                )}

                {/* กำหนดจ่ายที่ยืนยันไว้ตอนกดผ่าน — โชว์ค้างไว้ให้ทุกคนเห็นว่าเงินจะออกวันไหน */}
                {savedPay && savedReview.status === "ผ่าน" && (
                  <div className="space-y-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300">
                    <div>
                      💰 {savedPay.type === "ตามรอบ"
                        ? savedPay.cutoff
                          /* ไม่โชว์วันครบกำหนดตรงนี้แล้ว — ตั้งแต่ 01/09/2026 วันจ่ายคิดจากวันกดผ่าน
                             เข้ารอบตัด 25 ตรง ๆ ไม่มีวันครบเครดิตมาเกี่ยวข้อง (30D/60D เปลี่ยนเป็นวันส่งบัญชี
                             ตั้งแต่ 28/10/2026) · ครบกำหนดของจริง (นับจากวันทำ DD) อยู่บนหัวใบอยู่แล้ว */
                          ? <>ตามรอบ · ตัดรอบ {thaiDate(savedPay.cutoff)}
                              {savedPay.basis?.cutoffFrom === "sent" && savedPay.basis.sentDate
                                ? <> (นับจากวันส่งบัญชี {thaiDate(savedPay.basis.sentDate)})</> : null}
                              {" "}· <b>จ่าย {thaiDate(savedPay.payDate)}</b></>
                          : <>ตามรอบ · <b>{savedPay.manual ? "จ่าย" : "โอนพฤหัส"} {thaiDate(savedPay.payDate)}</b></>
                        : <>นอกรอบ · <b>{savedPay.manual ? "จ่าย" : "โอนพฤหัส"} {thaiDate(savedPay.payDate)}</b></>}
                      {savedPay.basis?.creditTerm && savedPay.type === "ตามรอบ" && <> · เครดิต {savedPay.basis.creditTerm}</>}
                    </div>
                    {savedPay.manual && (
                      <div className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                        📅 บัญชีเลือกวันจ่ายเอง{savedPay.systemPayDate ? <> · ระบบคิด {thaiDate(savedPay.systemPayDate)}</> : null}
                      </div>
                    )}
                    {/* กติกาเปลี่ยนหลังใบนี้ถูกกดผ่าน — เลขข้างบนถูกแช่ไว้ตั้งแต่ตอนนั้น ไม่มีใครคิดใหม่
                        เคยเงียบจนใบ 15D โชว์สายตัดรอบ 25 ที่เลิกใช้แล้ว (31/08/2026) จึงต้องบอกให้เห็น */}
                    {payOutdated && (
                      <div className="rounded-md bg-amber-100/80 px-2 py-1 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">
                        ⚠️ คิดด้วยกติกาเดิมตอนกดผ่าน · กติกาปัจจุบันได้{" "}
                        <b>{payOutdated.type === "ตามรอบ" && payOutdated.cutoff
                          ? `ตัดรอบ ${thaiDate(payOutdated.cutoff)} · จ่าย ${thaiDate(payOutdated.payDate)}`
                          : `จ่าย ${thaiDate(payOutdated.payDate)}`}</b>
                        {" "}— แจ้งบัญชีให้ยืนยันก่อนใช้เลขใหม่
                      </div>
                    )}
                  </div>
                )}
                {(review.status === "ไม่ผ่าน" || review.note) && (
                  <label className="block space-y-1 text-xs">
                    <span className={review.status === "ไม่ผ่าน" ? "text-rose-600" : "text-gray-500"}>
                      {review.status === "ไม่ผ่าน" ? "เหตุผลที่ไม่ผ่าน (จำเป็น)" : "หมายเหตุจากบัญชี"}
                    </span>
                    <textarea value={review.note} rows={2} maxLength={AP_REVIEW_NOTE_MAX} disabled={!canReview}
                      onChange={(e) => setReview((r) => ({ ...r, note: e.target.value }))}
                      className={`w-full rounded-lg border px-2 py-1 dark:bg-white/5 ${reviewNeedsNote(review.status, review.note) ? "border-rose-400" : "border-gray-200/80 dark:border-white/10"}`} />
                  </label>
                )}
              </section>

              {/* เลขตั้งหนี้ (Voucher) — บัญชีออกตอนผ่าน จึงอยู่คู่กับช่องตรวจ ไม่ใช่ชุดเอกสารของจัดซื้อ */}
              <section className="space-y-1 border-t border-gray-100 pt-4 dark:border-white/10">
                <div className={`text-sm font-bold ${nosChangedKeys.includes("voucherNos") ? "text-amber-700 dark:text-amber-400" : ""}`} style={mitr}>
                  เลขที่ Voucher/ตั้งหนี้{nos.voucherNos.length > 1 ? ` (${nos.voucherNos.length})` : ""}
                </div>
                {nos.voucherNos.map((v, i) => (
                  <div key={i} className="flex items-center gap-1">
                    <input value={v} maxLength={AP_NO_MAX} placeholder="เช่น LAPO26080130" disabled={locked} title={lockTip}
                      onChange={(e) => setNoAt("voucherNos", i, e.target.value)}
                      className={`min-w-0 flex-1 rounded-lg border px-2 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-60 dark:bg-white/5 ${nosChangedKeys.includes("voucherNos") ? "border-amber-400" : "border-gray-200/80 dark:border-white/10"}`} />
                    <button onClick={() => removeNo("voucherNos", i)} disabled={locked} title={lockTip ?? "ลบเลขนี้"} aria-label="ลบเลข Voucher นี้"
                      className="shrink-0 rounded-lg border border-gray-200/80 px-2 py-1 text-xs text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:hover:bg-rose-900/20">✕</button>
                  </div>
                ))}
                {nos.voucherNos.length < AP_NOS_MAX && !locked && (
                  <button onClick={() => addNo("voucherNos")}
                    className="rounded-lg border border-dashed border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50 dark:border-white/20 dark:text-gray-300 dark:hover:bg-white/5">
                    + เพิ่มเลข Voucher
                  </button>
                )}
              </section>

              <section className="space-y-1 border-t border-gray-100 pt-4 dark:border-white/10">
                <label className="block space-y-1 text-xs">
                  <span className="text-sm font-bold" style={mitr}>หมายเหตุ</span>
                  <textarea value={note} rows={2} maxLength={500} placeholder="บันทึกภายในของทีมจัดเอกสาร"
                    onChange={(e) => setNote(e.target.value)}
                    className={`w-full rounded-lg border px-2 py-1 dark:bg-white/5 ${noteChanged ? "border-amber-400" : "border-gray-200/80 dark:border-white/10"}`} />
                </label>
              </section>
            </>
          )}

          {tab === "log" && (
            <section>
              <ul className="space-y-1.5 text-xs text-gray-600 dark:text-gray-300">
                {(data?.tracking?.log ?? []).slice().reverse().map((l, i) => (
                  <li key={i} className="border-l-2 border-gray-200 pl-2 dark:border-white/10">
                    <span className={`text-gray-400 ${NUM}`}>{thaiDateTime(l.at ?? "")}</span>{" "}
                    {l.action} {logSubject(l.field)} {l.detail ?? ""}
                    <span className="text-gray-400"> · โดย {l.by || "—"}</span>
                  </li>
                ))}
                {!loading && (data?.tracking?.log ?? []).length === 0 && <li className="text-gray-400">ยังไม่มีประวัติ</li>}
              </ul>
            </section>
          )}
        </div>

        {/* กล่องยืนยันตอนกดผ่าน — เห็นวันจ่ายที่คิดตามกติกาก่อน แล้วค่อยยืนยัน
            พรีวิวฝั่งนี้คิดจากวันนี้ (เวลาไทย) — เซิร์ฟเวอร์คิดซ้ำจากนาฬิกาตัวเองเป็นตัวจริง */}
        {passConfirm && (() => {
          const thuChoices = payThursdayChoices(todayICT())
          const preview = apPaySchedule(todayICT(), passConfirm.payType, passConfirm.creditTerm,
            passConfirm.payType === "นอกรอบ" ? passConfirm.payDate || undefined : undefined,
            row.sentMarkedDate)
          const needTerm = passConfirm.payType === "ตามรอบ" && !passConfirm.creditTerm
          // 30D/60D ตัดรอบ 25 จากวันส่งบัญชี (ผู้ใช้สั่ง 28/10/2026) — ป้ายใต้ตัดรอบต้องบอกให้ถูกว่านับจากวันไหน
          const cutoffFrom = longCreditCutoffBase(todayICT(), passConfirm.creditTerm, row.sentMarkedDate).from
          // วันจ่ายที่จะใช้จริง: ที่บัญชีเลือกเอง (ถ้าต่างจากที่ระบบคิด) ไม่งั้นวันที่ระบบคิด
          const manual = !!preview && !!passConfirm.manualDate && passConfirm.manualDate !== preview.payDate
          const effectivePayDate = manual ? passConfirm.manualDate : preview?.payDate ?? ""
          // ย้อนหลังได้ (ผู้ใช้ขอ 12/10/2026 — ของจริงโอนไปก่อนแล้วค่อยมากดในระบบ) แค่เตือน ไม่บล็อก
          const manualBackdated = manual && passConfirm.manualDate < todayICT()
          return (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/30 p-4"
              onClick={() => { if (!saving) setPassConfirm(null) }}>
              <div className="w-full max-w-sm space-y-3 rounded-2xl border border-gray-200/80 bg-white p-4 shadow-xl dark:border-white/10 dark:bg-[#161a23]"
                onClick={(e) => e.stopPropagation()}>
                <div className="font-bold" style={mitr}>{passConfirm.mode === "setPay" ? "📅 กำหนดวันจ่าย" : "✅ ยืนยันผ่าน"} · {row.depositCode}</div>
                <div className="text-xs text-gray-500">{row.supplier} · <span className={NUM}>{baht(netShown)}</span> บาท</div>

                <div className="flex gap-2">
                  {AP_PAY_TYPES.map((t) => (
                    <button key={t} onClick={() => setPassConfirm((p) => p && { ...p, payType: t })}
                      className={`flex-1 rounded-lg border px-3 py-1.5 text-sm transition ${passConfirm.payType === t
                        ? "border-emerald-500 bg-emerald-50 font-medium text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300"
                        : "border-gray-200/80 hover:bg-gray-50 dark:border-white/10 dark:hover:bg-white/5"}`}>
                      {t === "ตามรอบ" ? "📋 ตามรอบ" : "💸 นอกรอบ"}
                    </button>
                  ))}
                </div>
                {sent.type && sent.type !== passConfirm.payType && (
                  <div className="text-[11px] text-amber-600">จัดซื้อขอมาเป็น “{sent.type}” — ค่าที่ยืนยันตรงนี้คือตัวจริง</div>
                )}

                {/* นอกรอบ: เลือกวันพฤหัส — default พฤหัสหน้า · พฤหัสนี้โผล่เฉพาะตอนยังทัน (≤ อังคาร) */}
                {passConfirm.payType === "นอกรอบ" && thuChoices.options.length > 0 && (
                  <div className="space-y-1 text-xs">
                    <span className="text-gray-500">วันพฤหัสที่จะโอน</span>
                    <div className="flex flex-wrap gap-2">
                      {thuChoices.options.map((d) => (
                        <button key={d} onClick={() => setPassConfirm((p) => p && { ...p, payDate: d, manualDate: "" })}
                          className={`rounded-lg border px-3 py-1.5 text-sm transition ${(passConfirm.payDate || thuChoices.def) === d
                            ? "border-emerald-500 bg-emerald-50 font-medium text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300"
                            : "border-gray-200/80 hover:bg-gray-50 dark:border-white/10 dark:hover:bg-white/5"}`}>
                          {thaiDate(d)}{d === thuChoices.def ? " · พฤหัสหน้า" : " · พฤหัสนี้"}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {passConfirm.payType === "ตามรอบ" && (
                  <label className="block space-y-1 text-xs">
                    <span className={needTerm ? "text-rose-600" : "text-gray-500"}>
                      เครดิตเทอม{needTerm ? " (จำเป็น — ยังไม่ตั้งใน master จะบันทึกให้เลย)" : ""}
                    </span>
                    <select value={passConfirm.creditTerm}
                      onChange={(e) => setPassConfirm((p) => p && { ...p, creditTerm: e.target.value })}
                      className={`w-full rounded-lg border bg-white px-2 py-1.5 text-sm dark:bg-white/5 ${needTerm ? "border-rose-400" : "border-gray-200/80 dark:border-white/10"}`}>
                      <option value="">— เลือกเครดิตเทอม —</option>
                      {CREDIT_TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </label>
                )}

                <div className="rounded-lg bg-gray-50 px-3 py-2 text-sm dark:bg-white/5">
                  {preview ? (
                    <div className="space-y-0.5 text-xs">
                      {preview.type === "ตามรอบ" && preview.cutoff && (
                        <div>ตัดรอบ <b>{thaiDate(preview.cutoff)}</b> <span className="text-gray-400">{cutoffFrom === "sent" && row.sentMarkedDate
                          ? `(นับจากวันส่งบัญชี ${thaiDate(row.sentMarkedDate)})`
                          : passConfirm.mode === "setPay" ? "(คิดจากวันนี้)" : "(จากวันกดผ่านวันนี้)"}</span></div>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-emerald-700 dark:text-emerald-400">
                        <span>
                          {/* เลือกเองแล้วไม่จำเป็นต้องเป็นพฤหัส — ป้ายจึงเป็น "จ่าย" เสมอเมื่อเลือกเอง */}
                          💰 {manual || (preview.type === "ตามรอบ" && preview.cutoff) ? "จ่าย" : "โอนพฤหัส"} <b>{thaiDate(effectivePayDate)}</b>
                          {!manual && preview.type === "ตามรอบ" && !preview.cutoff && (
                            // เครดิตสั้น 7D/15D — รอบพฤหัส นับจากวันส่งเอกสารเข้าบัญชี ไม่เดินสายตัดรอบ 25
                            <span className="text-gray-400"> (นับจากวันส่งเอกสารเข้าบัญชี)</span>
                          )}
                        </span>
                        {/* ปฏิทินเลือกวันจ่ายเอง — input ซ่อนไว้ใต้ปุ่ม เปิดด้วย showPicker() (เบราว์เซอร์เก่า = focus แทน) */}
                        <span className="relative inline-flex">
                          <button type="button"
                            onClick={() => { const el = payPickRef.current; if (!el) return; try { el.showPicker() } catch { el.focus() } }}
                            className="rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-transparent dark:text-emerald-300">
                            📅 เปลี่ยนวัน
                          </button>
                          <input ref={payPickRef} type="date" value={effectivePayDate} aria-label="เลือกวันจ่าย"
                            onChange={(e) => setPassConfirm((p) => p && { ...p, manualDate: e.target.value === preview.payDate ? "" : e.target.value })}
                            className="pointer-events-none absolute inset-0 h-full w-full opacity-0" tabIndex={-1} />
                        </span>
                      </div>
                      {manual && (
                        <div className="text-[11px] text-gray-500">
                          บัญชีเลือกเอง · ระบบคิด {thaiDate(preview.payDate)}{" "}
                          <button type="button" onClick={() => setPassConfirm((p) => p && { ...p, manualDate: "" })}
                            className="text-emerald-700 underline hover:no-underline dark:text-emerald-400">ใช้วันที่ระบบคิด</button>
                        </div>
                      )}
                      {manual && isWeekendISO(effectivePayDate) && (
                        <div className="text-[11px] text-amber-600">⚠️ วันที่เลือกตรงวันเสาร์/อาทิตย์</div>
                      )}
                      {manualBackdated && (
                        <div className="text-[11px] text-amber-600">⚠️ วันที่เลือกย้อนหลังกว่าวันนี้ — ใช้ได้ถ้าโอนไปแล้วจริง</div>
                      )}
                    </div>
                  ) : (
                    <div className="text-xs text-gray-400">เลือกเครดิตเทอมก่อน จึงจะคำนวณวันจ่ายได้</div>
                  )}
                </div>

                <div className="flex justify-end gap-2">
                  <button onClick={() => setPassConfirm(null)} disabled={saving}
                    className="rounded-lg border border-gray-200/80 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-40 dark:border-white/10 dark:hover:bg-white/5">
                    ยกเลิก
                  </button>
                  <button disabled={!preview || saving}
                    onClick={() => {
                      const o = { payType: passConfirm.payType, creditTerm: passConfirm.creditTerm, payDate: passConfirm.payDate || thuChoices.def, manualDate: manual ? passConfirm.manualDate : "" }
                      if (passConfirm.mode === "setPay") void setPayNow(o)
                      else void save(o)
                    }}
                    className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-40">
                    {saving ? "กำลังบันทึก…" : passConfirm.mode === "setPay" ? "ยืนยันวันจ่าย" : "ยืนยันผ่าน"}
                  </button>
                </div>
              </div>
            </div>
          )
        })()}

        {financeOpen && (
          <ApFinanceRequestDialog onClose={() => setFinanceOpen(false)}
            items={[{ depositCode: row.depositCode, supplier: row.supplier, amount: netShown,
              purchaseOrder: row.purchaseOrder, docNos: nos }]} />
        )}

        {/* ปุ่มบันทึกติดล่างเสมอ — ไม่ว่าจะอยู่แท็บไหนหรือเลื่อนไปไหน กดบันทึกได้ทันที */}
        <div className="flex items-center gap-2 border-t border-gray-100 px-5 py-3 dark:border-white/10">
          <span className="text-xs text-amber-600">{dirty ? `ยังไม่ได้บันทึก ${dirtyCount} รายการ` : ""}</span>
          <div className="ml-auto flex gap-2">
            <button onClick={resetAll} disabled={!dirty || saving}
              className="rounded-lg border border-gray-200/80 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-40 dark:border-white/10 dark:hover:bg-white/5">
              คืนค่า
            </button>
            <button onClick={requestClose}
              className="rounded-lg border border-gray-200/80 px-3 py-1.5 text-sm hover:bg-gray-50 dark:border-white/10 dark:hover:bg-white/5">
              ปิด
            </button>
            <button onClick={requestSave} disabled={!dirty || saving || loadFailed}
              className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-40">
              {saving ? "กำลังบันทึก…" : "บันทึก"}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
