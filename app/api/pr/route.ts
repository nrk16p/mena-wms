import { NextRequest, NextResponse } from "next/server"
import type { Db, MongoClient } from "mongodb"
import clientPromise from "@/lib/mongo"
import { isPrClosed } from "@/lib/safety-stock-core"
import { sharedCache, CACHE_TAGS } from "@/lib/shared-cache"
import { parseRunTime, REFRESH_COUNTED_PIPELINES } from "@/lib/pr-refresh"
import {
  prListCacheKey, runMarker, fleetPairs, bkkToday,
  PR_LIST_FRESH_MS, PR_LIST_MAX_STALE_MS, PR_FLEET_KEY, PR_FLEET_FRESH_MS, PR_FLEET_MAX_STALE_MS,
} from "@/lib/pr-list-cache"

export const dynamic = "force-dynamic"

const PR_KEY = "ใบขอสั่งซื้อ (PR)"
const PO_KEY = "รหัส"

type Doc = Record<string, unknown>
const s = (v: unknown) => (v == null ? "" : String(v)).trim()

// PO ที่ถูกยกเลิก — ไม่นับในทุกการคำนวณ (ยอด/เทียบรายการ/สถานะ) แต่ยังแสดงใน detail
const isCancelledPo = (po: Doc) => s(po["สถานะการรับสินค้า"]).includes("ยกเลิก")
const round2 = (n: number) => Math.round(n * 100) / 100

const nn = (v: unknown) => Number(v) || 0

// "DD/MM/YYYY" → "YYYY-MM-DD" (ปี ค.ศ.)
function toISO(d: string): string {
  const m = d.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : ""
}

// เทียบ line item PR↔PO → ครบไหม (ทุก SKU ใน PR มีใน PO + จำนวน/ยอดตรง; เผื่อ VAT 7%)
function itemsComplete(prItems: Doc[], poItems: Doc[]): { hasItems: boolean; complete: boolean } {
  const group = (arr: Doc[]) => {
    const m = new Map<string, { qty: number; total: number }>()
    for (const it of arr) {
      const k = s(it.sku) || s(it.name)
      if (!k) continue
      const c = m.get(k) ?? { qty: 0, total: 0 }
      c.qty += nn(it.amount); c.total += nn(it.total)
      m.set(k, c)
    }
    return m
  }
  const P = group(prItems), O = group(poItems)
  if (P.size === 0 && O.size === 0) return { hasItems: false, complete: false }
  for (const [sku, p] of P) {
    const o = O.get(sku)
    if (!o) return { hasItems: true, complete: false }               // ขาดใน PO
    const qtyMatch = Math.abs(p.qty - o.qty) < 0.001
    // ยอด: PO ถูกกว่า/เท่ากับ PR(+VAT 7%) = ครบ · ไม่ครบเฉพาะ PO แพงกว่าที่คาด
    const amountOk = o.total <= p.total * 1.07 + 0.05
    if (!qtyMatch || !amountOk) return { hasItems: true, complete: false }
  }
  return { hasItems: true, complete: true }
}

// กฎ VAT ของ PR ตามคลัง/สาขา:
//  incl = PR ราคารวม VAT อยู่แล้ว → คาดว่า PR = PO        (DIST, สระบุรี)
//  excl = PR ราคาไม่รวม VAT (ที่เหลือทุกสาขา) → คาดว่า PO = PR×1.07
function vatRule(warehouse: string): "incl" | "excl" {
  if (/สระบุรี|DIST/i.test(warehouse)) return "incl"
  return "excl"
}

// เกณฑ์ผ่อนปรนการปัดเศษ PR↔PO (บาท) — ATMS คิดยอด PO ย้อนจากราคาเสนอที่เป็นเลขกลม
// เช่น เสนอ 142,500 รวม VAT → ถอด VAT ได้ฐาน 133,177.57 ขณะที่ PR = 4,439.25 × 30 = 133,177.50
// ฐานภาษีจึงเพี้ยนตั้งแต่ระดับสตางค์ถึงหลักบาท เกิดทั้งสาขา incl และ excl
// วัดจริง ก.ค.–ก.ย. 2569: ส่วนต่างจากการปัดเศษกระจุกอยู่ ≤ 1 บาท ส่วนที่ต่างกันจริงกระโดดไป > 5 บาท
const AMOUNT_TOLERANCE = 1

// ความสัมพันธ์ยอดจริง PR↔PO — เลือกความสัมพันธ์ที่ "ใกล้กว่า" เพื่อไม่ให้ใบยอดน้อย
// (PR ≤ ~14 บาท ที่ VAT ไม่ถึง 1 บาท) ถูกตัดสินเป็น eq ทั้งที่จริงเป็น po7
function relationOf(prTotal: number, poTotal: number): "eq" | "po7" | "other" {
  const dEq  = Math.abs(poTotal - prTotal)          // เท่ากัน
  const dVat = Math.abs(poTotal - prTotal * 1.07)   // PO = PR + VAT 7%
  if (Math.min(dEq, dVat) > AMOUNT_TOLERANCE) return "other"
  return dEq <= dVat ? "eq" : "po7"
}

// สถานะสรุป: ถูกต้องตามกฎสาขา (ok) / ผิดปกติ (anomaly) / ยังไม่มี PO (no_po)
function statusOf(rule: "incl" | "excl", rel: "eq" | "po7" | "other", poCount: number): "ok" | "anomaly" | "no_po" {
  if (poCount === 0) return "no_po"
  if (rule === "incl") return rel === "eq"  ? "ok" : "anomaly"
  return rel === "po7" ? "ok" : "anomaly"   // excl
}

// เบอร์รถต่อทะเบียน — logic เดียวกับฟอร์มซ่อม: vehicle_daily (snapshot ล่าสุด 1 แถว/คัน)
// เป็นหลัก · vehiclemaster เป็น fallback สำหรับรถที่ไม่อยู่ใน daily
// สแกนทั้งสอง collection ทุกครั้งเปลืองเปล่า — ข้อมูลอ้างอิงขยับช้า แคชแยก 1 ชม. (ไม่ผูก tag)
async function fleetByPlateMap(db: Db): Promise<Map<string, string>> {
  const pairs = await sharedCache.get({
    key: PR_FLEET_KEY,
    freshMs: PR_FLEET_FRESH_MS,
    maxStaleMs: PR_FLEET_MAX_STALE_MS,
    load: async () => {
      const [vmDocs, vdDocs] = await Promise.all([
        db.collection("vehiclemaster").find({}).project({ "ทะเบียน": 1, "เลขรถ": 1, _id: 0 }).toArray() as Promise<Doc[]>,
        db.collection("vehicle_daily").find({}).project({ "ทะเบียน": 1, "เบอร์รถ": 1, _id: 0 }).toArray() as Promise<Doc[]>,
      ])
      return fleetPairs(vmDocs, vdDocs)
    },
  })
  return new Map(pairs)
}

// GET /api/pr — PR ที่อนุมัติแล้ว (is approved = true) แต่ยังไม่มี DD (ไม่มีการรับของ)
// join: PR → PO (ใบขอสั่งซื้อ (PR)) → DD (deposit_header.purchase_order)
// แคชผลทั้งก้อน (~1 MB) ร่วมทุก instance — key = ตัวกรอง + วันนี้ + run ล่าสุดของ pipeline (ดู lib/pr-list-cache.ts)
// คนแก้วันส่งที่ /api/pr/track → ล้าง tag "pr" ทันที
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = req.nextUrl
    const q         = searchParams.get("q")?.trim()         ?? ""
    const warehouse = searchParams.get("warehouse")?.trim() ?? ""
    const dept      = searchParams.get("dept")?.trim()      ?? ""
    // ~1,550 PR อนุมัติ/เดือน · หลัง backfill 25/08/2026 มีปี 2568 ครบด้วย (29,661 ใบ ม.ค.68–ส.ค.69)
    // 5000 จึงไม่ใช่ "ทั้งหมด" อีกแล้ว แต่เรียงวันที่ใหม่สุดก่อน หน้าแรกจึงยังเป็นของล่าสุดเหมือนเดิม
    // และช่องค้นหากรองใน $match ก่อน sort ใบเก่าจึงยังค้นเจอ — เพิ่ม limit ได้ถึง 10000 ถ้าต้องการ
    // limit ที่ไม่ใช่ตัวเลข (เช่น ?limit=abc) เคยกลายเป็น NaN แล้ว $limit พังทั้งหน้า → ใช้ค่าตั้งต้น
    const limitRaw  = parseInt(searchParams.get("limit") ?? "5000", 10)
    const limit     = Math.min(Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 5000, 10000)

    const client = await clientPromise
    const db     = client.db("atms")

    // ข้อมูลอัปเดตล่าสุด (จาก pipeline run-log) — อ่านสดทุก request เหมือนเดิม และใช้เป็นส่วนหนึ่งของ key
    let run: Doc | null = null
    try {
      run = await db.collection("procurement_runs").find({}).sort({ created_at: -1 }).limit(1).next() as Doc | null
    } catch { /* ไม่มีก็ข้าม */ }
    const todayBKK = bkkToday(Date.now())  // วันนี้ (Asia/Bangkok)

    const body = await sharedCache.get({
      key: prListCacheKey({ q, warehouse, dept, limit, todayBKK, run: runMarker(run) }),
      tags: [CACHE_TAGS.pr],
      freshMs: PR_LIST_FRESH_MS,
      maxStaleMs: PR_LIST_MAX_STALE_MS,
      load: () => buildPrList(client, db, { q, warehouse, dept, limit, todayBKK, run }),
    })
    return NextResponse.json(body)
  } catch (err) {
    console.error(err)
    return NextResponse.json({ error: String(err) }, { status: 500 })
  }
}

async function buildPrList(
  client: MongoClient, db: Db,
  { q, warehouse, dept, limit, todayBKK, run }: { q: string; warehouse: string; dept: string; limit: number; todayBKK: string; run: Doc | null },
) {
  const prCol  = db.collection("purchase_requests")
  const poCol  = db.collection("purchase_orders")
  const ddCol  = db.collection("deposit_header")

  // 1) PR ที่อนุมัติแล้ว + ตัวกรอง
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prFilter: Record<string, any> = { "is approved": true }
  if (warehouse) prFilter["คลังสินค้า"] = warehouse
  if (dept)      prFilter["แผนก"]       = dept
  if (q) {
    // escape อักขระพิเศษก่อนทำ regex — เดิมช่องที่ใช้ q ดิบ พิมพ์ "(" หรือ "[" แล้ว Mongo ตอบ 500
    const rxq = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const or: Record<string, any>[] = [
      { [PR_KEY]:      rxq },
      { "ทะเบียน":     rxq },
      { "ผู้ขอซื้อ":    rxq },
      { "หมายเหตุ":    rxq },
      { "คลังสินค้า":   rxq },
      { "แผนก":        rxq },
    ]
    // ค้นด้วย "เบอร์รถ" — PR เก็บแค่ทะเบียน จึงแปลงเบอร์รถ → ทะเบียนก่อน
    // logic เดียวกับฟอร์มซ่อม: vehicle_daily (snapshot ล่าสุด) เป็นหลัก + vehiclemaster เผื่อรถเก่า
    const [platesDaily, platesVm] = await Promise.all([
      db.collection("vehicle_daily").distinct("ทะเบียน", { "เบอร์รถ": rxq }) as Promise<unknown[]>,
      db.collection("vehiclemaster").distinct("ทะเบียน", { "เลขรถ": rxq }) as Promise<unknown[]>,
    ])
    const plateList = [...new Set([...platesDaily, ...platesVm].map(s).filter(Boolean))].slice(0, 300)
    if (plateList.length) or.push({ "ทะเบียน": { $in: plateList } })
    prFilter["$or"] = or
  }

  // เรียง "ล่าสุดก่อน" ต้องแปลง วันที่ (DD/MM/YYYY) เป็น date จริงก่อน — sort ตรง ๆ บน string
  // จะเรียงตามวันของเดือนก่อน (31/07 มาก่อน 04/08) ทำให้ PR ล่าสุด/บางใบหลุด limit
  const prs = await prCol.aggregate([
    { $match: prFilter },
    { $addFields: { _sortDate: { $dateFromString: { dateString: "$วันที่", format: "%d/%m/%Y", onError: null } } } },
    { $sort: { _sortDate: -1, _id: -1 } },
    { $limit: limit },
    { $unset: "_sortDate" },
  ]).toArray() as Doc[]
  const prCodes = prs.map((p) => s(p[PR_KEY])).filter(Boolean)

  // 2) PO ของ PR เหล่านี้ → map pr → [po], po → received status
  const pos = prCodes.length
    ? await poCol.find({ [PR_KEY]: { $in: prCodes } }).project({ [PO_KEY]: 1, [PR_KEY]: 1, "สถานะการรับสินค้า": 1, "ซัพพลายเออร์": 1, "รวม": 1, "วันที่": 1, "กำหนดส่งสินค้า": 1, "ผู้ใช้งาน": 1, "approver": 1, _id: 0 }).toArray() as Doc[]
    : []
  const posByPr = new Map<string, Doc[]>()
  const allPoCodes: string[] = []
  for (const po of pos) {
    const pr = s(po[PR_KEY]); const code = s(po[PO_KEY])
    if (!pr) continue
    if (!posByPr.has(pr)) posByPr.set(pr, [])
    posByPr.get(pr)!.push(po)
    if (code) allPoCodes.push(code)
  }

  // 3) DD ที่อ้าง PO เหล่านี้ → เซ็ตของ po ที่มีการรับของแล้ว
  const ddPoCodes = allPoCodes.length
    ? await ddCol.distinct("purchase_order", { purchase_order: { $in: allPoCodes } }) as string[]
    : []
  const receivedPo = new Set(ddPoCodes.map(s).filter(Boolean))

  // 3.4) เบอร์รถต่อทะเบียน (แคชแยก — ดู fleetByPlateMap)
  const fleetByPlate = await fleetByPlateMap(db)

  // 3.5) ข้อมูลติดตาม (master_data.pr_tracking) — วันกำหนดส่งที่ผู้ใช้กรอก
  const trackDocs = prCodes.length
    ? await client.db("master_data").collection("pr_tracking").find({ prCode: { $in: prCodes } }).toArray() as Doc[]
    : []
  const trackByPr = new Map(trackDocs.map((t) => [s(t.prCode), t]))

  // 3.6) line items (detail_id สำหรับลิงก์ + เทียบความครบราย SKU)
  const prItemDocs = prCodes.length
    ? await db.collection("purchase_request_items").find({ pr_code: { $in: prCodes } }).project({ pr_code: 1, detail_id: 1, sku: 1, name: 1, amount: 1, total: 1, _id: 0 }).toArray() as Doc[]
    : []
  const prDetailId = new Map<string, string>()
  const prItemsByPr = new Map<string, Doc[]>()
  for (const d of prItemDocs) {
    const c = s(d.pr_code); if (!c) continue
    if (!prDetailId.has(c)) prDetailId.set(c, s(d.detail_id))
    if (!prItemsByPr.has(c)) prItemsByPr.set(c, [])
    prItemsByPr.get(c)!.push(d)
  }
  const poItemDocs = allPoCodes.length
    ? await db.collection("purchase_order_items").find({ po_code: { $in: allPoCodes } }).project({ po_code: 1, detail_id: 1, sku: 1, name: 1, amount: 1, total: 1, _id: 0 }).toArray() as Doc[]
    : []
  const poDetailId = new Map<string, string>()
  const poItemsByPo = new Map<string, Doc[]>()
  for (const d of poItemDocs) {
    const c = s(d.po_code); if (!c) continue
    if (!poDetailId.has(c)) poDetailId.set(c, s(d.detail_id))
    if (!poItemsByPo.has(c)) poItemsByPo.set(c, [])
    poItemsByPo.get(c)!.push(d)
  }

  // 4) เก็บเฉพาะ PR ที่ยัง "รับของไม่ครบ" — จบงานก็ต่อเมื่อ PO ที่ไม่ยกเลิกทุกใบมี DD แล้ว
  //    และไม่มีใบไหนค้างรับ (PO ใบเดียวรับได้หลายรอบ DD เกิดตั้งแต่รับรายการแรก — ดู isPoOutstanding)
  //    (PR ที่ยังไม่มี PO / PO ถูกยกเลิกหมด ยังอยู่ในหน้า = งานค้างที่จัดซื้อ)
  const rows = prs
    .map((p) => {
      const pr = s(p[PR_KEY])
      const myPos = posByPr.get(pr) ?? []
      const activePos = myPos.filter((po) => !isCancelledPo(po))
      const allReceived = isPrClosed(
        activePos.map((po) => ({ code: s(po[PO_KEY]), receiveStatus: s(po["สถานะการรับสินค้า"]) })),
        (code) => receivedPo.has(code),
      )
      return { p, pr, myPos, activePos, allReceived }
    })
    .filter((r) => !r.allReceived)
    .map(({ p, pr, myPos, activePos }) => {
      const warehouse = s(p["คลังสินค้า"])
      const prTotal = typeof p["รวม"] === "number" ? (p["รวม"] as number) : Number(p["รวม"]) || 0
      const poTotal = round2(activePos.reduce((a, po) => a + (Number(po["รวม"]) || 0), 0))
      const rule = vatRule(warehouse)
      const rel  = relationOf(prTotal, poTotal)
      const cmp  = statusOf(rule, rel, activePos.length)

      // ── ติดตามสินค้า ──
      // วันกำหนดส่งตั้งต้นจาก PO (เอาวันเร็วสุด) แล้วให้ manual override
      const poDues = activePos.map((po) => toISO(s(po["กำหนดส่งสินค้า"]))).filter(Boolean).sort()
      const poDue  = poDues[0] || ""
      const tr = trackByPr.get(pr)
      const manualDue = tr ? s(tr.expectedDelivery) : ""
      const expectedDelivery = manualDue || poDue
      const expectedSource: "manual" | "po" | "none" = manualDue ? "manual" : (poDue ? "po" : "none")
      // สถานะติดตาม: pr (ยังไม่มี PO ใช้งานได้) → po (มี PO) → waiting (มีวันกำหนดส่งแล้ว)
      const track: "pr" | "po" | "waiting" = activePos.length === 0 ? "pr" : (expectedDelivery ? "waiting" : "po")
      // เทียบวันกำหนดส่งกับวันนี้ (BKK)
      const daysToDue = expectedDelivery ? Math.round((Date.parse(expectedDelivery) - Date.parse(todayBKK)) / 86400000) : null
      const overdue = track === "waiting" && daysToDue !== null && daysToDue < 0
      // ความครบราย SKU (ยอด+รายการ) — เทียบเฉพาะ PO ที่ไม่ยกเลิก
      const prItems = prItemsByPr.get(pr) ?? []
      const poItems = activePos.flatMap((po) => poItemsByPo.get(s(po[PO_KEY])) ?? [])
      const cmpItems = itemsComplete(prItems, poItems)
      const complete = cmpItems.hasItems ? cmpItems.complete : (cmp === "ok")
      // สถานะหลัก (pipeline):
      //  เปิด PR → เปิด PO ไม่ครบ (บล็อก) → [ครบ] กำหนดส่ง/เกินกำหนด (หรือ เปิด PO ยอดครบ ถ้ายังไม่มีวัน)
      const stage: "pr" | "po_ok" | "po_bad" | "due" | "overdue" =
        activePos.length === 0 ? "pr"
        : !complete        ? "po_bad"
        : expectedDelivery ? (overdue ? "overdue" : "due")
        : "po_ok"

      return {
        pr_code:   pr,
        date:      s(p["วันที่"]),
        warehouse,
        dept:      s(p["แผนก"]),
        plate:     s(p["ทะเบียน"]),
        fleet_no:  fleetByPlate.get(s(p["ทะเบียน"])) || "",
        requester: s(p["ผู้ขอซื้อ"]),
        total:     prTotal,        // ยอด PR
        po_total:  poTotal,        // ยอด PO รวม
        po_diff:   round2(poTotal - prTotal),
        vat_rule:  rule,            // incl (PR=PO) | excl (PO=PR+7%)
        relation:  myPos.length ? rel : "none",
        cmp,                        // ok | anomaly | no_po
        note:      s(p["หมายเหตุ"]),
        // เลข/จำนวน/ซัพพลายเออร์ นับเฉพาะ PO ใช้งานได้ — ใบยกเลิกดูได้ในรายการ pos (detail)
        po_codes:  activePos.map((po) => s(po[PO_KEY])).filter(Boolean),
        po_count:  activePos.length,
        received_status: activePos.map((po) => s(po["สถานะการรับสินค้า"])).filter(Boolean),
        suppliers: [...new Set(activePos.map((po) => s(po["ซัพพลายเออร์"])).filter(Boolean))],
        pr_detail_id: prDetailId.get(pr) || "",
        pos: myPos.map((po) => ({
          code:     s(po[PO_KEY]),
          date:     s(po["วันที่"]),
          supplier: s(po["ซัพพลายเออร์"]),
          total:    Number(po["รวม"]) || 0,
          received: s(po["สถานะการรับสินค้า"]),
          approver: s(po["approver"]),
          due:      toISO(s(po["กำหนดส่งสินค้า"])),
          detail_id: poDetailId.get(s(po[PO_KEY])) || "",
        })),
        // ติดตาม
        po_due:            poDue,             // วันกำหนดส่งจาก PO (ISO)
        expected_delivery: expectedDelivery,  // วันคาดว่าจะได้รับ (manual || po)
        expected_source:   expectedSource,    // manual | po | none
        track,                                // pr | po | waiting
        stage,                                // pr | po_ok | po_bad | due | overdue (สถานะหลัก)
        complete,                             // ยอด+รายการครบไหม
        days_to_due:       daysToDue,         // >0 เหลืออีก, <0 เกินมาแล้ว, null ไม่มีวัน
        overdue,
      }
    })

  // นับตามสถานะสรุป + สถานะหลัก
  const byCmp = { ok: 0, anomaly: 0, no_po: 0 }
  for (const r of rows) byCmp[r.cmp]++
  const byStage = { pr: 0, po_ok: 0, po_bad: 0, due: 0, overdue: 0 }
  for (const r of rows) byStage[r.stage]++

  // ข้อมูลอัปเดตล่าสุด (จาก pipeline run-log — อ่านไว้แล้วใน GET)
  const last_refresh: { at: string | null; from_date: string; ok: boolean } | null = run
    ? { at: (run.finished_at ?? run.created_at) as string | null, from_date: s(run.from_date), ok: !!run.ok }
    : null

  // รอบดึงเต็มล่าสุด (ไม่นับรอบ PR รายชั่วโมง) — หน้า /pr ใช้นับถอยหลังปุ่ม "ดึงข้อมูล ATMS" (lib/pr-refresh.ts)
  let last_full_refresh_at: string | null = null
  try {
    const full = await db.collection("procurement_runs")
      .find({ pipeline: { $in: REFRESH_COUNTED_PIPELINES } }, { projection: { created_at: 1 } })
      .sort({ created_at: -1 }).limit(1).next()
    const t = parseRunTime(full?.created_at as string | Date | null)
    last_full_refresh_at = t === null ? null : new Date(t).toISOString()
  } catch { /* ไม่มีก็ข้าม — ปุ่มกดได้ เซิร์ฟเวอร์ตัดสินซ้ำอีกชั้น */ }

  return {
    count: rows.length,
    total_value: rows.reduce((a, r) => a + (r.total || 0), 0),
    no_po: byCmp.no_po,
    by_cmp: byCmp,
    by_stage: byStage,
    last_refresh,
    last_full_refresh_at,
    rows,
  }
}

// GET filters helper is inline; distinct lists for dropdowns
export async function POST() {
  return NextResponse.json({ error: "not supported" }, { status: 405 })
}
