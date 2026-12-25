import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import clientPromise from "@/lib/mongo"
import { writeRepairLog } from "@/lib/repair-log"
import { JOB_TYPE_GARAGE, JOB_TYPE_PARTS, DONE_STATUSES, isDoneStatus, openJobConflictFilter, statusQueryValues, statusesFor, normalizeStatus, fixBeYear, badDateError } from "@/lib/repair-external"
import { normalizeImages } from "@/lib/media"
import { emitRepairEvents, eventBase, quotationChange } from "@/lib/repair-events"
import { bkkToday } from "@/lib/bkk-time"
import { attachGarageId } from "@/lib/atms-garage"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "repair_external"

// ช่องค้นหาพิมพ์อะไรมาก็ได้ — กันตัวอักษรพิเศษของ regex เช่น "(" "+" ทำให้ query พังเป็น 500
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** สถานะต้องอยู่ใน workflow ของประเภทงานนั้น — คืนข้อความ error ถ้าไม่ผ่าน (null = ผ่าน) */
export function validateStatus(jobType: string, status: string): string | null {
  if (!status) return null
  const allowed = statusesFor(jobType).map((s) => s.value)
  return allowed.includes(status)
    ? null
    : `สถานะ "${status}" ไม่อยู่ใน workflow ของ ${jobType} (ใช้ได้: ${allowed.join(", ")})`
}

// แปลง body → doc ที่จะบันทึก (ใช้ร่วมกับ PUT ผ่าน buildDoc)
export function buildDoc(body: Record<string, unknown>) {
  const s = (v: unknown) => String(v ?? "").trim()
  return {
    jobType:      s(body.jobType) === JOB_TYPE_PARTS ? JOB_TYPE_PARTS : JOB_TYPE_GARAGE,
    // ปี พ.ศ. ที่พิมพ์ลงช่องวันที่ → แปลงเป็น ค.ศ. ก่อนบันทึก (ทุกทางเขียนผ่าน buildDoc)
    receivedDate:  fixBeYear(s(body.receivedDate)),
    garageInDate:  fixBeYear(s(body.garageInDate)),
    dueDate:       fixBeYear(s(body.dueDate)),
    completedDate: fixBeYear(s(body.completedDate)),
    mrNo:         s(body.mrNo),
    symptom:      s(body.symptom),
    plate:        s(body.plate),
    fleetNo:      s(body.fleetNo),
    driverName:   s(body.driverName),
    driverPhone:  s(body.driverPhone),
    breakdownLocation: s(body.breakdownLocation),
    cementStatus: s(body.cementStatus),
    drivableStatus: s(body.drivableStatus),
    fleet:        s(body.fleet),
    plant:        s(body.plant),
    garage:       s(body.garage),
    // แปลงชื่อสถานะเดิมเป็นชื่อปัจจุบัน — ทีมภายนอกที่ยังส่ง "รอรถเข้า" มาจะไม่โดน 400
    status:       normalizeStatus(s(body.status)),
    // วันคาดว่าจะพ้นสถานะปัจจุบัน — ผูกกับขั้น เปลี่ยนสถานะทีไรต้องตั้งใหม่
    stageEta:     fixBeYear(s(body.stageEta)),
    // tickbox รอใบเสนอราคา — ใช้กับงานอู่นอกเท่านั้น (อะไหล่ลงคันมีสถานะ รอใบเสนอราคา ใน workflow อยู่แล้ว)
    waitingQuote: s(body.jobType) !== JOB_TYPE_PARTS && body.waitingQuote ? "รอใบเสนอราคา" : "",
    prCode:       s(body.prCode),
    poCode:       s(body.poCode),
    note:         s(body.note),
    repairPrice:  Number(body.repairPrice) || 0,
    warranty:     s(body.warranty),
    negotiationScope: s(body.negotiationScope) || "ทั้งหมด",
    negotiationItem:  s(body.negotiationItem),
    offerPrice:      Number(body.offerPrice) || 0,
    negotiatedPrice: Number(body.negotiatedPrice) || 0,
    offerWarranty:   s(body.offerWarranty),
    negotiationImages: normalizeImages(body.negotiationImages),
    quotationDetail:   s(body.quotationDetail),
    quotationImages:   normalizeImages(body.quotationImages),
    images:       normalizeImages(body.images),
  }
}

// GET /api/repair-external?q=&status=&garage=&plate=&dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD&limit=500
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  const q        = searchParams.get("q")?.trim()        ?? ""
  const status   = searchParams.get("status")?.trim()   ?? ""
  const scope    = searchParams.get("scope")?.trim()    ?? ""  // active = ยังไม่เสร็จ, done = รถเสร็จ/ลงคันเสร็จ
  const type     = searchParams.get("type")?.trim()     ?? ""  // อู่นอก | อะไหล่ลงคัน (ว่าง = ทั้งหมด)
  const garage    = searchParams.get("garage")?.trim()    ?? ""
  const fleet     = searchParams.get("fleet")?.trim()     ?? ""
  const createdBy = searchParams.get("createdBy")?.trim() ?? ""
  const editedBy  = searchParams.get("editedBy")?.trim()  ?? ""
  const plate    = searchParams.get("plate")?.trim()    ?? ""
  const dateFrom = searchParams.get("dateFrom")?.trim() ?? ""
  const dateTo   = searchParams.get("dateTo")?.trim()   ?? ""
  const limit    = Math.min(Math.max(parseInt(searchParams.get("limit") ?? "500") || 500, 1), 2000)

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filter: Record<string, any> = {}
  if (status)               filter.status = { $in: statusQueryValues(status) }
  else if (scope === "done")   filter.status = { $in: DONE_STATUSES }
  else if (scope === "active") filter.status = { $nin: DONE_STATUSES }
  // เอกสารเก่าไม่มี jobType = อู่นอก
  if (type === JOB_TYPE_PARTS)       filter.jobType = JOB_TYPE_PARTS
  else if (type === JOB_TYPE_GARAGE) filter.jobType = { $ne: JOB_TYPE_PARTS }
  if (garage)    filter.garage    = garage
  if (fleet)     filter.fleet     = fleet
  if (createdBy) filter.createdBy = createdBy
  if (editedBy)  filter.editedBy  = editedBy
  if (plate)  filter.plate  = { $regex: escapeRegex(plate), $options: "i" }
  if (dateFrom || dateTo) {
    filter.receivedDate = {}
    if (dateFrom) filter.receivedDate.$gte = dateFrom
    if (dateTo)   filter.receivedDate.$lte = dateTo
  }
  if (q) {
    const rx = escapeRegex(q)
    filter["$or"] = [
      { mrNo:    { $regex: rx, $options: "i" } },
      { plate:   { $regex: rx, $options: "i" } },
      { fleetNo: { $regex: rx, $options: "i" } },
      { symptom: { $regex: rx, $options: "i" } },
      { garage:  { $regex: rx, $options: "i" } },
      { prCode:  { $regex: rx, $options: "i" } },
      { poCode:  { $regex: rx, $options: "i" } },
      { note:    { $regex: rx, $options: "i" } },
    ]
  }

  const items = await col
    .find(filter)
    .sort({ receivedDate: -1, _id: -1 })
    .limit(limit)
    .toArray()

  return NextResponse.json(items)
}

// POST /api/repair-external — เพิ่มรายการซ่อมใหม่
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== "object") return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง ลองใหม่อีกครั้ง" }, { status: 400 })
  const doc  = await attachGarageId(buildDoc(body))
  if (!doc.plate)  return NextResponse.json({ error: "กรุณาระบุทะเบียนรถ" }, { status: 400 })
  if (!doc.status) return NextResponse.json({ error: "กรุณาเลือกสถานะ" }, { status: 400 })
  // ใบใหม่ต้องใช้สถานะใน workflow ของประเภทงานนั้น (กติกาเดียวกับ POST /sync)
  const statusErr = validateStatus(doc.jobType, doc.status)
  if (statusErr) return NextResponse.json({ error: statusErr }, { status: 400 })
  const dateErr = badDateError(doc)
  if (dateErr) return NextResponse.json({ error: dateErr }, { status: 400 })

  const session = await getServerSession(authOptions)
  const client  = await clientPromise
  const db      = client.db(DB)
  const col     = db.collection(COLL)

  // กันซ้ำ: งาน "อู่นอก" 1 คัน มีใบที่ยังไม่ปิดได้แค่ 1 ใบ · อะไหล่ลงคันเปิดซ้ำคันได้ (ดู openJobConflictFilter)
  const conflict = isDoneStatus(doc.status) ? null : openJobConflictFilter(doc)
  if (conflict) {
    const dup = await col.findOne(conflict)
    if (dup) {
      const which = dup.plate === doc.plate ? `ทะเบียน ${doc.plate}` : `เบอร์รถ ${doc.fleetNo}`
      return NextResponse.json({ error: `รถ ${which} มีใบงานอู่นอกที่ยังไม่ปิดอยู่แล้ว เปิดใหม่ไม่ได้ (ต้องปิดงานหรือลบใบเดิมก่อน)` }, { status: 409 })
    }
  }

  const now   = new Date()
  const today = bkkToday()  // วันไทย — UTC จะได้วันของเมื่อวานช่วง 00:00-07:00
  const by    = session?.user?.name || session?.user?.email || ""
  const result = await col.insertOne({ ...doc, statusSince: today, statusSinceAt: now.toISOString(), createdBy: by, editedBy: by, createdAt: now, updatedAt: now })
  await writeRepairLog(db, {
    repairId: result.insertedId.toString(),
    plate: doc.plate, fleetNo: doc.fleetNo,
    action: "create",
    by:      session?.user?.name  || "",
    byEmail: session?.user?.email || "",
    at: now,
    statusChange: { from: "", to: doc.status },
  })
  const base = eventBase(result.insertedId.toString(), doc, null, by, "wms", now)
  const q = quotationChange(null, doc)
  await emitRepairEvents(db, [
    { ...base, type: "job.created", data: { jobType: doc.jobType, symptom: doc.symptom, mrNo: doc.mrNo } },
    q && { ...base, type: "quotation.updated", data: q },
  ])
  return NextResponse.json({ ...doc, _id: result.insertedId }, { status: 201 })
}
