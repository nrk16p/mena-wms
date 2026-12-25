import { NextRequest, NextResponse } from "next/server"
import { ObjectId } from "mongodb"
import clientPromise from "@/lib/mongo"
import { normStatus } from "@/lib/tire"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "tire_stock"
type Params = { params: Promise<{ id: string }> }

// PUT /api/tire-stock/[id]
export async function PUT(req: NextRequest, { params }: Params) {
  const { id } = await params
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body: any = await req.json().catch(() => null)
  if (!body || typeof body !== "object") return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" }, { status: 400 })
  const serialNo = String(body.serialNo ?? "").trim()
  if (!serialNo) return NextResponse.json({ error: "กรุณาระบุ Serial No" }, { status: 400 })

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  const _id = new ObjectId(id)
  const current = await col.findOne({ _id }, { projection: { branch: 1 } })
  if (!current) return NextResponse.json({ error: "ไม่พบรายการนี้ อาจถูกลบไปแล้ว" }, { status: 404 })

  // กติกาเดียวกับตอนเพิ่ม: Serial No ห้ามซ้ำในสาขาเดียวกัน (แก้ให้ชนกับเส้นอื่นไม่ได้)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dup = await col.findOne({ branch: current.branch, serialNo, _id: { $ne: _id } } as any, { projection: { _id: 1 } })
  if (dup) return NextResponse.json({ error: `Serial No "${serialNo}" มีอยู่แล้วในสาขานี้` }, { status: 409 })

  const update = {
    prCode:      body.prCode      ?? "",
    ddCode:      body.ddCode      ?? "",
    depositDate: body.depositDate ?? "",
    productCode: body.productCode ?? "",
    productName: body.productName ?? "",
    serialNo,
    unitPrice:   Number(body.unitPrice) || 0,
    brand:       body.brand       ?? "",
    tireSize:    body.tireSize    ?? "",
    tireModel:   body.tireModel   ?? "",
    distance:    Number(body.distance) || 0,
    status:      normStatus(body.status),
    tireType:      body.tireType      ?? "",
    warrantyUntil: body.warrantyUntil ?? "",
    updatedAt:   new Date(),
  }

  await col.updateOne({ _id }, { $set: update })
  return NextResponse.json({ ok: true })
}

// DELETE /api/tire-stock/[id]
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { id } = await params
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 })

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)
  const res = await col.deleteOne({ _id: new ObjectId(id) })
  if (res.deletedCount === 0) return NextResponse.json({ error: "ไม่พบรายการนี้ อาจถูกลบไปแล้ว" }, { status: 404 })
  return NextResponse.json({ ok: true })
}
