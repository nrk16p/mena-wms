"use client"

// ตารางความสามารถอู่ — แถว = อู่ · คอลัมน์ = ประเภทการซ่อม (ยานยนต์) S30–S101
// ทุกคนที่ล็อกอินติ๊กได้ ติ๊กแล้วบันทึกทันทีทีละช่อง และบันทึกชื่อคนติ๊กไว้ทุกครั้ง
// (ดูย้อนหลังได้จากไอคอนนาฬิกาหลังชื่ออู่) · เปลี่ยน "สถานะอนุมัติ" ได้เฉพาะแอดมิน
//
// ในช่องมีตัวเลขประวัติจาง ๆ = จำนวนครั้งที่อู่นี้เคยทำงานกลุ่มนั้นจริงจากใบรับของ
// ให้ติ๊กโดยมีหลักฐาน ไม่ใช่ติ๊กจากความจำ · คอลัมน์ "อู่ใน" ไม่มีตัวเลขเพราะเป็น
// ช่างในบริษัท ไม่ได้จ้าง vendor (ดู historyApplies ใน lib/vendor-core)
import { useMemo, useState } from "react"
import { useSession } from "next-auth/react"
import { Download, FileText, History, Loader2, Search } from "lucide-react"
import { MultiSelectCombobox } from "@/components/multi-select-combobox"
import { swalError, swalToast } from "@/lib/swal"
import { REPAIR_TYPES, GROUP_LABEL, byCode, type RepairGroup, type RepairTypeRow } from "@/lib/repair-type-master"
import { historyByWork, VENDOR_KINDS, type VendorSummary, type VendorKind } from "@/lib/vendor-core"
import { mapsLink } from "@/lib/rfq-core"
import { baht, num, ymThai, mitr, useVendors, VendorShell, readJson, httpError, errText } from "@/components/vendor-shared"
import { VendorLogDrawer } from "@/components/vendor-log-drawer"
import { RfqCreateModal } from "@/components/rfq-create-modal"
import { describeVendorLog, fmtLogAt, latestByCode, type VendorLogRow } from "@/lib/vendor-log"
import { canApproveVendor } from "@/lib/roles"

const GROUP_ORDER: RepairGroup[] = ["CM", "PM", "T", "ทำความสะอาด", "แย็กโม่", "AC", "OTH"]

const STATUS_META: Record<VendorSummary["status"], { th: string; bg: string; fg: string }> = {
  approved: { th: "อนุมัติ",   bg: "#ECFDF5", fg: "#047857" },
  rejected: { th: "ไม่อนุมัติ", bg: "#FEF2F2", fg: "#B91C1C" },
  pending:  { th: "รอพิจารณา",  bg: "#F4F4F5", fg: "#52525B" },
}

export function VendorMatrixPage() {
  const { data, loading, error, reload } = useVendors()
  const { data: session, status: authStatus } = useSession()
  // สถานะอนุมัติ = แอดมิน + ผู้อนุมัติอู่ (ลิสต์ใน lib/roles) — ฝั่ง API เช็คซ้ำอีกชั้น
  const isAdmin = canApproveVendor(session?.user?.email)
  // ติ๊กความสามารถ = ใครก็ได้ที่ล็อกอิน (มีประวัติกำกับทุกครั้ง)
  // ส่วนสถานะอนุมัติยังเป็นการตัดสินใจเชิงจัดซื้อ จึงล็อกไว้ที่คนที่กำหนด
  const canTick = authStatus === "authenticated"
  const [q, setQ] = useState("")
  const [groups, setGroups] = useState<RepairGroup[]>([])
  const [whs, setWhs] = useState<string[]>([])
  const [pickedCodes, setPickedCodes] = useState<string[]>([])
  const [outsideOnly, setOutsideOnly] = useState(true)
  const [tickedOnly, setTickedOnly] = useState(false)
  // กรองตามสถานะอนุมัติ — ตอบคำถาม "งานนี้ใครเป็น AVL บ้าง" ได้ในหน้าเดียว (ผู้ใช้ถาม 2026-09-11)
  const [fStatus, setFStatus] = useState<VendorSummary["status"] | "">("")
  const [saving, setSaving] = useState("")
  // ลิ้นชักประวัติ + ประวัติรายช่องของอู่ที่เคยเปิดดูแล้ว (เอามาเติม tooltip ไม่ต้องยิงซ้ำ)
  const [logFor, setLogFor] = useState<string | null>(null)
  const [cellLog, setCellLog] = useState<Record<string, Map<string, VendorLogRow>>>({})
  // ทับผลที่เพิ่งติ๊กบนข้อมูลเดิม จะได้ไม่ต้องโหลดทั้งหน้าใหม่ทุกคลิก
  const [patched, setPatched] = useState<Record<string, string[]>>({})
  // เลือกอู่เพื่อสร้างลิงก์ขอราคา (ปุ่ม "ขอราคา" ในแถบเครื่องมือ)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  // ประเภทคู่ค้าที่เพิ่งตั้ง ทับบนข้อมูลเดิม (ไม่ต้องโหลดทั้งหน้าใหม่)
  const [kindPatched, setKindPatched] = useState<Record<string, VendorKind | "">>({})
  const [rfqOpen, setRfqOpen] = useState(false)
  // ชื่ออู่ที่กำลังบันทึกสถานะอนุมัติ — ล็อก dropdown ไว้กันเปลี่ยนซ้ำระหว่างรอ
  const [statusSaving, setStatusSaving] = useState("")
  const [exporting, setExporting] = useState(false)

  // ตัวเลือกในช่องกรองประเภทงาน — โชว์เฉพาะฝั่งที่กำลังแสดงอยู่ จะได้ไม่เลือกคอลัมน์
  // ที่ถูกสวิตช์ "เฉพาะอู่นอก" ซ่อนไว้แล้วงงว่าทำไมไม่ขึ้น
  const codeOptions = useMemo(() => {
    const out: Record<string, { th: string; en: string }> = {}
    for (const r of REPAIR_TYPES) {
      if (outsideOnly && r.side !== "อู่นอก") continue
      out[r.code] = { th: r.label, en: r.code }
    }
    return out
  }, [outsideOnly])

  const cols: RepairTypeRow[] = useMemo(() => {
    const g = groups.length ? new Set(groups) : null
    const picked = pickedCodes.length ? new Set(pickedCodes) : null
    return REPAIR_TYPES
      .filter((r) =>
        (!outsideOnly || r.side === "อู่นอก") &&
        // เลือกประเภทเจาะจงแล้ว ให้ตัวนั้นชนะตัวกรองหมวด — คนเลือกเจาะจงย่อมตั้งใจกว่า
        (picked ? picked.has(r.code) : !g || g.has(r.group)))
      .sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group))
  }, [groups, outsideOnly, pickedCodes])

  const rows = useMemo(() => {
    if (!data) return []
    const rx = q.trim() ? new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null
    const w = whs.length ? new Set(whs) : null
    // "ติ๊กแล้ว" นับเฉพาะคอลัมน์ที่กำลังแสดง — เลือกประเภท S31 แล้วติ๊กกล่องนี้ = อู่ที่ติ๊ก S31 เท่านั้น
    const shown = new Set(cols.map((c) => c.code))
    return data.vendors
      .map((v) => ({ ...v, codes: patched[v.vendor] ?? v.codes }))
      .filter((v) =>
        (!rx || rx.test(v.vendor)) &&
        (!tickedOnly || v.codes.some((c) => shown.has(c))) &&
        (!fStatus || v.status === fStatus) &&
        // อู่รายเดียวรับงานได้หลายคลัง เลือกคลังไหนก็ให้ติดมาถ้ามีงานที่คลังนั้น
        (!w || v.warehouses.some((x) => w.has(x))))
  }, [data, q, tickedOnly, patched, whs, cols, fStatus])

  /** คลังทั้งหมดที่พบในข้อมูลจริง — ไม่ hardcode เผื่อขอบเขตเปลี่ยน */
  const allWarehouses = useMemo(
    () => [...new Set((data?.vendors ?? []).flatMap((v) => v.warehouses))].sort(),
    [data]
  )

  const totalTicked = rows.reduce((a, v) => a + v.codes.length, 0)

  // การ์ดสรุป: AVL ต่อหมวด = อู่ที่ "อนุมัติ" และติ๊กงานอู่นอกในหมวดนั้นอย่างน้อย 1 ช่อง (นับจากทั้งหน้า ไม่ใช่แถวที่กรอง)
  const avlSummary = useMemo(() => {
    const vs = (data?.vendors ?? []).map((v) => ({ ...v, codes: patched[v.vendor] ?? v.codes }))
    const approved = vs.filter((v) => v.status === "approved")
    const perGroup = GROUP_ORDER.map((g) => ({
      g,
      n: approved.filter((v) => v.codes.some((c) => { const r = byCode(c); return !!r && r.side === "อู่นอก" && r.group === g })).length,
    }))
    return { total: approved.length, ticked: approved.filter((v) => v.codes.length > 0).length, perGroup }
  }, [data, patched])
  const quickGroup = groups.length === 1 && fStatus === "approved" && tickedOnly && !pickedCodes.length ? groups[0] : null
  /** คลิกการ์ดหมวด = เห็น AVL ของหมวดนั้นทันที (กรอง หมวด+อนุมัติ+ติ๊กแล้ว) · คลิกซ้ำ = ล้าง */
  const quickView = (g: RepairGroup | null) => {
    if (g === null || quickGroup === g) { setGroups([]); setFStatus(""); setTickedOnly(false); return }
    setGroups([g]); setFStatus("approved"); setTickedOnly(true); setPickedCodes([])
  }
  const clearFilters = () => { setQ(""); setGroups([]); setWhs([]); setPickedCodes([]); setTickedOnly(false); setFStatus("") }
  const hasFilter = !!q || groups.length > 0 || whs.length > 0 || pickedCodes.length > 0 || tickedOnly || !!fStatus
  // นับเฉพาะที่ยังอยู่ในแถวที่กรองแสดง — ติ๊กไว้แล้วเปลี่ยนตัวกรอง จะได้ตรงกับที่ modal ได้รับ
  const pickedShown = rows.filter((v) => picked.has(v.vendor)).length

  async function toggle(v: { vendor: string; codes: string[] }, code: string) {
    const on = !v.codes.includes(code)
    const key = `${v.vendor}|${code}`
    setSaving(key)
    // ติ๊กให้เห็นก่อนเลย แล้วค่อยถอยกลับถ้าบันทึกไม่ผ่าน — ตารางนี้คลิกรัว ๆ
    const next = on ? [...v.codes, code] : v.codes.filter((c) => c !== code)
    setPatched((p) => ({ ...p, [v.vendor]: next }))
    try {
      const r = await fetch("/api/vendors/capability", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vendor: v.vendor, code, on }),
      })
      const d = await readJson(r)
      if (!r.ok) throw new Error(httpError(r.status, d?.error, "บันทึกไม่สำเร็จ"))
    } catch (e) {
      setPatched((p) => ({ ...p, [v.vendor]: v.codes }))
      swalError(errText(e))
    } finally {
      setSaving("")
    }
  }

  async function setStatus(vendor: string, status: VendorSummary["status"]) {
    if (statusSaving) return
    setStatusSaving(vendor)
    try {
      const r = await fetch("/api/vendors/approval", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vendor, status }),
      })
      const d = await readJson(r)
      if (!r.ok) throw new Error(httpError(r.status, d?.error, "บันทึกไม่สำเร็จ"))
      swalToast("success", "บันทึกแล้ว")
      await reload()
    } catch (e) {
      swalError(errText(e))
    } finally {
      setStatusSaving("")
    }
  }

  async function setKind(vendor: string, kind: VendorKind | "") {
    const prev = kindPatched[vendor]
    setKindPatched((m) => ({ ...m, [vendor]: kind }))
    try {
      const r = await fetch("/api/vendors/capability", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vendor, kind }),
      })
      const d = await readJson(r)
      if (!r.ok) throw new Error(httpError(r.status, d?.error, "บันทึกไม่สำเร็จ"))
      swalToast("success", "บันทึกแล้ว")
    } catch (e) {
      setKindPatched((m) => (prev === undefined ? (() => { const n = { ...m }; delete n[vendor]; return n })() : { ...m, [vendor]: prev }))
      swalError(errText(e))
    }
  }

  /** ส่งออกตามที่เห็นบนจอ (ตัวกรองมีผลด้วย) — คนกดปุ่มคาดหวังไฟล์ที่ตรงกับที่กำลังดูอยู่
   *
   *  ช่องประเภทการซ่อมเป็น "ช่องติ๊ก" ที่คลิกเลือกได้ใน Excel — ทำด้วย data validation
   *  แบบ list (☑/☐) ไม่ใช่ checkbox แบบ form control เพราะทั้ง SheetJS และ ExcelJS
   *  เขียน form control ลงไฟล์ไม่ได้ · เสริม conditional formatting ให้ช่องที่ติ๊ก
   *  เป็นสีเขียวเอง คนที่ไปติ๊กต่อในไฟล์จึงเห็นผลทันทีเหมือนติ๊กบนเว็บ
   *
   *  โหลด exceljs ตอนกดปุ่มเท่านั้น (ก้อนใหญ่) — ห้ามเอาไป import บนสุดของไฟล์
   */
  async function exportXlsx() {
    if (exporting) return
    setExporting(true)
    try {
      await buildXlsx()
    } catch (e) {
      swalError(`สร้างไฟล์ Excel ไม่สำเร็จ: ${errText(e)}`)
    } finally {
      setExporting(false)
    }
  }

  async function buildXlsx() {
    const ExcelJS = (await import("exceljs")).default
    const wb = new ExcelJS.Workbook()

    const FONT = "Tahoma"           // มีครบทุกเครื่อง Windows และมีสระ/วรรณยุกต์ไทยครบ
    const BRAND = "FF1B8C4B"
    const TICK = "☑", UNTICK = "☐"
    const FIXED = ["อู่", "สถานะ", "ประเภท", "ครั้ง", "มูลค่า", "ล่าสุด", "คลัง"]

    /** เลข column → ตัวอักษร Excel (77 คอลัมน์ = เกิน Z ต้องรองรับ AA, BZ) */
    const col = (n: number): string => {
      let out = ""
      while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = (n - r - 1) / 26 }
      return out
    }

    const ws = wb.addWorksheet("ตารางติ๊ก", {
      views: [{ state: "frozen", xSplit: 2, ySplit: 1 }],   // ตรึงชื่ออู่+สถานะ และหัวตาราง
    })

    ws.addRow([...FIXED, ...cols.map((c) => `${c.code}\n${c.work}`), "รวมติ๊ก"])
    const head = ws.getRow(1)
    head.height = 132
    head.eachCell((cell, i) => {
      cell.font = { name: FONT, size: 9, bold: true, color: { argb: "FFFFFFFF" } }
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } }
      cell.alignment = i <= FIXED.length
        ? { vertical: "bottom", horizontal: "left", wrapText: true }
        : { textRotation: 90, vertical: "bottom", horizontal: "center", wrapText: true }
    })

    for (const v of rows) {
      const ticked = new Set(v.codes)
      ws.addRow([
        v.vendor, STATUS_META[v.status].th, kindPatched[v.vendor] ?? v.kind ?? "", v.jobs, v.baht, ymThai(v.lastYm), v.warehouses.join(", "),
        ...cols.map((c) => (ticked.has(c.code) ? TICK : UNTICK)),
      ])
    }

    const first = FIXED.length + 1
    const last  = FIXED.length + cols.length
    const total = FIXED.length + cols.length + 1

    ws.columns.forEach((c, i) => {
      c.width = i === 0 ? 38 : i === 1 ? 11 : i < FIXED.length ? 12 : i === total - 1 ? 9 : 4.2
    })

    for (let r = 2; r <= rows.length + 1; r++) {
      const row = ws.getRow(r)
      row.height = 17
      row.font = { name: FONT, size: 9 }
      // คอลัมน์ 4 = ครั้ง · 5 = มูลค่า (3 = ประเภท เป็นข้อความ)
      row.getCell(4).numFmt = "#,##0"
      row.getCell(5).numFmt = "#,##0"
      for (let c = first; c <= last; c++) {
        const cell = row.getCell(c)
        cell.alignment = { horizontal: "center", vertical: "middle" }
        cell.font = { name: FONT, size: 11 }
        // คลิกช่องแล้วเลือกได้จากรายการ — เป็นช่องติ๊กที่ใกล้เคียง checkbox ที่สุดที่เขียนลงไฟล์ได้
        cell.dataValidation = {
          type: "list", allowBlank: false, formulae: [`"${TICK},${UNTICK}"`],
          showErrorMessage: true, errorTitle: "เลือกจากรายการ", error: `ใส่ได้เฉพาะ ${TICK} หรือ ${UNTICK}`,
        }
      }
      // นับสดในไฟล์ — ติ๊กเพิ่มใน Excel แล้วตัวเลขขยับเอง ไม่ต้องกลับมา export ใหม่
      row.getCell(total).value = { formula: `COUNTIF(${col(first)}${r}:${col(last)}${r},"${TICK}")` }
      row.getCell(total).alignment = { horizontal: "center" }
      row.getCell(total).font = { name: FONT, size: 9, bold: true }
    }

    if (cols.length && rows.length) {
      ws.addConditionalFormatting({
        ref: `${col(first)}2:${col(last)}${rows.length + 1}`,
        rules: [{
          type: "cellIs", operator: "equal", priority: 1, formulae: [`"${TICK}"`],
          style: {
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFE7F6EC" } },
            font: { color: { argb: BRAND }, bold: true },
          },
        }],
      })
    }
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: FIXED.length } }

    // ชีตประวัติ — ตัวเลขหลักฐานว่าเคยทำจริงกี่ครั้ง วางคู่กันคนละชีตแต่ลำดับแถว/คอลัมน์
    // ตรงกับชีตติ๊กเป๊ะ เปิดเทียบข้างกันได้ · แยกออกมาเพราะชีตติ๊กต้องเป็น ☑/☐ ล้วน
    // ไม่งั้น data validation จะฟ้องทุกช่องที่มีตัวเลขปน
    const ws3 = wb.addWorksheet("ประวัติ (ครั้ง)", { views: [{ state: "frozen", xSplit: 1, ySplit: 1 }] })
    ws3.addRow(["อู่", ...cols.map((c) => `${c.code}\n${c.work}`)])
    for (const v of rows) {
      const hist = historyByWork(v)
      ws3.addRow([v.vendor, ...cols.map((c) => (c.side === "อู่นอก" ? (hist.get(c.work) || "") : ""))])
    }
    ws3.getRow(1).height = 132
    ws3.getRow(1).eachCell((cell, i) => {
      cell.font = { name: FONT, size: 9, bold: true, color: { argb: "FFFFFFFF" } }
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } }
      cell.alignment = i === 1
        ? { vertical: "bottom", horizontal: "left" }
        : { textRotation: 90, vertical: "bottom", horizontal: "center", wrapText: true }
    })
    ws3.columns.forEach((c, i) => { c.width = i === 0 ? 38 : 5.5 })

    // ชีตสุดท้าย: แถวต่อแถว เอาไป pivot/vlookup ต่อได้ ต่างจากตารางกากบาทที่ทำต่อยาก
    const ws2 = wb.addWorksheet("รายการติ๊ก", { views: [{ state: "frozen", ySplit: 1 }] })
    ws2.addRow(["อู่", "สถานะ", "รหัส", "ประเภทการซ่อม", "หมวด", "ฝั่ง", "ประเภทงาน", "เคยทำ (ครั้ง)", "คลัง"])
    for (const v of rows) {
      const hist = historyByWork(v)
      for (const code of v.codes) {
        const c = REPAIR_TYPES.find((x) => x.code === code)
        if (!c) continue
        ws2.addRow([
          v.vendor, STATUS_META[v.status].th, c.code, c.label,
          `${c.group} · ${GROUP_LABEL[c.group]}`, c.side, c.work,
          c.side === "อู่นอก" ? (hist.get(c.work) ?? 0) : "", v.warehouses.join(", "),
        ])
      }
    }
    ws2.columns.forEach((c, i) => { c.width = [38, 11, 7, 34, 22, 8, 24, 12, 20][i] ?? 14 })
    ws2.getRow(1).font = { name: FONT, size: 9, bold: true, color: { argb: "FFFFFFFF" } }
    ws2.getRow(1).eachCell((cell) => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BRAND } }
    })

    const buf = await wb.xlsx.writeBuffer()
    const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    // วันที่ในชื่อไฟล์ตามเวลาไทย — toISOString เป็น UTC ก่อน 7 โมงเช้าจะได้วันที่ของเมื่อวาน
    a.download = `vendor-capability-${new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" })}.xlsx`
    a.click()
    // ปล่อย URL ทีหลัง บางเบราว์เซอร์ยังไม่ทันเริ่มดาวน์โหลดถ้าปล่อยทันที
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const TH = { position: "sticky" as const, top: 0, zIndex: 2, background: "#F9FAFB" }
  const NAMECOL = { position: "sticky" as const, left: 0, zIndex: 1, background: "#fff" }

  return (
    <VendorShell
      title="อู่ทั้งหมด — ตารางความสามารถ"
      subtitle="ทุกคนติ๊กได้ว่าอู่ไหนทำงานประเภทไหนได้ · ระบบบันทึกชื่อผู้ติ๊กทุกครั้ง · ตัวเลขจาง ๆ ในช่องคือจำนวนครั้งที่เคยทำจริง"
      data={data} loading={loading} error={error} reload={reload}
    >
      {data && (
        <>
          {/* การ์ดสรุป AVL ต่อหมวด — กดการ์ดเพื่อกรองดูรายชื่อของหมวดนั้นทันที */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(118px, 1fr))", gap: 8, marginBottom: 12 }}>
            <button
              onClick={() => { if (fStatus === "approved" && !groups.length && !tickedOnly) { setFStatus("") } else { setGroups([]); setTickedOnly(false); setPickedCodes([]); setFStatus("approved") } }}
              title="อู่ที่สถานะอนุมัติทั้งหมด · คลิกเพื่อกรอง"
              style={{ ...mitr, textAlign: "left", padding: "10px 12px", borderRadius: 12, cursor: "pointer", border: `1px solid ${fStatus === "approved" && !groups.length ? "#1B8C4B" : "#E5E7EB"}`, background: fStatus === "approved" && !groups.length ? "#ECFDF5" : "#fff" }}
            >
              <div style={{ fontSize: 22, fontWeight: 700, color: "#047857", lineHeight: 1.1 }}>{num(avlSummary.total)}</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#14271C" }}>AVL ทั้งหมด</div>
              <div style={{ fontSize: 10.5, color: "#9AA8A0" }}>ติ๊กแล้ว {num(avlSummary.ticked)} ราย</div>
            </button>
            {avlSummary.perGroup.map(({ g, n }) => {
              const on = quickGroup === g
              return (
                <button
                  key={g}
                  onClick={() => quickView(g)}
                  title={`AVL ที่ทำงานหมวด ${GROUP_LABEL[g]} (อนุมัติ + ติ๊กอย่างน้อย 1 ช่อง) · คลิกเพื่อกรอง`}
                  style={{ ...mitr, textAlign: "left", padding: "10px 12px", borderRadius: 12, cursor: "pointer", border: `1px solid ${on ? "#1B8C4B" : "#E5E7EB"}`, background: on ? "#ECFDF5" : "#fff" }}
                >
                  <div style={{ fontSize: 22, fontWeight: 700, color: n ? "#14271C" : "#B8C4BC", lineHeight: 1.1 }}>{num(n)}</div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "#14271C" }}>{g}</div>
                  <div style={{ fontSize: 10.5, color: "#9AA8A0", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{GROUP_LABEL[g]}</div>
                </button>
              )
            })}
          </div>

          {/* ตัวกรอง — แถวเดียว: ค้นหา · คลัง · สถานะ · ประเภทงาน · ติ๊กแล้ว/อู่นอก · ล้าง */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10, alignItems: "center" }}>
            <div style={{ position: "relative" }}>
              <Search size={14} style={{ position: "absolute", left: 10, top: 10, color: "#9CA3AF" }} />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="ค้นหาชื่ออู่"
                aria-label="ค้นหาชื่ออู่"
                style={{ ...mitr, padding: "8px 12px 8px 30px", borderRadius: 8, border: "1px solid #E5E7EB", fontSize: 13, width: 200 }}
              />
            </div>
            <select
              value={whs[0] ?? ""}
              onChange={(e) => setWhs(e.target.value ? [e.target.value] : [])}
              title="คลัง — อู่รายเดียวรับงานได้หลายคลัง"
              aria-label="กรองตามคลัง"
              style={{ ...mitr, fontSize: 12.5, padding: "7px 8px", borderRadius: 8, border: "1px solid #E5E7EB", background: whs.length ? "#ECFEFF" : "#fff", color: whs.length ? "#0E7490" : "#374151", fontWeight: whs.length ? 700 : 400 }}
            >
              <option value="">ทุกคลัง</option>
              {allWarehouses.map((w) => <option key={w} value={w}>{w.replace(/^คลัง/, "")}</option>)}
            </select>
            <select
              value={fStatus}
              onChange={(e) => setFStatus(e.target.value as VendorSummary["status"] | "")}
              title="สถานะอนุมัติ"
              aria-label="กรองตามสถานะอนุมัติ"
              style={{ ...mitr, fontSize: 12.5, padding: "7px 8px", borderRadius: 8, border: "1px solid #E5E7EB", background: fStatus ? STATUS_META[fStatus].bg : "#fff", color: fStatus ? STATUS_META[fStatus].fg : "#374151", fontWeight: fStatus ? 700 : 400 }}
            >
              <option value="">ทุกสถานะ</option>
              {(["approved", "pending", "rejected"] as const).map((st) => <option key={st} value={st}>{STATUS_META[st].th}</option>)}
            </select>
            <div style={{ minWidth: 260, flex: "1 1 260px", maxWidth: 480 }} title="เลือกประเภทงานเจาะจง (หลายตัวได้) — เลือกแล้วตัวกรองหมวดจากการ์ดถูกข้าม">
              <MultiSelectCombobox
                options={codeOptions}
                values={pickedCodes}
                onChange={setPickedCodes}
                placeholder="ประเภทงานซ่อม — ทุกประเภท"
              />
            </div>
            <label title="นับเฉพาะคอลัมน์ที่กำลังแสดงอยู่ — เลือกประเภทงานก่อนแล้วติ๊ก จะได้อู่ที่ทำงานนั้นได้" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer", whiteSpace: "nowrap" }}>
              <input type="checkbox" checked={tickedOnly} onChange={(e) => setTickedOnly(e.target.checked)} />
              ติ๊กแล้ว{pickedCodes.length ? ` (${pickedCodes.join(", ")})` : groups.length ? ` (${groups.join(", ")})` : ""}
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer", whiteSpace: "nowrap" }}
              title="อู่ในคือช่างในบริษัท ไม่ได้จ้าง vendor จึงซ่อนไว้ก่อน">
              <input type="checkbox" checked={outsideOnly} onChange={(e) => setOutsideOnly(e.target.checked)} />
              คอลัมน์อู่นอก
            </label>
            {hasFilter && (
              <button onClick={clearFilters} style={{ ...mitr, padding: "6px 10px", borderRadius: 999, fontSize: 12, cursor: "pointer", border: "1px solid #E5E7EB", background: "#fff", color: "#6B7280" }}>
                ล้างตัวกรอง
              </button>
            )}
            <span style={{ fontSize: 12, color: "#9AA8A0", whiteSpace: "nowrap" }}>
              {num(rows.length)} อู่ · {cols.length} คอลัมน์ · ติ๊กแล้ว {num(totalTicked)} ช่อง
            </span>
            <button
              onClick={() => setRfqOpen(true)}
              disabled={!pickedShown}
              title="สร้างลิงก์ขอราคาให้อู่ที่เลือก (ติ๊กช่องหน้าชื่ออู่)"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: "auto", padding: "7px 12px", borderRadius: 8, border: "none", background: pickedShown ? "#1B8C4B" : "#E5E7EB", color: pickedShown ? "#fff" : "#9CA3AF", fontSize: 13, fontWeight: 600, cursor: pickedShown ? "pointer" : "not-allowed" }}
            >
              <FileText size={14} /> ขอราคา{pickedShown ? ` (${pickedShown})` : ""}
            </button>
            <button
              onClick={() => void exportXlsx()}
              disabled={exporting}
              title="ส่งออกตามที่กรองอยู่ตอนนี้ · ช่องประเภทการซ่อมคลิกติ๊กได้ในไฟล์ (☑/☐) · 3 ชีต"
              style={{
                display: "inline-flex", alignItems: "center", gap: 6,
                padding: "7px 12px", borderRadius: 8, border: "1px solid #E5E7EB",
                background: "#fff", fontSize: 13, fontWeight: 600, cursor: exporting ? "wait" : "pointer",
                opacity: exporting ? 0.7 : 1,
              }}
            >
              {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              {exporting ? "กำลังสร้างไฟล์…" : "Excel"}
            </button>
          </div>
          {!isAdmin && (
            <div style={{ fontSize: 11.5, color: "#9AA8A0", marginBottom: 8 }}>เปลี่ยนสถานะอนุมัติได้เฉพาะแอดมินและผู้อนุมัติอู่ · ติ๊กความสามารถได้ทุกคน</div>
          )}

          <div style={{ overflow: "auto", maxHeight: "72vh", border: "1px solid #E5E7EB", borderRadius: 12, background: "#fff" }}>
            <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 12.5 }}>
              <thead>
                <tr>
                  <th style={{
                    ...TH, ...NAMECOL, zIndex: 3, minWidth: 240, textAlign: "left",
                    padding: "8px 12px", fontWeight: 700, color: "#374151",
                    borderBottom: "1px solid #E5E7EB", borderRight: "1px solid #E5E7EB",
                  }}>
                    <input
                      type="checkbox"
                      title="เลือกทุกอู่ที่แสดง (สำหรับขอราคา)"
                      aria-label="เลือกทุกอู่ที่แสดง (สำหรับขอราคา)"
                      checked={rows.length > 0 && rows.every((v) => picked.has(v.vendor))}
                      onChange={(e) => setPicked(e.target.checked ? new Set(rows.map((v) => v.vendor)) : new Set())}
                      style={{ marginRight: 8, verticalAlign: -2 }}
                    />
                    อู่ ({num(rows.length)})
                  </th>
                  <th style={{ ...TH, padding: "8px 10px", borderBottom: "1px solid #E5E7EB", borderRight: "1px solid #E5E7EB", whiteSpace: "nowrap" }}>
                    สถานะ
                  </th>
                  <th title="อู่ = รับงานซ่อม · ร้านอะไหล่ = ขายของ" style={{ ...TH, padding: "8px 10px", borderBottom: "1px solid #E5E7EB", borderRight: "1px solid #E5E7EB", whiteSpace: "nowrap" }}>
                    ประเภท
                  </th>
                  {cols.map((c) => (
                    <th
                      key={c.code}
                      title={`${c.code} · ${c.label}${c.repairType ? `\nrepair_type: ${c.repairType}` : ""}`}
                      style={{
                        ...TH, borderBottom: "1px solid #E5E7EB", padding: "6px 2px",
                        minWidth: 34, width: 34,
                      }}
                    >
                      {/* หัวคอลัมน์ตะแคง — 72 ประเภท ถ้าวางแนวนอนตารางจะกว้างจนเลื่อนไม่ไหว */}
                      <div style={{
                        writingMode: "vertical-rl", transform: "rotate(180deg)",
                        whiteSpace: "nowrap", fontSize: 11, fontWeight: 600, color: "#374151",
                        height: 168, margin: "0 auto", textAlign: "right",
                      }}>
                        {c.work} <span style={{ color: "#9AA8A0", fontWeight: 400 }}>{c.code}</span>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((v) => {
                  const hist = historyByWork(v)
                  const m = STATUS_META[v.status]
                  const ticked = new Set(v.codes)
                  return (
                    <tr key={v.vendor}>
                      <td
                        title={
                          `${num(v.jobs)} ครั้ง · ${baht(v.baht)} · ล่าสุด ${ymThai(v.lastYm)}` +
                          (v.codesBy ? `\n\nติ๊กล่าสุดโดย ${v.codesBy} · ${fmtLogAt(v.codesAt)}` : "")
                        }
                        style={{
                          ...NAMECOL, minWidth: 240, maxWidth: 300, padding: "6px 12px",
                          borderBottom: "1px solid #F3F4F6", borderRight: "1px solid #E5E7EB",
                          fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                        }}
                      >
                        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <input
                            type="checkbox"
                            checked={picked.has(v.vendor)}
                            aria-label={`เลือก ${v.vendor} เพื่อขอราคา`}
                            onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(v.vendor); else n.delete(v.vendor); return n })}
                            style={{ flexShrink: 0 }}
                          />
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{v.vendor}</span>
                          {v.location && (
                            <a href={mapsLink(v.location.lat, v.location.lng)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
                              title={`ที่ตั้งอู่ (อู่กรอกเอง${v.location.address ? ` · ${v.location.address}` : ""})`}
                              aria-label={`ดูที่ตั้ง ${v.vendor} บนแผนที่`}
                              style={{ flexShrink: 0, textDecoration: "none", fontSize: 12 }}>📍</a>
                          )}
                          <button
                            type="button"
                            onClick={() => setLogFor(v.vendor)}
                            title="ดูประวัติว่าใครติ๊กอะไรไว้บ้าง"
                            aria-label={`ดูประวัติการติ๊กของ ${v.vendor}`}
                            style={{
                              border: "none", background: "transparent", cursor: "pointer",
                              color: "#B8C4BC", padding: 0, display: "inline-flex", flexShrink: 0,
                            }}
                          >
                            <History size={13} />
                          </button>
                        </span>
                        <span style={{ display: "block", fontSize: 10.5, color: "#9AA8A0", fontWeight: 400 }}>
                          {num(v.jobs)} ครั้ง · {ymThai(v.lastYm)}
                          {v.capacity && ` · ช่องซ่อม ${v.capacity.bays} (ห${v.capacity.heavy}/ก${v.capacity.mid}/บ${v.capacity.light})`}
                          {v.codesBy && ` · ติ๊กโดย ${v.codesBy}`}
                        </span>
                      </td>
                      <td style={{ padding: "6px 8px", borderBottom: "1px solid #F3F4F6", borderRight: "1px solid #E5E7EB" }}>
                        <select
                          value={v.status}
                          disabled={!isAdmin || !!statusSaving}
                          aria-label={`สถานะอนุมัติของ ${v.vendor}`}
                          title={statusSaving === v.vendor ? "กำลังบันทึก…" : undefined}
                          onChange={(e) => void setStatus(v.vendor, e.target.value as VendorSummary["status"])}
                          style={{
                            ...mitr, fontSize: 11, padding: "3px 6px", borderRadius: 6,
                            border: "1px solid #E5E7EB", background: m.bg, color: m.fg, fontWeight: 700,
                            cursor: !isAdmin ? "not-allowed" : statusSaving ? "wait" : "pointer",
                            opacity: statusSaving === v.vendor ? 0.5 : 1,
                          }}
                        >
                          {(["pending", "approved", "rejected"] as const).map((s) => (
                            <option key={s} value={s}>{STATUS_META[s].th}</option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: "6px 8px", borderBottom: "1px solid #F3F4F6", borderRight: "1px solid #E5E7EB" }}>
                        {(() => {
                          const kind = kindPatched[v.vendor] ?? v.kind ?? ""
                          return (
                            <select
                              value={kind}
                              disabled={!canTick}
                              title="ประเภทคู่ค้า — ทุกคนที่ล็อกอินตั้งได้ มีประวัติทุกครั้ง"
                              aria-label={`ประเภทคู่ค้าของ ${v.vendor}`}
                              onChange={(e) => void setKind(v.vendor, e.target.value as VendorKind | "")}
                              style={{
                                ...mitr, fontSize: 11, padding: "3px 6px", borderRadius: 6,
                                border: "1px solid #E5E7EB", fontWeight: 600,
                                background: kind === "อู่" ? "#EFF6FF" : kind === "ร้านอะไหล่" ? "#FFF7ED" : "#FAFAFA",
                                color: kind === "อู่" ? "#1D4ED8" : kind === "ร้านอะไหล่" ? "#C2410C" : "#9CA3AF",
                                cursor: canTick ? "pointer" : "not-allowed",
                              }}
                            >
                              <option value="">ยังไม่ระบุ</option>
                              {VENDOR_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                            </select>
                          )
                        })()}
                      </td>
                      {cols.map((c) => {
                        const on = ticked.has(c.code)
                        const n = c.side === "อู่นอก" ? (hist.get(c.work) ?? 0) : 0
                        const key = `${v.vendor}|${c.code}`
                        const last = cellLog[v.vendor]?.get(c.code)
                        return (
                          <td
                            key={c.code}
                            title={
                              `${v.vendor}\n${c.code} · ${c.label}` +
                              (n > 0
                                ? `\n\nเคยทำงานกลุ่มนี้ ${num(n)} ครั้ง (จากใบรับของจริง)\nตัวเลขเป็นระดับกลุ่มงาน ต้นทางไม่ได้แยกงานย่อยละเอียดเท่าทะเบียน`
                                : c.side === "อู่ใน" ? "\n\nอู่ใน = ช่างในบริษัท ไม่มีประวัติการจ้าง" : "\n\nยังไม่เคยมีประวัติงานกลุ่มนี้") +
                              (last ? `\n\n${describeVendorLog(last)}\nโดย ${last.by || last.byEmail} · ${fmtLogAt(last.at)}` : "")
                            }
                            onClick={() => canTick && !saving && toggle(v, c.code)}
                            style={{
                              textAlign: "center", padding: 0, width: 34, minWidth: 34,
                              borderBottom: "1px solid #F3F4F6",
                              background: on ? "#E7F6EC" : n > 0 ? "#FCFDFC" : "#fff",
                              cursor: canTick ? "pointer" : "default",
                              opacity: saving === key ? 0.4 : 1,
                            }}
                          >
                            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: 38, gap: 1 }}>
                              <span style={{ fontSize: 14, lineHeight: 1, color: on ? "#1B8C4B" : "#D1D5DB", fontWeight: 700 }}>
                                {on ? "✓" : "·"}
                              </span>
                              {n > 0 && (
                                <span style={{ fontSize: 9, lineHeight: 1, color: on ? "#2F5D45" : "#B8C4BC" }}>
                                  {n > 999 ? "999+" : n}
                                </span>
                              )}
                            </div>
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={cols.length + 3} style={{ padding: 40, textAlign: "center", color: "#9CA3AF" }}>
                      {hasFilter ? "ไม่มีอู่ที่ตรงเงื่อนไข ลองล้างตัวกรอง" : "ยังไม่มีรายการ"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <p style={{ fontSize: 11.5, color: "#9AA8A0", marginTop: 10 }}>
            คอลัมน์เรียงตามหมวด CM → PM → T → ทำความสะอาด → แย็กโม่ → AC → OTH ·
            ชี้ที่หัวคอลัมน์เพื่อดูรหัสและชื่อเต็ม · ชี้ที่ช่องเพื่อดูที่มาของตัวเลขประวัติ ·
            ทุกการติ๊กถูกบันทึกว่าใครทำเมื่อไหร่ กดไอคอน <History size={11} style={{ verticalAlign: -1 }} /> หลังชื่ออู่เพื่อดูย้อนหลัง
          </p>

          <VendorLogDrawer
            vendor={logFor}
            onClose={() => setLogFor(null)}
            onLoaded={(vendor, rows) => setCellLog((c) => ({ ...c, [vendor]: latestByCode(rows) }))}
          />
          {rfqOpen && (
            <RfqCreateModal
              vendors={rows.filter((v) => picked.has(v.vendor)).map((v) => ({ vendor: v.vendor, codes: v.codes }))}
              onClose={() => setRfqOpen(false)}
            />
          )}
        </>
      )}
    </VendorShell>
  )
}
