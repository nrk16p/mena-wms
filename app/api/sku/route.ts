import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import clientPromise from "@/lib/mongo"
import { buildSku } from "@/lib/codes"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/roles"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "master_sku"

// คำค้นเป็นข้อความธรรมดา — เบอร์อะไหล่มักมี ( ) + . ซึ่งถ้าส่งเป็น regex ตรง ๆ จะค้นผิดหรือพังเป็น 500
const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// GET /api/sku  — list with optional filters
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  const wh        = searchParams.get("wh")        ?? ""
  const type      = searchParams.get("type")      ?? ""
  const l1        = searchParams.get("l1")        ?? ""
  const l2        = searchParams.get("l2")        ?? ""
  const l3        = searchParams.get("l3")        ?? ""
  const brand     = esc(searchParams.get("brand") ?? "")
  const grade     = searchParams.get("grade")     ?? ""
  const vehicle   = esc((searchParams.get("vehicle") ?? "").trim())
  const status    = searchParams.get("status")    ?? ""
  const createdBy = searchParams.get("createdBy") ?? ""
  const q         = esc((searchParams.get("q") ?? "").trim())
  const page    = Math.max(1, parseInt(searchParams.get("page") ?? "1") || 1)
  const limit   = Math.min(200, Math.max(1, parseInt(searchParams.get("limit") ?? "50") || 50))

  const filter: Record<string, unknown> = {}
  if (wh)      filter["คลังสินค้า"]        = wh
  if (type)    filter["ประเภทค่าใช้จ่าย"] = type
  if (l1)      filter["ระบบ_L1"]           = l1
  if (l2)      filter["ชุดประกอบ_L2"]      = l2
  if (l3)      filter["ชิ้นส่วน_L3"]       = l3
  if (brand)   filter["ยี่ห้อ"]            = { $regex: brand, $options: "i" }
  if (grade)   filter["Grade"]             = grade
  if (status)    filter["status"]            = status
  if (createdBy) filter["createdBy"]         = createdBy
  if (q) {
    filter["$or"] = [
      { "ชื่ออะไหล่_TH": { $regex: q, $options: "i" } },
      { "Part_Name_EN":   { $regex: q, $options: "i" } },
      { "เบอร์อะไหล่":   { $regex: q, $options: "i" } },
      { "รหัสATMS":       { $elemMatch: { $regex: q, $options: "i" } } },
      { SKU:              { $regex: q, $options: "i" } },
    ]
  }

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  // Vehicle filter: cross-lookup vehicle_master so searching by plate also
  // returns SKUs tagged with that plate's type-group (@type:X), and vice versa.
  if (vehicle) {
    const vcol = client.db(DB).collection("vehicle_master")
    const matches = await vcol
      .find({
        $or: [
          { plate:       { $regex: vehicle, $options: "i" } },
          { vehicleType: { $regex: vehicle, $options: "i" } },
          { engineNo:    { $regex: vehicle, $options: "i" } },
          { chassisNo:   { $regex: vehicle, $options: "i" } },
        ],
      } as never)
      .project({ plate: 1, vehicleType: 1 })
      .limit(500)
      .toArray()

    const relatedPlates = [...new Set(matches.map((v) => (v as { plate: string }).plate).filter(Boolean))]
    const relatedTypes  = [...new Set(matches.map((v) => (v as { vehicleType: string }).vehicleType).filter(Boolean))]
      .map((t) => `@type:${t}`)

    const vehicleConds: object[] = [
      { "ทะเบียนหรือรุ่นรถ": { $elemMatch: { $regex: vehicle, $options: "i" } } },
    ]
    if (relatedPlates.length > 0) vehicleConds.push({ "ทะเบียนหรือรุ่นรถ": { $in: relatedPlates } })
    if (relatedTypes.length  > 0) vehicleConds.push({ "ทะเบียนหรือรุ่นรถ": { $in: relatedTypes  } })

    filter["$and"] = [{ $or: vehicleConds }]
  }

  // Distinct facet request
  const distinct = searchParams.get("distinct")
  if (distinct === "brand") {
    const brands = await col.distinct("ยี่ห้อ", filter)
    return NextResponse.json(brands.filter(Boolean).sort())
  }
  if (distinct === "grade") {
    const grades = await col.distinct("Grade", filter)
    return NextResponse.json(grades.filter(Boolean).sort())
  }

  const total  = await col.countDocuments(filter)
  const items  = await col
    .find(filter)
    .sort({ SKU: 1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .toArray()

  return NextResponse.json({ total, page, limit, items })
}

// POST /api/sku  — create new SKU
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.email) {
    return NextResponse.json({ error: "ต้องเข้าสู่ระบบก่อน" }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "ข้อมูลที่ส่งมาอ่านไม่ได้ ลองกดบันทึกใหม่" }, { status: 400 })
  }
  const { wh, type, l1, l2, l3 = "", ...rest } = body

  const l3Required = !["LAB", "SVC", "CLN", "TRP"].includes(type)
  if (!wh || !type || !l1 || !l2 || (l3Required && !l3)) {
    return NextResponse.json({ error: "ข้อมูลไม่ครบ ต้องเลือกคลัง ประเภท L1 L2" + (l3Required ? " และ L3" : "") }, { status: 400 })
  }

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  // Auto-increment SEQ per wh+type+l1+l2+l3 (include pending in count so SKU is reserved)
  // prefix ต้องตรงกับที่ buildSku สร้าง — ประเภทที่ไม่มี L3 (LAB/SVC/CLN/TRP) ไม่มีช่อง L3 ในรหัส
  // เดิมใช้ "...-L2--" ซึ่งไม่เคยเจอ SKU ไหนเลย → ได้เลข 0001 ทุกครั้งแล้วชน unique index
  const prefix = l3 ? `${wh}-${type}-${l1}-${l2}-${l3}-` : `${wh}-${type}-${l1}-${l2}-`
  async function nextSeq() {
    const last = await col
      .find({ SKU: { $regex: `^${esc(prefix)}\\d+$` } })
      .sort({ SKU: -1 })
      .limit(1)
      .toArray()
    return last.length > 0 ? parseInt(last[0].SKU.split("-").pop() ?? "0") + 1 : 1
  }

  let sku        = buildSku(wh, type, l1, l2, l3, await nextSeq())
  const noPrice  = ["LAB", "SVC", "CLN", "TRP", "ACC"].includes(type)
  const price    = noPrice ? 0 : (parseFloat(rest.price) || 0)
  const userIsAdmin = isAdmin(session.user.email)

  const doc = {
    SKU:               sku,
    status:            userIsAdmin ? "approved" : "pending",
    createdBy:         session.user.email,
    createdByName:     session.user.name ?? "",
    // admin submissions are auto-approved → record the admin as approver too
    ...(userIsAdmin ? { approvedBy: session.user.email, approvedAt: new Date() } : {}),
    คลังสินค้า:        wh,
    ประเภทค่าใช้จ่าย: type,
    ชื่ออะไหล่_TH:    rest.nameTh    ?? "",
    Part_Name_EN:      rest.nameEn    ?? "",
    เบอร์อะไหล่:       rest.partNo    ?? "",
    ระบบ_L1:           l1,
    ชุดประกอบ_L2:      l2,
    ชิ้นส่วน_L3:       l3,
    ตำแหน่ง:           Array.isArray(rest.positions) ? rest.positions : (rest.position ? [rest.position] : ["GN"]),
    ราคาต่อหน่วย:      price,
    หน่วย:             rest.unit      ?? "PC",
    ยี่ห้อ:            rest.brand     ?? "",
    เบอร์แท้อ้างอิง:   rest.oemRef    ?? "",
    เบอร์เทียบอ้างอิง: Array.isArray(rest.compatRefs) ? rest.compatRefs : (rest.compatRef ? [rest.compatRef] : []),
    ทะเบียนหรือรุ่นรถ: Array.isArray(rest.vehicles) ? rest.vehicles : (rest.vehicle ? [rest.vehicle] : []),
    Grade:             rest.grade     ?? "NA",
    รหัสATMS:          Array.isArray(rest.atmsCodes) ? rest.atmsCodes : (rest.atmsCode ? [rest.atmsCode] : []),
    images:            Array.isArray(rest.images) ? rest.images : [],
    createdAt:         new Date(),
    updatedAt:         new Date(),
  }

  // สองคนกดบันทึกพร้อมกันเคยได้เลขเดียวกัน (เคยเกิดจริง 3 ใบบน SR-LAB-SUS-BUS-0001)
  // ตอนนี้ master_sku มี unique index ที่ SKU แล้ว ชนกันจะได้ error E11000 → ขอเลขถัดไปแล้วลองใหม่
  for (let attempt = 0; ; attempt++) {
    try {
      await col.insertOne(doc)
      break
    } catch (err) {
      const isDupKey = typeof err === "object" && err !== null && (err as { code?: number }).code === 11000
      if (!isDupKey || attempt >= 5) throw err
      sku     = buildSku(wh, type, l1, l2, l3, await nextSeq())
      doc.SKU = sku
      delete (doc as { _id?: unknown })._id
    }
  }

  return NextResponse.json({ sku, status: doc.status, doc }, { status: 201 })
}
