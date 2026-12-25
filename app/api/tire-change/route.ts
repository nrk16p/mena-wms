import { NextRequest, NextResponse } from "next/server"
import clientPromise from "@/lib/mongo"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "tire_change"

/** คำค้นจากช่องค้นหา → ตรงตัวอักษร (กันวงเล็บ/เครื่องหมายบวกทำ regex พังจน API ตอบ 500) */
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

// GET /api/tire-change?branch=latkrabang&q=...&vehicle=สบ.71-1234&latest=yes&page=1&limit=100
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  const branch       = searchParams.get("branch")?.trim()       ?? ""
  const q            = searchParams.get("q")?.trim()            ?? ""
  const vehicle      = searchParams.get("vehicle")?.trim()      ?? ""
  const latest       = searchParams.get("latest")?.trim()       ?? ""
  const sellRepair   = searchParams.get("sellRepair")?.trim()   ?? ""
  // || ค่าเริ่มต้น — page=abc จะได้ไม่กลายเป็น NaN แล้ว skip(NaN) พัง
  const page   = Math.max(parseInt(searchParams.get("page") ?? "1") || 1, 1)
  const limit  = Math.min(Math.max(parseInt(searchParams.get("limit") ?? "100") || 100, 1), 500)

  const client = await clientPromise
  const col    = client.db(DB).collection(COLL)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filter: Record<string, any> = {}
  if (branch) filter.branch = branch
  if (vehicle) filter.vehicle = vehicle
  if (latest === "yes") filter.isLatest = true
  if (latest === "no")  filter.isLatest = false
  if (sellRepair)       filter.sellRepairStatus = sellRepair
  if (q) {
    const rx = escapeRegex(q)
    filter["$or"] = [
      { vehicle:            { $regex: rx, $options: "i" } },
      { serialNo:           { $regex: rx, $options: "i" } },
      { product:            { $regex: rx, $options: "i" } },
      { maintenanceRequest: { $regex: rx, $options: "i" } },
      { tirePosition:       { $regex: rx, $options: "i" } },
    ]
  }

  const [items, total, lastDoc, cronLog] = await Promise.all([
    col.find(filter)
      .sort({ updatedAt: -1, _id: 1 })   // _id tie-breaks for stable pagination
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
    col.countDocuments(filter),
    col.find(branch ? { branch } : {}).sort({ syncedAt: -1 }).limit(1).project({ syncedAt: 1 }).next(),
    branch
      ? client.db(DB).collection("tire_sync_log").findOne({ branch, trigger: "cron" }, { projection: { ok: 1, syncedAt: 1, error: 1, count: 1 } })
      : Promise.resolve(null),
  ])

  return NextResponse.json({
    items,
    total,
    page,
    pages: Math.ceil(total / limit),
    syncedAt: lastDoc?.syncedAt ?? null,
    cronStatus: cronLog ? { ok: cronLog.ok, syncedAt: cronLog.syncedAt, error: cronLog.error ?? null, count: cronLog.count ?? 0 } : null,
  })
}
