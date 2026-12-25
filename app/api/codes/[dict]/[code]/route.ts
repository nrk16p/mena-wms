import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import clientPromise from "@/lib/mongo"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/roles"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "master_codes"

type Params = { params: Promise<{ dict: string; code: string }> }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// แก้/ลบรหัสได้เฉพาะแอดมิน — middleware กันไว้แล้ว เช็กซ้ำที่นี่เผื่อ route ถูกเรียกทางอื่น
async function requireAdmin(): Promise<NextResponse | null> {
  const session = await getServerSession(authOptions)
  const email   = session?.user?.email
  if (!email) return NextResponse.json({ error: "ต้องเข้าสู่ระบบก่อน" }, { status: 401 })
  if (!isAdmin(email)) return NextResponse.json({ error: "แก้หรือลบรหัสได้เฉพาะแอดมิน" }, { status: 403 })
  return null
}

// GET /api/codes/[dict]/[code]
export async function GET(_: NextRequest, { params }: Params) {
  const { dict, code } = await params
  const client = await clientPromise
  const docId  = `${dict}:${code}`
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const doc = await client.db(DB).collection(COLL).findOne({ _id: docId as any })
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json(doc)
}

// PUT /api/codes/[dict]/[code]
export async function PUT(req: NextRequest, { params }: Params) {
  const denied = await requireAdmin()
  if (denied) return denied

  const { dict, code } = await params
  let body: { th?: string; en?: string; meta?: Record<string, unknown> }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" }, { status: 400 })
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" }, { status: 400 })
  }
  if (body.th !== undefined && !String(body.th).trim()) {
    return NextResponse.json({ error: "ชื่อไทยห้ามว่าง" }, { status: 400 })
  }
  if (body.meta !== undefined && (body.meta === null || typeof body.meta !== "object" || Array.isArray(body.meta))) {
    return NextResponse.json({ error: "Meta ต้องเป็น JSON แบบ {…}" }, { status: 400 })
  }

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)
  const docId  = `${dict}:${code}`

  const update: Record<string, unknown> = {}
  if (body.th   !== undefined) update.th   = String(body.th).trim()
  if (body.en   !== undefined) update.en   = String(body.en ?? "").trim()
  if (body.meta !== undefined) update.meta = body.meta
  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "ไม่มีอะไรให้บันทึก" }, { status: 400 })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await col.updateOne({ _id: docId as any }, { $set: update })
  if (result.matchedCount === 0) return NextResponse.json({ error: "ไม่พบรหัสนี้ อาจถูกลบไปแล้ว" }, { status: 404 })
  return NextResponse.json({ ok: true })
}

// DELETE /api/codes/[dict]/[code]
export async function DELETE(_: NextRequest, { params }: Params) {
  const denied = await requireAdmin()
  if (denied) return denied

  const { dict, code } = await params
  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)
  const docId  = `${dict}:${code}`

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const res = await col.deleteOne({ _id: docId as any })
  if (res.deletedCount === 0) return NextResponse.json({ error: "ไม่พบรหัสนี้ อาจถูกลบไปแล้ว" }, { status: 404 })

  // ลบลูกตามมาด้วยเฉพาะ L1 กับ L2 — เทียบพ่อแม่แบบตรงตัว
  // (เดิมเทียบด้วยตัวอักษรขึ้นต้นทุก dict: ลบ GRADE "A" ไปลบ L2/L3 ของ ACS ด้วย · ลบ L2 ไม่ลบ L3 ของตัวเอง)
  if (dict === "SYSTEM_L1") {
    await col.deleteMany({
      $or: [
        { dict: "SUB_ASSEMBLY_L2", parent: code },
        { dict: "COMPONENT_L3", parent: { $regex: `^${escapeRe(code)}:` } },
      ],
    })
  } else if (dict === "SUB_ASSEMBLY_L2") {
    // code ของ L2 = "L1:L2" ซึ่งก็คือ parent ของ L3 ใต้มัน
    await col.deleteMany({ dict: "COMPONENT_L3", parent: code })
  }

  return NextResponse.json({ ok: true })
}
