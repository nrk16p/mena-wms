import { NextRequest, NextResponse } from "next/server"

const BASE = "https://main-api-mena-548129382487.asia-southeast1.run.app"

export async function GET(req: NextRequest) {
  const plate = req.nextUrl.searchParams.get("truckplate") ?? ""
  try {
    const res = await fetch(`${BASE}/repair-request/requests?truckplate=${encodeURIComponent(plate)}`)
    if (!res.ok) return NextResponse.json({ error: `upstream ${res.status}` }, { status: res.status })
    const data = await res.json()
    return NextResponse.json(data)
  } catch {
    // ปลายทางล่ม/ตอบไม่ใช่ JSON — ตอบ 502 พร้อมข้อความ แทน 500 เปล่า ๆ
    return NextResponse.json({ error: "ดึงประวัติซ่อมไม่สำเร็จ ลองใหม่อีกครั้ง" }, { status: 502 })
  }
}
