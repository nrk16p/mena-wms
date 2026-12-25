"use client"
// components/price-compare-matrix.tsx — ตารางเทียบราคา รายการ × Supplier 1–5 + สรุปยอด (คำนวณสดจาก lib/price-compare)
import { Fragment, useState } from "react"
import { Plus, Trash2, ArrowUp, ArrowDown, ExternalLink, UserPlus, Link2, AlertTriangle, BadgeCheck } from "lucide-react"
import { VendorCombobox } from "@/components/vendor-combobox"
import { NewVendorDialog, LinkAtmsDialog } from "@/components/pc-provisional-vendor"
import { SkuPicker, type SkuHit } from "@/components/sku-picker"
import { DecimalInput } from "@/components/decimal-input"
import { formatQty } from "@/lib/decimal-input"
import { benchmarkUrl } from "@/lib/intel-links"
import { swalConfirm, swalToast } from "@/lib/swal"
import {
  emptySupplier, supplierTotals, lowestNet, fmtMoney, lineTotal, MAX_SUPPLIERS, VAT_MODE_LABEL,
  effectiveLineSupplier, allLinesAwarded, mixedTotals, bestMixNet, pickLowestPerLine, renumberAfterRemoval,
  groupsOf, hasGrades, newGroupId, supplierCoversSelection,
  isProvisionalSupplier, provisionalCount, unlinkedProvisionalAwards, awardedSupplierNums, MAX_PROVISIONAL,
  sectionsOf, sectionTotals, awardSection, SECTION_SUGGESTIONS, SECTION_NAME_MAX,
  type PriceCompare, type PcItem, type PcSupplier, type PcVatMode, type PcTotals, type PcGroup, type PcSection,
} from "@/lib/price-compare"

type Props = {
  doc: PriceCompare
  // meta.removedSupplier = ลบคอลัมน์ไหน (0-based) — ฟอร์มใช้ state ล่าสุดตัดเอง เพราะ patch ที่สร้างหลัง swal อาจเก่า
  onChange: (patch: Partial<Pick<PriceCompare, "items" | "suppliers" | "lineSupplier">>, meta?: { removedSupplier?: number }) => void
  readOnly?: boolean
}

const cellInput = "w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-sm text-right tabular-nums focus:border-[#1B8C4B] focus:bg-white dark:focus:bg-[#0f1117] focus:outline-none"
const textInput = "w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-sm focus:border-[#1B8C4B] focus:bg-white dark:focus:bg-[#0f1117] focus:outline-none"

export function PriceCompareMatrix({ doc, onChange, readOnly }: Props) {
  const { items, suppliers, lineSupplier } = doc
  const groups = groupsOf(doc)                 // รายการ (กลุ่ม) ตามลำดับ — รายการธรรมดา = กลุ่มขนาด 1
  const gradeMode = hasGrades(doc)             // มีรายการหลายเกรด → ทั้งใบเลือกรายบรรทัด (กติกาข้อ 4)
  const low = pickLowestPerLine(doc)   // 1-based, เทียบหลัง VAT, group-aware (1 ช่องต่อรายการ) — เกณฑ์เดียวกับ isComplete/PDF
  // มีรายการหลายเกรด: lowestNet คืน null (ยอดต่อเจ้านับแค่เกรดที่เลือก) → ไม่ชี้ "สุทธิต่ำสุดทั้งใบ" ให้เข้าใจผิด
  const lowNet = lowestNet(doc)
  const totals = suppliers.map((_, i) => supplierTotals(doc, i))
  // โหมดเกรด: เจ้าที่คิดยอดตามเกรดที่เลือกไม่ครบ (ยังไม่เลือกเกรด / ไม่ได้เสนอราคาเกรดที่เลือก) → แสดง "ไม่ครบ" แทนยอดบางส่วน (เกณฑ์เดียวกับ PDF)
  const covers = suppliers.map((_, i) => !gradeMode || supplierCoversSelection(doc, i))
  const cols = 4 + suppliers.length * 2 + (readOnly ? 0 : 1)
  const mixedAll = allLinesAwarded(doc)
  const pickedCount = lineSupplier.filter((v) => v != null).length
  const awardedCount = groups.filter((g) => g.rows.some((i) => lineSupplier[i] != null)).length   // นับต่อรายการ ไม่ใช่ต่อแถวเกรด
  const mt = mixedTotals(doc)      // null เมื่อยังมีแถวที่ไม่มีเจ้าที่ใช้ได้จริง (ไม่ได้เลือก + ไม่มีผู้ได้รับเลือกทั้งใบ) / รายการหลายเกรดที่ยังไม่เลือกเกรด
  const bNet = bestMixNet(doc)
  // แถว → กลุ่มของแถวนั้น (radio ของทุกช่องในกลุ่มเป็นชุดเดียวกัน)
  const groupOfRow: PcGroup[] = []
  groups.forEach((g) => g.rows.forEach((i) => { groupOfRow[i] = g }))
  // หมวด: ในฟอร์ม section "" (กำลังพิมพ์ชื่อ/ลบชื่อ) ยังนับว่าแบ่งหมวด ไม่งั้นหัวหมวดหายกลางการพิมพ์ — normalizeDoc ทิ้งชื่อว่างตอนบันทึก
  const sectioned = items.some((it) => it.section != null)
  const sections = sectionsOf(doc)
  const giOf = new Map(groups.map((g, gi) => [g.key, gi]))   // ลำดับรายการนับต่อกันทั้งใบ ไม่เริ่มใหม่ทุกหมวด
  const sectionOf = (g: PcGroup) => items[g.rows[0]].section

  // เจ้าใหม่ที่ยังไม่ขึ้นทะเบียน: ช่องที่เปิดกล่อง "เจ้าใหม่" / ช่องที่กำลังผูกทะเบียน (null = ไม่มีกล่องเปิด)
  const [newVendorFor, setNewVendorFor] = useState<number | null>(null)
  const [newVendorName, setNewVendorName] = useState("")   // คำที่พิมพ์ค้นไว้ในช่องเลือก Vendor → ใส่ในกล่องสร้างให้เลย
  const [linkFor, setLinkFor] = useState<number | null>(null)
  const provCount = provisionalCount(doc)
  const unlinkedAwards = unlinkedProvisionalAwards(doc)
  const awarded = new Set(awardedSupplierNums(doc))

  const patchSupplier = (s: number, p: Partial<PcSupplier>) => onChange({ suppliers: suppliers.map((sp, i) => (i === s ? { ...sp, ...p } : sp)) })
  const setPrice = (s: number, r: number, v: number | null) => patchSupplier(s, { prices: suppliers[s].prices.map((p, i) => (i === r ? v : p)) })
  const setLineSupplier = (next: (number | null)[]) => onChange({ lineSupplier: next })
  // ชื่อ/จำนวน/หน่วย/sku เป็นของทั้งรายการ: แก้ที่แถวหัว = เขียนทุกแถวเกรดของกลุ่ม (normalizeDoc ก็ sync จากแถวแรกอีกชั้น)
  const patchRows = (rows: number[], p: Partial<PcItem>) => onChange({ items: items.map((it, i) => (rows.includes(i) ? { ...it, ...p } : it)) })
  // ปัก/ถอนธง "ใช้ supplier รายนี้สำหรับรายการนี้" — กดซ้ำที่ธงเดิม = ถอนธง (กลับไป fallback ผู้ได้รับเลือกทั้งใบ)
  // รายการหลายเกรด: เลือกช่องหนึ่ง = ล้างแถวเกรดอื่นของกลุ่มในแพตช์เดียวกัน (เลือกได้ 1 เกรด + 1 เจ้าต่อรายการ)
  const toggleLineAward = (r: number, supplierNum: number) => {
    const rows = groupOfRow[r]?.rows ?? [r]
    setLineSupplier(lineSupplier.map((v, i) => (i === r ? (v === supplierNum ? null : supplierNum) : rows.includes(i) ? null : v)))
  }

  // ทุกการเพิ่ม/ลบ/เลื่อนแถวผ่านทางเดียว: src[k] = แถวเดิมที่มาอยู่ตำแหน่ง k (null = แถวใหม่ ราคาว่าง ยังไม่เลือก)
  // prices ทุกเจ้าและ lineSupplier ถูกจัดตาม src ชุดเดียวกับ items เสมอ → items/prices/lineSupplier ยาวเท่ากันทุก mutation
  const reshape = (src: (number | null)[], nextItems: PcItem[]) => onChange({
    items: nextItems,
    suppliers: suppliers.map((sp) => ({ ...sp, prices: src.map((i) => (i == null ? null : sp.prices[i] ?? null)) })),
    lineSupplier: src.map((i) => (i == null ? null : lineSupplier[i] ?? null)),
  })
  const allRows = items.map((_, i) => i)
  // แบ่งหมวดแล้ว: รายการใหม่ต่อท้ายหมวดสุดท้าย (แถวติดกันชื่อเดียวกัน = หมวดเดียว)
  const addItem = () => reshape([...allRows, null], [...items, { name: "", qty: 1, unit: "", ...(sectioned ? { section: items[items.length - 1]?.section ?? "" } : {}) }])
  // +เกรด: รายการธรรมดา → กลุ่ม 2 เกรด (แถวเดิม + แถวใหม่ต่อท้าย); กลุ่มอยู่แล้ว → เกรดใหม่ท้ายกลุ่ม
  // ชื่อเกรดว่างให้ผู้ใช้กรอก (validateDoc บังคับตอนบันทึก), แถวใหม่ราคาว่างทุกเจ้า + ยังไม่เลือก
  const addGrade = (g: PcGroup) => {
    const head = items[g.rows[0]]
    const last = g.rows[g.rows.length - 1]
    const group = head.group || newGroupId(items.flatMap((it) => (it.group ? [it.group] : [])))
    const nextItems = items.map((it, i) => (g.rows.includes(i) ? { ...it, group, grade: it.grade ?? "" } : it))
    nextItems.splice(last + 1, 0, { name: head.name, qty: head.qty, unit: head.unit, ...(head.sku ? { sku: head.sku } : {}), ...(head.section != null ? { section: head.section } : {}), group, grade: "" })
    const src: (number | null)[] = [...allRows]
    src.splice(last + 1, 0, null)
    reshape(src, nextItems)
  }
  // ลบทั้งรายการ (ทุกแถวเกรด) — รายการหลายเกรดถามก่อน เพราะราคาหลายช่องหายพร้อมกัน
  const removeGroup = async (g: PcGroup) => {
    if (g.rows.length === 1 && suppliers.some((sp) => sp.prices[g.rows[0]] != null)) {
      // แถวที่กรอกราคาไว้แล้ว — ถามก่อน กันกดถังขยะพลาด
      const name = items[g.rows[0]].name
      const ok = await swalConfirm(`ลบรายการ${name ? ` "${name}"` : ""}?`, "ราคาของทุกเจ้าในแถวนี้จะหายไปด้วย")
      if (!ok.isConfirmed) return
    } else if (g.rows.length > 1) {
      const name = items[g.rows[0]].name
      const ok = await swalConfirm(`ลบทั้งรายการ${name ? ` "${name}"` : ""}?`, `ราคาทั้ง ${g.rows.length} เกรดของทุกเจ้าจะถูกลบ`)
      if (!ok.isConfirmed) return
    }
    const keep = allRows.filter((i) => !g.rows.includes(i))
    reshape(keep, keep.map((i) => items[i]))
  }
  // ลบเกรดหนึ่งแถว — เหลือเกรดเดียว = กลับเป็นรายการธรรมดา (ถอด group/grade ออกจากแถวที่เหลือ; การเลือกของแถวนั้นคงไว้)
  const removeGrade = (g: PcGroup, r: number) => {
    const keep = allRows.filter((i) => i !== r)
    const survivors = g.rows.filter((i) => i !== r)
    reshape(keep, keep.map((i) => {
      if (survivors.length !== 1 || i !== survivors[0]) return items[i]
      const { name, qty, unit, sku, section } = items[i]
      return { name, qty, unit, ...(sku ? { sku } : {}), ...(section != null ? { section } : {}) }
    }))
  }
  // เลื่อนทั้งรายการ (ทุกแถวเกรดไปด้วยกัน) สลับกับรายการข้างเคียงทั้งก้อน
  // รายการแรก/สุดท้ายของหมวด เลื่อนข้ามขอบ = ย้ายเข้าหมวดข้างเคียง (หมวดติดกันอยู่แล้ว จึงแค่เปลี่ยนชื่อหมวด ตำแหน่งเดิม)
  const moveGroup = (gi: number, dir: -1 | 1) => {
    const gj = gi + dir
    if (gj < 0 || gj >= groups.length) return
    if (sectioned && sectionOf(groups[gj]) !== sectionOf(groups[gi])) { patchRows(groups[gi].rows, { section: sectionOf(groups[gj]) ?? "" }); return }
    const order = groups.map((g) => g.rows)
    ;[order[gi], order[gj]] = [order[gj], order[gi]]
    const src = order.flat()
    reshape(src, src.map((i) => items[i]))
  }
  const addSupplier = () => suppliers.length < MAX_SUPPLIERS && onChange({ suppliers: [...suppliers, emptySupplier(items.length)] })
  // ลบคอลัมน์แล้วเลขลำดับของเจ้าที่อยู่ถัดไปเลื่อนขึ้น — การมอบหมายรายบรรทัดต้องเลื่อนตาม ไม่งั้นชี้ผิดเจ้าเงียบๆ
  // (selectedSupplier / committee[].pickedSupplier เลื่อนที่ onMatrixChange ในฟอร์ม เพราะไม่ได้อยู่ในพื้นที่ของตารางนี้)
  // มีข้อมูลแล้ว (ชื่อ / ราคา / ไฟล์แนบ) ถามก่อน — ลบคอลัมน์แล้วราคา เงื่อนไข และใบเสนอราคาของเจ้านี้หายหมด
  const removeSupplier = async (s: number) => {
    const sp = suppliers[s]
    if (sp && (sp.name.trim() || sp.prices.some((p) => p != null) || sp.quotationFiles.length > 0)) {
      const ok = await swalConfirm(`ลบ Supplier ${s + 1}${sp.name ? ` (${sp.name})` : ""}?`, "ราคา เงื่อนไข และใบเสนอราคาที่แนบของเจ้านี้จะหายไปด้วย")
      if (!ok.isConfirmed) return
    }
    onChange({
      suppliers: suppliers.filter((_, i) => i !== s),
      lineSupplier: lineSupplier.map((v) => renumberAfterRemoval(v, s)),
    }, { removedSupplier: s })
  }

  // ---------- หมวด ----------
  // ชื่อหมวดถัดไป: อะไหล่ → ค่าแรง → หมวดใหม่ (ซ้ำก็ต่อเลข) — ชื่อซ้ำกับหมวดข้างบนจะรวมเป็นหมวดเดียวทันที จึงต้องไม่ซ้ำ
  const nextSectionName = () => {
    const used = new Set(items.map((it) => it.section ?? ""))
    const free = SECTION_SUGGESTIONS.slice(0, 2).find((n) => !used.has(n))
    if (free) return free
    for (let k = 1; ; k++) { const n = k === 1 ? "หมวดใหม่" : `หมวดใหม่ ${k}`; if (!used.has(n)) return n }
  }
  // ครั้งแรก: รายการที่มีอยู่ทั้งหมดเข้าหมวดแรก (ไม่เพิ่มแถวว่าง — แถวไม่มีราคาทำให้ใบไม่ครบ); ครั้งต่อไป: หมวดใหม่ + แถวว่าง 1 แถว
  const addSection = () => {
    if (!sectioned) { onChange({ items: items.map((it) => ({ ...it, section: nextSectionName() })) }); return }
    reshape([...allRows, null], [...items, { name: "", qty: 1, unit: "", section: nextSectionName() }])
  }
  const addItemTo = (sec: PcSection) => {
    const last = sec.rows[sec.rows.length - 1]
    const src: (number | null)[] = [...allRows]
    src.splice(last + 1, 0, null)
    const nextItems = items.slice()
    nextItems.splice(last + 1, 0, { name: "", qty: 1, unit: "", section: sec.name })
    reshape(src, nextItems)
  }
  const moveSection = (si: number, dir: -1 | 1) => {
    const sj = si + dir
    if (sj < 0 || sj >= sections.length) return
    const order = sections.map((x) => x.rows)
    ;[order[si], order[sj]] = [order[sj], order[si]]
    const src = order.flat()
    reshape(src, src.map((i) => items[i]))
  }
  const removeSection = async (sec: PcSection) => {
    const ok = await swalConfirm(`ลบหมวด${sec.name ? ` "${sec.name}"` : ""}?`, `รายการในหมวดนี้ ${sec.groups.length} รายการ และราคาของทุกเจ้าจะถูกลบด้วย`)
    if (!ok.isConfirmed) return
    const keep = allRows.filter((i) => !sec.rows.includes(i))
    reshape(keep, keep.map((i) => items[i]))
  }
  const clearSections = async () => {
    const ok = await swalConfirm("ยกเลิกการแบ่งหมวด?", "รายการและราคาทั้งหมดยังอยู่ครบ แค่ไม่แยกหมวดและไม่มียอดย่อยต่อหมวด")
    if (!ok.isConfirmed) return
    onChange({ items: items.map((it) => { const next = { ...it }; delete next.section; return next }) })
  }
  // เลือกเจ้าทั้งหมวด / ถูกสุดในหมวด — เขียน lineSupplier เฉพาะแถวในหมวด (กติกาเลือกรายบรรทัดเดิมทุกอย่าง)
  const awardWholeSection = (sec: PcSection, pick: number | "lowest") => {
    const r = awardSection(doc, sec, pick)
    setLineSupplier(r.lineSupplier)
    if (r.skipped > 0) swalToast("warning", pick === "lowest"
      ? `ยังไม่มีใครเสนอราคา ${r.skipped} รายการในหมวดนี้`
      : `S${pick} ไม่ได้เสนอราคา ${r.skipped} รายการในหมวดนี้ — คงการเลือกเดิมไว้`)
  }

  const th = "px-2 py-1.5 text-xs font-semibold text-gray-600 dark:text-gray-300 border-b border-[#E2E8E4] dark:border-white/10"
  const td = "px-1 py-0.5 border-b border-[#EEF2F0] dark:border-white/8 align-middle"

  // ช่องราคาต่อเจ้าของแถว r (colSpan 2 ต่อเจ้า) — radioName ร่วมกันทั้งกลุ่มสำหรับรายการหลายเกรด, เฉพาะแถวสำหรับรายการธรรมดา
  const priceCells = (r: number, radioName: string, label: string) => suppliers.map((sp, s) => {
    const it = items[r]
    const p = sp.prices[r] ?? null
    const best = low[r] === s + 1 && p != null
    const picked = lineSupplier[r] === s + 1                                                  // เลือกรายบรรทัดไว้จริง
    const fallback = !gradeMode && !picked && effectiveLineSupplier(doc, r) === s + 1          // ไม่ได้เลือกเอง แต่ตกมาที่ผู้ได้รับเลือกทั้งใบ
    return (
      <td key={s} colSpan={2} className={`${td} ${picked ? "bg-emerald-100 dark:bg-emerald-900/40" : best ? "bg-emerald-50 dark:bg-emerald-900/20" : ""} ${fallback ? "ring-1 ring-inset ring-[#1B8C4B]" : ""}`}>
        <div className="flex items-center gap-1">
          {/* radio ต่อเซลล์: ชุดเดียวกันทั้งแถว (รายการหลายเกรด = ทั้งกลุ่ม) เลือกได้ช่องเดียว — คลิกซ้ำที่อันที่เลือกอยู่ = ล้าง
              click ยิงก่อน change เสมอ; ถ้าอันนี้ถูกเลือกอยู่แล้ว change จะไม่ยิง จึงต้องล้างจาก onClick */}
          <input type="radio" name={radioName} checked={picked} disabled={readOnly || p == null}
            aria-label={`ใช้ Supplier ${s + 1} สำหรับ${label}`}
            onClick={() => { if (picked && !readOnly) toggleLineAward(r, s + 1) }}
            onChange={() => toggleLineAward(r, s + 1)}
            title={picked ? "กดซ้ำเพื่อล้างการเลือกของรายการนี้" : gradeMode && (groupOfRow[r]?.rows.length ?? 1) > 1 ? "ใช้เกรดนี้จาก supplier นี้ (เลือกได้ 1 ช่องต่อรายการ)" : "ใช้ supplier นี้สำหรับรายการนี้ (ผสมข้าม supplier)"}
            className="h-3.5 w-3.5 shrink-0 accent-[#1B8C4B]" />
          <span aria-hidden className={`w-2.5 shrink-0 text-center text-xs font-bold ${picked ? "text-emerald-700 dark:text-emerald-300" : "text-transparent"}`}>✓</span>
          <DecimalInput ariaLabel={`ราคาต่อหน่วย S${s + 1} ${label.trim()}`} value={p ?? null} disabled={readOnly} onValue={(n) => setPrice(s, r, n)} placeholder="—" className={cellInput} />
          <span className={`w-24 shrink-0 text-right text-xs tabular-nums ${best ? "font-semibold text-emerald-700" : "text-gray-500"}`}>{p != null ? fmtMoney(lineTotal(it, p)) : ""}</span>
        </div>
      </td>
    )
  })
  const crossesSection = (gi: number, dir: -1 | 1) =>
    sectioned && groups[gi + dir] != null && sectionOf(groups[gi + dir]) !== sectionOf(groups[gi])
  // ช่องลำดับ (นับต่อรายการ) + ปุ่มเลื่อนทั้งรายการ
  const orderCell = (gi: number) => (
    <td className={`${td} text-center text-xs text-gray-400`}>
      <div className="flex flex-col items-center">
        <span>{gi + 1}</span>
        {!readOnly && (
          <span className="hidden group-hover:flex flex-col">
            <button type="button" onClick={() => moveGroup(gi, -1)} title={crossesSection(gi, -1) ? "ย้ายไปหมวดก่อนหน้า" : "เลื่อนขึ้น"} aria-label={`${crossesSection(gi, -1) ? "ย้ายไปหมวดก่อนหน้า" : "เลื่อนขึ้น"}: รายการ ${gi + 1}`} className="text-gray-300 hover:text-gray-600"><ArrowUp size={10} /></button>
            <button type="button" onClick={() => moveGroup(gi, 1)} title={crossesSection(gi, 1) ? "ย้ายไปหมวดถัดไป" : "เลื่อนลง"} aria-label={`${crossesSection(gi, 1) ? "ย้ายไปหมวดถัดไป" : "เลื่อนลง"}: รายการ ${gi + 1}`} className="text-gray-300 hover:text-gray-600"><ArrowDown size={10} /></button>
          </span>
        )}
      </div>
    </td>
  )
  // ช่องรายการ (ชื่อ / SKU / ราคากลาง / +เกรด) + จำนวน + หน่วย — ของทั้งรายการ เขียนทุกแถวในกลุ่ม
  const itemCells = (g: PcGroup) => {
    const it = items[g.rows[0]]
    return (
      <>
        <td className={td}>
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              <SkuPicker
                value={it.name}
                disabled={readOnly}
                placeholder="ชื่อรายการ"
                onChange={(name) => patchRows(g.rows, { name, sku: undefined })}
                onPick={(hit: SkuHit) => patchRows(g.rows, { name: `${hit.code} : ${hit.name}`, unit: it.unit || hit.unit, sku: hit.code })}
              />
            </div>
            {it.sku && (
              <span title={it.sku} className="shrink-0 rounded bg-[#1B8C4B]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#1B8C4B]">SKU</span>
            )}
            {it.sku && (
              <a
                href={benchmarkUrl(it.sku)}
                target="_blank"
                rel="noopener noreferrer"
                title="ดูราคากลางใน mena-intelligence"
                aria-label={`ดูราคากลางของ ${it.sku} ใน mena-intelligence`}
                className="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium text-[#0E7490] hover:underline"
              >
                ราคากลาง <ExternalLink size={11} />
              </a>
            )}
            {!readOnly && (
              <button type="button" onClick={() => addGrade(g)} title="เพิ่มเกรด เช่น มือ 1 / มือ 2 / ซ่อมของเดิม — ทุกเจ้ากรอกราคาต่อเกรด เลือกได้ 1 เกรด + 1 เจ้า"
                className="shrink-0 rounded border border-dashed border-[#7C3AED]/50 px-1 py-0.5 text-[10px] font-medium text-[#7C3AED] hover:bg-[#7C3AED]/10">+เกรด</button>
            )}
          </div>
        </td>
        <td className={td}><DecimalInput ariaLabel="จำนวน" value={it.qty} emptyAs={0} format={formatQty} disabled={readOnly} onValue={(n) => patchRows(g.rows, { qty: n ?? 0 })} className={cellInput} /></td>
        <td className={td}><input value={it.unit} disabled={readOnly} onChange={(e) => patchRows(g.rows, { unit: e.target.value })} placeholder="หน่วย" className={textInput} /></td>
      </>
    )
  }

  // แถวของรายการหนึ่ง (รายการธรรมดา = แถวเดียว, หลายเกรด = แถวหัว + แถวละเกรด)
  const renderGroup = (g: PcGroup, gi: number) => {
    const head = items[g.rows[0]]
    if (g.rows.length === 1) {
      const r = g.rows[0]
      return (
        <tr key={`row:${r}`} className="group">
          {orderCell(gi)}
          {itemCells(g)}
          {priceCells(r, `pc-line-${r}`, `แถว ${gi + 1}`)}
          {!readOnly && (
            <td className={`${td} text-center`}>{groups.length > 1 && <button type="button" onClick={() => void removeGroup(g)} title="ลบแถว" aria-label={`ลบรายการ ${gi + 1}`} className="text-gray-300 hover:text-red-600"><Trash2 size={13} /></button>}</td>
          )}
        </tr>
      )
    }
    // รายการหลายเกรด: แถวหัว (ของทั้งรายการ ช่องราคาเว้นว่าง) + แถวเกรดละแถว — radio ชุดเดียวทั้งกลุ่ม
    const radioName = `pc-line-${g.key}`
    const pickedRow = g.rows.find((i) => lineSupplier[i] != null)
    const pickedSup = pickedRow != null ? lineSupplier[pickedRow]! : null
    return (
      <Fragment key={`grp:${g.key}`}>
        <tr className="group">
          {orderCell(gi)}
          {itemCells(g)}
          <td colSpan={suppliers.length * 2} className={`${td} px-2 text-[11px]`}>
            {pickedRow != null && pickedSup != null
              ? <span className="text-emerald-700 dark:text-emerald-300">✓ เลือก เกรด {items[pickedRow].grade || "—"} · S{pickedSup} {suppliers[pickedSup - 1]?.name}</span>
              : <span className="text-amber-700 dark:text-amber-400">{g.rows.length} เกรด — ยังไม่เลือกเกรด (เลือก 1 ช่อง: เกรด + เจ้า)</span>}
          </td>
          {!readOnly && (
            <td className={`${td} text-center`}>{groups.length > 1 && <button type="button" onClick={() => void removeGroup(g)} title="ลบทั้งรายการ (ทุกเกรด)" aria-label={`ลบรายการ ${gi + 1} ทุกเกรด`} className="text-gray-300 hover:text-red-600"><Trash2 size={13} /></button>}</td>
          )}
        </tr>
        {g.rows.map((r, k) => {
          const it = items[r]
          const gradeLabel = it.grade?.trim() || `ที่ ${k + 1}`
          return (
            <tr key={`grade:${r}`}>
              <td className={td}></td>
              <td className={td}>
                <div className="flex items-center gap-1 pl-3">
                  <span className="shrink-0 text-xs text-gray-400">├ เกรด:</span>
                  <input value={it.grade ?? ""} disabled={readOnly} onChange={(e) => patchRows([r], { grade: e.target.value })}
                    placeholder="เช่น มือ 1 / มือ 2 / ซ่อมของเดิม" aria-label={`ชื่อเกรดที่ ${k + 1} ของรายการ ${gi + 1}`}
                    className={`${textInput} ${!readOnly && !(it.grade ?? "").trim() ? "ring-1 ring-inset ring-amber-300" : ""}`} />
                </div>
              </td>
              <td className={`${td} px-2 text-right text-xs tabular-nums text-gray-400`}>{formatQty(it.qty)}</td>
              <td className={`${td} px-2 text-xs text-gray-400`}>{it.unit}</td>
              {priceCells(r, radioName, ` ${head.name || `รายการ ${gi + 1}`} เกรด ${gradeLabel}`)}
              {!readOnly && (
                <td className={`${td} text-center`}><button type="button" onClick={() => removeGrade(g, r)} title="ลบเกรดนี้" aria-label={`ลบเกรด ${gradeLabel} ของรายการ ${gi + 1}`} className="text-gray-300 hover:text-red-600"><Trash2 size={13} /></button></td>
              )}
            </tr>
          )
        })}
      </Fragment>
    )
  }
  // แถวหัวหมวด: ชื่อหมวด (พิมพ์เอง) + จำนวนรายการ + เพิ่มรายการ/ถูกสุดในหมวด, ใต้คอลัมน์เจ้าแต่ละราย = ปุ่มใช้เจ้านั้นทั้งหมวด
  const sectionHeader = (sec: PcSection, si: number) => {
    const tt = sectionTotals(doc, sec)
    const hc = "border-b border-[#F3E8D6] dark:border-white/10 bg-[#FFF8EC] dark:bg-amber-900/15 px-1 py-1"
    return (
      <tr className="group/sec">
        <td colSpan={4} className={hc}>
          <div className="flex items-center gap-1.5">
            {!readOnly && (
              <span className="flex flex-col">
                <button type="button" disabled={si === 0} onClick={() => moveSection(si, -1)} title="เลื่อนหมวดขึ้น" aria-label={`เลื่อนหมวดที่ ${si + 1} ขึ้น`} className="text-gray-300 hover:text-gray-600 disabled:opacity-30"><ArrowUp size={10} /></button>
                <button type="button" disabled={si === sections.length - 1} onClick={() => moveSection(si, 1)} title="เลื่อนหมวดลง" aria-label={`เลื่อนหมวดที่ ${si + 1} ลง`} className="text-gray-300 hover:text-gray-600 disabled:opacity-30"><ArrowDown size={10} /></button>
              </span>
            )}
            <span className="shrink-0 text-[11px] font-semibold text-[#B45309]">หมวด</span>
            {readOnly
              ? <span className="text-sm font-semibold">{sec.name || "ไม่ระบุหมวด"}</span>
              : <input value={sec.name} maxLength={SECTION_NAME_MAX} list="pc-section-suggest" aria-label={`ชื่อหมวดที่ ${si + 1}`}
                  onChange={(e) => patchRows(sec.rows, { section: e.target.value })} placeholder="ชื่อหมวด เช่น อะไหล่ / ค่าแรง"
                  className={`${textInput} max-w-[220px] font-semibold ${!sec.name.trim() ? "ring-1 ring-inset ring-amber-300" : ""}`} />}
            <span className="shrink-0 text-[11px] text-gray-400">{sec.groups.length} รายการ</span>
            {!readOnly && (
              <span className="ml-auto flex shrink-0 items-center gap-2">
                <button type="button" onClick={() => addItemTo(sec)} className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#1B8C4B] hover:underline"><Plus size={12} /> รายการ</button>
                <button type="button" onClick={() => awardWholeSection(sec, "lowest")} title="เลือกเจ้าที่ถูกสุด (หลัง VAT) ทุกรายการในหมวดนี้"
                  className="rounded border border-[#1B8C4B]/50 px-1.5 py-0.5 text-[10px] font-semibold text-[#1B8C4B] hover:bg-[#1B8C4B]/10">ถูกสุดในหมวด</button>
              </span>
            )}
          </div>
        </td>
        {suppliers.map((sp, s) => (
          <td key={s} colSpan={2} className={`${hc} text-right`}>
            {!readOnly && tt.perSupplier[s]?.priced && (
              <button type="button" onClick={() => awardWholeSection(sec, s + 1)} title={`ใช้ S${s + 1}${sp.name ? ` ${sp.name}` : ""} ทุกรายการในหมวดนี้ที่เจ้านี้เสนอราคา`}
                className="rounded border border-[#0E7490]/40 px-1.5 py-0.5 text-[10px] font-medium text-[#0E7490] hover:bg-[#0E7490]/10">ใช้ S{s + 1} ทั้งหมวด</button>
            )}
          </td>
        ))}
        {!readOnly && (
          <td className={`${hc} text-center`}>
            {sections.length > 1 && <button type="button" onClick={() => void removeSection(sec)} title="ลบหมวดนี้ (รวมรายการในหมวด)" aria-label={`ลบหมวด ${sec.name || si + 1}`} className="text-gray-300 hover:text-red-600"><Trash2 size={13} /></button>}
          </td>
        )}
      </tr>
    )
  }
  // แถวยอดย่อยท้ายหมวด: ผลรวมยอดรวมรายแถวตามที่เสนอ (ก่อนส่วนลดท้ายใบ) — ถูกสุดในหมวดตัดสินหลัง VAT เฉพาะเจ้าที่เสนอครบ
  const sectionSubtotal = (sec: PcSection) => {
    const tt = sectionTotals(doc, sec)
    const graded = sec.groups.some((g) => g.rows.length > 1)
    return (
      <tr className="text-xs">
        <td colSpan={4} className={`${td} px-2 py-1 text-right font-semibold text-gray-600 dark:text-gray-300`}
          title="ผลรวมยอดรวมรายแถวในหมวดนี้ตามที่แต่ละเจ้าเสนอ (ก่อนส่วนลดท้ายใบ) — ไฮไลต์ = ถูกสุดในหมวดเมื่อคิดหลัง VAT">
          รวม{sec.name || " (ไม่ระบุหมวด)"}
        </td>
        {suppliers.map((_, s) => {
          const p = tt.perSupplier[s]
          return (
            <td key={s} colSpan={2} className={`${td} text-right tabular-nums font-semibold ${tt.lowest === s ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20" : ""}`}>
              {!p?.priced ? <span className="px-2 font-normal text-gray-300 dark:text-gray-600">—</span>
                : graded && !p.covers ? <span title="ยังไม่เลือกเกรด หรือเจ้านี้ไม่ได้เสนอราคาเกรดที่เลือก" className="px-2 font-normal text-amber-700 dark:text-amber-400">ไม่ครบ</span>
                : <span className="px-2">{fmtMoney(p.subtotal)}</span>}
            </td>
          )
        })}
        {!readOnly && <td className={td}></td>}
      </tr>
    )
  }

  return (
    <div>
      <datalist id="pc-section-suggest">{SECTION_SUGGESTIONS.map((n) => <option key={n} value={n} />)}</datalist>

      {/* ด่านขึ้นทะเบียน: ผู้ได้รับเลือกยังเป็นชื่อชั่วคราว → ปิดใบไม่ได้ (canTransition บล็อกอีกชั้นฝั่ง server) */}
      {unlinkedAwards.length > 0 && (
        <div className="mb-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs dark:border-amber-500/40 dark:bg-amber-900/20">
          <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-200">
            <AlertTriangle size={13} />ผู้ได้รับเลือกยังเป็นชื่อชั่วคราว — ปิดใบไม่ได้
          </div>
          <div className="mt-1 text-amber-800 dark:text-amber-200">
            {unlinkedAwards.join(" · ")} ยังไม่มีตัวตนใน ATMS · ขึ้นทะเบียนใน ATMS ก่อน แล้วกดผูกทะเบียนที่หัวช่องของเจ้านั้น
            {!readOnly && suppliers.map((sp, s) => (
              isProvisionalSupplier(sp) && awarded.has(s + 1)
                ? <button key={s} type="button" onClick={() => setLinkFor(s)}
                    className="ml-2 inline-flex items-center gap-1 rounded border border-amber-500 px-1.5 py-0.5 font-semibold text-amber-800 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900/40">
                    <Link2 size={11} />ผูกทะเบียน S{s + 1}
                  </button>
                : null
            ))}
          </div>
        </div>
      )}
      {provCount > 0 && unlinkedAwards.length === 0 && (
        <div className="mb-2 text-[11px] text-gray-500 dark:text-gray-400">
          มีชื่อชั่วคราว {provCount} ราย ({MAX_PROVISIONAL} รายต่อใบ) — ถ้าเจ้านั้นชนะ ต้องผูกทะเบียน ATMS ก่อนปิดใบ · แพ้ราคาก็ปล่อยไว้ได้
        </div>
      )}

      {newVendorFor != null && (
        <NewVendorDialog
          docNo={doc.docNo}
          initialName={newVendorName}
          onClose={() => { setNewVendorFor(null); setNewVendorName("") }}
          onDone={(v) => {
            // v.atmsId มี = กดเลือกเจ้าที่ขึ้นทะเบียน ATMS แล้วจากกล่องชื่อใกล้เคียง — ผูกทะเบียนมาให้เลย
            patchSupplier(newVendorFor, { name: v.name, provisional: true, atmsId: v.atmsId, garageId: undefined, ...(Object.keys(v.contact).length ? { contact: v.contact } : {}) })
            setNewVendorFor(null); setNewVendorName("")
            swalToast("success", v.atmsId ? `ใช้ "${v.name}" (ผูกทะเบียน ATMS แล้ว)` : `เพิ่มชื่อชั่วคราว "${v.name}" แล้ว`)
          }}
          onPickAvl={(name) => {
            patchSupplier(newVendorFor, { name, garageId: undefined, provisional: undefined, atmsId: undefined, contact: undefined })
            setNewVendorFor(null); setNewVendorName("")
            swalToast("success", `เลือก "${name}" จากรายชื่อแล้ว`)
          }}
        />
      )}
      {linkFor != null && (
        <LinkAtmsDialog
          name={suppliers[linkFor]?.name ?? ""}
          onClose={() => setLinkFor(null)}
          onDone={(g) => {
            // เขียนทับด้วยชื่อมาตรฐานจาก ATMS — ชื่อที่ใช้ต่อใน PR/PO/AP ต้องสะกดชุดเดียวกัน
            patchSupplier(linkFor, { name: g.name, atmsId: g.atmsId, provisional: true })
            setLinkFor(null)
            swalToast("success", `ผูกทะเบียนกับ "${g.name}" แล้ว`)
          }}
        />
      )}
      <div className="overflow-x-auto">
      <table className="min-w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th className={`${th} w-8 text-center`}>#</th>
            <th className={`${th} min-w-[220px] text-left`}>รายการ</th>
            <th className={`${th} w-20 text-right`}>จำนวน</th>
            <th className={`${th} w-20 text-left`}>หน่วย</th>
            {suppliers.map((sp, s) => (
              <th key={s} colSpan={2} className={`${th} min-w-[230px] text-left ${s === lowNet ? "bg-emerald-50 dark:bg-emerald-900/20" : ""}`}>
                <div className="flex items-center gap-1">
                  <span className="shrink-0 rounded bg-[#0E7490]/10 px-1.5 py-0.5 text-[10px] text-[#0E7490]">S{s + 1}</span>
                  <div className="flex-1">
                    {readOnly || isProvisionalSupplier(sp) ? <span className="font-medium">{sp.name}</span> : (
                      // S1–S5 เลือกจากรายชื่อ AVL (/vendors) — เจ้าใหม่ที่ยังไม่มีในทะเบียนใช้ปุ่ม "เจ้าใหม่" ข้างล่าง
                      // (ชื่อชั่วคราว 16/10/2026) · garageId ของเดิม (garage_master) เลิกผูก: คีย์ถาวรคือชื่ออู่ตาม AVL
                      <VendorCombobox
                        value={sp.name}
                        onChange={(v) => patchSupplier(s, { name: v?.vendor ?? "", garageId: undefined, provisional: undefined, atmsId: undefined, contact: undefined })}
                        placeholder={`Supplier ${s + 1}`}
                        onCreate={(typed) => { setNewVendorName(typed); setNewVendorFor(s) }}
                        createBlockedReason={provCount >= MAX_PROVISIONAL ? `Vendor ใหม่ได้ไม่เกิน ${MAX_PROVISIONAL} รายต่อใบ` : undefined}
                      />
                    )}
                  </div>
                  {!readOnly && suppliers.length > 1 && (
                    <button type="button" onClick={() => void removeSupplier(s)} title="ลบ supplier" aria-label={`ลบ Supplier ${s + 1}`} className="text-gray-400 hover:text-red-600"><Trash2 size={14} /></button>
                  )}
                </div>
                {/* ป้ายสถานะทะเบียนของเจ้ารายนี้ + ทางเข้าสร้างชื่อชั่วคราว (ช่องที่ยังว่าง) */}
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {isProvisionalSupplier(sp) && (
                    <>
                      <span title="ยังไม่มีในทะเบียน ATMS — ผูกทะเบียนก่อนปิดใบถ้าเจ้านี้ชนะ"
                        className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                        <AlertTriangle size={10} />ชั่วคราว
                      </span>
                      {!readOnly && (
                        <>
                          <button type="button" onClick={() => setLinkFor(s)} className="text-[10px] font-semibold text-[#0E7490] hover:underline">ผูกทะเบียน</button>
                          <button type="button" title="ล้างชื่อนี้ออกจากช่อง" onClick={() => patchSupplier(s, { name: "", provisional: undefined, atmsId: undefined, contact: undefined })}
                            className="text-[10px] text-gray-400 hover:text-red-600">ล้างชื่อ</button>
                        </>
                      )}
                    </>
                  )}
                  {sp.provisional && sp.atmsId && (
                    <span title={`ผูกกับทะเบียน ATMS แล้ว (atmsId ${sp.atmsId})`}
                      className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                      <BadgeCheck size={10} />ขึ้นทะเบียนแล้ว
                    </span>
                  )}
                  {!readOnly && !sp.name.trim() && (
                    <button type="button" onClick={() => setNewVendorFor(s)} disabled={provCount >= MAX_PROVISIONAL}
                      title={provCount >= MAX_PROVISIONAL ? `ชื่อชั่วคราวได้ไม่เกิน ${MAX_PROVISIONAL} รายต่อใบ` : "เจ้าใหม่ที่ยังไม่มีในทะเบียน — ใส่ชื่อชั่วคราว"}
                      className="inline-flex items-center gap-1 rounded border border-dashed border-amber-400 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-40 dark:text-amber-300 dark:hover:bg-amber-900/20">
                      <UserPlus size={10} />เจ้าใหม่
                    </button>
                  )}
                </div>
                <input value={sp.note} disabled={readOnly} onChange={(e) => patchSupplier(s, { note: e.target.value })} placeholder="หมายเหตุ เช่น ราคานี้เป็นราคาซ่อมของเดิม" className={`${textInput} mt-1 text-xs font-normal`} />
                <select value={sp.vatMode} disabled={readOnly} onChange={(e) => patchSupplier(s, { vatMode: e.target.value as PcVatMode })} title="ฐานราคาที่เสนอ — เทียบกันที่ยอดสุทธิหลัง VAT" aria-label={`ฐานราคา VAT ของ Supplier ${s + 1}`} className="mt-1 w-full rounded-md border border-[#E2E8E4] dark:border-white/10 bg-white dark:bg-[#0f1117] px-1.5 py-0.5 text-[11px] font-normal">
                  {(Object.keys(VAT_MODE_LABEL) as PcVatMode[]).map((m) => <option key={m} value={m}>{VAT_MODE_LABEL[m]}</option>)}
                </select>
              </th>
            ))}
            {!readOnly && (
              <th className={`${th} w-10`}>
                {suppliers.length < MAX_SUPPLIERS && (
                  <button type="button" onClick={addSupplier} title="เพิ่ม supplier" aria-label="เพิ่ม supplier" className="rounded-md border border-dashed border-[#1B8C4B] p-1 text-[#1B8C4B] hover:bg-[#1B8C4B]/10"><Plus size={14} /></button>
                )}
              </th>
            )}
          </tr>
          <tr className="text-[11px] text-gray-500">
            <th className={td} colSpan={4}></th>
            {suppliers.map((_, s) => (
              <Fragment key={s}>
                <th className={`${td} text-right`}>ราคา/หน่วย</th>
                <th className={`${td} text-right`}>ยอดรวม</th>
              </Fragment>
            ))}
            {!readOnly && <th className={td}></th>}
          </tr>
        </thead>
        <tbody>
          {sections.map((sec, si) => (
            <Fragment key={`sec:${si}:${sec.rows[0]}`}>
              {sectioned && sectionHeader(sec, si)}
              {sec.groups.map((g) => renderGroup(g, giOf.get(g.key) ?? 0))}
              {sectioned && sectionSubtotal(sec)}
            </Fragment>
          ))}
          {!readOnly && (
            <tr><td colSpan={cols} className="px-2 py-1.5">
              <div className="flex flex-wrap items-center gap-3">
                {!sectioned && <button type="button" onClick={addItem} className="inline-flex items-center gap-1 text-xs font-medium text-[#1B8C4B] hover:underline"><Plus size={13} /> เพิ่มรายการ</button>}
                <button type="button" onClick={addSection}
                  title={sectioned ? "เพิ่มหมวดใหม่ต่อท้าย พร้อมแถวว่าง 1 แถว" : "จัดรายการเป็นหมวด เช่น อะไหล่ / ค่าแรง — รายการที่มีอยู่ทั้งหมดเข้าหมวดแรก"}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#B45309] hover:underline"><Plus size={13} /> {sectioned ? "เพิ่มหมวด" : "แบ่งหมวด (อะไหล่ / ค่าแรง …)"}</button>
                {sectioned && <button type="button" onClick={() => void clearSections()} className="text-xs text-gray-400 hover:text-gray-600 hover:underline">ยกเลิกการแบ่งหมวด</button>}
              </div>
            </td></tr>
          )}
        </tbody>
        <tfoot className="text-sm">
          {([
            ["รวมราคา ก่อนภาษี", "subtotal", true], ["ส่วนลด", "discount", false], ["รวมราคาหลังส่วนลด", "afterDiscount", false], ["ภาษีมูลค่าเพิ่ม 7%", "vat", false], [gradeMode ? "รวมราคาทั้งหมด (สุทธิ) ตามเกรดที่เลือก" : "รวมราคาทั้งหมด (สุทธิ)", "net", true],
          ] as [string, keyof PcTotals, boolean][]).map(([label, key, bold]) => (
            <tr key={key} className={bold ? "font-semibold" : ""}>
              <td colSpan={4} className={`${td} px-2 py-1 text-right text-xs text-gray-600 dark:text-gray-300`}>{label}</td>
              {suppliers.map((sp, s) => (
                <td key={s} colSpan={2} className={`${td} text-right tabular-nums ${key === "net" && s === lowNet ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20" : ""}`}>
                  {key === "discount" && !readOnly
                    ? <DecimalInput ariaLabel={`ส่วนลด S${s + 1}`} value={sp.discount || null} onValue={(n) => patchSupplier(s, { discount: n ?? 0 })} placeholder="0.00" className={cellInput} />
                    : key !== "discount" && !covers[s]
                    ? <span title="ยังคิดยอดตามเกรดที่เลือกไม่ได้ — ยังไม่เลือกเกรดครบทุกรายการ หรือเจ้านี้ไม่ได้เสนอราคาเกรดที่เลือก" className="px-2 text-xs font-normal text-amber-700 dark:text-amber-400">ไม่ครบ</span>
                    : key === "vat" && sp.vatMode !== "excl"
                    ? <span className="px-2 text-xs text-gray-400">{sp.vatMode === "none" ? "ไม่มี VAT" : `(รวมในราคา) ${fmtMoney(totals[s].vat)}`}</span>
                    : <span className="px-2">{fmtMoney(totals[s][key])}</span>}
                </td>
              ))}
              {!readOnly && <td className={td}></td>}
            </tr>
          ))}
          {/* โหมดผสม: ยอดที่ตกกับแต่ละเจ้าตามที่เลือกรายบรรทัด (ไม่ปันส่วนส่วนลดท้ายใบ) */}
          {mixedAll && mt && (
            <Fragment>
              <tr className="border-t border-dashed border-[#E2E8E4] dark:border-white/10">
                <td colSpan={4} className={`${td} px-2 py-1 text-right text-xs text-gray-600 dark:text-gray-300`}>ยอดที่เลือกจากเจ้านี้ (ก่อน VAT)</td>
                {suppliers.map((_, s) => (
                  <td key={s} colSpan={2} className={`${td} text-right tabular-nums`}>
                    <span className="px-2">{mt.perSupplier[s].lines > 0 ? fmtMoney(mt.perSupplier[s].subtotal) : <span className="text-gray-300 dark:text-gray-600">—</span>}</span>
                  </td>
                ))}
                {!readOnly && <td className={td}></td>}
              </tr>
              <tr className="font-semibold">
                <td colSpan={4} className={`${td} px-2 py-1 text-right text-xs text-gray-600 dark:text-gray-300`}>
                  สุทธิที่เลือก{readOnly && <span className="ml-2 text-emerald-700 dark:text-emerald-300">รวมสุทธิแบบผสม {fmtMoney(mt.grand)}</span>}
                </td>
                {suppliers.map((_, s) => (
                  <td key={s} colSpan={2} className={`${td} text-right tabular-nums ${mt.perSupplier[s].lines > 0 ? "text-emerald-700 dark:text-emerald-300" : ""}`}>
                    <span className="px-2">{mt.perSupplier[s].lines > 0 ? fmtMoney(mt.perSupplier[s].net) : <span className="font-normal text-gray-300 dark:text-gray-600">—</span>}</span>
                  </td>
                ))}
                {!readOnly && <td title="รวมสุทธิแบบผสม" className={`${td} whitespace-nowrap px-1 text-right tabular-nums text-emerald-700 dark:text-emerald-300`}>{fmtMoney(mt.grand)}</td>}
              </tr>
            </Fragment>
          )}
          {(pickedCount > 0 || gradeMode) && (
            <tr>
              <td colSpan={cols} className="px-2 py-1.5 text-[11px] text-gray-500">
                {gradeMode && covers.some((c) => !c) && <>“ไม่ครบ” = ยังไม่เลือกเกรด หรือเจ้านั้นไม่ได้เสนอราคาเกรดที่เลือก · </>}
                ส่วนลดท้ายใบไม่ถูกนำมาคิดเมื่อเลือก supplier รายบรรทัด
                {bNet != null && <> · ถ้าเลือกถูกสุดทุกแถว: <b className="text-emerald-700 dark:text-emerald-300">{fmtMoney(bNet)}</b></>}
                {!mixedAll && (gradeMode
                  ? <> · เลือกแล้ว {awardedCount}/{groups.length} รายการ — มีรายการหลายเกรด ต้องเลือกเกรดและเจ้าให้ครบทุกรายการ</>
                  : <> · เลือกรายบรรทัดแล้ว {pickedCount}/{items.length} แถว — แถวที่เหลือใช้ผู้ได้รับเลือกทั้งใบ</>)}
              </td>
            </tr>
          )}
        </tfoot>
      </table>
      </div>
      {!readOnly && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <button type="button" onClick={() => setLineSupplier(pickLowestPerLine(doc))}
            className="rounded-lg border border-[#1B8C4B] px-3 py-1 font-semibold text-[#1B8C4B] hover:bg-[#1B8C4B]/10">เลือกถูกสุดทุกแถว</button>
          <button type="button" disabled={pickedCount === 0} onClick={() => setLineSupplier(items.map(() => null))}
            className="rounded-lg border px-3 py-1 text-gray-600 dark:border-white/10 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5 disabled:opacity-40">ล้างการเลือกรายแถว</button>
          <span className="text-gray-400">{gradeMode ? `เลือกเกรด/เจ้าแล้ว ${awardedCount}/${groups.length} รายการ` : `เลือก supplier รายบรรทัดแล้ว ${pickedCount}/${items.length} แถว`}</span>
        </div>
      )}
    </div>
  )
}
