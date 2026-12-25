import { NextRequest, NextResponse } from "next/server"
import { ObjectId } from "mongodb"
import clientPromise from "@/lib/mongo"
import { DONE_STATUSES, isDoneStatus, JOB_TYPE_GARAGE, JOB_TYPE_PARTS, openJobConflictFilter, badDateError, normalizeStatus } from "@/lib/repair-external"
import { REPAIR_LOG_COLL, diffRepair, writeRepairLog } from "@/lib/repair-log"
import { buildDoc, validateStatus } from "../route"
import { bkkToday, bkkTimestamps } from "@/lib/bkk-time"
import { MEDIA_CDN_BASE } from "@/lib/media"
import { emitRepairEvents, eventBase, quotationChange } from "@/lib/repair-events"
import { attachGarageId } from "@/lib/atms-garage"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "repair_external"
const COMMENT_COLL = "repair_external_comment"
// field เวลาที่ต้องแปลงเป็นเวลาไทยก่อนส่งออก
const TIME_FIELDS = ["createdAt", "updatedAt", "statusSinceAt", "lastCheckedAt"]
// field ไฟล์ (รูป/PDF) ที่ส่งออก — images = ไฟล์แนบของงาน · quotationImages = ใบเสนอราคา · negotiationImages = หลักฐานต่อรองราคา
const FILE_FIELDS = ["images", "quotationImages", "negotiationImages"] as const

// เติม fileType ให้ปลายทางรู้ว่าเปิดเป็นรูปหรือ PDF — ดูจากนามสกุลชื่อไฟล์ (เหมือนหน้าเว็บ)
// เพราะ batchId "doc" มีทั้ง PDF และรูปที่อัปโหลดผ่าน /sync/upload
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withFileType(arr: unknown): any[] {
  if (!Array.isArray(arr)) return []
  return arr.filter(Boolean).map((f) => ({ ...f, fileType: /\.pdf$/i.test(String(f.filename ?? "")) ? "pdf" : "image" }))
}

// เขียนผ่าน API public — ไฟล์ batchId "doc" ต้องเป็นลิงก์ที่ได้จาก /sync/upload (ใน bucket ของเรา) เท่านั้น
// (ไฟล์แบบอื่น normalizeImages สร้าง URL ใหม่จาก batchId/mediaId ให้เองอยู่แล้ว)
const DOC_URL_PREFIX = `${MEDIA_CDN_BASE}/media-docs/`
function badFileError(doc: Record<string, unknown>): string | null {
  for (const f of FILE_FIELDS) {
    const arr = doc[f]
    if (!Array.isArray(arr)) continue
    for (const it of arr) {
      if (!it || typeof it !== "object") return `${f}: รูปแบบไฟล์ไม่ถูกต้อง — ใช้ค่า file จาก POST /sync/upload`
      const x = it as Record<string, unknown>
      if (x.batchId === "doc" && !String(x.webpUrl ?? "").startsWith(DOC_URL_PREFIX)) {
        return `${f}: ลิงก์ไฟล์ต้องมาจาก POST /api/repair-external/sync/upload เท่านั้น`
      }
      if (!String(x.filename ?? "").trim()) return `${f}: ไฟล์ต้องมี filename`
    }
  }
  return null
}

// รหัสใบงานฝั่ง Mena-Next (Job Request) — เก็บคู่กับใบงาน WMS ไว้ผูกสองระบบ
// ตั้งได้เฉพาะผ่าน /sync (buildDoc ไม่มี field นี้ → หน้าเว็บบันทึกทับก็ไม่หาย)
// undefined = ไม่ได้ส่งมา (คงค่าเดิม) · error = รูปแบบผิด
function readNextJobId(body: Record<string, unknown>): { value?: string; error?: string } {
  if (!("nextJobId" in body)) return {}
  const v = String(body.nextJobId ?? "").trim()
  if (v.length > 64) return { error: "nextJobId ยาวเกิน 64 ตัวอักษร" }
  return { value: v }
}

// กัน regex พิเศษจาก input ภายนอก (endpoint นี้เปิด public)
function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// GET /api/repair-external/sync?vehicle=<ทะเบียนหรือเบอร์รถ>&scope=active|done&type=อู่นอก|อะไหล่ลงคัน&limit=100
// Public read-only endpoint สำหรับทีมภายนอก sync ข้อมูลงานอู่นอก + อะไหล่ลงคัน
// ค้นหาด้วยทะเบียน (plate) หรือเบอร์รถ (fleetNo) อย่างใดอย่างหนึ่งด้วย parameter เดียว
// ไม่ส่ง scope = งานที่เปิดอยู่ทั้งหมด + งานปิดแล้ว (รถเสร็จ/ลงคันเสร็จ) เฉพาะรายการล่าสุด 1 รายการ
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  const vehicle = searchParams.get("vehicle")?.trim() ?? ""
  const nextJobId = searchParams.get("nextJobId")?.trim() ?? ""
  const scope   = searchParams.get("scope")?.trim()   ?? ""
  const type    = searchParams.get("type")?.trim()    ?? ""
  const limit   = Math.min(Math.max(parseInt(searchParams.get("limit") ?? "100") || 100, 1), 500)

  if (!vehicle && !nextJobId) {
    return NextResponse.json(
      { ok: false, error: "กรุณาระบุ ?vehicle= ทะเบียนหรือเบอร์รถ (เช่น ?vehicle=70-1234 หรือ ?vehicle=M123) หรือ ?nextJobId=" },
      { status: 400 }
    )
  }

  const rx = { $regex: escapeRegex(vehicle), $options: "i" }
  // nextJobId = ตรงตัว (ผูกกับใบงานเดียว) · vehicle = ค้นบางส่วนในทะเบียน/เบอร์รถ
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const base: Record<string, any> = nextJobId ? { nextJobId } : { $or: [{ plate: rx }, { fleetNo: rx }] }
  // เอกสารเก่าไม่มี jobType = อู่นอก
  if (type === JOB_TYPE_PARTS)       base.jobType = JOB_TYPE_PARTS
  else if (type === JOB_TYPE_GARAGE) base.jobType = { $ne: JOB_TYPE_PARTS }
  // ไฟล์แนบ/ใบเสนอราคาส่งเป็นลิงก์ (ไม่ใช่ตัวไฟล์) · ปิดได้ด้วย ?files=0 ถ้าต้องการ payload เบา
  const withFiles  = searchParams.get("files") !== "0"
  const projection = withFiles ? {} : Object.fromEntries(FILE_FIELDS.map((f) => [f, 0]))
  const sort = { receivedDate: -1 as const, _id: -1 as const }

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  let items
  if (scope === "done") {
    items = await col.find({ ...base, status: { $in: DONE_STATUSES } })
      .project(projection).sort(sort).limit(limit).toArray()
  } else if (scope === "active") {
    items = await col.find({ ...base, status: { $nin: DONE_STATUSES } })
      .project(projection).sort(sort).limit(limit).toArray()
  } else {
    // default: งานที่ยังไม่เสร็จทั้งหมด + งานปิดแล้วล่าสุด 1 รายการ
    const [active, latestDone] = await Promise.all([
      col.find({ ...base, status: { $nin: DONE_STATUSES } })
        .project(projection).sort(sort).limit(limit).toArray(),
      col.find({ ...base, status: { $in: DONE_STATUSES } })
        .project(projection).sort(sort).limit(1).toArray(),
    ])
    items = [...active, ...latestDone]
  }

  // ── ประวัติการแก้ไข (repair_external_log) แนบต่อรายการ — เรียงเก่า→ใหม่ ──
  // ปิดได้ด้วย ?history=0 ถ้าต้องการ payload เบา
  const withHistory = searchParams.get("history") !== "0"
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let out: any[] = items
  if (withHistory && items.length) {
    const ids  = items.map((i) => String(i._id))
    const logs = await client.db(DB).collection(REPAIR_LOG_COLL)
      .find({ repairId: { $in: ids } })
      .project({ _id: 0, repairId: 1, action: 1, by: 1, at: 1, statusChange: 1, changes: 1 })
      .sort({ at: 1 })
      .toArray()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const byId = new Map<string, any[]>()
    for (const l of logs) {
      const k = String(l.repairId)
      if (!byId.has(k)) byId.set(k, [])
      const { repairId: _r, ...rest } = l
      byId.get(k)!.push(rest)
    }
    out = items.map((i) => ({ ...i, history: byId.get(String(i._id)) ?? [] }))
  }

  // ── ความคิดเห็น/โน้ตในรายการ (repair_external_comment) แนบต่อรายการ — เรียงเก่า→ใหม่ ──
  // ปิดได้ด้วย ?comments=0 · ไม่ส่ง byEmail ออก เพราะ GET นี้เปิด public
  const withComments = searchParams.get("comments") !== "0"
  if (withComments && items.length) {
    const ids = items.map((i) => String(i._id))
    const comments = await client.db(DB).collection(COMMENT_COLL)
      .find({ repairId: { $in: ids } })
      .project({ repairId: 1, parentId: 1, text: 1, by: 1, at: 1, editedAt: 1, kind: 1, status: 1, statusFrom: 1, stageEta: 1 })
      .sort({ at: 1 })
      .limit(2000)
      .toArray()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cById = new Map<string, any[]>()
    for (const c of comments) {
      const k = String(c.repairId)
      if (!cById.has(k)) cById.set(k, [])
      // id ส่งออกด้วย เพราะ reply อ้างถึงกันผ่าน parentId
      cById.get(k)!.push({ id: String(c._id), parentId: c.parentId ?? null, kind: c.kind ?? "note", text: c.text ?? "", by: c.by ?? "", at: c.at, ...(c.editedAt ? { editedAt: c.editedAt } : {}) })
    }
    out = out.map((i) => ({ ...i, comments: cById.get(String(i._id)) ?? [] }))
  }

  // เวลาทั้งหมดที่ส่งออกเป็นเวลาไทย (+07:00) — เดิมเป็น UTC (…Z) อ่านแล้วสับสน
  out = out.map((i) => ({
    ...bkkTimestamps(i, TIME_FIELDS),
    ...(withFiles ? Object.fromEntries(FILE_FIELDS.map((f) => [f, withFileType(i[f])])) : {}),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...(i.history ? { history: i.history.map((h: any) => bkkTimestamps(h, ["at"])) } : {}),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...(i.dailyChecks ? { dailyChecks: i.dailyChecks.map((c: any) => bkkTimestamps(c, ["at"])) } : {}),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...(i.comments ? { comments: i.comments.map((c: any) => bkkTimestamps(c, ["at", "editedAt"])) } : {}),
  }))

  return NextResponse.json({ ok: true, vehicle, scope: scope || "default", type: type || "all", count: out.length, timezone: "Asia/Bangkok (+07:00)", items: out })
}

// ── Write API สำหรับทีมภายนอก — ต้องส่ง header x-api-key (middleware บังคับ) ──
// ผู้ทำรายการ: ส่ง header "x-user: ชื่อ" เพื่อบันทึกใน log (ไม่ส่ง = "API ภายนอก")
// HTTP header ถูกตีความเป็น latin-1 — ชื่อไทยต้อง decode กลับเป็น UTF-8
function apiUser(req: NextRequest): string {
  const raw = req.headers.get("x-user")?.trim() || ""
  if (!raw) return "API ภายนอก"
  if (/[-ÿ]/.test(raw)) {
    try { return Buffer.from(raw, "latin1").toString("utf8") } catch { /* ใช้ค่าดิบ */ }
  }
  return raw
}
// "วันนี้" ต้องเป็นวันตามเวลาไทย — ถ้าใช้ UTC ช่วงเที่ยงคืน-7 โมงเช้าจะได้วันที่ของเมื่อวาน
const todayStr = () => bkkToday()

// POST /api/repair-external/sync — เปิดรายการใหม่ (กติกาเดียวกับหน้าเว็บ)
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const doc  = await attachGarageId(buildDoc(body))
  if (!doc.plate)  return NextResponse.json({ ok: false, error: "กรุณาระบุ plate (ทะเบียนรถ)" }, { status: 400 })
  if (!doc.status) return NextResponse.json({ ok: false, error: "กรุณาระบุ status" }, { status: 400 })
  const statusErr = validateStatus(doc.jobType, doc.status)
  if (statusErr) return NextResponse.json({ ok: false, error: statusErr }, { status: 400 })
  const dateErr = badDateError(doc)
  if (dateErr) return NextResponse.json({ ok: false, error: dateErr }, { status: 400 })
  const fileErr = badFileError(doc)
  if (fileErr) return NextResponse.json({ ok: false, error: fileErr }, { status: 400 })
  const nj = readNextJobId(body)
  if (nj.error) return NextResponse.json({ ok: false, error: nj.error }, { status: 400 })

  const by     = apiUser(req)
  const client = await clientPromise
  const db     = client.db(DB)
  const col    = db.collection(COLL)

  // Job Request เดิมส่งซ้ำ (retry) → ไม่เปิดใบใหม่ ตอบ id เดิม
  if (nj.value) {
    const same = await col.findOne({ nextJobId: nj.value }, { projection: { _id: 1 } })
    if (same) return NextResponse.json({ ok: false, error: "nextJobId นี้มีใบงานอยู่แล้ว", existingId: String(same._id) }, { status: 409 })
  }

  // กันซ้ำ: งานอู่นอก 1 คัน 1 ใบที่ยังไม่ปิด · อะไหล่ลงคันเปิดซ้ำคันได้
  const conflict = isDoneStatus(doc.status) ? null : openJobConflictFilter(doc)
  if (conflict) {
    const dup = await col.findOne(conflict)
    if (dup) {
      return NextResponse.json({ ok: false, error: `รถคันนี้มีใบงานอู่นอกที่ยังไม่ปิดอยู่แล้ว`, existingId: String(dup._id) }, { status: 409 })
    }
  }

  const now = new Date()
  const result = await col.insertOne({ ...doc, ...(nj.value ? { nextJobId: nj.value } : {}), statusSince: todayStr(), statusSinceAt: now.toISOString(), createdBy: by, editedBy: by, createdAt: now, updatedAt: now })
  await writeRepairLog(db, {
    repairId: result.insertedId.toString(),
    plate: doc.plate, fleetNo: doc.fleetNo,
    action: "create", by, byEmail: "", at: now,
    statusChange: { from: "", to: doc.status },
  })
  const base = eventBase(result.insertedId.toString(), { ...doc, nextJobId: nj.value ?? "" }, null, by, "api", now)
  const q = quotationChange(null, doc)
  await emitRepairEvents(db, [
    { ...base, type: "job.created", data: { jobType: doc.jobType, symptom: doc.symptom, mrNo: doc.mrNo } },
    q && { ...base, type: "quotation.updated", data: q },
  ])
  return NextResponse.json({ ok: true, id: String(result.insertedId), nextJobId: nj.value || null, ...doc }, { status: 201 })
}

// อัปเดตรายการ (ใช้ร่วม PUT = ส่งครบทุก field / PATCH = ส่งเฉพาะ field ที่แก้)
async function updateRecord(req: NextRequest, partial: boolean) {
  const body = await req.json().catch(() => ({}))
  const nj   = readNextJobId(body)
  if (nj.error) return NextResponse.json({ ok: false, error: nj.error }, { status: 400 })
  let id     = String(body.id ?? "").trim()

  const by     = apiUser(req)
  const client = await clientPromise
  const db     = client.db(DB)
  const col    = db.collection(COLL)

  // ระบุใบงานด้วย id (WMS) หรือ nextJobId (Mena-Next) อย่างใดอย่างหนึ่ง
  if (!ObjectId.isValid(id) && nj.value) {
    const hit = await col.findOne({ nextJobId: nj.value }, { projection: { _id: 1 } })
    if (!hit) return NextResponse.json({ ok: false, error: "ไม่พบใบงานของ nextJobId นี้" }, { status: 404 })
    id = String(hit._id)
  }
  if (!ObjectId.isValid(id)) return NextResponse.json({ ok: false, error: "กรุณาระบุ id (จาก GET /sync) หรือ nextJobId" }, { status: 400 })
  const _id    = new ObjectId(id)

  const existing = await col.findOne({ _id })
  if (!existing) return NextResponse.json({ ok: false, error: "ไม่พบรายการ" }, { status: 404 })
  // ผูก nextJobId ให้ใบเดิม — ห้ามซ้ำกับใบอื่น
  if (nj.value && nj.value !== existing.nextJobId) {
    const taken = await col.findOne({ nextJobId: nj.value, _id: { $ne: _id } }, { projection: { _id: 1 } })
    if (taken) return NextResponse.json({ ok: false, error: "nextJobId นี้ผูกกับใบงานอื่นแล้ว", existingId: String(taken._id) }, { status: 409 })
  }

  // PATCH: field ที่ไม่ส่งมา ใช้ค่าเดิม · PUT: ใช้ body ทั้งชุด
  const doc = await attachGarageId(buildDoc(partial ? { ...existing, ...body } : body), existing)

  const statusErr = validateStatus(doc.jobType, doc.status)
  if (statusErr) return NextResponse.json({ ok: false, error: statusErr }, { status: 400 })
  const dateErr = badDateError(doc, existing)
  if (dateErr) return NextResponse.json({ ok: false, error: dateErr }, { status: 400 })
  const fileErr = badFileError(doc)
  if (fileErr) return NextResponse.json({ ok: false, error: fileErr }, { status: 400 })

  // ล็อกสถานะปิดงาน — เปลี่ยน/ย้อนไม่ได้
  const existingStatus = String(existing.status ?? "")
  if (isDoneStatus(existingStatus) && doc.status !== existingStatus) {
    return NextResponse.json({ ok: false, error: "รายการที่ปิดงานแล้ว ย้อนสถานะกลับไม่ได้" }, { status: 409 })
  }

  // กันซ้ำเหมือนหน้าเว็บ — เฉพาะงานอู่นอก
  if (!isDoneStatus(doc.status)) {
    const conflict = openJobConflictFilter(doc)
    const dup = conflict ? await col.findOne({ ...conflict, _id: { $ne: _id } }) : null
    if (dup) return NextResponse.json({ ok: false, error: "รถคันนี้มีใบงานอู่นอกที่ยังไม่ปิดอยู่แล้ว", existingId: String(dup._id) }, { status: 409 })
  }

  const changes = diffRepair(existing, doc)
  const now = new Date()
  // เทียบหลังแปลงชื่อเก่า — ใบที่ยังเก็บชื่อสถานะเดิม (เช่น "รอรถเข้า") ไม่นับว่าเปลี่ยน
  // ไม่งั้น PATCH ช่องอื่นจะรีเซ็ตวันค้างในสถานะ และเขียนข้อความอัพเดทอัตโนมัติที่ไม่ได้เกิดขึ้นจริง
  const statusChanged = normalizeStatus(existingStatus) !== doc.status
  const statusSince = statusChanged ? todayStr() : (existing.statusSince ?? "")
  const statusSinceAt = statusChanged ? now.toISOString() : (existing.statusSinceAt ?? "")
  await col.updateOne({ _id }, { $set: { ...doc, ...(nj.value !== undefined ? { nextJobId: nj.value } : {}), statusSince, statusSinceAt, editedBy: by, updatedAt: now } })

  // สถานะเปลี่ยนจากระบบภายนอก → เขียนข้อความอัพเดทให้อัตโนมัติ
  // ฝั่งเว็บบังคับพิมพ์ข้อความทุกครั้งอยู่แล้ว ทางนี้บังคับไม่ได้ แต่ไทม์ไลน์ต้องไม่ขาดช่วง
  let noteId: string | undefined
  if (statusChanged) {
    const sent = String(body.note ?? "").trim()
    const inserted = await db.collection(COMMENT_COLL).insertOne({
      repairId: id,
      parentId: null,
      kind:     "update",
      text:     sent || `อัพเดทจากระบบภายนอก: ${existingStatus || "—"} → ${doc.status}`,
      status:     doc.status,
      statusFrom: existingStatus,
      stageEta:   String(doc.stageEta ?? ""),
      by:       by || "ระบบภายนอก",
      byEmail:  "",
      at:       now,
    })
    noteId = String(inserted.insertedId)
  }

  if (changes.length > 0) {
    const sc = changes.find((c) => c.field === "status")
    await writeRepairLog(db, {
      repairId: id, plate: doc.plate, fleetNo: doc.fleetNo,
      action: "update", by, byEmail: "", at: now,
      statusChange: sc ? { from: sc.from, to: sc.to } : undefined,
      changes,
      noteId,
    })
  }
  const base = eventBase(id, { ...doc, ...(nj.value !== undefined ? { nextJobId: nj.value } : {}) }, existing, by, "api", now)
  const q = quotationChange(existing, doc)
  await emitRepairEvents(db, [
    statusChanged ? { ...base, type: "status.changed", data: { from: existingStatus, to: doc.status, note: String(body.note ?? "").trim() } } : null,
    q && { ...base, type: "quotation.updated", data: q },
  ])
  return NextResponse.json({ ok: true, id, changed: changes.length, status: doc.status })
}

// PUT /api/repair-external/sync — อัปเดตทั้งรายการ (ต้องส่ง field ครบ)
export async function PUT(req: NextRequest) { return updateRecord(req, false) }

// PATCH /api/repair-external/sync — อัปเดตบางส่วน (ส่งเฉพาะ id + field ที่แก้ เช่น status)
export async function PATCH(req: NextRequest) { return updateRecord(req, true) }
