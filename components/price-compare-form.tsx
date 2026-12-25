"use client"
// components/price-compare-form.tsx — ฟอร์มใบเทียบราคาหน้าเดียวเลื่อนลง (pattern เดียวกับ repair-external)
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, Save, FileDown, Trash2, Loader2, History, AlertTriangle } from "lucide-react"
import { ImageUpload } from "@/components/image-upload"
import type { SkuImage } from "@/lib/media"
import { inputCls } from "@/components/garage-combobox"
import { PriceCompareMatrix } from "@/components/price-compare-matrix"
import { StatusChip } from "@/components/price-compare-list"
import { DEPT_MASTER } from "@/lib/order-tracking"
import { swalConfirm, swalDeleteConfirm, swalToast, swalError } from "@/lib/swal"
import { bkkToday, toBkkIso } from "@/lib/bkk-time"
import {
  normalizeDoc, validateDoc, canTransition, isComplete, lowestNet, supplierTotals, fmtMoney,
  completeSupplierCount, isQuoteExpired, isDocNo, MIN_QUOTES, MAX_SUPPLIERS, allLinesAwarded, mixedTotals, bestMixNet, mixedGap, pickLowestPerLine, renumberAfterRemoval, hasGrades,
  type PriceCompare, type PcCommittee, type PcFile, type PcStatus, type PcConditions,
} from "@/lib/price-compare"

type LogRow = { _id: string; action: string; by: string; at: string; statusChange?: { from: string; to: string }; changes?: { label: string; from: string; to: string }[] }

const COND_FIELDS: [keyof PcConditions, string][] = [
  ["payment", "(1) เงื่อนไขการชำระเงิน"], ["leadTime", "(2) ระยะเวลาส่งมอบหลังรับ PO"], ["warranty", "(3) เงื่อนไขการรับประกัน"],
  ["remark", "หมายเหตุ (ถ้ามี)"], ["bays", "(4) จำนวนช่องซ่อมที่อู่มี"], ["menaTrucksIn", "(5) จำนวนรถ Mena ที่เข้าซ่อมอยู่"],
  ["statusA", "(6) สถานะ ขA (คัน)"], ["statusB", "(6) สถานะ ขB (คัน)"],
]
// รายการของ isComplete ที่เป็น "กลุ่มค้าง" ของโหมดเลือกรายบรรทัด (เอกสารมีรายการหลายเกรด) — แสดงเป็นรายชื่อใน §6 แยกจาก "ยังขาด"
const LINE_GAP_RE = /^(ยังไม่เลือกเกรด|ยังไม่เลือกเจ้า|เลือกได้ไม่เกิน 1 เกรด): /
const NEXT_STATUS: Record<PcStatus, { to: PcStatus; label: string }[]> = {
  "ร่าง":      [{ to: "รอลงนาม", label: "ส่งลงนาม" }],
  "รอลงนาม":   [{ to: "เสร็จสิ้น", label: "ปิดใบ (ลงนามครบ)" }, { to: "ร่าง", label: "ถอยกลับเป็นร่าง" }],
  "เสร็จสิ้น": [{ to: "รอลงนาม", label: "เปิดแก้ไข" }],
}
// เอกสารเก็บเวลาไทยไว้แล้ว (+07:00) แต่ log เก็บเป็น BSON Date → JSON ลงท้าย Z (UTC) ต้องเลื่อนก่อนแสดง
const fmtDT = (iso: string) => {
  if (!iso) return ""
  const s = iso.endsWith("Z") ? toBkkIso(iso) : iso
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`
}
// ImageUpload ยิง onChange ตั้งแต่ mount ครั้งแรก — ถ้าไม่เทียบก่อนจะทำให้ฟอร์มขึ้น "ยังไม่บันทึก" ทั้งที่ยังไม่ได้แตะอะไร
const filesEqual = (a: PcFile[], b: PcFile[]): boolean =>
  a.length === b.length && a.every((f, i) => f.mediaId === b[i].mediaId && f.batchId === b[i].batchId
    && f.filename === b[i].filename && f.webpUrl === b[i].webpUrl && f.thumbnailUrl === b[i].thumbnailUrl)

function Card({ title, color, children }: { title: string; color: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-[#EEF2F0] dark:border-white/8 bg-white dark:bg-[#151a10] p-4" style={{ borderTopColor: color, borderTopWidth: 3 }}>
      <h2 className="mb-3 text-sm font-bold" style={{ color, fontFamily: "'Mitr', sans-serif" }}>{title}</h2>
      {children}
    </section>
  )
}
const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block text-xs text-gray-500 dark:text-gray-400">{label}<div className="mt-1">{children}</div></label>
)

/** radio "ผู้ได้รับเลือกทั้งใบ" — การเลือกต้องผ่าน swal ยืนยันก่อนเมื่อมีการเลือกรายบรรทัดค้างอยู่ จุดดำจึงต้องมาจาก state เท่านั้น
 *  ปล่อยเป็น controlled radio ธรรมดา: React (restoreControlledState ของ radio group) เขียนค่า checked กลับตาม props
 *  ทันทีหลัง event จบ → ระหว่างรอ swal และเมื่อกดยกเลิก จุดดำไม่ขยับ, พอ state เปลี่ยนจริงค่อยติ๊กตาม (ตรวจแล้วทั้ง 2 ทาง)
 *  ห้ามใส่ e.preventDefault() ใน onClick: จะทำให้ restore ค้างที่ค่าเดิมจนจุดดำไม่ติ๊กหลังกดยืนยัน (ทดสอบแล้วพัง)
 *  effect เป็นตาข่ายกันพลาด — บังคับ DOM ให้ตรงกับ state ทุกครั้งที่ผู้ได้รับเลือกเปลี่ยน */
function WholeDocRadio({ num, selected, disabled, onPick }: { num: number; selected: boolean; disabled?: boolean; onPick: () => void }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.checked = selected }, [selected])
  return (
    <input ref={ref} type="radio" name="selected" aria-label={`ผู้ได้รับเลือกทั้งใบ: Supplier ${num}`}
      disabled={disabled} checked={selected} onChange={() => { if (!disabled) onPick() }} />
  )
}

export function PriceCompareForm({ id }: { id: string }) {
  const router = useRouter()
  const [doc, setDoc] = useState<PriceCompare | null>(null)
  const [saved, setSaved] = useState<string>("")           // JSON ล่าสุดที่บันทึกแล้ว เพื่อรู้ว่า dirty
  const [logs, setLogs] = useState<LogRow[] | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [showLog, setShowLog] = useState(false)
  // เพิ่มค่าทุกครั้งที่โหลดใหม่ เพื่อ remount ImageUpload (มันอ่าน initial แค่ตอน mount) — เป็น state ไม่ใช่ ref เพราะถูกอ่านตอน render
  const [uploadKey, setUploadKey] = useState(0)

  // ใช้ promise chain (ไม่ใช่ async/await ในตัว callback) ตาม lint rule ของ repo: react-hooks/set-state-in-effect
  const load = useCallback(() => {
    fetch(`/api/price-compare/${id}`)
      .then(async (r) => {
        if (r.ok) return normalizeDoc(await r.json())
        // 404 = ไม่มีใบนี้จริง · อื่น ๆ (ไม่มีสิทธิ์ / server ล่ม) บอกข้อความจาก server แทน ไม่ให้คนเข้าใจว่าใบหาย
        const e = await r.json().catch(() => ({}))
        return r.status === 404 ? "ไม่พบใบเทียบราคานี้" : (e?.error || `เปิดใบเทียบราคาไม่สำเร็จ (${r.status})`)
      })
      .catch(() => "เปิดใบเทียบราคาไม่สำเร็จ — เช็กอินเทอร์เน็ตแล้วลองใหม่")
      .then((d) => {
        if (typeof d === "string") { swalError(d); router.push("/price-compare"); return }
        setUploadKey((k) => k + 1)
        setDoc(d); setSaved(JSON.stringify(d))
        // ลิงก์เก่าเปิดด้วย ObjectId — พาไป URL แบบเลขที่เอกสาร (canonical) เมื่อโหลดสำเร็จ
        if (!isDocNo(id)) router.replace(`/price-compare/${d.docNo}`)
      })
  }, [id, router])
  useEffect(() => { load() }, [load])
  const loadLogs = useCallback(() => {
    fetch(`/api/price-compare/${id}/log`)
      .then((r) => r.json())
      .then((v: unknown) => setLogs(Array.isArray(v) ? (v as LogRow[]) : []))
      .catch(() => setLogs([]))
  }, [id])
  useEffect(() => { if (showLog && logs === null) loadLogs() }, [showLog, logs, loadLogs])

  const dirty = doc !== null && JSON.stringify(doc) !== saved
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = "" } }
    window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h)
  }, [dirty])

  const patch = (p: Partial<PriceCompare>) => setDoc((d) => (d ? { ...d, ...p } : d))
  const patchSupplier = (s: number, p: Partial<PriceCompare["suppliers"][number]>) => setDoc((d) => d && ({ ...d, suppliers: d.suppliers.map((sp, i) => (i === s ? { ...sp, ...p } : sp)) }))
  const patchCommittee = (i: number, p: Partial<PcCommittee>) => setDoc((d) => d && ({ ...d, committee: d.committee.map((m, k) => (k === i ? { ...m, ...p } : m)) }))
  // ไฟล์แนบ: ข้ามเมื่อชุดไฟล์เท่าเดิม (คืน state เดิม → ไม่ re-render, ไม่ทำให้ dirty)
  const setSupplierFiles = (s: number, imgs: SkuImage[]) => setDoc((d) => {
    if (!d || !d.suppliers[s] || filesEqual(d.suppliers[s].quotationFiles, imgs)) return d
    return { ...d, suppliers: d.suppliers.map((sp, i) => (i === s ? { ...sp, quotationFiles: imgs } : sp)) }
  })
  const setEvidenceFiles = (imgs: SkuImage[]) => setDoc((d) => (!d || filesEqual(d.evidenceFiles, imgs) ? d : { ...d, evidenceFiles: imgs }))

  const readOnly = doc?.status === "เสร็จสิ้น"
  const today = bkkToday()
  // ใบมีเกรด → null จาก lib (ยอดต่อเจ้านับแค่เกรดที่เลือก) — ป้าย "ถูกสุด"/radio ทั้งใบอยู่ในบล็อกที่ไม่แสดงในโหมดเกรดอยู่แล้ว
  const lowNet = useMemo(() => (doc ? lowestNet(doc) : null), [doc])
  const fullCount = useMemo(() => (doc ? completeSupplierCount(doc) : 0), [doc])
  // ให้ตรงกับเกณฑ์ที่ canTransition ใช้จริง: ตอนร่างยังไม่บังคับชื่อกรรมการ
  const completeness = useMemo<{ ok: boolean; missing: string[] }>(
    () => (doc ? isComplete(doc, { requireCommitteeNames: doc.status !== "ร่าง" }) : { ok: false, missing: [] }), [doc])
  // --- โหมดผสม (เลือก supplier รายบรรทัด) ---
  const mixedAll = doc ? allLinesAwarded(doc) : false
  const pickedCount = doc ? doc.lineSupplier.filter((v) => v != null).length : 0
  const mixTotals = useMemo(() => (doc ? mixedTotals(doc) : null), [doc])
  const bestNet = useMemo(() => (doc ? bestMixNet(doc) : null), [doc])
  const gap = useMemo(() => (doc ? mixedGap(doc) : null), [doc])   // ยอดทั้งหมดมาจาก lib เท่านั้น — ห้ามคำนวณเองใน JSX
  const lowPerLine = useMemo(() => (doc ? pickLowestPerLine(doc) : []), [doc])
  // มีรายการหลายเกรด = ทั้งใบเลือกรายบรรทัด (กติกาข้อ 4): ไม่มีการเลือกทั้งใบ, บอกรายชื่อรายการที่ยังไม่ได้เลือกเกรด/เจ้า
  const gradeMode = doc ? hasGrades(doc) : false
  const lineGaps = gradeMode ? completeness.missing.filter((m) => LINE_GAP_RE.test(m)) : []
  const otherMissing = gradeMode ? completeness.missing.filter((m) => !LINE_GAP_RE.test(m)) : completeness.missing
  // ต้องมีเหตุผลเมื่อ: เลือกทั้งใบแต่ไม่ใช่รายสุทธิต่ำสุด หรือ เลือกผสมแล้วมีแถวที่ไม่ได้เลือกเจ้าที่ถูกสุด (เกณฑ์เดียวกับ isComplete)
  const needReason = doc != null && (
    doc.selectedSupplier != null
      ? lowNet != null && doc.selectedSupplier !== lowNet + 1
      : mixedAll && doc.items.some((_, i) => lowPerLine[i] != null && doc.lineSupplier[i] !== lowPerLine[i]))

  // เลือกครบทุกแถว = โหมดผสมเต็มใบ → ผู้ได้รับเลือกทั้งใบไม่มีความหมายอีก ล้างทิ้งในแพตช์เดียวกัน (ไม่ให้ค้างไปโผล่ใน PDF/list)
  // และเมื่อตารางลบคอลัมน์ supplier ทิ้ง เลขลำดับที่อ้างอยู่นอกตาราง (ผู้ได้รับเลือกทั้งใบ + ที่กรรมการเลือก) ต้องเลื่อนตาม
  // ด้วยกฎเดียวกับ lineSupplier — ตารางเลื่อนของตัวเองมาแล้ว ที่เหลือเลื่อนตรงนี้
  // meta.removedSupplier = ตารางบอกตรง ๆ ว่าลบคอลัมน์ไหน (0-based) — ลบผ่าน swal ยืนยัน patch จึงอาจสร้างจาก state เก่า
  // ใช้ state ล่าสุดตัดคอลัมน์นั้นออกเอง (ไฟล์แนบที่อัปโหลดเสร็จระหว่างรอยืนยันไม่หาย และเลขลำดับไม่เลื่อนผิด)
  const onMatrixChange = (p: Partial<Pick<PriceCompare, "items" | "suppliers" | "lineSupplier">>, meta?: { removedSupplier?: number }) => setDoc((d) => {
    if (!d) return d
    if (meta?.removedSupplier != null) {
      const rm = meta.removedSupplier
      p = { suppliers: d.suppliers.filter((_, i) => i !== rm), lineSupplier: d.lineSupplier.map((v) => renumberAfterRemoval(v, rm)) }
    }
    const next = { ...d, ...p }
    // ตารางไม่เคยแก้ไฟล์แนบ — patch ที่สร้างก่อน swal ยืนยัน (เช่น ลบรายการหลายเกรด) ถือ suppliers ชุดเก่า ซึ่งอาจยังไม่มีไฟล์ที่อัปโหลดเสร็จ
    // ระหว่างรอยืนยัน → จำนวน supplier เท่าเดิม = คง quotationFiles ปัจจุบันจาก state เสมอ (ลบคอลัมน์ = สั้นกว่า ใช้ทางด้านล่าง)
    if (p.suppliers && p.suppliers.length === d.suppliers.length) {
      next.suppliers = p.suppliers.map((sp, i) => (sp.quotationFiles === d.suppliers[i].quotationFiles ? sp : { ...sp, quotationFiles: d.suppliers[i].quotationFiles }))
    }
    if (p.suppliers && p.suppliers.length < d.suppliers.length) {
      // ตารางลบด้วย filter จึงคง object identity ของเจ้าที่เหลือไว้ — ช่องแรกที่ไม่ตรงกันคือช่องที่ถูกลบ (ลบท้ายสุด = ไม่มีช่องไหนต่าง)
      const at = d.suppliers.findIndex((sp, i) => p.suppliers![i] !== sp)
      const removedIdx0 = meta?.removedSupplier ?? (at === -1 ? d.suppliers.length - 1 : at)
      next.selectedSupplier = renumberAfterRemoval(next.selectedSupplier, removedIdx0)
      next.committee = next.committee.map((m) => ({ ...m, pickedSupplier: renumberAfterRemoval(m.pickedSupplier, removedIdx0) }))
    }
    if (allLinesAwarded(next) && next.selectedSupplier != null) next.selectedSupplier = null
    // เพิ่งมีรายการหลายเกรด (+เกรด) → ทั้งใบเป็นโหมดเลือกรายบรรทัด ผู้ได้รับเลือกทั้งใบใช้ไม่ได้อีก (normalizeDoc/validateDoc ก็บังคับเช่นกัน)
    if (hasGrades(next) && next.selectedSupplier != null) next.selectedSupplier = null
    return next
  })
  // เลือกผู้ได้รับเลือกทั้งใบ ทับการเลือกรายบรรทัดที่ทำไว้ → ถามก่อนล้าง
  async function selectWholeDoc(num: number) {           // num = ลำดับ supplier แบบ 1-based
    if (!doc) return
    if (doc.lineSupplier.some((v) => v != null)) {
      const ok = await swalConfirm(`ใช้ Supplier ${num} ทั้งใบ?`, "การเลือก supplier รายบรรทัดที่ทำไว้จะถูกล้างทั้งหมด")
      if (!ok.isConfirmed) return                        // ยกเลิก = ไม่แตะอะไรเลย (radio ยังชี้ค่าเดิมเพราะคุมด้วย state ล้วน)
    }
    patch({ selectedSupplier: num, lineSupplier: doc.items.map(() => null), ...(lowNet != null && num === lowNet + 1 ? { selectionReason: "" } : {}) })
  }
  async function backToWholeDoc() {
    if (!doc) return
    const ok = await swalConfirm("กลับไปเลือกผู้ได้รับเลือกทั้งใบ?", "การเลือก supplier รายบรรทัดทั้งหมดจะถูกล้าง")
    if (ok.isConfirmed) patch({ lineSupplier: doc.items.map(() => null) })
  }

  async function save(nextStatus?: PcStatus): Promise<boolean> {
    if (!doc) return false
    // ได้ใบเสนอราคาครบเกณฑ์แล้ว → เหตุผลเก่าที่ค้างอยู่ไม่ต้องเก็บ (ช่องกรอกถูกซ่อนไปแล้ว จะกลายเป็นข้อความค้างใน PDF)
    const body = { ...doc, status: nextStatus ?? doc.status, ...(fullCount >= MIN_QUOTES ? { fewerQuotesReason: "" } : {}) }
    const errs = validateDoc(normalizeDoc(body))
    if (errs.length) { swalError(errs.join("\n")); return false }
    if (nextStatus) {
      const tr = canTransition(doc.status, nextStatus, normalizeDoc(body))
      if (!tr.ok) { swalError(tr.reason ?? "เปลี่ยนสถานะไม่ได้"); return false }
    }
    if (savingRef.current) return false               // กันกดซ้ำเร็ว ๆ ก่อนปุ่มจะ disabled ทัน
    savingRef.current = true
    setSaving(true)
    const sent = JSON.stringify(doc)
    try {
      const r = await fetch(`/api/price-compare/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || `บันทึกไม่สำเร็จ (${r.status})`)
      const n = normalizeDoc(d)
      // ผู้ใช้พิมพ์ต่อระหว่างรอ server → อย่าเขียนทับสิ่งที่เพิ่งพิมพ์ เก็บไว้เป็น "ยังไม่บันทึก" แต่รับสถานะ/ครั้งที่แก้ไขจาก server
      setDoc((cur) => (!cur || JSON.stringify(cur) === sent ? n : { ...cur, status: n.status, revision: n.revision, updatedAt: n.updatedAt, editedBy: n.editedBy }))
      setSaved(JSON.stringify(n)); setLogs(null)
      swalToast("success", nextStatus ? `เปลี่ยนสถานะเป็น ${nextStatus}` : "บันทึกแล้ว")
      return true
    } catch (e) { swalError(e instanceof TypeError ? "บันทึกไม่สำเร็จ — เช็กอินเทอร์เน็ตแล้วกดบันทึกอีกครั้ง" : e instanceof Error ? e.message : "บันทึกไม่สำเร็จ"); return false }
    finally { savingRef.current = false; setSaving(false) }
  }

  async function changeStatus(to: PcStatus, label: string) {
    const ok = await swalConfirm(`${label}?`, to === "เสร็จสิ้น" ? "หลังปิดใบจะแก้ไขไม่ได้ จนกว่าจะกดเปิดแก้ไข (ครั้งที่แก้ไข +1)" : undefined)
    if (ok.isConfirmed) await save(to)
  }
  async function remove() {
    const ok = await swalDeleteConfirm(`ลบใบ ${doc?.docNo} (ร่าง) — ลบแล้วเลขที่นี้จะไม่ถูกนำกลับมาใช้`)
    if (!ok.isConfirmed) return
    try {
      const r = await fetch(`/api/price-compare/${id}`, { method: "DELETE" })
      if (!r.ok) { swalError((await r.json().catch(() => ({}))).error || "ลบไม่สำเร็จ"); return }
    } catch { swalError("ลบไม่สำเร็จ — เช็กอินเทอร์เน็ตแล้วลองใหม่"); return }
    setSaved(JSON.stringify(doc))
    swalToast("success", `ลบใบ ${doc?.docNo ?? ""} แล้ว`)
    router.push("/price-compare")
  }
  // ปุ่มกลับ: เปลี่ยนหน้าภายในเว็บไม่ผ่าน beforeunload → ถามเองก่อนทิ้งงานที่ยังไม่บันทึก
  async function goBack() {
    if (dirty) {
      const ok = await swalConfirm("ยังไม่ได้บันทึก", "ออกจากหน้านี้แล้วสิ่งที่แก้ไว้จะหาย")
      if (!ok.isConfirmed) return
    }
    router.push("/price-compare")
  }
  async function downloadPdf() {
    // เอกสารล็อกแล้วแก้อะไรไม่ได้ → ไม่ต้องถามบันทึก (save() จะทำให้ revision เดินฟรี)
    if (dirty && !readOnly) { const ok = await swalConfirm("มีการแก้ไขที่ยังไม่บันทึก", "บันทึกก่อนสร้าง PDF?"); if (!ok.isConfirmed) return; if (!(await save())) return }
    setPdfBusy(true)
    try {
      const r = await fetch(`/api/price-compare/${id}/pdf`)
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "สร้าง PDF ไม่สำเร็จ")
      const failed = parseInt(r.headers.get("X-Attachments-Failed") || "0", 10)
      const blob = await r.blob()
      const url = URL.createObjectURL(blob)
      // <a target="_blank"> ผ่าน popup blocker ได้ดีกว่า window.open หลัง await
      const a = document.createElement("a")
      a.href = url; a.target = "_blank"; a.rel = "noopener"
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      if (failed > 0) swalToast("warning", `แนบไฟล์ไม่ได้ ${failed} ไฟล์ (ดูหน้าสุดท้ายของ PDF)`)
    } catch (e) { swalError(e instanceof TypeError ? "สร้าง PDF ไม่สำเร็จ — เช็กอินเทอร์เน็ตแล้วลองใหม่" : e instanceof Error ? e.message : "สร้าง PDF ไม่สำเร็จ") }
    finally { setPdfBusy(false) }
  }

  if (!doc) return <div className="p-8 text-center text-gray-400"><Loader2 className="inline animate-spin" /> กำลังโหลด…</div>

  return (
    <div className="w-full px-4 py-4" style={{ fontFamily: "'IBM Plex Sans Thai', sans-serif" }}>
      {/* หัว sticky */}
      <div className="sticky top-0 z-20 -mx-4 mb-4 flex flex-wrap items-center gap-2 border-b border-[#EEF2F0] dark:border-white/8 bg-white/90 dark:bg-[#0f1117]/90 px-4 py-2 backdrop-blur">
        <button onClick={() => void goBack()} title="กลับหน้ารายการ" aria-label="กลับหน้ารายการ" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10"><ArrowLeft size={18} /></button>
        <span className="font-mono text-sm font-semibold">{doc.docNo}</span>
        <span className="min-w-0 max-w-[40ch] truncate text-sm text-gray-600 dark:text-gray-300">{doc.title || "(ยังไม่ระบุชื่องาน)"}</span>
        <StatusChip status={doc.status} />
        {dirty && <span className="text-xs text-amber-600">● ยังไม่บันทึก</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button onClick={() => setShowLog((v) => !v)} className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs dark:border-white/10"><History size={14} /> ประวัติ</button>
          <button onClick={downloadPdf} disabled={pdfBusy} className="inline-flex items-center gap-1 rounded-lg border border-[#0E7490] px-3 py-1.5 text-xs font-semibold text-[#0E7490] hover:bg-[#0E7490]/10 disabled:opacity-60">
            {pdfBusy ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />} ดาวน์โหลด PDF
          </button>
          {NEXT_STATUS[doc.status].map((n) => (
            <button key={n.to} onClick={() => changeStatus(n.to, n.label)} disabled={saving} className="rounded-lg border px-3 py-1.5 text-xs font-semibold dark:border-white/10 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-50">{n.label}</button>
          ))}
          {!readOnly && (
            <button onClick={() => save()} disabled={saving || !dirty} className="inline-flex items-center gap-1 rounded-lg bg-[#1B8C4B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0F6A3C] disabled:opacity-50">
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} บันทึก
            </button>
          )}
        </div>
      </div>

      {showLog && (
        <Card title="ประวัติ" color="#6B7280">
          {logs === null ? <p className="text-xs text-gray-400">กำลังโหลด…</p> : logs.length === 0 ? <p className="text-xs text-gray-400">ยังไม่มีประวัติ</p> : (
            <ul className="space-y-1 text-xs">
              {logs.map((l) => (
                <li key={l._id} className="flex flex-wrap gap-x-2 border-b border-dashed border-gray-100 dark:border-white/5 py-1">
                  <span className="text-gray-400">{fmtDT(String(l.at))}</span><span className="font-medium">{l.by}</span>
                  <span>{l.action === "create" ? "สร้างใบ" : l.action === "delete" ? "ลบ" : l.statusChange ? `สถานะ ${l.statusChange.from} → ${l.statusChange.to}` : "แก้ไข"}</span>
                  {l.changes?.map((c, i) => <span key={i} className="text-gray-500">· {c.label}: {c.from || "—"} → {c.to || "—"}</span>)}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <div className="mt-4 space-y-4">
        <Card title="1. หัวเอกสาร" color="#1B8C4B">
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="ชื่อสินค้า / งานซ่อม *"><input value={doc.title} disabled={readOnly} onChange={(e) => patch({ title: e.target.value })} className={inputCls} placeholder="เช่น Pump + Motor UH03" /></Field>
            <Field label="หน่วยงานที่ร้องขอ">
              <input list="pc-depts" value={doc.requestDept} disabled={readOnly} onChange={(e) => patch({ requestDept: e.target.value })} className={inputCls} placeholder="เช่น ยานยนต์" />
              <datalist id="pc-depts">{DEPT_MASTER.map((d) => <option key={d} value={d} />)}</datalist>
            </Field>
            <Field label="ผู้จัดทำ"><input value={doc.preparedBy.name} disabled className={`${inputCls} opacity-70`} /></Field>
            <Field label="วันที่เริ่มจัดทำ"><input value={fmtDT(doc.createdAt)} disabled className={`${inputCls} opacity-70`} /></Field>
            <Field label="ครั้งที่แก้ไข / แก้ไขล่าสุด"><input value={`${doc.revision} · ${fmtDT(doc.updatedAt)}`} disabled className={`${inputCls} opacity-70`} /></Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="PR (ถ้ามี)"><input value={doc.links.prCode ?? ""} disabled={readOnly} onChange={(e) => patch({ links: { ...doc.links, prCode: e.target.value || undefined } })} className={inputCls} /></Field>
              <Field label="ทะเบียนรถ"><input value={doc.links.plate ?? ""} disabled={readOnly} onChange={(e) => patch({ links: { ...doc.links, plate: e.target.value || undefined } })} className={inputCls} /></Field>
              <Field label="เบอร์รถ"><input value={doc.links.fleetNo ?? ""} disabled={readOnly} onChange={(e) => patch({ links: { ...doc.links, fleetNo: e.target.value || undefined } })} className={inputCls} /></Field>
            </div>
          </div>
        </Card>

        <Card title="2. ตารางเทียบราคา" color="#EA580C">
          <PriceCompareMatrix doc={doc} onChange={onMatrixChange} readOnly={readOnly} />
        </Card>

        <Card title="3. เงื่อนไขในการคัดเลือก" color="#2563EB">
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead><tr><th className="px-2 py-1 text-left text-xs text-gray-500">เงื่อนไข</th>{doc.suppliers.map((s, i) => <th key={i} className="px-2 py-1 text-left text-xs text-gray-500">S{i + 1} {s.name}</th>)}</tr></thead>
              <tbody>
                {COND_FIELDS.map(([key, label]) => (
                  <tr key={key} className="border-t border-[#EEF2F0] dark:border-white/8">
                    <td className="px-2 py-1 text-xs">{label}</td>
                    {doc.suppliers.map((s, i) => (
                      <td key={i} className="px-1 py-0.5"><input aria-label={`${label} — S${i + 1}`} value={s.conditions[key]} disabled={readOnly} onChange={(e) => patchSupplier(i, { conditions: { ...s.conditions, [key]: e.target.value } })} className={inputCls} /></td>
                    ))}
                  </tr>
                ))}
                <tr className="border-t border-[#EEF2F0] dark:border-white/8">
                  <td className="px-2 py-1 text-xs">(7) วันที่ใบเสนอราคา</td>
                  {doc.suppliers.map((s, i) => <td key={i} className="px-1 py-0.5"><input type="date" aria-label={`วันที่ใบเสนอราคา — S${i + 1}`} value={s.quoteDate} disabled={readOnly} onChange={(e) => patchSupplier(i, { quoteDate: e.target.value })} className={inputCls} /></td>)}
                </tr>
                <tr className="border-t border-[#EEF2F0] dark:border-white/8">
                  <td className="px-2 py-1 text-xs">ใบเสนอราคาใช้ได้ถึง</td>
                  {doc.suppliers.map((s, i) => (
                    <td key={i} className="px-1 py-0.5">
                      <input type="date" aria-label={`ใบเสนอราคาใช้ได้ถึง — S${i + 1}`} value={s.validUntil} disabled={readOnly} onChange={(e) => patchSupplier(i, { validUntil: e.target.value })} className={`${inputCls} ${isQuoteExpired(s, today) ? "border-red-400" : ""}`} />
                      {isQuoteExpired(s, today) && <p className="mt-0.5 text-[11px] text-red-600">⚠ หมดอายุแล้ว — ขอใบใหม่ก่อนอนุมัติ</p>}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="4. หลักฐาน (ใบเสนอราคา / แชท LINE)" color="#0891B2">
          {doc.suppliers.length > 0 && (
            <p className="mb-3 text-xs text-gray-500">
              แนบใบเสนอราคาแล้ว {doc.suppliers.filter((s) => s.quotationFiles.length > 0).length} จาก {doc.suppliers.length} เจ้า · ช่องแนบเพิ่มตามจำนวนเจ้าในตาราง (สูงสุด {MAX_SUPPLIERS} เจ้า)
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {doc.suppliers.map((s, i) => (
              <div key={`${i}-${doc.suppliers.length}-${uploadKey}`} className="rounded-xl border border-dashed border-[#E2E8E4] dark:border-white/10 p-3">
                <p className="mb-2 text-xs font-semibold">ใบเสนอราคา Supplier {i + 1} — {s.name || "(ยังไม่ระบุ)"} <span className="font-normal text-gray-400">รูปหรือ PDF</span></p>
                <ImageUpload initial={s.quotationFiles} disabled={readOnly} max={10} onChange={(imgs) => setSupplierFiles(i, imgs)} />
              </div>
            ))}
            <div key={`ev-${uploadKey}`} className="rounded-xl border border-dashed border-[#E2E8E4] dark:border-white/10 p-3">
              <p className="mb-2 text-xs font-semibold">หลักฐานอื่น <span className="font-normal text-gray-400">เช่น แคปแชท LINE</span></p>
              <ImageUpload initial={doc.evidenceFiles} disabled={readOnly} max={10} onChange={setEvidenceFiles} />
            </div>
          </div>
        </Card>

        <Card title="5. คณะกรรมการพิจารณาคัดเลือก" color="#7C3AED">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {doc.committee.map((m, i) => (
              <div key={i} className="space-y-2 rounded-xl border border-[#EEF2F0] dark:border-white/8 p-3">
                <Field label="ตำแหน่ง"><input value={m.role} disabled={readOnly} onChange={(e) => patchCommittee(i, { role: e.target.value })} className={inputCls} /></Field>
                <Field label="ชื่อ"><input value={m.name} disabled={readOnly} onChange={(e) => patchCommittee(i, { name: e.target.value })} className={inputCls} /></Field>
                <Field label="Email (ไม่บังคับ)"><input value={m.email ?? ""} disabled={readOnly} onChange={(e) => patchCommittee(i, { email: e.target.value })} className={inputCls} /></Field>
                <Field label="เลือก supplier ลำดับที่">
                  <select value={m.pickedSupplier ?? ""} disabled={readOnly} onChange={(e) => patchCommittee(i, { pickedSupplier: e.target.value ? Number(e.target.value) : null })} className={inputCls}>
                    <option value="">—</option>{doc.suppliers.map((s, k) => <option key={k} value={k + 1}>{k + 1}. {s.name}</option>)}
                  </select>
                </Field>
                <Field label="เหตุผลในการเลือก"><textarea value={m.reason} disabled={readOnly} onChange={(e) => patchCommittee(i, { reason: e.target.value })} rows={2} className={inputCls} /></Field>
                <Field label="วันที่ลงนาม"><input type="date" value={m.signedDate} disabled={readOnly} onChange={(e) => patchCommittee(i, { signedDate: e.target.value })} className={inputCls} /></Field>
              </div>
            ))}
          </div>
        </Card>

        <Card title="6. สรุปผล — ผู้ได้รับเลือก" color="#DC2626">
          {gradeMode && (
            /* มีรายการหลายเกรด: ไม่มีการเลือกทั้งใบ — เลือกเกรด + เจ้าในตารางทีละรายการ แล้วบอกว่ารายการไหนยังค้าง */
            <div className="mb-3 rounded-xl border border-[#7C3AED]/30 bg-[#7C3AED]/5 p-3">
              <p className="text-sm font-semibold text-[#7C3AED]">มีรายการหลายเกรด — เลือกเกรดและเจ้ารายบรรทัด</p>
              {/* "ครบ" ตัดสินจาก allLinesAwarded ไม่ใช่จากรายการที่กรองด้วย regex ว่าง — รายการว่างแต่ยังไม่ครบ = ไม่แสดงอะไรเพิ่ม ("ยังขาด" ด้านล่างบอกอยู่แล้ว) */}
              {mixedAll ? (
                <p className="mt-1 text-xs text-gray-500">เลือกครบทุกรายการแล้ว</p>
              ) : lineGaps.length > 0 ? (
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-amber-700 dark:text-amber-400">
                  {lineGaps.map((m, i) => <li key={i}>{m}</li>)}
                </ul>
              ) : null}
            </div>
          )}
          {mixedAll ? (
            /* โหมดผสม: เลือก supplier ครบทุกแถวแล้ว — ซ่อน radio ทั้งใบ ไม่ให้เลือกซ้ำซ้อนกัน */
            <div className="rounded-xl border border-[#1B8C4B]/40 bg-[#1B8C4B]/5 p-3">
              <p className="text-sm font-semibold text-[#1B8C4B]">เลือกรายบรรทัด (ผสม {mixTotals?.suppliersUsed ?? 0} เจ้า)</p>
              <p className="mt-1 text-sm text-gray-700 dark:text-gray-200">
                สุทธิรวมแบบผสม <b className="tabular-nums">{fmtMoney(mixTotals?.grand)}</b>
                {bestNet != null && gap != null && (
                  <> · ต่ำสุดที่เป็นไปได้ <b className="tabular-nums">{fmtMoney(bestNet)}</b>{" "}
                    <span className={gap > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}>
                      (+{fmtMoney(gap)} บาท)
                    </span>
                  </>
                )}
              </p>
              {mixTotals && (
                <p className="mt-1 text-xs text-gray-500">
                  {mixTotals.perSupplier.map((ps, i) => (ps.lines > 0 ? `${doc.suppliers[i].name || `Supplier ${i + 1}`} ${ps.lines} แถว ${fmtMoney(ps.net)}` : null))
                    .filter(Boolean).join(" · ")}
                </p>
              )}
              <p className="mt-1 text-[11px] text-gray-500">ส่วนลดท้ายใบไม่ถูกนำมาคิดเมื่อเลือกผสม — คิดจากราคาต่อแถว × จำนวน แล้วบวก VAT ตามฐานราคาของแต่ละเจ้า</p>
              {!readOnly && !gradeMode && (
                <button type="button" onClick={backToWholeDoc} className="mt-2 rounded-lg border border-[#1B8C4B] px-3 py-1 text-xs font-semibold text-[#1B8C4B] hover:bg-[#1B8C4B]/10">กลับไปเลือกทั้งใบ</button>
              )}
            </div>
          ) : gradeMode ? null : (
            <>
              <div className="flex flex-wrap gap-3">
                {doc.suppliers.map((s, i) => (
                  <label key={i} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-4 py-2 text-sm ${doc.selectedSupplier === i + 1 ? "border-[#1B8C4B] bg-[#1B8C4B]/5" : "border-[#EEF2F0] dark:border-white/8"}`}>
                    <WholeDocRadio num={i + 1} selected={doc.selectedSupplier === i + 1} disabled={readOnly} onPick={() => void selectWholeDoc(i + 1)} />
                    <span className="font-medium">Supplier {i + 1}</span><span>{s.name}</span>
                    <span className="tabular-nums text-gray-500">{fmtMoney(supplierTotals(doc, i).net)}</span>
                    {i === lowNet && <span className="rounded bg-emerald-100 px-1.5 text-[10px] text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">ถูกสุด</span>}
                  </label>
                ))}
              </div>
              {pickedCount > 0 ? (
                <p className="mt-2 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                  <AlertTriangle size={13} /> เลือกรายบรรทัดยังไม่ครบ ({pickedCount}/{doc.items.length}) — แถวที่เหลือจะใช้ผู้ได้รับเลือกทั้งใบ เลือกให้ครบทุกแถวเพื่อใช้โหมดผสมเต็มใบ
                </p>
              ) : (
                <p className="mt-2 text-xs text-gray-400">หรือเลือก supplier แยกเป็นรายบรรทัดในตารางด้านบน (ปุ่ม “เลือกถูกสุดทุกแถว”) ถ้าอยากผสมหลายเจ้าเพื่อให้ได้ราคารวมที่ดีที่สุด</p>
              )}
            </>
          )}
          {needReason && (
            <div className="mt-3">
              <p className="mb-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle size={13} />
                {gradeMode ? "มีรายการที่ไม่ได้เลือกเกรด/เจ้าที่ถูกสุดของรายการนั้น" : mixedAll ? "มีแถวที่ไม่ได้เลือกเจ้าที่ถูกสุดของแถวนั้น" : "เลือกรายที่ไม่ใช่สุทธิต่ำสุด"} — ต้องระบุเหตุผลก่อนส่งลงนาม</p>
              <textarea value={doc.selectionReason} disabled={readOnly} onChange={(e) => patch({ selectionReason: e.target.value })} rows={2} placeholder="เช่น ของใหม่ มือ 1 รับประกัน 1 ปี / ส่งมอบเร็วกว่า 10 วัน" className={inputCls} />
            </div>
          )}
          {fullCount < MIN_QUOTES && (
            <div className="mt-3">
              <p className="mb-1 flex items-center gap-1 text-xs text-amber-700"><AlertTriangle size={13} /> มีใบเสนอราคาที่ราคาครบเพียง {fullCount} ราย (เกณฑ์ {MIN_QUOTES} ราย) — ต้องระบุเหตุผล</p>
              <textarea value={doc.fewerQuotesReason} disabled={readOnly} onChange={(e) => patch({ fewerQuotesReason: e.target.value })} rows={2} placeholder="เช่น ผู้ขายที่รับงานนี้มีรายเดียว / อีกรายไม่ตอบกลับภายในกำหนด" className={inputCls} />
            </div>
          )}
          {!completeness.ok && otherMissing.length > 0 && <p className="mt-2 text-xs text-gray-500">ยังขาด: {otherMissing.join(", ")}</p>}
          {doc.status === "ร่าง" && (
            <button onClick={remove} className="mt-4 inline-flex items-center gap-1 text-xs text-red-600 hover:underline"><Trash2 size={13} /> ลบใบร่างนี้</button>
          )}
        </Card>
      </div>
    </div>
  )
}
