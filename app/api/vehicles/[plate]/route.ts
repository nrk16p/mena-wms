import { NextRequest, NextResponse } from "next/server"
import clientPromise from "@/lib/mongo"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "vehicle_master"
type Params = { params: Promise<{ plate: string }> }

// GET /api/vehicles/[plate]
export async function GET(_req: NextRequest, { params }: Params) {
  const { plate } = await params
  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const doc = await col.findOne({ plate: decodeURIComponent(plate) } as any)
  if (!doc) return NextResponse.json({ error: "ไม่พบทะเบียนนี้" }, { status: 404 })
  return NextResponse.json(doc)
}

// ฟิลด์ที่แก้ได้ — ตั้งค่าเฉพาะฟิลด์ที่ส่งมา ฟิลด์ที่ไม่ได้ส่ง (เช่น plant / project ที่หน้าแก้ไขไม่มีช่อง) คงค่าเดิมไว้
const STR_FIELDS = [
  "fleetNo", "fleet", "brand", "branch", "vehicleType", "vehicleTypeExtra", "model", "engineNo",
  "chassisNo", "fuelType", "year", "ownership", "project", "plant", "note",
] as const
const BOOL_FIELDS = ["hasPump", "isTrailer"] as const

// PUT /api/vehicles/[plate]
export async function PUT(req: NextRequest, { params }: Params) {
  const { plate } = await params
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body: any = await req.json().catch(() => null)
  if (!body || typeof body !== "object") return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" }, { status: 400 })
  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  const update: Record<string, unknown> = { updatedAt: new Date() }
  for (const k of STR_FIELDS)  if (k in body) update[k] = body[k] ?? ""
  for (const k of BOOL_FIELDS) if (k in body) update[k] = !!body[k]

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = await col.updateOne({ plate: decodeURIComponent(plate) } as any, { $set: update })
  if (r.matchedCount === 0) return NextResponse.json({ error: "ไม่พบทะเบียนนี้ อาจถูกลบไปแล้ว" }, { status: 404 })
  return NextResponse.json({ ok: true })
}

// DELETE /api/vehicles/[plate]
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { plate } = await params
  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = await col.deleteOne({ plate: decodeURIComponent(plate) } as any)
  if (r.deletedCount === 0) return NextResponse.json({ error: "ไม่พบทะเบียนนี้ อาจถูกลบไปแล้ว" }, { status: 404 })
  return NextResponse.json({ ok: true })
}
