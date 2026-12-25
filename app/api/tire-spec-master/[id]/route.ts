import { NextRequest, NextResponse } from "next/server"
import clientPromise from "@/lib/mongo"
import { ObjectId } from "mongodb"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "tire_spec_master"

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== "object") return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" }, { status: 400 })
  const brand     = String(body.brand     ?? "").trim()
  const tireSize  = String(body.tireSize  ?? "").trim()
  const tireModel = String(body.tireModel ?? "").trim()
  const distance      = Number(body.distance) || 0
  const distanceFront = Number(body.distanceFront) || 0
  const distanceRear  = Number(body.distanceRear)  || 0
  const branch        = String(body.branch ?? "").trim()

  if (!brand || !tireSize || !tireModel || (distance <= 0 && distanceFront <= 0 && distanceRear <= 0))
    return NextResponse.json({ error: "กรอกยี่ห้อ ขนาด รุ่น และระยะทางให้ครบก่อนบันทึก" }, { status: 400 })

  let oid: ObjectId
  try { oid = new ObjectId(id) } catch { return NextResponse.json({ error: "invalid id" }, { status: 400 }) }

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  const update = {
    brand, tireSize, tireModel, branch,
    distance: distance || distanceRear || distanceFront,
    distanceFront, distanceRear,
    productCode: String(body.productCode ?? "").trim(),
    productName: String(body.productName ?? "").trim(),
    // แถวที่ระบบเติมระยะให้อัตโนมัติติดธง needsReview ไว้ — คนกดบันทึกเมื่อไหร่ถือว่ายืนยันแล้ว
    needsReview: body.needsReview === true,
    updatedAt: new Date(),
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = await col.updateOne({ _id: oid } as any, { $set: update })
  if (r.matchedCount === 0) return NextResponse.json({ error: "ไม่พบสเปคนี้ (อาจถูกลบไปแล้ว)" }, { status: 404 })
  return NextResponse.json({ _id: id, ...update })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  let oid: ObjectId
  try { oid = new ObjectId(id) } catch { return NextResponse.json({ error: "invalid id" }, { status: 400 }) }

  const client = await clientPromise
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await client.db(DB).collection(COLL).deleteOne({ _id: oid } as any)
  return NextResponse.json({ ok: true })
}
