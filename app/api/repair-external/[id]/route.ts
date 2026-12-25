import { NextRequest, NextResponse } from "next/server"
import { ObjectId } from "mongodb"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import clientPromise from "@/lib/mongo"
import { buildDoc } from "../route"
import { diffRepair, writeRepairLog } from "@/lib/repair-log"
import { bkkToday } from "@/lib/bkk-time"
import { emitRepairEvents, eventBase, quotationChange } from "@/lib/repair-events"
import { badDateError, isDoneStatus, normalizeStatus, openJobConflictFilter } from "@/lib/repair-external"
import { attachGarageId } from "@/lib/atms-garage"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "repair_external"
type Params = { params: Promise<{ id: string }> }

// GET /api/repair-external/[id] — ดึงรายการเดียว (สำหรับลิงก์แชร์ ?id=)
export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "รหัสรายการไม่ถูกต้อง" }, { status: 400 })
  const client = await clientPromise
  const doc    = await client.db(DB).collection(COLL).findOne({ _id: new ObjectId(id) })
  if (!doc) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 })
  return NextResponse.json(doc)
}

// PUT /api/repair-external/[id]
export async function PUT(req: NextRequest, { params }: Params) {
  const { id } = await params
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "รหัสรายการไม่ถูกต้อง" }, { status: 400 })
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== "object") return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง ลองใหม่อีกครั้ง" }, { status: 400 })
  const doc  = await attachGarageId(buildDoc(body))
  // กติกาเดียวกับตอนสร้าง — บันทึกทับโดยไม่มีทะเบียน/สถานะ จะได้ใบงานที่หาไม่เจอในตาราง
  if (!doc.plate)  return NextResponse.json({ error: "กรุณาระบุทะเบียนรถ" }, { status: 400 })
  if (!doc.status) return NextResponse.json({ error: "กรุณาเลือกสถานะ" }, { status: 400 })

  const session = await getServerSession(authOptions)
  const client  = await clientPromise
  const db      = client.db(DB)
  const col     = db.collection(COLL)

  const existing = await col.findOne({ _id: new ObjectId(id) })
  if (!existing) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 })
  const dateErr = badDateError(doc, existing)
  if (dateErr) return NextResponse.json({ error: dateErr }, { status: 400 })

  // ล็อกสถานะปิดงาน (รถเสร็จ/ลงคันเสร็จ) — เปลี่ยน/ย้อนสถานะกลับไม่ได้เมื่อปิดงานแล้ว
  const existingStatus = String(existing.status ?? "")
  if (isDoneStatus(existingStatus) && doc.status !== existingStatus) {
    return NextResponse.json({ error: "รายการที่ปิดงานแล้ว ย้อนสถานะกลับไม่ได้" }, { status: 409 })
  }

  // กันซ้ำ: เฉพาะงานอู่นอก (อะไหล่ลงคันเปิดซ้ำคันได้)
  const conflict = isDoneStatus(doc.status) ? null : openJobConflictFilter(doc)
  if (conflict) {
    const dup = await col.findOne({ ...conflict, _id: { $ne: new ObjectId(id) } })
    if (dup) {
      const which = dup.plate === doc.plate ? `ทะเบียน ${doc.plate}` : `เบอร์รถ ${doc.fleetNo}`
      return NextResponse.json({ error: `รถ ${which} มีใบงานอู่นอกที่ยังไม่ปิดอยู่แล้ว (ต้องปิดงานหรือลบใบเดิมก่อน)` }, { status: 409 })
    }
  }

  const changes = diffRepair(existing, doc)
  const now = new Date()
  // อัปเดตวันเข้าสถานะเมื่อสถานะเปลี่ยนเท่านั้น (ไว้คำนวณ "ค้างในสถานะกี่วัน")
  // เทียบหลังแปลงชื่อเก่า — ใบที่ยังเก็บ "รอรถเข้า" ไม่ถือว่าเปลี่ยนสถานะ (วันค้างในสถานะไม่ถูกรีเซ็ต)
  const statusChanged = normalizeStatus(String(existing.status ?? "")) !== doc.status
  const statusSince = statusChanged ? bkkToday() : (existing.statusSince ?? "")
  const statusSinceAt = statusChanged ? now.toISOString() : (existing.statusSinceAt ?? "")
  const editedBy = session?.user?.name || session?.user?.email || existing.editedBy || ""
  // คนแก้อู่ → เริ่มช่วงพักทันที กันรอบ sync ตาม Mena-Next ดึงอู่เดิมกลับมาทับระหว่างที่กำลังส่งไป Mena-Next
  const garageEdited = String(existing.garage ?? "") !== String(doc.garage ?? "") ? { nextPushAt: now, nextPushFrom: null, garageSyncHold: null } : {}
  await col.updateOne({ _id: new ObjectId(id) }, { $set: { ...doc, ...garageEdited, statusSince, statusSinceAt, editedBy, updatedAt: now } })

  // บันทึก log เฉพาะเมื่อมีการเปลี่ยนแปลงจริง
  if (changes.length > 0) {
    const sc = changes.find((c) => c.field === "status")
    await writeRepairLog(db, {
      repairId: id,
      plate: doc.plate, fleetNo: doc.fleetNo,
      action: "update",
      by:      session?.user?.name  || "",
      byEmail: session?.user?.email || "",
      at: now,
      statusChange: sc ? { from: sc.from, to: sc.to } : undefined,
      changes,
    })
  }
  const base = eventBase(id, doc, existing, session?.user?.name || session?.user?.email || "", "wms", now)
  const q = quotationChange(existing, doc)
  await emitRepairEvents(db, [
    statusChanged ? { ...base, type: "status.changed", data: { from: existingStatus, to: doc.status } } : null,
    q && { ...base, type: "quotation.updated", data: q },
  ])
  return NextResponse.json({ ok: true, changed: changes.length })
}

// DELETE /api/repair-external/[id]
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { id } = await params
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "รหัสรายการไม่ถูกต้อง" }, { status: 400 })

  const session = await getServerSession(authOptions)
  const client  = await clientPromise
  const db      = client.db(DB)
  const col     = db.collection(COLL)

  const existing = await col.findOne({ _id: new ObjectId(id) })
  if (!existing) return NextResponse.json({ error: "ไม่พบรายการ อาจถูกลบไปแล้ว" }, { status: 404 })
  await col.deleteOne({ _id: new ObjectId(id) })
  await writeRepairLog(db, {
    repairId: id,
    plate: existing.plate ?? "", fleetNo: existing.fleetNo ?? "",
    action: "delete",
    by:      session?.user?.name  || "",
    byEmail: session?.user?.email || "",
    at: new Date(),
  })
  return NextResponse.json({ ok: true })
}
