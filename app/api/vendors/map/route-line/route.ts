// app/api/vendors/map/route-line/route.ts
// เส้นทางขับจริงจากจุดที่รถเสีย → อู่ที่เลือก (Valhalla ฟรี ไม่ต้องใช้คีย์ · รถบรรทุก ไม่ขึ้นทางด่วน)
// แยกจาก /api/vendors/map เพราะดึงตอนกดเลือกอู่ทีละเจ้า ไม่ใช่ทุกครั้งที่ค้นหา
import { NextRequest, NextResponse } from "next/server"
import { VALHALLA, TRUCK_COSTING, decodePolyline6 } from "@/lib/garage-map"

export const dynamic = "force-dynamic"

// ช่องที่ไม่ได้ส่งมา (null) หรือว่าง ต้องนับเป็น "ไม่มี" — Number(null) / Number("") ได้ 0 ซึ่งผ่าน isFinite
const n = (v: string | null) => {
  if (v === null || v.trim() === "") return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const fromLat = n(sp.get("fromLat")), fromLng = n(sp.get("fromLng"))
  const toLat = n(sp.get("toLat")), toLng = n(sp.get("toLng"))
  if (fromLat === null || fromLng === null || toLat === null || toLng === null) {
    return NextResponse.json({ error: "ต้องมีพิกัดต้นทางและปลายทาง" }, { status: 400 })
  }
  try {
    // รถบรรทุก ไม่ขึ้นทางด่วน — เงื่อนไขเดียวกับระยะในใบรายการ (lib/garage-map.ts)
    const r = await fetch(`${VALHALLA}/route`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        locations: [{ lat: fromLat, lon: fromLng }, { lat: toLat, lon: toLng }],
        ...TRUCK_COSTING, units: "km", directions_type: "none",
      }),
      signal: AbortSignal.timeout(15000),
    })
    const j = await r.json() as { trip?: { summary: { length: number; time: number }; legs: { shape: string }[] } }
    if (!r.ok || !j.trip) return NextResponse.json({ error: "หาเส้นทางไม่ได้" }, { status: 404 })
    return NextResponse.json({
      km: Math.round(j.trip.summary.length * 10) / 10,
      min: Math.round(j.trip.summary.time / 60),
      line: j.trip.legs.flatMap((l) => decodePolyline6(l.shape)),
    })
  } catch (e) {
    console.error("[vendors/map/route-line] ", e)
    return NextResponse.json({ error: "หาเส้นทางไม่สำเร็จ" }, { status: 502 })
  }
}
