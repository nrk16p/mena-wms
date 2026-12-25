// app/api/ap-tracking/[code]/route.ts
import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import clientPromise from "@/lib/mongo"
import {
  AP_FILES_MAX, AP_NO_FIELDS, AP_DOC_NO_RULE_KEYS, missingDocNos, AP_PAY_TYPES, AP_REVIEW_NOTE_MAX, AP_REVIEW_STATUSES,
  AP_WRITABLE_DOC_KEYS, CREDIT_TERMS, apDocLabel, apPaySchedule, ictDate, longCreditCutoffBase, resolveCreditTerm,
  apManualPayDateError, applyManualPayDate,
  apLockedAfterPass, apPaidConfirmed, AP_LOCKED_MSG, apSentMarkPatch, AP_RESUBMIT_ACTION,
  apStatusOf, cleanDocNos, readDocNos, isDocSetComplete, missingDocLabels, reviewNeedsNote, thaiDate,
  type ApDocKey, type ApDocs, type ApFile, type ApPayType, type ApReview, type ApReviewStatus,
} from "@/lib/ap-tracking"
import { normalizeImages } from "@/lib/media"
import { isAccounting } from "@/lib/roles"
import { findTemplateForSupplier } from "@/lib/ap-doc-template-db"
import { findDepositHead } from "@/lib/ap-search-db"
import { fetchLiveNet, liveNetNumber } from "@/lib/ap-net-live"
import { CACHE_TAGS, invalidateCache } from "@/lib/shared-cache"

export const dynamic = "force-dynamic"

const MD = process.env.MONGO_DB ?? "master_data"
const COLL = "ap_tracking"
const LOG_KEEP = 200            // เก็บ log ล่าสุดเท่านี้ต่อใบ — ไม่งั้น array โตไม่มีเพดาน
// รวมคีย์เก่า (bill) ไว้ด้วย — หน้าเว็บต้องล้างติ๊กที่ค้างจากยุคก่อนแยกช่องได้
const DOC_KEYS = new Set<string>(AP_WRITABLE_DOC_KEYS)
const SENT_TYPES = new Set(["", "นอกรอบ", "ตามรอบ"])
const s = (v: unknown) => (v == null ? "" : String(v)).trim()

// คีย์รายการสินค้า (มาจาก apItemKeys ฝั่งหน้าเว็บ) — ห้ามมี "." หรือ "$" เพราะเขียนแบบ items.<key>
// ถ้าปล่อยผ่าน จุดจะกลายเป็นการเจาะ sub-document ชั้นลึก และ $ จะถูกตีความเป็น operator
const ITEM_KEY_RE = /^[^.$\s]{1,80}$/

// ฐาน atms เป็นของ scraper อ่านอย่างเดียว · ถ้า MONGO_DB ถูกตั้งเป็น "atms" การเขียนของแอป
// จะไปทับฐานนั้นทั้งหมด — ตายตั้งแต่ตอนขอ handle ดีกว่าปล่อยให้เขียนพลาดแล้วค่อยรู้
function writeDb(client: Awaited<typeof clientPromise>) {
  if (MD === "atms") throw new Error("MONGO_DB ต้องไม่ใช่ 'atms' — ฐาน atms เป็น read-only ห้ามเขียนทับ")
  return client.db(MD)
}

// "YYYY-MM-DD" ที่เป็นวันที่จริง (ปฏิเสธ 2026-13-99 ฯลฯ) — ไม่ใช่แค่รูปแบบ
function isValidYmd(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  if (!m) return false
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3])
  if (month < 1 || month > 12) return false
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return day >= 1 && day <= daysInMonth
}

// เลขใบจาก URL — มี "%" หลุดมาแบบไม่ครบรูป decodeURIComponent จะโยน URIError ให้ทั้ง route ตอบ 500
// ถอดไม่ได้ก็ใช้ค่าดิบ (เลข DD จริงไม่มี % อยู่แล้ว จะได้ "ไม่พบ" แทนหน้าพัง)
function codeOf(raw: string): string {
  try { return decodeURIComponent(raw).trim() } catch { return String(raw ?? "").trim() }
}

// GET — รายละเอียดใบ DD: รายการสินค้า + PO + tracking (พร้อม log)
// ห่อ try/catch ไว้ชั้นนอก — ฐานล่ม/หมดเวลาต้องได้ JSON ข้อความไทย ไม่ใช่หน้า HTML 500 ที่โมดัลอ่านไม่ออก
export async function GET(req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  try {
    return await getDetail(req, ctx)
  } catch (e) {
    console.error("[ap-tracking/[code]] GET failed", e)
    return NextResponse.json({ error: "โหลดรายละเอียดใบนี้ไม่สำเร็จ ลองเปิดใหม่อีกครั้ง" }, { status: 500 })
  }
}

async function getDetail(_req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params            // Next 16: params เป็น Promise
  const depositCode = codeOf(code)
  if (!depositCode) return NextResponse.json({ error: "ไม่พบเลขที่ใบรับของ" }, { status: 400 })

  const client = await clientPromise
  const atms = client.db("atms"), md = writeDb(client)

  // หัวใบจากภาพรวม deposit_header ที่แคชไว้ร่วมกับหน้าค้น (ไม่มี index ที่ deposit_code — findOne = collscan)
  // ไม่เจอในภาพรวมถอยไปอ่าน DB ตรงเอง · ส่วนที่ WMS เขียน (tracking/แม่แบบ/ผู้ขาย) ยังอ่านสดทุกครั้ง
  const head = await findDepositHead(atms, depositCode)
  // ── เปิดใบ = ต้องเห็นยอดสุทธิของ ATMS ณ ตอนนี้ (19/10/2026) ──────────────────
  // `deposit_header.amount_net` มาจากไปป์ไลน์เป็นรอบ ใบที่ถูกแก้ VAT ทีหลังจะค้างยอดเดิม
  // (เคส KKDD26090025 โชว์ 3,700 ทั้งที่ ATMS 3,959 อยู่ 6 วัน) · ยิงดึงสดใบเดียวตอนเปิดโมดัล
  // ฝั่ง api-ncac รวบคำขอที่ซ้ำกันภายใน 1 นาทีให้เอง หลายคนเปิดใบเดียวกันจึงไม่กลายเป็นหลายคำขอ
  // ล้มเหลว = คืน null แล้วหน้าจอใช้ค่าในตารางต่อ (fail-open — ดู lib/ap-net-live)
  const livePromise = fetchLiveNet([depositCode])
  const [tracking, items, po, tpl] = await Promise.all([
    md.collection(COLL).findOne({ depositCode }, { projection: { _id: 0 } }),
    head?.depositId != null
      ? atms.collection("deposit_items").find({ deposit_id: head.depositId }, { projection: { _id: 0 } }).limit(300).toArray()
      : [],
    head?.hasPo
      ? atms.collection("purchase_orders").findOne({ "รหัส": head.purchaseOrder }, { projection: { _id: 0 } })
      : null,
    // แม่แบบเอกสารของผู้ขาย — ตัวช่วยบอกในหมวดชุดเอกสาร (ไม่ใช่กติกาครบชุด)
    findTemplateForSupplier(md, head?.supplier ?? ""),
  ])
  const live = (await livePromise).get(depositCode)
  return NextResponse.json({
    tracking: tracking ?? null, items, po,
    docTemplate: tpl.template, supplierCode: tpl.code, supplierTerm: tpl.creditTerm,
    // ยอดสุทธิสด — null เมื่อดึงไม่ได้ · หน้าจอโชว์ค่านี้ทับยอดในตารางเมื่อมีค่า
    live: live ? {
      netAmount: liveNetNumber(live), vatRate: live.vatRate, vatAmount: live.vatAmount,
      grandTotal: live.grandTotal, source: live.source, changed: live.changed,
    } : null,
  })
}

// ── คิดกำหนดจ่ายตอน "ผ่าน" ──────────────────────────────────────────────────────
// ใช้ 2 ที่: กดผ่าน (review → ผ่าน) และ "กำหนดวันจ่าย" ของใบที่ผ่านแล้วแต่ยังไม่มีกำหนดจ่าย
// (ใบที่ผ่านมาจากนำเข้าการตั้งเบิก — ผู้ใช้สั่ง 01/10/2026 ว่านำเข้าไม่คิดวันจ่าย ให้บัญชีกำหนดทีหลัง)
// คืน NextResponse = ข้อผิดพลาดที่ต้องตอบกลับทันที · คืน { pay, log } = พร้อมเขียน
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function payOnPass(o: { client: Awaited<typeof clientPromise>; depositCode: string; current: Record<string, any> | null; body: any; by: string; byEmail: string; at: string }):
  Promise<NextResponse | { pay: Record<string, unknown>; log: Record<string, string>[] }> {
  const { client, depositCode, current, body, by, byEmail, at } = o
  const log: Record<string, string>[] = []
  const payType = s(body.payType) as ApPayType
  if (!AP_PAY_TYPES.includes(payType)) {
    return NextResponse.json({ error: "ต้องยืนยันประเภทการจ่าย (ตามรอบ หรือ นอกรอบ) ตอนกดผ่าน" }, { status: 400 })
  }
  // เครดิตเทอม: ใช้ที่ส่งมาก่อน (กรอกในกล่องยืนยันได้ — จะถูกบันทึกกลับเข้า master ด้วย)
  // ไม่ส่งมาก็ถอยไปอ่านจาก ap_supplier ของซัพพลายเออร์ใบนี้
  let creditTerm = s(body.payCreditTerm)
  if (creditTerm && !(CREDIT_TERMS as readonly string[]).includes(creditTerm)) {
    return NextResponse.json({ error: `เครดิตเทอมไม่ถูกต้อง: ${creditTerm}` }, { status: 400 })
  }
  const head = await client.db("atms").collection("deposit_header")
    .findOne({ deposit_code: depositCode }, { projection: { _id: 0, supplier: 1, purchase_order: 1 } })
  const supplier = s(head?.supplier)
  const md = writeDb(client)
  if (payType === "ตามรอบ" && !creditTerm && supplier) {
    // ลำดับเดียวกับตาราง (/api/ap-tracking) — "ap term" บน PO ของใบนี้ > override > ค่าปัจจุบันของซัพพลายเออร์
    // ถ้าใช้คนละลำดับ วันครบกำหนดในกล่องยืนยันจะไม่ตรงกับที่คนเห็นในตาราง
    const [sup, po] = await Promise.all([
      md.collection("ap_supplier").findOne({ name: supplier }, { projection: { _id: 0, creditTerm: 1, override: 1, atmsTerm: 1 } }),
      s(head?.purchase_order)
        ? client.db("atms").collection("purchase_orders")
            .findOne({ "รหัส": s(head?.purchase_order) }, { projection: { _id: 0, "ap term": 1 } })
        : null,
    ])
    creditTerm = resolveCreditTerm(
      s(sup?.override), s(po?.["ap term"]), s(sup?.atmsTerm) || s(sup?.creditTerm),
    ).creditTerm
  }
  // นอกรอบเลือกวันโอนได้ (พฤหัสนี้ถ้ายังทันเส้นตายอังคาร / พฤหัสหน้า) — เซิร์ฟเวอร์
  // ตรวจกับตัวเลือกที่คิดจากนาฬิกาตัวเองอีกชั้น ค่าที่หลุดมานอกตัวเลือกต้องไม่ผ่าน
  const chosenPayDate = payType === "นอกรอบ" ? s(body.payDate) || undefined : undefined
  // เครดิตสั้น (7D/15D) นับรอบพฤหัสจาก "วันส่งเอกสารเข้าบัญชี" — anchor คือ sentMarkedAt
  // ซึ่งถูกตั้งใหม่ทุกครั้งที่จัดซื้อส่งตรวจใหม่หลังตีกลับ (= เริ่มรอบใหม่ตามกติกา)
  // เครดิตยาว 30D/60D ก็ตัดรอบ 25 จากวันส่งบัญชีเหมือนกัน (ผู้ใช้สั่ง 28/10/2026)
  const sentDocDate = ictDate(s(current?.sentMarkedAt))
  const schedule = apPaySchedule(ictDate(at), payType, creditTerm, chosenPayDate, sentDocDate)
  if (!schedule) {
    if (chosenPayDate) {
      return NextResponse.json(
        { error: "วันโอนที่เลือกไม่ทันรอบแล้ว (เส้นตายวันอังคาร) — เปิดกล่องยืนยันใหม่อีกครั้ง" },
        { status: 409 },
      )
    }
    // ตามรอบแต่ไม่มีเครดิตเทอมจากทั้งสองทาง — ห้ามเดา ให้กรอกมาในกล่องยืนยัน
    return NextResponse.json(
      { error: "คำนวณกำหนดจ่ายไม่ได้ — ซัพพลายเออร์ยังไม่มีเครดิตเทอม ระบุมาพร้อมการยืนยันผ่าน" },
      { status: 409 },
    )
  }
  // บัญชีเลือกวันจ่ายเองในปฏิทิน (ได้ทุกแบบ — ผู้ใช้ขอ 22/09/2026) ทับวันที่กติกาคิด
  // ย้อนหลังกว่าวันกดผ่านได้ (ผู้ใช้ขอ 12/10/2026) · วันที่ระบบคิดเก็บคู่ไว้ที่ systemPayDate
  const manualPayDate = s(body.payDateManual)
  if (manualPayDate) {
    const err = apManualPayDateError(manualPayDate)
    if (err) return NextResponse.json({ error: err }, { status: 400 })
  }
  const finalPay = applyManualPayDate(schedule, manualPayDate || undefined)
  // ย้อนหลัง = โอนไปก่อนแล้วค่อยมากดในระบบ — ติดไว้ใน log ให้ย้อนดูได้ว่าใบนี้กดทีหลัง
  const backdated = !!finalPay.manual && finalPay.payDate < ictDate(at)
  // เก็บทั้งผลลัพธ์และตัวตั้ง (basis) — ย้อนตรวจได้เสมอว่าเลขนี้คิดจากอะไร
  // cutoffFrom: รอบตัด 25 นับจากวันไหน (sent = วันส่งบัญชี / passed = วันกดผ่าน) — apPayRecalc ใช้แยก
  // ใบที่กดผ่านด้วยกติกา 28/10/2026 ออกจากใบเก่า · ใบที่ไม่เดินสายตัดรอบ (นอกรอบ/เครดิตสั้น) ไม่ใส่
  const cutoffFrom = finalPay.cutoff ? longCreditCutoffBase(ictDate(at), creditTerm, sentDocDate).from : ""
  const pay = {
    ...finalPay,
    basis: {
      passedAt: at, passedDate: ictDate(at), creditTerm, requestedType: s(current?.sentType),
      ...(cutoffFrom ? { cutoffFrom, sentDate: sentDocDate } : {}),
    },
    by, at,
  }
  const manualNote = finalPay.manual
    ? ` · บัญชีเลือกวันจ่ายเอง${backdated ? " ย้อนหลัง" : ""} (ระบบคิด ${thaiDate(finalPay.systemPayDate ?? "")})`
    : ""
  log.push({
    action: "กำหนดจ่ายเงิน", field: "pay",
    detail: (payType === "ตามรอบ" && finalPay.cutoff
      ? `ตามรอบ · ตัดรอบ ${thaiDate(finalPay.cutoff)} · จ่าย ${thaiDate(finalPay.payDate)}`
        + (cutoffFrom === "sent" ? ` (นับจากวันส่งบัญชี ${thaiDate(sentDocDate)})` : "")
      : `${payType} · ${finalPay.manual ? "จ่าย" : "โอนพฤหัส"} ${thaiDate(finalPay.payDate)}`) + manualNote,
    by, byEmail, at,
  })
  // กรอกเทอมมากับกล่องยืนยัน → บันทึกกลับเข้า master ให้ใบต่อไปของเจ้านี้ไม่ต้องกรอกอีก
  if (s(body.payCreditTerm) && supplier) {
    await md.collection("ap_supplier").updateOne(
      { name: supplier },
      // ลง override ด้วย — sync จาก ATMS อ่าน override เป็นตัวชนะ ค่าที่คนตั้งจึงไม่ถูกทับรอบหน้า
      { $set: { name: supplier, creditTerm, override: creditTerm, updatedBy: by, updatedAt: at } },
      { upsert: true },
    )
    // ล้างแคชทันที — คำขอนี้อาจไปตกที่ตรวจข้อมูลส่วนอื่นแล้วตอบ 400 โดยไม่ถึงการเขียน ap_tracking
    await invalidateCache([CACHE_TAGS.ap])
    log.push({ action: "ตั้งเครดิตเทอมซัพพลายเออร์", field: "pay", detail: `${supplier} = ${creditTerm}`, by, byEmail, at })
  }
  return { pay, log }
}

// PATCH — บันทึกการติ๊ก/วันที่ส่งบัญชี/หมายเหตุ (สร้าง doc ครั้งแรกแบบ lazy) + ลง log ทุกครั้ง
// ห่อ try/catch แบบเดียวกับ GET — ผู้ใช้ต้องเห็นว่า "บันทึกไม่สำเร็จ" ไม่ใช่ error ดิบ
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  try {
    return await patchTracking(req, ctx)
  } catch (e) {
    console.error("[ap-tracking/[code]] PATCH failed", e)
    return NextResponse.json({ error: "บันทึกไม่สำเร็จ ลองกดบันทึกอีกครั้ง" }, { status: 500 })
  }
}

async function patchTracking(req: NextRequest, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params
  const depositCode = codeOf(code)
  if (!depositCode) return NextResponse.json({ error: "ไม่พบเลขที่ใบรับของ" }, { status: 400 })

  const body = await req.json().catch(() => ({}))
  const session = await getServerSession(authOptions)
  const by = session?.user?.name || session?.user?.email || ""
  const byEmail = session?.user?.email || ""
  const at = new Date().toISOString()

  const client = await clientPromise
  const col = writeDb(client).collection(COLL)
  const current = await col.findOne({ depositCode })

  // ── ใบที่บัญชีตรวจผ่าน/จ่ายแล้ว = ปิดรับการแก้จากจัดซื้อ (ผู้ใช้สั่ง 13/10/2026) ──
  // ด่านเดียวครอบทุกช่องที่เปลี่ยนตัวเลข/สถานะของใบ — เดิมแต่ละบล็อกตรวจแค่ความครบชุดของเอกสาร
  // ไม่มีใครดูขั้นของใบ จึงมีเคสจัดซื้อกดส่งบัญชีซ้ำ + แก้เลขที่ใบวางบิลหลังการเงินจ่ายไปแล้ว
  // (LBDD26090015 จ่าย 10/09 แก้อีกที 25/09) · ทางออกคือบัญชีตีกลับ แล้วใบจะกลับมาแก้ได้เอง
  //
  // ตรวจที่ชั้นนี้ด้วย ไม่ใช่แค่ disabled ฝั่งหน้าเว็บ — ช่องที่ปิดไว้ไม่ได้กันการยิง API ตรง
  // หมายเหตุกับติ๊กหลักฐานรายการสินค้าไม่อยู่ในด่าน — ไม่กระทบสถานะหรือยอดเงินของใบ
  if (apLockedAfterPass({
    review: current?.review as ApReview | undefined,
    paid: current?.paid as { paymentNos?: string[]; date?: string } | undefined,
  }) && !isAccounting(session?.user?.email, session?.user?.employee?.department)) {
    const touched = [
      body?.docs && typeof body.docs === "object" ? "ติ๊กชุดเอกสาร" : "",
      AP_NO_FIELDS.some((f) => body?.[f.key] !== undefined) ? "เลขที่เอกสาร" : "",
      body?.files !== undefined ? "ไฟล์แนบ" : "",
      body?.sentType !== undefined || body?.sentDate !== undefined ? "การส่งบัญชี" : "",
    ].filter(Boolean)
    if (touched.length) {
      return NextResponse.json({ error: `${AP_LOCKED_MSG} (${touched.join(" · ")})` }, { status: 409 })
    }
  }

  // ── ด่าน "ยอดสุทธิต้องสด ณ วินาทีที่ตัดสินใจเรื่องเงิน" (19/10/2026) ──────────
  // ยอดในตารางมาจาก deposit_header ที่ไปป์ไลน์เติมเป็นรอบ ใบที่ถูกแก้ VAT ใน ATMS หลังรอบนั้น
  // จะค้างยอดเดิม (KKDD26090025 โชว์ 3,700 ทั้งที่ ATMS 3,959 — ผู้ใช้แจ้ง 19/10/2026)
  // ขั้นที่กระทบเงินจึงดึงยอดสดใบนั้นก่อนบันทึก **ทุกครั้ง** (force ข้ามการรวบคำขอ 1 นาที)
  // ยอดต่างจากที่หน้าจอโชว์ = ไม่บันทึก ตอบ 409 ให้ผู้ใช้เห็นยอดใหม่แล้วกดยืนยันอีกครั้ง
  // (netConfirmed: true) — pattern เดียวกับ sync อู่นอกที่ถามก่อนบันทึกเมื่อปลายทางเพิ่งเปลี่ยน
  // ดึงไม่ได้ = ปล่อยผ่าน ไม่บล็อกงานบัญชีเพราะ ATMS ล่ม (fail-open — ดู lib/ap-net-live)
  const moneyAction =
    body?.review && typeof body.review === "object"
      && s((body.review as { status?: unknown }).status) === "ผ่าน" ? "บัญชีกดผ่าน"
    : body?.setPay === true                                        ? "กำหนดวันจ่าย"
    : body?.sentType !== undefined || body?.sentDate !== undefined ? "ส่งเอกสารเข้าบัญชี"
    : ""
  if (moneyAction && body?.netConfirmed !== true) {
    const live    = (await fetchLiveNet([depositCode], { force: true })).get(depositCode)
    const liveNet = liveNetNumber(live)
    const seen    = Number(body?.netSeen)
    // เทียบเฉพาะเมื่อหน้าจอบอกมาว่าเห็นยอดเท่าไร — ผู้เรียกเก่า/สคริปต์ที่ไม่ส่ง netSeen
    // ไม่ถูกบล็อก (ไม่มีอะไรให้เทียบ) แต่ยอดในฐานก็ถูกอัปเดตจากการดึงรอบนี้ไปแล้ว
    if (liveNet != null && Number.isFinite(seen) && seen > 0 && Math.abs(liveNet - seen) >= 0.01) {
      return NextResponse.json({
        error: `ยอดรวมสุทธิของใบนี้ใน ATMS เปลี่ยนเป็น ${liveNet.toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท`
          + ` (หน้าจอกำลังโชว์ ${seen.toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท)`
          + ` — ตรวจสอบแล้วกด "${moneyAction}" อีกครั้งเพื่อยืนยัน`,
        needsNetConfirm: true, netLive: liveNet, netSeen: seen,
        vatRate: live?.vatRate ?? null, vatAmount: live?.vatAmount ?? null,
      }, { status: 409 })
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const set: Record<string, any> = { depositCode, updatedAt: at, updatedBy: by }
  const log: Record<string, string>[] = []

  // ติ๊กแต่ละช่องเขียนแบบ dotted path (docs.<key>) แทนการแทนที่ทั้ง object —
  // กัน race เวลาสองคนติ๊กคนละช่องพร้อมกันแล้วคนหลังทับคนแรก
  // สถานะ "หลัง" การติ๊กของคำขอนี้ — คำขอเดียวอาจติ๊กช่องสุดท้ายพร้อมลงวันส่งบัญชีมาด้วยกัน
  // จึงต้องตรวจความครบชุดกับ nextDocs ไม่ใช่ของเดิมใน DB
  const nextDocs: ApDocs = { ...((current?.docs ?? {}) as ApDocs) }

  if (body?.docs && typeof body.docs === "object") {
    for (const [k, v] of Object.entries(body.docs as Record<string, unknown>)) {
      if (!DOC_KEYS.has(k)) return NextResponse.json({ error: `ช่องเอกสารไม่ถูกต้อง: ${k}` }, { status: 400 })
      if (typeof v !== "boolean") return NextResponse.json({ error: `ค่าของ ${k} ต้องเป็นจริง/เท็จ` }, { status: 400 })
    }
    for (const [k, v] of Object.entries(body.docs as Record<string, boolean>)) {
      const checked = v
      const key = k as ApDocKey
      set[`docs.${key}`] = { checked, by, at }
      nextDocs[key] = { checked, by, at }
      log.push({ action: checked ? "ติ๊ก" : "ยกเลิกติ๊ก", field: k, by, byEmail, at })
    }
  }

  // เลขที่เอกสาร 4 ช่อง — ช่องหนึ่งมีได้หลายเลข ส่งมาทั้งลิสต์แล้วแทนที่ทั้งชุดของช่องนั้น
  // (ลิสต์สั้นและแก้จากหน้าจอเดียว การเขียนทีละ index จะยุ่งกว่าโดยไม่ได้อะไร)
  // แต่ละช่องเขียนแยกคีย์ — ส่งมาเฉพาะช่องที่แก้ ช่องที่ไม่ได้ส่งมาไม่ถูกแตะ
  for (const f of AP_NO_FIELDS) {
    const raw = body?.[f.key]
    if (raw === undefined) continue
    if (!Array.isArray(raw)) {
      return NextResponse.json({ error: `${f.key} ต้องเป็น array` }, { status: 400 })
    }
    if (raw.some((x: unknown) => typeof x !== "string")) {
      return NextResponse.json({ error: `${f.label}ต้องเป็นข้อความ` }, { status: 400 })
    }
    const nos = cleanDocNos(raw)
    const prev = cleanDocNos(current?.[f.key])
    if (nos.join("|") !== prev.join("|")) {   // ไม่เปลี่ยน = ไม่เขียน ไม่ลง log
      set[f.key] = nos
      log.push({ action: `แก้${f.label}`, field: f.key,
        detail: nos.length ? nos.join(", ") : "(ล้างค่า)", by, byEmail, at })
    }
  }

  // บัญชีตรวจเอกสาร — ผ่าน / ไม่ผ่าน (+ เหตุผลเมื่อไม่ผ่าน) · เฉพาะฝ่ายบัญชีเท่านั้น
  // ยกเว้นหนึ่งทรานสิชัน (เพิ่ม 21/08/2026): จัดซื้อเคลียร์ "ไม่ผ่าน" กลับเป็น "รอตรวจ" ได้
  // หลังแก้เอกสารเสร็จ — ใบจะกลับไปคิวบัญชีตรวจใหม่เอง จัดซื้อตั้งผลผ่าน/ไม่ผ่านเองไม่ได้
  // ตรวจที่นี่ด้วย ไม่ใช่แค่ซ่อนปุ่มฝั่งหน้าเว็บ — ปุ่มที่ซ่อนไว้ไม่ได้กันการยิง API ตรง
  if (body?.review && typeof body.review === "object") {
    const rv = body.review as { status?: unknown; note?: unknown }
    const wantStatus = s(rv.status)
    const curStatus = s((current?.review as ApReview | undefined)?.status)
    const isResubmit = !isAccounting(session?.user?.email, session?.user?.employee?.department)
      && curStatus === "ไม่ผ่าน" && wantStatus === ""
    if (!isAccounting(session?.user?.email, session?.user?.employee?.department) && !isResubmit) {
      return NextResponse.json({ error: "เฉพาะฝ่ายบัญชีเท่านั้นที่บันทึกผลตรวจเอกสารได้" }, { status: 403 })
    }
    const status = wantStatus
    const note   = s(rv.note).slice(0, AP_REVIEW_NOTE_MAX)
    if (status && !AP_REVIEW_STATUSES.includes(status as ApReviewStatus)) {
      return NextResponse.json({ error: "สถานะตรวจเอกสารต้องเป็น ผ่าน หรือ ไม่ผ่าน" }, { status: 400 })
    }
    if (reviewNeedsNote(status, note)) {
      return NextResponse.json({ error: "ตีกลับต้องระบุเหตุผลว่าไม่ผ่านเพราะอะไร" }, { status: 400 })
    }
    const cur = (current?.review ?? {}) as ApReview
    if (status !== s(cur.status) || note !== s(cur.note)) {
      // เก็บคนตรวจ+เวลาไว้ในก้อนเดียวกัน — ล้างสถานะ (กลับไป "ยังไม่ตรวจ") ก็ล้างคนตรวจด้วย
      set.review = status ? { status, note, by, at } : { status: "", note: "", by: "", at: "" }
      if (status && current?.nextRound) set.nextRound = null
      // ส่งตรวจใหม่ = ส่งเอกสารเข้าบัญชีรอบใหม่ — รีเซ็ตจุดตั้งต้น (ผู้ใช้สั่ง 21/08/2026:
      // ถ้าไม่ผ่านแล้วให้นับวันที่ส่งบัญชีเป็นรอบใหม่) · กระทบทั้งคอลัมน์ "กดส่งเมื่อ"
      // และรอบพฤหัสของเครดิตสั้นตอนบัญชีกดผ่านรอบถัดไป
      if (isResubmit) { set.sentMarkedAt = at; set.sentMarkedBy = by }
      log.push({
        action: isResubmit ? AP_RESUBMIT_ACTION
          : status ? `บัญชีตรวจเอกสาร: ${status}` : "ล้างผลตรวจเอกสาร",
        // การส่งตรวจใหม่บันทึก "สิ่งที่แก้" ลงประวัติ — เหตุผลตีกลับเดิมอยู่ใน log อยู่แล้ว
        field: "review", detail: isResubmit ? s(body.resubmitNote).slice(0, AP_REVIEW_NOTE_MAX) : note,
        by, byEmail, at,
      })

      // ── กดผ่าน = เริ่มกระบวนการจ่ายเงิน (กติกาผู้ใช้ 18/08/2026) ──
      // จุดตั้งต้นคือ "วันที่กดผ่าน" (เวลาไทยของ at) · สิ่งที่จัดซื้อเลือกตอนส่งบัญชีเป็นแค่คำขอ
      // ตัวจริงคือ payType ที่บัญชียืนยันในกล่องนี้ — จึงบังคับส่งมา ไม่เดาจาก sentType เอง
      if (status === "ผ่าน") {
        const r = await payOnPass({ client, depositCode, current, body, by, byEmail, at })
        if (r instanceof NextResponse) return r
        set.pay = r.pay
        log.push(...r.log)
      } else if (current?.pay) {
        // ถอยออกจาก "ผ่าน" (ตีกลับ/ล้างผล) — กำหนดจ่ายที่คิดไว้ใช้ไม่ได้แล้ว ต้องล้างตาม
        // ไม่งั้นใบที่ถูกตีกลับจะยังโชว์วันจ่ายค้างเหมือนกระบวนการยังเดินอยู่
        //
        // ยกเว้นใบที่การเงินจ่ายไปแล้ว (ผู้ใช้สั่ง 13/10/2026): การตีกลับกลายเป็นทางออกเดียว
        // ของใบที่ล็อก (apLockedAfterPass) บัญชีจึงต้องตีกลับใบที่จ่ายแล้วเพื่อเปิดให้แก้ —
        // ถ้าล้าง pay ตามไปด้วย กำหนดจ่ายที่บัญชีกดไว้จริงจะหาย ซึ่งเป็นค่าที่ห้ามเขียนทับ
        // (กติกาเดิม: pay ที่บัญชีกดผ่าน = ค่าจริง) · เงินออกไปแล้ว จะล้างทำไม
        if (apPaidConfirmed(current.paid as { paymentNos?: string[]; date?: string } | undefined)) {
          log.push({ action: "ตีกลับใบที่จ่ายแล้ว — คงกำหนดจ่ายเดิม", field: "pay",
            detail: thaiDate(s((current.pay as { date?: string } | undefined)?.date)), by, byEmail, at })
        } else {
          set.pay = null
          log.push({ action: "ยกเลิกกำหนดจ่ายเงิน", field: "pay", detail: "ผลตรวจถูกเปลี่ยนจากผ่าน", by, byEmail, at })
        }
      }
    }
  }

  // ── กำหนดวันจ่ายทีหลัง (ใบที่ผ่านแล้วแต่ยังไม่มีกำหนดจ่าย) ──
  // ใบที่ผ่านมาจาก "นำเข้าการตั้งเบิก" ไม่มีกำหนดจ่าย (ผู้ใช้สั่ง 01/10/2026) — บัญชีกำหนดทีหลังทีละใบ
  // ด้วยกล่องยืนยันเดียวกับตอนกดผ่าน · วันตั้งต้นคือวันที่กดกำหนด (ตรงกับพรีวิวในกล่องที่คิดจากวันนี้)
  if (body?.setPay === true) {
    if (!isAccounting(session?.user?.email, session?.user?.employee?.department)) {
      return NextResponse.json({ error: "เฉพาะฝ่ายบัญชีเท่านั้นที่กำหนดวันจ่ายได้" }, { status: 403 })
    }
    if (s((current?.review as ApReview | undefined)?.status) !== "ผ่าน") {
      return NextResponse.json({ error: "กำหนดวันจ่ายได้เฉพาะใบที่บัญชีผ่านแล้ว" }, { status: 409 })
    }
    if (current?.pay) return NextResponse.json({ error: "ใบนี้มีกำหนดจ่ายแล้ว" }, { status: 409 })
    const r = await payOnPass({ client, depositCode, current, body, by, byEmail, at })
    if (r instanceof NextResponse) return r
    set.pay = r.pay
    log.push(...r.log)
  }

  // ── "รอรอบเครดิตถัดไป" — คำตอบของบัญชีสำหรับใบที่ส่งบัญชีแล้วแต่ไม่พบในไฟล์ตั้งเบิก ──
  // ใบยังอยู่ขั้น "ส่งบัญชีแล้ว" แค่มีป้ายบอก · null = ล้างป้าย · ผ่าน/ไม่ผ่านแล้วป้ายถูกล้างเอง
  if (body?.nextRound !== undefined) {
    if (!isAccounting(session?.user?.email, session?.user?.employee?.department)) {
      return NextResponse.json({ error: "เฉพาะฝ่ายบัญชีเท่านั้นที่ตอบได้" }, { status: 403 })
    }
    if (body.nextRound === null) {
      if (current?.nextRound) {
        set.nextRound = null
        log.push({ action: "ยกเลิกรอรอบเครดิตถัดไป", field: "nextRound", by, byEmail, at })
      }
    } else {
      const rvNow = s((current?.review as ApReview | undefined)?.status)
      if (!s(current?.sentDate) || rvNow) {
        return NextResponse.json({ error: "ใช้ได้เฉพาะใบที่ส่งบัญชีแล้วและยังไม่ตรวจ" }, { status: 409 })
      }
      const nrNote = s((body.nextRound as { note?: unknown })?.note).slice(0, AP_REVIEW_NOTE_MAX)
      set.nextRound = { note: nrNote, by, at }
      log.push({ action: "บัญชี: รอรอบเครดิตถัดไป", field: "nextRound", detail: nrNote, by, byEmail, at })
    }
  }

  // ติ๊ก "หลักฐาน/ออกบิลแล้ว" รายรายการสินค้า — dotted path items.<key> เหมือนช่องเอกสาร
  // (คนละคนเปิดคนละรายการพร้อมกันได้ ต้องไม่ทับกันทั้งก้อน)
  if (body?.items && typeof body.items === "object") {
    for (const [k, v] of Object.entries(body.items as Record<string, unknown>)) {
      if (!ITEM_KEY_RE.test(k)) return NextResponse.json({ error: `คีย์รายการสินค้าไม่ถูกต้อง: ${k}` }, { status: 400 })
      if (typeof v !== "boolean") return NextResponse.json({ error: `ค่าของรายการ ${k} ต้องเป็นจริง/เท็จ` }, { status: 400 })
    }
    for (const [k, v] of Object.entries(body.items as Record<string, boolean>)) {
      set[`items.${k}`] = { checked: v, by, at }
      log.push({ action: v ? "ติ๊กหลักฐานรายการ" : "ยกเลิกหลักฐานรายการ", field: `item:${k}`, by, byEmail, at })
    }
  }

  // ไฟล์แนบ — ส่งมาทั้งชุด (แทนที่ทั้ง array) ต่างจากช่องติ๊กที่เขียนทีละ path
  // เพราะการแนบ/ลบไฟล์เกิดนาน ๆ ครั้งและมาจากหน้าจอเดียว โอกาสชนกันต่ำกว่ามาก
  // normalizeImages ต้องเรียกฝั่งเซิร์ฟเวอร์เสมอ (ชื่อไฟล์ที่มี # เคยทำ URL พัง — กันที่ชั้นนี้ชั้นเดียว)
  if (body?.files !== undefined) {
    if (!Array.isArray(body.files)) return NextResponse.json({ error: "files ต้องเป็น array" }, { status: 400 })
    if (body.files.length > AP_FILES_MAX) {
      return NextResponse.json({ error: `แนบไฟล์ได้ไม่เกิน ${AP_FILES_MAX} ไฟล์ต่อใบ` }, { status: 400 })
    }
    const clean: ApFile[] = []
    for (const raw of normalizeImages(body.files)) {
      const url = s(raw?.webpUrl)
      const docType = s(raw?.docType)
      if (!url) return NextResponse.json({ error: "ไฟล์แนบไม่มี URL" }, { status: 400 })
      if (docType && !DOC_KEYS.has(docType)) {
        return NextResponse.json({ error: `ประเภทเอกสารไม่ถูกต้อง: ${docType}` }, { status: 400 })
      }
      clean.push({
        mediaId: typeof raw?.mediaId === "number" ? raw.mediaId : 0,
        batchId: s(raw?.batchId),
        filename: s(raw?.filename),
        webpUrl: url,
        thumbnailUrl: s(raw?.thumbnailUrl),
        docType: docType as ApDocKey | "",
        by: s(raw?.by) || by,
        at: s(raw?.at) || at,
      })
    }

    const before = new Map<string, ApFile>(
      ((current?.files ?? []) as ApFile[]).map((f) => [s(f.webpUrl), f] as [string, ApFile]),
    )
    const added  = clean.filter((f) => !before.has(f.webpUrl))
    for (const f of added) {
      log.push({ action: "แนบไฟล์", field: "file", detail: `${f.filename}${f.docType ? ` (${apDocLabel(f.docType)})` : ""}`, by, byEmail, at })
    }
    const afterUrls = new Set(clean.map((f) => f.webpUrl))
    for (const [url, f] of before) {
      if (!afterUrls.has(url)) log.push({ action: "ลบไฟล์", field: "file", detail: s(f.filename), by, byEmail, at })
    }
    for (const f of clean) {
      const old = before.get(f.webpUrl)
      if (old && s(old.docType) !== f.docType) {
        log.push({ action: "เปลี่ยนประเภทไฟล์", field: "file",
          detail: `${f.filename}: ${apDocLabel(s(old.docType)) || "ไม่ระบุ"} → ${f.docType ? apDocLabel(f.docType) : "ไม่ระบุ"}`,
          by, byEmail, at })
      }
    }
    set.files = clean

    // แนบไฟล์ประเภทไหนเข้ามาใหม่ = มีเอกสารตัวจริงแล้ว → ติ๊กช่องนั้นให้เลย (ถ้ายังไม่ติ๊ก)
    // ทำเฉพาะไฟล์ที่ "เพิ่งเพิ่มในคำขอนี้" — ไม่งั้นคนที่ตั้งใจเอาติ๊กออกจะโดนติ๊กกลับทุกครั้งที่บันทึก
    for (const f of added) {
      const k = f.docType as ApDocKey
      if (k && !nextDocs[k]?.checked) {
        set[`docs.${k}`] = { checked: true, by, at }
        nextDocs[k] = { checked: true, by, at }
        log.push({ action: "ติ๊กอัตโนมัติจากไฟล์แนบ", field: k, by, byEmail, at })
      }
    }
  }

  // ติ๊กเอกสารแล้วต้องมีเลขที่เอกสารคู่กัน (ผู้ใช้สั่ง 10/12/2026) — ตรวจหลังรวมติ๊กจากไฟล์แนบแล้ว
  // เฉพาะคำขอที่แตะติ๊ก/ไฟล์/เลขคู่ติ๊ก · คำขออื่น (หมายเหตุ ผลตรวจ ส่งบัญชี) ไม่โดน ใบเก่าจึงไม่ค้าง
  if ((body?.docs && typeof body.docs === "object") || body?.files !== undefined
    || AP_DOC_NO_RULE_KEYS.some((k) => body?.[k] !== undefined)) {
    const nextNos = Object.fromEntries(AP_DOC_NO_RULE_KEYS.map((k) => [k, set[k] ?? current?.[k]]))
    const gaps = missingDocNos(nextDocs, nextNos)
    if (gaps.length) {
      return NextResponse.json({ error: gaps.map((g) => g.message).join(" · "), missingDocNos: gaps.map((g) => g.no) }, { status: 400 })
    }
  }

  if (body?.sentType !== undefined || body?.sentDate !== undefined) {
    const bodySentType = body?.sentType !== undefined ? s(body.sentType) : undefined
    const sentType = s(bodySentType ?? current?.sentType)
    const sentDate = s(body?.sentDate ?? current?.sentDate)
    if (!SENT_TYPES.has(sentType)) return NextResponse.json({ error: "sentType ต้องเป็น นอกรอบ หรือ ตามรอบ" }, { status: 400 })
    if (sentDate && !isValidYmd(sentDate)) return NextResponse.json({ error: "sentDate ต้องเป็น YYYY-MM-DD" }, { status: 400 })
    if (sentDate && !sentType) return NextResponse.json({ error: "ต้องเลือกว่าเป็น นอกรอบ หรือ ตามรอบ" }, { status: 400 })
    // ระบุ sentType โดยไม่มี sentDate (ทั้งจาก body และของเดิม) = ค่าจะถูกทิ้งเงียบๆ ไม่ยอมให้ทำ
    if (bodySentType && !sentDate) return NextResponse.json({ error: "ต้องระบุ sentDate เมื่อเลือก sentType" }, { status: 400 })
    // หัวใจของฟีเจอร์: ส่งบัญชีได้ต่อเมื่อประกบเอกสารครบชุด (✓DD + ✓PO + การเงิน ≥1)
    // ถ้าปล่อยผ่าน ใบที่เอกสารยังไม่ครบจะถูกมาร์คว่าส่งแล้วและหลุดออกจากยอดเกินกำหนดไปด้วย
    // การล้างวันที่ (sentDate = "") ต้องทำได้เสมอ — ยกเลิก/แก้ที่ลงผิดไว้
    if (sentDate && !isDocSetComplete(nextDocs)) {
      return NextResponse.json(
        { error: `ส่งบัญชีไม่ได้ — เอกสารยังไม่ครบชุด ขาด: ${missingDocLabels(nextDocs).join(", ")}` },
        { status: 409 },
      )
    }

    const hadSentDate = Boolean(s(current?.sentDate))
    set.sentType = sentDate ? sentType : ""
    set.sentDate = sentDate
    // เวลาที่ "คนกดส่ง" — ต่างจาก sentDate ซึ่งคือวันที่เงินจะออก (พฤหัสนอกรอบ/วันครบกำหนด)
    // เก็บเป็นฟิลด์เพราะ API ตารางตัด log ทิ้ง (projection log:0) จึงอ่านจาก log ไม่ได้
    // กดส่งซ้ำ (ใบที่เคยส่งแล้ว) = นับเป็นวันกดส่งใหม่ (ผู้ใช้สั่ง 27/10/2026) — กรองวันนี้ต้องเจอใบที่เพิ่งกด
    Object.assign(set, apSentMarkPatch(sentDate, hadSentDate, at, by))
    if (sentDate) {
      log.push({ action: `ส่งบัญชี (${sentType})`, field: "sent", detail: sentDate, by, byEmail, at })
    } else if (hadSentDate) {
      // ยกเลิกจริง (เคยมี sentDate มาก่อน) เท่านั้นถึงจะลง log — ล้างค่าที่ว่างอยู่แล้วไม่ควรลง log หลอกๆ
      log.push({ action: "ยกเลิกส่งบัญชี", field: "sent", detail: sentDate, by, byEmail, at })
    }
  }

  if (body?.note !== undefined) {
    set.note = s(body.note).slice(0, 500)
    log.push({ action: "แก้หมายเหตุ", field: "note", detail: set.note, by, byEmail, at })
  }

  if (!log.length) return NextResponse.json({ error: "ไม่มีข้อมูลให้บันทึก" }, { status: 400 })

  // findOneAndUpdate คืน state หลังเขียนจริง (ไม่ใช่ค่าที่ merge เองในหน่วยความจำ) กัน response
  // เพี้ยนจาก DB จริงเวลามีคนอื่นเขียนแทรกระหว่างนี้
  const doc = await col.findOneAndUpdate(
    { depositCode },
    // $slice: -LOG_KEEP → เก็บเฉพาะ log ล่าสุด กัน document โตชนเพดาน 16MB ของ BSON
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { $set: set, $push: { log: { $each: log, $slice: -LOG_KEEP } }, $setOnInsert: { createdAt: at, createdBy: by } } as any,
    { upsert: true, returnDocument: "after" },
  )
  // ล้างแคชหน้า AP (ค้นข้ามเดือน/รายเจ้าหนี้ ฯลฯ) — ครั้งถัดไปทุก instance ต้องเห็นค่าที่เพิ่งบันทึก
  await invalidateCache([CACHE_TAGS.ap])

  if (!doc) return NextResponse.json({ error: "บันทึกไม่สำเร็จ" }, { status: 500 })

  const docsOut = (doc.docs ?? {}) as ApDocs
  const sentDateOut = s(doc.sentDate)
  return NextResponse.json({
    ok: true,
    docs: docsOut,
    ...readDocNos(doc),
    sentMarkedAt: s(doc.sentMarkedAt),
    sentMarkedBy: s(doc.sentMarkedBy),
    review: (doc.review ?? { status: "", note: "" }) as ApReview,
    items: (doc.items ?? {}) as Record<string, unknown>,
    files: (doc.files ?? []) as ApFile[],
    sentType: s(doc.sentType),
    sentDate: sentDateOut,
    pay: doc.pay ?? null,
    nextRound: doc.nextRound ?? null,
    note: s(doc.note),
    status: apStatusOf(docsOut, sentDateOut),
  })
}
