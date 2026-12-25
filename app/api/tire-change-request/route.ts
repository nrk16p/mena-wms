import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import clientPromise from "@/lib/mongo"
import { invalidateCache, CACHE_TAGS } from "@/lib/shared-cache"
import { loadVehicleInfo } from "@/lib/tire-distance"
import { loadLatestPlantsSafe } from "@/lib/vehicle-plant"

const DB = process.env.MONGO_DB ?? "master_data"
const COLL = "tire_change_request"

/**
 * คำขอที่ยังไม่ลงวันนัดและเก่าไม่เกินกี่วัน จะถูกใช้รวมยางเส้นใหม่เข้าไป (ดู POST)
 * เกินจากนี้ = ตั้งใบใหม่ เพราะไม่ใช่งานชุดเดียวกันอีกแล้ว
 */
const MERGE_WINDOW_DAYS = 7

/** คำค้นจากช่องค้นหา → ตรงตัวอักษร (กันวงเล็บ/เครื่องหมายบวกทำ regex พังจน API ตอบ 500) */
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// GET /api/tire-change-request?branch=&status=&q=&page=1&limit=50&stats=1 — list requests (admin)
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  const branch = searchParams.get("branch")?.trim() ?? ""
  const status = searchParams.get("status")?.trim() ?? ""
  const plate = searchParams.get("plate")?.trim() ?? ""
  const requestedBy = searchParams.get("requestedBy")?.trim() ?? ""
  const q = searchParams.get("q")?.trim() ?? ""
  // || ค่าเริ่มต้น — page=abc จะได้ไม่กลายเป็น NaN แล้ว skip(NaN) พัง
  const page = Math.max(parseInt(searchParams.get("page") ?? "1") || 1, 1)
  const limit = Math.min(Math.max(parseInt(searchParams.get("limit") ?? "50") || 50, 1), 200)
  const wantStats = searchParams.get("stats") === "1"

  const client = await clientPromise
  const col = client.db(DB).collection(COLL)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const base: Record<string, any> = {
    // only requests that actually contain tire items
    "items.0": { $exists: true },
  }
  if (branch) base.branch = branch
  if (plate) base.plate = plate
  // ตัวขับใช้ requestedBy (drivercode) ดึงประวัติของตัวเอง — เชื่อถือได้กว่าชื่อเพราะไม่มีปัญหาซ้ำ/สะกดต่าง
  if (requestedBy) base.requestedBy = requestedBy
  if (q) {
    const rx = escapeRegex(q)
    base.$or = [
      { plate: { $regex: rx, $options: "i" } },
      { driverName: { $regex: rx, $options: "i" } },
      { truckNumber: { $regex: rx, $options: "i" } },
      { "items.jobNo": { $regex: rx, $options: "i" } },
    ]
  }

  // filter ของรายการ = base + สถานะ / statsFilter = base เฉย ๆ เพื่อให้ตัวเลขสรุปไม่หายตอนกรองสถานะ
  const filter = { ...base }
  // requests created before the status workflow existed count as pending
  if (status === "pending") filter.$and = [{ $or: [{ status: "pending" }, { status: { $exists: false } }] }]
  else if (status) filter.status = status

  const [items, total, statusRows] = await Promise.all([
    col.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    col.countDocuments(filter),
    wantStats
      ? col.aggregate<{ _id: string; n: number }>([
        { $match: base },
        { $group: { _id: { $ifNull: ["$status", "pending"] }, n: { $sum: 1 } } },
      ]).toArray()
      : Promise.resolve([]),
  ])

  const statusCounts = wantStats
    ? statusRows.reduce<Record<string, number>>((acc, r) => { acc[r._id || "pending"] = r.n; return acc }, {})
    : undefined

  // join tire_stock for unitPrice + distance → compute remainingPct + bahtPerKm per item
  const serials = [...new Set(
    items.flatMap((r) => (r.items ?? []).map((it: { serialNo?: string }) => String(it.serialNo ?? "").trim()))
  )].filter(Boolean)

  const stockMap = new Map<string, { unitPrice: number; distance: number }>()
  const changeMap = new Map<string, { lastPR: string; lastChangeIn: Date | null }>()

  if (serials.length > 0 && branch) {
    const [stockRows, changeRows] = await Promise.all([
      client.db(DB).collection("tire_stock")
        .find({ branch, serialNo: { $in: serials } })
        .project({ serialNo: 1, unitPrice: 1, distance: 1 })
        .toArray(),
      client.db(DB).collection("tire_change")
        .find({ branch, serialNo: { $in: serials }, isLatest: true })
        .project({ serialNo: 1, maintenanceRequest: 1, changeIn: 1 })
        .toArray(),
    ])
    for (const s of stockRows) {
      stockMap.set(String(s.serialNo).trim(), {
        unitPrice: Number(s.unitPrice) || 0,
        distance: Number(s.distance) || 0,
      })
    }
    for (const c of changeRows) {
      changeMap.set(String(c.serialNo).trim(), {
        lastPR: String(c.maintenanceRequest ?? ""),
        lastChangeIn: c.changeIn ? new Date(c.changeIn) : null,
      })
    }
  }

  // ลูกค้า (ฟลีท) / แพล้นท์ — คำขอเก่าหรือจากมือถือมักไม่ได้บันทึกไว้ เติมจาก vehicle_master (+ATMS) ชุดเดียวกับหน้ายางถึงกำหนด
  const noVehicleInfo = [...new Set(
    items.filter((r) => !r.fleet || !r.plant).map((r) => String(r.plate ?? "").trim())
  )].filter(Boolean)
  // แพล้นท์ยึด vehicle_daily_asia วันล่าสุดก่อนค่าที่บันทึกไว้ตอนแจ้ง (รถย้ายแพล้นท์ได้ระหว่างรอเปลี่ยน)
  const [vehicleInfo, latestPlant] = await Promise.all([
    loadVehicleInfo(client.db(DB), noVehicleInfo).catch(() => new Map()),
    loadLatestPlantsSafe(client),
  ])

  const enriched = items.map((r) => ({
    ...r,
    fleet: r.fleet || vehicleInfo.get(String(r.plate ?? "").trim())?.fleet || "",
    plant: latestPlant.get(String(r.plate ?? "").trim())?.plant || r.plant || vehicleInfo.get(String(r.plate ?? "").trim())?.plant || "",
    items: (r.items ?? []).map((it: Record<string, unknown>) => {
      const sn = String(it.serialNo ?? "").trim()
      const stock = stockMap.get(sn)
      const change = changeMap.get(sn)
      const usedDist = Number(it.usedDistance) || 0
      const unitPrice = stock?.unitPrice ?? null
      const stockDist = stock?.distance ?? null
      const remainingPct =
        stockDist && stockDist > 0 && usedDist > 0
          ? Math.round((1 - usedDist / stockDist) * 100)
          : null
      const bahtPerKm =
        unitPrice && unitPrice > 0 && usedDist > 0
          ? Math.round((unitPrice / usedDist) * 10000) / 10000
          : null
      const bahtPerKmStock =
        unitPrice && unitPrice > 0 && stockDist && stockDist > 0
          ? Math.round((unitPrice / stockDist) * 10000) / 10000
          : null
      return {
        ...it,
        unitPrice, stockDistance: stockDist,
        remainingPct, bahtPerKm, bahtPerKmStock,
        lastPR: change?.lastPR ?? null,
        lastChangeIn: change?.lastChangeIn ?? null,
      }
    }),
  }))

  return NextResponse.json({ items: enriched, total, page, pages: Math.ceil(total / limit), statusCounts })
}

// POST /api/tire-change-request — save a tire change request
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const branch = String(body.branch ?? "").trim()
  const driverName = String(body.driverName ?? "").trim()
  const plate = String(body.plate ?? "").trim()
  const truckNumber = String(body.truckNumber ?? "").trim()
  const currentOdometer = Number(String(body.currentOdometer ?? "").replace(/,/g, ""))

  if (!branch) return NextResponse.json({ error: "branch is required" }, { status: 400 })
  if (!driverName) return NextResponse.json({ error: "กรุณาระบุชื่อคนขับ" }, { status: 400 })
  if (!plate) return NextResponse.json({ error: "กรุณาระบุทะเบียนรถ" }, { status: 400 })
  if (!Number.isFinite(currentOdometer) || currentOdometer <= 0) {
    return NextResponse.json({ error: "กรุณาระบุเลขไมล์ปัจจุบันให้ถูกต้อง" }, { status: 400 })
  }

  const session = await getServerSession(authOptions)

  const client = await clientPromise
  const col = client.db(DB).collection(COLL)

  // ยางเส้นอื่นของรถคันเดียวกันที่ขอเปลี่ยนระหว่างที่ยังมีคำขอค้างอยู่ ให้รวมเข้าคำขอเดิม
  // ไม่สร้างใบใหม่ — เพื่อให้นัดหมายเปลี่ยนยางทั้งคันในวันเดียวกันได้จากคำขอใบเดียว
  //
  // แต่รวมได้เฉพาะใบที่ "ยังไม่ลงวันนัด" (pending / approved) เท่านั้น:
  // ใบที่นัดวันแล้วถือเป็นงานของวันนั้นซึ่งปิดตัวเองได้ ถ้าเอาเส้นใหม่ยัดเข้าไปจะเกิดทางตัน —
  // เคสจริง สบ.70-5556: ใบ 12 ส.ค. นัด 16 ส.ค. คนขับยื่น RB1/RB2 วันที่ 17 ส.ค. เวลา 07:46
  // แล้วมีคนกดปิดงานใบนั้น 07:51 → RB1/RB2 ค้างในใบที่ปิดแล้ว อนุมัติไม่ได้อีกเลย
  //
  // และต้องเป็นใบที่ยังสด — ใบที่ค้างมาหลายสัปดาห์ไม่ใช่ "งานชุดเดียวกัน" อีกแล้ว
  // (เคสจริง สบ.71-8636: ใบ 15 ก.ค. ถูกเอาเส้นของ 17 ส.ค. ยัดเข้าไป ห่างกัน 33 วัน)
  const staleBefore = new Date(Date.now() - MERGE_WINDOW_DAYS * 86_400_000)
  const active = await col
    .find({
      branch,
      plate,
      status: { $in: ["pending", "approved"] },
      createdAt: { $gte: staleBefore },
    })
    .sort({ createdAt: -1 })
    .limit(1)
    .toArray()

  if (active[0]) {
    const existing = active[0]
    const refresh = {
      driverName,
      truckNumber,
      currentOdometer,
      odometerPhoto: String(body.odometerPhoto ?? existing.odometerPhoto ?? ""),
      fleet: String(body.fleet ?? existing.fleet ?? ""),
      plant: String(body.plant ?? existing.plant ?? ""),
      vehicleType: String(body.vehicleType ?? existing.vehicleType ?? ""),
      updatedAt: new Date(),
    }
    await col.updateOne({ _id: existing._id }, { $set: refresh })
    await invalidateCache([CACHE_TAGS.tire])
    return NextResponse.json({ ...existing, ...refresh, _id: existing._id })
  }

  const doc = {
    branch,
    driverName,
    plate,
    truckNumber,
    currentOdometer,
    odometerPhoto: String(body.odometerPhoto ?? ""),
    // vehicle master snapshot at request time
    fleet: String(body.fleet ?? ""),
    plant: String(body.plant ?? ""),
    vehicleType: String(body.vehicleType ?? ""),
    // session for web; body fields for mobile (x-api-key) callers
    requestedBy: session?.user?.name || String(body.requestedBy ?? ""),
    requestedByEmail: session?.user?.email || String(body.requestedByEmail ?? ""),
    source: session ? "web" : "mobile",
    status: "pending",
    createdAt: new Date(),
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = await col.insertOne(doc as any)
  await invalidateCache([CACHE_TAGS.tire])

  return NextResponse.json({ ...doc, _id: result.insertedId }, { status: 201 })
}
