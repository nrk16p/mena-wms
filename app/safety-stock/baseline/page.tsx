"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  ArrowLeft, Database, CalendarRange, Layers, Calculator, BookOpen,
  ShieldCheck, TriangleAlert, ListChecks, HelpCircle,
} from "lucide-react"
import {
  DAYS_PER_MONTH, USAGE_LOOKBACK_MONTHS, LT_LOOKBACK_MONTHS, LT_MAX_DAYS,
  DEFAULT_WINDOW, WINDOW_MONTHS, Z_BY_SERVICE, DEFAULT_Z, WAREHOUSES, WAREHOUSE, INVENTORY_ID,
  STATUS_META, MIN_VERDICT_META, GLOSSARY, LEAD_TIME_DAYS, EXCLUDED_PRODUCT_GROUP, derive,
  type SafetyStockPayload, type Status,
} from "@/lib/safety-stock-core"

/** วันที่ตรวจสอบตัวเลขใน COVERAGE ด้านล่าง — ต้อง "แสดงคู่กับตัวเลขเสมอ" ไม่ใช่แค่เขียนไว้ในคอมเมนต์
 *  เพราะเป็นภาพนิ่ง (ข้อจำกัดข้อ 1 ของหน้านี้) ต่างจากแถบวันที่ความสดด้านบนซึ่งเป็นค่าสดจริง — ต้องแยกให้ผู้อ่านเห็นชัด */
const COVERAGE_AS_OF = "21 ส.ค. 2569"

/** ความครอบคลุมของ "นโยบายอะไหล่" ต่อคลัง (ต้องมีทั้ง min และ max พร้อมกัน ไม่รวมกลุ่ม "ยาง") ต่อ SKU ทั้งหมดของคลัง
 *  ตัวเลขจริงจากรอบซิงก์ล่าสุดที่ตรวจสอบตอนเขียนเอกสารนี้ (ดู COVERAGE_AS_OF) — เกณฑ์นี้กรองที่ layer อ่าน
 *  (lib/safety-stock.ts) ไม่ใช่ตอน build จึงไม่มี endpoint ที่คืนจำนวน SKU "ทั้งหมด" ต่อคลังตรงๆ ให้คำนวณสดจาก
 *  payload ได้ (payload ของหน้านี้เองก็ถูกกรองแล้ว) — บันทึกไว้ตรงนี้เป็นภาพนิ่ง ต้องอัปเดตเลขนี้ (และ COVERAGE_AS_OF)
 *  เองถ้าอยากได้ค่าล่าสุดเป๊ะ */
const COVERAGE: { inventoryId: string; withMinMax: number; total: number }[] = [
  { inventoryId: "4", withMinMax: 880, total: 9808 }, // ลาดกระบัง
  { inventoryId: "3", withMinMax: 368, total: 4999 }, // สระบุรี
]
const COVERAGE_TOTAL = COVERAGE.reduce((s, c) => s + c.total, 0)
const COVERAGE_WITH = COVERAGE.reduce((s, c) => s + c.withMinMax, 0)
const pct = (n: number, d: number) => Math.round((n / d) * 1000) / 10

const num = (n: number, digits = 2) => n.toLocaleString("th-TH", { maximumFractionDigits: digits })
const thaiDateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("th-TH", { day: "2-digit", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" })
    : "—"

function daysSince(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
}

const STATUS_TONE_CLASS: Record<string, string> = {
  zinc: "bg-zinc-100 text-zinc-700 dark:bg-white/10 dark:text-zinc-300",
  orange: "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  blue: "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  violet: "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
  emerald: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
}

/** สิ่งที่ทีม store ต้องทำเมื่อเจอแต่ละสถานะ — คนละคอลัมน์กับ `hint` ใน STATUS_META ซึ่งอธิบาย "ความหมาย" */
const STATUS_ACTION: Record<Status, string> = {
  out: "สั่งด่วนที่สุด — ของหมดแล้วแต่ยังมีคนเบิกใช้อยู่ หน้างานเสี่ยงหยุดรองาน",
  below_rop: "สั่งวันนี้ — คงเหลือต่ำกว่าจุดสั่งซื้อ (ROP) แล้ว รอช้าไปวันเดียวก็เสี่ยงของขาดก่อนของใหม่มาถึง",
  below_min: "ยังไม่ต้องสั่งด่วน แต่ต่ำกว่า min ที่ตั้งไว้ใน ATMS แล้ว — เฝ้าดูใกล้ชิดกว่าปกติ",
  over_max: "ตรวจว่าซื้อเกินมาจริงหรือ max ตั้งไว้ต่ำเกินความจริง — เป็นเงินจมโดยไม่จำเป็น",
  no_usage: "ทบทวนว่าควรเลิกตั้ง min/max หรือไม่ — ตั้งไว้แต่ไม่มีการเบิกเลยตลอด 12 เดือน",
  ok: "ไม่ต้องทำอะไร อยู่ในช่วงที่เหมาะสมแล้ว",
}

function Card({ icon: Icon, no, title, children }: {
  icon: React.ElementType; no?: string; title: string; children: React.ReactNode
}) {
  return (
    <div className="rounded-xl border border-gray-200 dark:border-white/8 bg-white dark:bg-[#0f1117] p-5">
      <div className="flex items-center gap-2.5 mb-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600">
          <Icon size={16} />
        </span>
        <p className="text-sm font-bold text-gray-900 dark:text-white">
          {no && <span className="text-emerald-600 mr-1.5">{no}</span>}{title}
        </p>
      </div>
      <div className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed space-y-2">{children}</div>
    </div>
  )
}

function QA({ q, a }: { q: string; a: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-gray-50 dark:bg-white/[0.03] p-3.5">
      <p className="text-[13px] font-semibold text-gray-800 dark:text-gray-200 mb-1">Q: {q}</p>
      <p className="text-[13px] text-gray-600 dark:text-gray-400 leading-relaxed">A: {a}</p>
    </div>
  )
}

/** ขั้นคำนวณเดียว — เลขซ้าย (สูตรเป็นสัญลักษณ์) เลขขวา (แทนค่าจริงจากรหัสตัวอย่าง)
 *  plain: คำอธิบายภาษาคน ดึงจาก GLOSSARY ตัวเดียวกับที่หน้า /safety-stock ใช้ (ทั้งแผงคำอธิบายตัวย่อและ tooltip
 *  หัวตาราง) — ไม่เขียนซ้ำเป็นข้อความใหม่ตรงนี้ กันความหมายเพี้ยนคนละที่ */
function FormulaStep({ no, title, formula, plain, plug, result, note }: {
  no: number; title: string; formula: string; plain?: string; plug: string; result: string; note?: string
}) {
  return (
    <div className="rounded-lg border border-gray-200 dark:border-white/8 p-3.5">
      <p className="text-[13px] font-bold text-gray-800 dark:text-gray-200 mb-1.5">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white text-[11px] font-bold mr-1.5">{no}</span>
        {title}
      </p>
      {plain && <p className="text-[12px] text-gray-600 dark:text-gray-400 mb-1.5 leading-relaxed">{plain}</p>}
      <p className="font-mono text-[12px] text-gray-500 dark:text-gray-400 mb-1">{formula}</p>
      <p className="font-mono text-[12.5px] text-gray-800 dark:text-gray-200">{plug} = <span className="font-bold text-emerald-700 dark:text-emerald-400">{result}</span></p>
      {note && <p className="text-[11.5px] text-gray-500 dark:text-gray-500 mt-1.5">{note}</p>}
    </div>
  )
}

export default function SafetyStockBaselinePage() {
  const [data, setData] = useState<SafetyStockPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/safety-stock?inventory=${INVENTORY_ID}`)
      // ตอบ 500 มาเป็น { error } ไม่มี rows — เดิม setData ทั้งก้อนแล้วหน้าพังตอน data.rows.length
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: SafetyStockPayload) => {
        if (cancelled) return
        if (Array.isArray(d?.rows)) setData(d)
        else setFailed(true)
      })
      .catch(() => { if (!cancelled) setFailed(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const win = DEFAULT_WINDOW
  const z = DEFAULT_Z

  // เลือกรหัสตัวอย่างจากข้อมูลจริง — เลือกที่ lead time มาจากรายรหัสเอง (ไม่ใช่ค่ากลางทั้งคลัง) และมีการเบิกจริง
  // ให้เห็นการคำนวณครบทุกขั้น ไม่ใช่รหัสที่ตกกรณีขอบ (edge case) ตั้งแต่ต้น
  const example = useMemo(() => {
    if (!data || data.rows.length === 0) return null
    const rows = data.rows
    const row =
      rows.find((r) => r.leadTimeSource === "sku" && r.usage[win] > 0 && r.minQty > 0 && r.stockQty > 0) ??
      rows.find((r) => r.leadTimeSource === "sku" && r.usage[win] > 0) ??
      rows.find((r) => r.usage[win] > 0) ??
      rows[0]
    // LEAD_TIME_DAYS: ส่งเวลารอของนโยบายคงที่เข้า derive() เหมือนที่หน้า /safety-stock ทำจริง — ให้ตัวอย่างคำนวณ
    // ที่นี่ตรงกับสิ่งที่ผู้ใช้เห็นจริงบนตาราง (row.leadTimeDays ยังคือค่าที่วัดได้จริง แสดงแยกไว้เป็นข้อมูลอ้างอิงด้านล่าง)
    return { row, d: derive(row, win, z, LEAD_TIME_DAYS) }
  }, [data, win, z])

  const staleDays = data?.latestMovementDate ? daysSince(data.latestMovementDate) : null
  const isStale = staleDays !== null && staleDays > 2

  return (
    <div className="p-5 md:p-6 max-w-[1400px] mx-auto">
      <Link
        href="/safety-stock"
        className="inline-flex items-center gap-1.5 text-xs text-gray-400 hover:text-emerald-600 transition-colors mb-3"
      >
        <ArrowLeft size={12} /> กลับไปหน้าจุดสั่งซื้อ
      </Link>
      <h1 className="text-xl font-semibold text-gray-900 dark:text-white mb-1">
        นิยามตัวชี้วัด — จุดสั่งซื้อ (Safety Stock)
      </h1>
      <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
        เอกสารกำกับตัวชี้วัดจุดสั่งซื้อ ครอบคลุมทั้ง 2 คลัง (ลาดกระบัง สระบุรี) — อธิบายที่มาตัวเลข สูตรคำนวณ
        และข้อจำกัดที่ต้องรู้ก่อนใช้ตัดสินใจสั่งของ
      </p>

      {/* แถบความสด — ใช้ข้อมูลจริงจาก WAREHOUSE (คลังเริ่มต้นที่หน้านี้ fetch) ให้เห็นของจริงว่าต้องเช็คแถบนี้เสมอ (ข้อจำกัด 4) */}
      {isStale && data && (
        <div className="mb-5 flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-[12.5px] font-semibold text-white">
          <TriangleAlert size={15} className="shrink-0" />
          ข้อมูลการเคลื่อนไหวล่าสุด ({WAREHOUSE}) คือ {thaiDateTime(data.latestMovementDate)} ({staleDays} วันที่แล้ว) — ก่อนตัดสินใจสั่งของ ให้ตรวจแถบนี้ที่หน้า
          {" "}<Link href="/safety-stock" className="underline">/safety-stock</Link> ก่อนเสมอ
        </div>
      )}

      {/* ── 4 การ์ดบนสุด ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 mb-5">
        <Card icon={Database} no="1." title="ที่มาของแต่ละตัวเลข">
          <p>
            <span className="font-semibold text-gray-800 dark:text-gray-200">คงเหลือ (on-hand)</span> มาจากระบบ{" "}
            <span className="font-semibold">ATMS</span> ณ เวลาที่ sync ล่าสุด — ไม่ใช่การนับของจริงในชั้นวาง
          </p>
          <p>
            <span className="font-semibold text-gray-800 dark:text-gray-200">ยอดเบิก</span> มาจาก{" "}
            <span className="font-mono text-xs">atms.stockmovement_v5</span> ย้อนหลัง {USAGE_LOOKBACK_MONTHS} เดือน
          </p>
          <p>
            <span className="font-semibold text-gray-800 dark:text-gray-200">Lead Time ที่ใช้คำนวณ SS/ROP/แนะนำสั่ง</span> เป็นค่าคงที่ตามนโยบาย{" "}
            <span className="font-semibold">{LEAD_TIME_DAYS} วัน</span> ทุกรหัสทุกคลัง — ไม่ใช่ค่าที่วัดได้จริงรายรหัสอีกต่อไป (ตั้งแต่ 2569-08)
          </p>
          <p>
            <span className="font-semibold text-gray-800 dark:text-gray-200">Lead Time ที่วัดได้จริง</span> ยังคำนวณเหมือนเดิมทุกประการ
            จากคู่ใบขอสั่งซื้อ (PR) → วันที่รับของจริงใน v5 ย้อนหลัง {LT_LOOKBACK_MONTHS} เดือน (คู่ที่ห่างกันเกิน {LT_MAX_DAYS} วันถือว่าข้อมูลเพี้ยน ตัดทิ้ง)
            แต่เก็บไว้เป็น<span className="font-semibold">ข้อมูลอ้างอิงเท่านั้น</span> — แสดงเฉพาะในหน้าต่างรายละเอียดรายรหัสที่หน้า /safety-stock
            ให้เทียบดูว่านโยบาย {LEAD_TIME_DAYS} วันตรงกับความเป็นจริงแค่ไหน
          </p>
        </Card>

        <Card icon={CalendarRange} no="2." title="รอบซิงก์ข้อมูล">
          <p>
            รันวันละครั้ง ต่อท้าย cron แจ้ง SKU ใหม่เดิม (<span className="font-mono text-xs">atms-sku-report</span>)
            เวลา 10:00 น. ไทย — หลัง pipeline <span className="font-mono text-xs">stockmovement_v5</span> เขียนเสร็จราว 09:25 น.
          </p>
          <p>
            ลำดับ: sync min/max จาก ATMS ก่อน แล้วค่อยสร้าง snapshot ต่อ — ยิงเรียงกันในการเรียกครั้งเดียว
            ไม่ยิงคู่ขนาน เพื่อไม่ให้ ATMS ล่ม (เคยวัดจริงว่ายิงถี่ทำให้ error rate พุ่งถึง 40% ใน 35 นาที)
          </p>
          <p className="text-amber-700 dark:text-amber-400 font-semibold">
            pipeline ต้นทางเคยตายเงียบมาแล้ว 2 ครั้ง — ดูแถบวันที่ด้านบนเสมอก่อนตัดสินใจ
          </p>
        </Card>

        <Card icon={Layers} no="3." title="ความครอบคลุม (นโยบายอะไหล่)">
          <p>
            ครอบคลุม <span className="font-semibold text-gray-800 dark:text-gray-200">{COVERAGE_WITH.toLocaleString()} จาก {COVERAGE_TOTAL.toLocaleString()} SKU
            ทั้ง 2 คลัง ({pct(COVERAGE_WITH, COVERAGE_TOTAL)}%)</span> — เฉพาะรหัสที่ตั้ง<span className="font-semibold">ทั้ง min และ max พร้อมกัน</span> ไว้ใน ATMS
            และไม่ใช่กลุ่ม &quot;{EXCLUDED_PRODUCT_GROUP}&quot; เป๊ะๆ (กลุ่ม &quot;เครื่องมือยาง&quot; ยังนับรวมตามปกติ — กรองเฉพาะยางรถเท่านั้น
            เพราะหน้า /tire/* มีของตัวเองแล้ว)
          </p>
          <p className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold !mt-0.5">
            ข้อมูล ณ {COVERAGE_AS_OF} — เป็นภาพนิ่ง ไม่ได้อัปเดตสดเหมือนตัวเลขอื่นในหน้านี้
          </p>
          <div className="space-y-1 text-[12.5px]">
            {COVERAGE.map((c) => {
              const w = WAREHOUSES.find((x) => x.id === c.inventoryId)
              return (
                <div key={c.inventoryId} className="flex justify-between">
                  <span>{w?.name ?? c.inventoryId}</span>
                  <span className="font-mono">{c.withMinMax.toLocaleString()} / {c.total.toLocaleString()} ({pct(c.withMinMax, c.total)}%)</span>
                </div>
              )
            })}
          </div>
        </Card>

        <Card icon={Calculator} no="4." title="สรุปสูตรย่อ">
          <p className="font-mono text-[11.5px] leading-relaxed">
            ADU = ยอดเบิก ÷ (เดือน × {DAYS_PER_MONTH.toFixed(2)})<br />
            SD วัน = SD(ยอดเบิกรายเดือน) ÷ √{DAYS_PER_MONTH.toFixed(2)}<br />
            SS = z × SD วัน × √LT<br />
            ROP = ADU × LT + SS<br />
            คงเหลือพอกี่วัน = คงเหลือ ÷ ADU<br />
            แนะนำสั่ง = 0 ถ้าไม่มีการเบิกเลย ไม่งั้นปัดขึ้น(เป้าหมาย−max(0,คงเหลือ))
          </p>
          <p className="text-[11.5px]">
            LT ในสูตรข้างต้น = ค่าคงที่ {LEAD_TIME_DAYS} วันตามนโยบาย (ไม่ใช่ค่าที่วัดได้จริงรายรหัส) — ดูรายละเอียดพร้อมตัวอย่างคำนวณจริงด้านล่าง
          </p>
        </Card>
      </div>

      {/* ── สูตรทั้ง 6 ตัว พร้อมตัวอย่างคำนวณจริง ── */}
      <div className="rounded-xl border border-gray-200 dark:border-white/8 bg-white dark:bg-[#0f1117] p-5 mb-5">
        <div className="flex items-center gap-2.5 mb-1">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600">
            <BookOpen size={16} />
          </span>
          <p className="text-sm font-bold text-gray-900 dark:text-white">สูตรทั้ง 6 ตัว พร้อมตัวอย่างคำนวณจริง</p>
        </div>
        <p className="text-xs text-gray-500 mb-4 pl-[42px]">
          เดินสูตรทีละขั้นด้วยรหัสจริงจาก{WAREHOUSE} หน้าต่างเวลา {WINDOW_MONTHS[win]} เดือน (ค่าเริ่มต้น) service level 95%
          (z = {Z_BY_SERVICE[95]}) — ตัวเลขทุกตัวคำนวณสดจากฟังก์ชันเดียวกับที่หน้า /safety-stock ใช้จริง
        </p>

        {loading && !example && <p className="text-sm text-gray-400 pl-[42px]">กำลังดึงตัวอย่างจากข้อมูลจริง...</p>}
        {!loading && !example && (
          <p className="text-sm text-gray-400 pl-[42px]">
            {failed ? "ดึงตัวอย่างจากข้อมูลจริงไม่สำเร็จ ลองรีเฟรชหน้านี้อีกครั้ง" : "ยังไม่มีรายการให้ใช้เป็นตัวอย่าง"}
          </p>
        )}

        {example && (
          <>
            <div className="mb-4 pl-[42px] flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-mono text-sm font-bold text-gray-900 dark:text-white">{example.row.code}</span>
              <span className="text-sm text-gray-700 dark:text-gray-300">{example.row.name}</span>
              <span className="text-xs text-gray-400">
                {example.row.group} · หน่วย {example.row.unit} · min {num(example.row.minQty)} · max {num(example.row.maxQty)} · คงเหลือ {num(example.row.stockQty)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              <FormulaStep
                no={1}
                title="ADU — ยอดเบิกเฉลี่ยต่อวัน"
                plain={GLOSSARY.adu.desc}
                formula="ADU = ยอดเบิกรวมในหน้าต่าง ÷ (จำนวนเดือน × 365/12)"
                plug={`${num(example.row.usage[win])} ${example.row.unit} ÷ (${WINDOW_MONTHS[win]} × ${DAYS_PER_MONTH.toFixed(2)})`}
                result={`${num(example.d.adu, 3)} ${example.row.unit}/วัน`}
              />
              <FormulaStep
                no={2}
                title="SD รายวัน — ความผันผวนของการเบิก"
                plain={GLOSSARY.sd.desc}
                formula="SD วัน = SD(ยอดเบิกรายเดือน) ÷ √(365/12)"
                plug={`SD ของยอดเบิก ${WINDOW_MONTHS[win]} เดือนล่าสุด ÷ √${DAYS_PER_MONTH.toFixed(2)}`}
                result={`${num(example.d.sdDaily, 3)} ${example.row.unit}/วัน`}
                note="ใช้ SD ของยอดรายเดือนแล้วแปลงเป็นรายวัน — ถ้าใช้รายวันตรงๆ วันที่ไม่มีการเบิกจะทำให้ SD บวมเกินจริง"
              />
              <FormulaStep
                no={3}
                title="Safety Stock (SS) — สต๊อกกันชน"
                plain={GLOSSARY.ss.desc}
                formula="SS = z × SD วัน × √LT"
                plug={`${Z_BY_SERVICE[95]} × ${num(example.d.sdDaily, 3)} × √${LEAD_TIME_DAYS}`}
                result={`${num(example.d.safetyStock)} ${example.row.unit}`}
                note={`LT = ${LEAD_TIME_DAYS} วัน (ค่าคงที่ตามนโยบาย) — รหัสนี้วัดเวลารอของจริงได้ ${example.row.leadTimeDays} วัน (${example.row.leadTimeSource === "sku" ? `รายรหัส ${example.row.leadTimeSamples} ครั้ง` : example.row.leadTimeSource === "group" ? "ค่ากลางกลุ่มสินค้า" : "ค่ากลางทั้งคลัง"}) — ดูหัวข้อ "เวลารอของ" ด้านล่างประกอบ`}
              />
              <FormulaStep
                no={4}
                title="จุดสั่งซื้อ (ROP)"
                plain={GLOSSARY.rop.desc}
                formula="ROP = ADU × LT + SS"
                plug={`${num(example.d.adu, 3)} × ${LEAD_TIME_DAYS} + ${num(example.d.safetyStock)}`}
                result={`${num(example.d.reorderPoint)} ${example.row.unit}`}
              />
              <FormulaStep
                no={5}
                title="คงเหลือพอใช้อีกกี่วัน"
                plain={GLOSSARY.dos.desc}
                formula="Days of Supply = คงเหลือ ÷ ADU"
                plug={`${num(example.row.stockQty)} ÷ ${num(example.d.adu, 3)}`}
                result={example.d.daysOfSupply === null ? "คำนวณไม่ได้ (ไม่มีการเบิก)" : `${num(example.d.daysOfSupply)} วัน`}
              />
              <FormulaStep
                no={6}
                title="ปริมาณแนะนำให้สั่ง"
                plain={GLOSSARY.suggestQty.desc}
                formula="แนะนำสั่ง = 0 ถ้าไม่มีการเบิกเลย · ไม่งั้น ปัดขึ้น(เป้าหมาย − max(0,คงเหลือ)), เป้าหมาย = max(max ที่ตั้งไว้, ROP) ถ้าตั้ง max ไว้ ไม่งั้น ROP + ADU×LT"
                plug={`เป้าหมาย ${num(example.row.maxQty > 0 ? Math.max(example.row.maxQty, example.d.reorderPoint) : example.d.reorderPoint + example.d.adu * LEAD_TIME_DAYS)} − คงเหลือ ${num(Math.max(0, example.row.stockQty))}`}
                result={`${num(example.d.suggestQty)} ${example.row.unit}`}
                note="ไม่มีการเบิกใน 12 เดือน (no_usage) ต้องเป็น 0 เสมอ ไม่ว่า ROP จะคำนวณออกมาเท่าไหร่ · ถ้า max ที่ตั้งไว้ต่ำกว่า ROP ที่คำนวณได้จริง ใช้ ROP เป็นเป้าหมายแทน max — ไม่งั้นสั่งแค่ถึง max ก็ยังต่ำกว่าจุดสั่งซื้ออยู่ดี พรุ่งนี้ก็ต้องสั่งซ้ำ"
              />
            </div>

            <p className="mt-3 pl-[42px] text-[12px] text-gray-500">
              สรุปรหัสนี้: สถานะ <span className="font-semibold text-gray-700 dark:text-gray-300">{STATUS_META.find((s) => s.key === example.d.status)?.th}</span> ·
              ตรวจ min <span className="font-semibold text-gray-700 dark:text-gray-300">{MIN_VERDICT_META[example.d.minVerdict].th}</span> ·
              เวลารอของที่ใช้คำนวณจริง: {LEAD_TIME_DAYS} วัน (นโยบายคงที่) · เวลารอของจริงที่วัดได้ (อ้างอิง): {example.row.leadTimeDays} วัน
              ({example.row.leadTimeSource === "sku" ? `รายรหัส ${example.row.leadTimeSamples} ครั้ง` : example.row.leadTimeSource === "group" ? "ค่ากลางกลุ่มสินค้า" : "ค่ากลางทั้งคลัง"})
            </p>
          </>
        )}
      </div>

      {/* ── ตารางสถานะ 6 แบบ ── */}
      <div className="rounded-xl border border-gray-200 dark:border-white/8 bg-white dark:bg-[#0f1117] p-5 mb-5">
        <div className="flex items-center gap-2.5 mb-1">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600">
            <Layers size={16} />
          </span>
          <p className="text-sm font-bold text-gray-900 dark:text-white">ตารางสถานะ 6 แบบ</p>
        </div>
        <p className="text-xs text-gray-500 mb-4 pl-[42px]">
          เรียงตามความเร่งด่วนที่ทีม store ต้องลงมือ — ใช้ชุดเดียวกันทั้งตาราง ตัวกรอง และการ์ดสรุปที่หน้า /safety-stock
        </p>
        <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-white/8">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="bg-gray-50 dark:bg-white/[0.03] text-left">
                <th className="px-3 py-2 font-bold text-gray-700 dark:text-gray-300 whitespace-nowrap">สถานะ</th>
                <th className="px-3 py-2 font-bold text-gray-700 dark:text-gray-300">ความหมาย</th>
                <th className="px-3 py-2 font-bold text-gray-700 dark:text-gray-300">ต้องทำอะไร</th>
              </tr>
            </thead>
            <tbody className="text-gray-600 dark:text-gray-400">
              {STATUS_META.map((s, i) => (
                <tr key={s.key} className="border-t border-gray-100 dark:border-white/5 align-top">
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-bold ${STATUS_TONE_CLASS[s.tone]}`}>
                      {i + 1}. {s.th}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 leading-relaxed min-w-[220px]">{s.hint}</td>
                  <td className="px-3 py-2.5 leading-relaxed min-w-[260px] font-medium text-gray-700 dark:text-gray-300">{STATUS_ACTION[s.key]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── ทำไม no_usage ต้องมาก่อน ── */}
      <div className="rounded-xl border border-gray-200 dark:border-white/8 bg-white dark:bg-[#0f1117] p-5 mb-5">
        <div className="flex items-center gap-2.5 mb-4">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600">
            <ListChecks size={16} />
          </span>
          <p className="text-sm font-bold text-gray-900 dark:text-white">ทำไม &quot;ตั้งไว้แต่ไม่ใช้&quot; (no_usage) ต้องเช็คก่อนเสมอ</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <QA
            q="ทำไมเช็คก่อนสถานะอื่นทั้งหมด ?"
            a="ADU, SD, Safety Stock และ ROP ทุกตัวคำนวณจากยอดเบิกทั้งสิ้น — ถ้ารหัสไหนไม่มีการเบิกเลยใน 12 เดือน ตัวเลขเหล่านี้เป็นศูนย์หมด ปล่อยให้ไหลไปเช็คเงื่อนไขอื่นก่อนจะทำให้ตกไปติด below_min ผิดที่ทันที"
          />
          <QA
            q="ปนกันแล้วเป็นปัญหาอย่างไร ?"
            a={<>&quot;ต่ำกว่า min&quot; บอกให้ <span className="font-semibold">สั่งของเพิ่ม</span> ส่วน &quot;ตั้งไว้แต่ไม่ใช้&quot; บอกให้ <span className="font-semibold">พิจารณาเลิกตั้ง min/max</span> — เป็นการกระทำคนละทางกันโดยสิ้นเชิง ถ้าปนกันทีมจัดซื้ออาจสั่งของที่ไม่มีใครใช้เข้าคลังเพิ่มโดยไม่รู้ตัว</>}
          />
        </div>
      </div>

      {/* ── ตรวจ min (bonus) ── */}
      <div className="rounded-xl border border-gray-200 dark:border-white/8 bg-white dark:bg-[#0f1117] p-5 mb-5">
        <div className="flex items-center gap-2.5 mb-4">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600">
            <HelpCircle size={16} />
          </span>
          <p className="text-sm font-bold text-gray-900 dark:text-white">คอลัมน์ &quot;ตรวจ min&quot; คืออะไร</p>
        </div>
        <p className="text-xs text-gray-500 mb-3">
          เทียบ min ที่ตั้งไว้ใน ATMS กับ ROP ที่คำนวณได้ — ช่วยดูว่า min เดิมยังเหมาะกับพฤติกรรมการเบิกปัจจุบันหรือไม่
        </p>
        <p className="text-[11.5px] text-emerald-700 dark:text-emerald-400 font-semibold mb-3">
          หน้านี้ (/safety-stock) ตัดสิน &quot;ตรวจ min&quot; ด้วยเวลารอของนโยบายคงที่ {LEAD_TIME_DAYS} วันเสมอ — จึงได้ผลตรวจจริง
          (min ต่ำไป / min สูงไป / เหมาะสม) ครบทุกรหัสที่มี min และมีการเบิก ไม่มีกรณี &quot;ประเมินไม่ได้เพราะ lead time เป็นค่ากลางทั้งคลัง&quot; อีกต่อไป
          — เหลือ &quot;ประเมินไม่ได้&quot; เฉพาะรหัสที่ไม่ได้ตั้ง min หรือไม่มีการเบิกเลยเท่านั้น (หน้า /tire/* ยังใช้เวลารอของที่วัดได้จริงตัดสิน
          จึงยังมีกรณีค่ากลางทั้งคลังอยู่)
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {(Object.keys(MIN_VERDICT_META) as (keyof typeof MIN_VERDICT_META)[]).map((k) => (
            <div key={k} className="rounded-lg bg-gray-50 dark:bg-white/[0.03] p-3">
              <p className="text-[12.5px] font-bold text-gray-800 dark:text-gray-200">{MIN_VERDICT_META[k].th}</p>
              <p className="text-[11.5px] text-gray-500 mt-0.5 leading-relaxed">{MIN_VERDICT_META[k].hint}</p>
            </div>
          ))}
        </div>
      </div>

      {/* ── อภิธานศัพท์ย่อ — ใช้ GLOSSARY ชุดเดียวกับแผงคำอธิบายตัวย่อและ tooltip หัวตารางที่หน้า /safety-stock ── */}
      <div className="rounded-xl border border-gray-200 dark:border-white/8 bg-white dark:bg-[#0f1117] p-5 mb-5">
        <div className="flex items-center gap-2.5 mb-4">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600">
            <BookOpen size={16} />
          </span>
          <p className="text-sm font-bold text-gray-900 dark:text-white">อภิธานศัพท์ย่อ</p>
        </div>
        <p className="text-xs text-gray-500 mb-4 pl-[42px]">
          นิยามเดียวกับที่หน้า /safety-stock ใช้ (แผง &quot;คำอธิบายตัวย่อ&quot; และ tooltip หัวตาราง) เขียนเป็นภาษาคน ไม่ใช่พีชคณิต
          (สูตรอยู่ด้านบน) — ใช้ได้ทั้งหน้า /safety-stock และหน้า /tire/* จึงไม่ผูกกับตัวเลข {LEAD_TIME_DAYS} วันโดยตรง
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {(Object.keys(GLOSSARY) as (keyof typeof GLOSSARY)[]).map((k) => (
            <div key={k} className="rounded-lg bg-gray-50 dark:bg-white/[0.03] p-3">
              <p className="text-[12.5px] font-bold text-gray-800 dark:text-gray-200">{GLOSSARY[k].label}</p>
              <p className="text-[11.5px] text-gray-500 mt-0.5 leading-relaxed">{GLOSSARY[k].desc}</p>
            </div>
          ))}
        </div>
      </div>

      {/* ── ข้อจำกัดที่ต้องบอกตรงๆ ── */}
      <div className="rounded-xl border border-dashed border-amber-400/50 bg-amber-50/50 dark:bg-amber-500/5 p-5">
        <div className="flex items-center gap-2.5 mb-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-white">
            <ShieldCheck size={16} />
          </span>
          <p className="text-sm font-bold text-gray-900 dark:text-white">ข้อจำกัดที่ต้องบอกตรงๆ</p>
        </div>
        <ul className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed space-y-3 list-disc pl-5">
          <li>
            <span className="font-semibold">ครอบคลุมเฉพาะบางส่วนของ SKU แต่ละคลัง</span>{" "}
            (<span className="font-semibold">ข้อมูล ณ {COVERAGE_AS_OF}</span> — เป็นภาพนิ่ง ไม่ใช่ตัวเลขสด) — รวมทั้ง 2 คลัง{" "}
            {COVERAGE_WITH.toLocaleString()} จาก {COVERAGE_TOTAL.toLocaleString()} SKU (≈{pct(COVERAGE_WITH, COVERAGE_TOTAL)}%):{" "}
            {COVERAGE.map((c, i) => {
              const w = WAREHOUSES.find((x) => x.id === c.inventoryId)
              return (
                <span key={c.inventoryId}>
                  {i > 0 && " · "}
                  {w?.name ?? c.inventoryId} {c.withMinMax.toLocaleString()}/{c.total.toLocaleString()} ({pct(c.withMinMax, c.total)}%)
                </span>
              )
            })}{" "}
            — ต้องตั้ง<span className="font-semibold">ทั้ง min และ max พร้อมกัน</span> ใน ATMS และไม่ใช่กลุ่ม &quot;{EXCLUDED_PRODUCT_GROUP}&quot; เป๊ะๆ
            (กลุ่ม &quot;เครื่องมือยาง&quot; ยังนับรวม — ยางรถมีหน้า /tire/{"{branch}"}/stock-tire ของตัวเองแล้ว) ส่วนที่เหลือยังไม่เข้าเกณฑ์นี้จึง
            <span className="font-semibold">ไม่ปรากฏในหน้านี้เลย</span> ไม่ใช่ว่าไม่มีปัญหา
          </li>
          <li>
            <span className="font-semibold">สูตร SS/ROP/แนะนำสั่งใช้เวลารอของนโยบายคงที่ {LEAD_TIME_DAYS} วันทุกรายการ</span> ไม่ใช่ค่าที่วัดได้จริงรายรหัส
            (ตั้งแต่ 2569-08) — เวลารอของจริงที่วัดได้จากคู่ PR→รับของยังคำนวณเหมือนเดิมและเก็บไว้เป็น<span className="font-semibold">ข้อมูลอ้างอิง</span>
            {" "}แสดงเฉพาะในหน้าต่างรายละเอียดรายรหัส (&quot;เวลารอของจริงที่วัดได้ (อ้างอิง)&quot;) ใช้เทียบดูว่านโยบาย {LEAD_TIME_DAYS} วันตรงกับความเป็นจริงแค่ไหน
            — ถ้าต่างกันมากในหลายรหัส ควรทบทวนตัวเลขนโยบายนี้
          </li>
          <li>
            <span className="font-semibold">ยอดคงเหลือเป็นตัวเลขจาก ATMS ณ เวลาที่ sync</span> ไม่ใช่การนับของจริงในชั้นวาง —
            ถ้าของหน้างานกับตัวเลขในระบบไม่ตรงกัน ให้เชื่อของจริงและแจ้งปรับปรุงข้อมูลใน ATMS
          </li>
          <li>
            <span className="font-semibold">ข้อมูลการเคลื่อนไหวอัปเดตวันละครั้ง</span> และ pipeline ต้นทาง (
            <span className="font-mono text-xs">stockmovement_v5</span>) เคยตายเงียบมาแล้ว 2 ครั้ง —{" "}
            <span className="font-semibold">ให้ดูแถบวันที่ที่หน้า /safety-stock เสมอ</span> ก่อนใช้ตัวเลขตัดสินใจสั่งของ
          </li>
        </ul>
      </div>
    </div>
  )
}
