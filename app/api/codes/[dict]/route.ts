import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import clientPromise from "@/lib/mongo"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/roles"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "master_codes"

type Params = { params: Promise<{ dict: string }> }

// GET /api/codes/[dict]?parent=ENG&expenseType=LAB
export async function GET(req: NextRequest, { params }: Params) {
  const { dict }      = await params
  const parent        = req.nextUrl.searchParams.get("parent") ?? undefined
  const expenseType   = req.nextUrl.searchParams.get("expenseType") ?? undefined
  const client        = await clientPromise
  const col           = client.db(DB).collection(COLL)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filter: Record<string, any> = { dict }
  if (parent !== undefined) filter.parent = parent

  if (expenseType === "LAB") {
    filter["meta.expenseType"] = "LAB"
  } else if (expenseType) {
    // PRT, PM, SVC, CLN, TRP, ACC — exclude labor-specific codes
    filter["meta.expenseType"] = { $ne: "LAB" }
  }
  // No expenseType → return all (used by Code Dictionary admin page)

  const items = await col.find(filter).sort({ order: 1, code: 1 }).toArray()
  return NextResponse.json(items)
}

// dict ที่ผู้ใช้ทั่วไป (ไม่ใช่แอดมิน) เพิ่มได้เอง — เพิ่มยี่ห้อจากในฟอร์มสร้าง SKU ได้เลย
// dict อื่น (คลัง · ประเภทค่าใช้จ่าย · L1/L2/L3 ฯลฯ) กระทบโครงรหัส SKU จึงยังจำกัดไว้ที่แอดมิน
const USER_WRITABLE_DICTS = new Set(["BRAND"])

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v)

// POST /api/codes/[dict]
export async function POST(req: NextRequest, { params }: Params) {
  const { dict } = await params

  const session = await getServerSession(authOptions)
  const email   = session?.user?.email
  if (!email) {
    return NextResponse.json({ error: "ต้องเข้าสู่ระบบก่อน" }, { status: 401 })
  }
  if (!isAdmin(email) && !USER_WRITABLE_DICTS.has(dict)) {
    return NextResponse.json({ error: `เพิ่มรหัสในชุด ${dict} ได้เฉพาะแอดมิน` }, { status: 403 })
  }

  let body: { code?: string; th?: string; en?: string; parent?: string; meta?: Record<string, unknown> }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" }, { status: 400 })
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" }, { status: 400 })
  }

  // ตัดช่องว่าง + ตัวใหญ่ก่อนสร้าง _id — เดิมใช้รหัสตามที่พิมพ์ ทำให้ "abc" กับ "ABC" กลายเป็น 2 รายการ
  const code   = String(body.code ?? "").trim().toUpperCase()
  const th     = String(body.th ?? "").trim()
  const parent = String(body.parent ?? "").trim() || undefined
  if (!code || !th) {
    return NextResponse.json({ error: "ต้องกรอกรหัสและชื่อไทย" }, { status: 400 })
  }
  // ":" ใช้คั่นพ่อแม่ใน _id · "/" ทำให้ลิงก์แก้/ลบเพี้ยน
  if (/[:/\s]/.test(code)) {
    return NextResponse.json({ error: "รหัสห้ามมีช่องว่าง : หรือ /" }, { status: 400 })
  }

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  const parentKey = parent ? `${parent}:` : ""
  const docId     = `${dict}:${parentKey}${code}`

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const existing = await col.findOne({ _id: docId as any })
  if (existing) {
    return NextResponse.json({ error: `รหัส ${code} มีอยู่แล้วในชุดนี้` }, { status: 409 })
  }

  const lastOrder = await col
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .find({ dict, parent: parent ?? null } as any)
    .sort({ order: -1 })
    .limit(1)
    .toArray()
  const order = (lastOrder[0]?.order ?? -1) + 1

  const doc = {
    _id:    docId,
    dict,
    code,
    th,
    en:     String(body.en ?? "").trim(),
    parent: parent ?? null,
    order,
    meta:   { ...(isPlainObject(body.meta) ? body.meta : {}), createdBy: email, createdAt: new Date() },
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await col.insertOne(doc as any)
  } catch (e) {
    // กดบันทึกซ้อนกัน 2 ครั้ง → ครั้งที่สองชน _id เดิม
    if ((e as { code?: number })?.code === 11000) {
      return NextResponse.json({ error: `รหัส ${code} มีอยู่แล้วในชุดนี้` }, { status: 409 })
    }
    throw e
  }
  return NextResponse.json(doc, { status: 201 })
}
