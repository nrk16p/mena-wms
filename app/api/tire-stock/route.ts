import { NextRequest, NextResponse } from "next/server"
import clientPromise from "@/lib/mongo"
import { normStatus } from "@/lib/tire"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "tire_stock"

// คำค้นที่มีวงเล็บ / จุด / เครื่องหมาย + เช่น "11R22.5" หรือ "PR(1)" ต้องค้นแบบตัวอักษรตรงๆ — ไม่งั้น Mongo ตีเป็น regex แล้ว 500
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// GET /api/tire-stock?branch=latkrabang&q=...&status=...&prCode=...&dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD&serials=a,b,c&limit=200
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  const branch   = searchParams.get("branch")?.trim()   ?? ""
  const q        = searchParams.get("q")?.trim()        ?? ""
  const status   = searchParams.get("status")?.trim()   ?? ""
  const prCode   = searchParams.get("prCode")?.trim()   ?? ""
  const dateFrom = searchParams.get("dateFrom")?.trim() ?? ""
  const dateTo   = searchParams.get("dateTo")?.trim()   ?? ""
  const serials  = searchParams.get("serials")?.split(",").map((s) => s.trim()).filter(Boolean) ?? []
  const limitRaw = parseInt(searchParams.get("limit") ?? "500", 10)
  const limit    = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 2000) : 500

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filter: Record<string, any> = {}
  if (branch) filter.branch = branch
  if (status) filter.status = status
  if (prCode) filter.prCode = { $regex: escapeRe(prCode), $options: "i" }
  if (dateFrom || dateTo) {
    filter.depositDate = {}
    if (dateFrom) filter.depositDate.$gte = dateFrom
    if (dateTo)   filter.depositDate.$lte = dateTo
  }
  if (serials.length > 0) filter.serialNo = { $in: serials }
  if (q) {
    const re = escapeRe(q)
    filter["$or"] = [
      { prCode:      { $regex: re, $options: "i" } },
      { ddCode:      { $regex: re, $options: "i" } },
      { productCode: { $regex: re, $options: "i" } },
      { productName: { $regex: re, $options: "i" } },
      { serialNo:    { $regex: re, $options: "i" } },
      { brand:       { $regex: re, $options: "i" } },
      { tireSize:    { $regex: re, $options: "i" } },
      { tireModel:   { $regex: re, $options: "i" } },
    ]
  }

  const items = await col
    .find(filter)
    .sort({ depositDate: -1, prCode: 1 })
    .limit(limit)
    .toArray()

  return NextResponse.json(items)
}

// POST /api/tire-stock — add new tire stock record
export async function POST(req: NextRequest) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body: any = await req.json().catch(() => null)
  if (!body || typeof body !== "object") return NextResponse.json({ error: "ข้อมูลที่ส่งมาไม่ถูกต้อง" }, { status: 400 })
  if (typeof body.branch !== "string" || !body.branch.trim()) return NextResponse.json({ error: "branch is required" }, { status: 400 })
  body.serialNo = String(body.serialNo ?? "")
  if (!body.serialNo.trim()) return NextResponse.json({ error: "กรุณาระบุ Serial No" }, { status: 400 })

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const existing = await col.findOne({ branch: body.branch.trim(), serialNo: body.serialNo.trim() } as any)
  if (existing) return NextResponse.json({ error: `Serial No "${body.serialNo}" มีอยู่แล้วในสาขานี้` }, { status: 409 })

  const doc = {
    branch:      body.branch.trim(),
    prCode:      body.prCode      || "",
    ddCode:      body.ddCode      || "",
    depositDate: body.depositDate || "",
    productCode: body.productCode || "",
    productName: body.productName || "",
    serialNo:    body.serialNo.trim(),
    unitPrice:   Number(body.unitPrice) || 0,
    brand:       body.brand       || "",
    tireSize:    body.tireSize    || "",
    tireModel:   body.tireModel   || "",
    distance:    Number(body.distance) || 0,
    status:      normStatus(body.status),
    tireType:      body.tireType      || "",
    warrantyUntil: body.warrantyUntil || "",
    createdAt:   new Date(),
    updatedAt:   new Date(),
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await col.insertOne(doc as any)
  return NextResponse.json({ ...doc, _id: result.insertedId }, { status: 201 })
}
