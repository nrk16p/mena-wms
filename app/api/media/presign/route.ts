import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { MEDIA_API_URL, sanitizeMediaFilename } from "@/lib/media"

// POST /api/media/presign → proxies to presign-api with the caller's X-User-Id
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  const userId  = session?.user?.email
  if (!userId) return NextResponse.json({ error: "หลุดจากระบบ เข้าสู่ระบบใหม่อีกครั้ง" }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  // บังคับ sanitize ชื่อไฟล์ที่ server เสมอ — อักขระอย่าง # ทำ URL รูปพัง
  // (กัน client เก่า/แคช bundle ก่อนแก้ ที่ยังส่งชื่อดิบมา)
  if (typeof body.filename === "string") body.filename = sanitizeMediaFilename(body.filename)

  try {
    const res = await fetch(`${MEDIA_API_URL}/media/presign`, {
      method:  "POST",
      headers: { "Content-Type": "application/json", "X-User-Id": userId },
      body:    JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    // บริการตอบ error แต่ไม่มีข้อความ → ใส่ข้อความไทยให้หน้าเว็บแสดงได้
    if (!res.ok && (!data || typeof data !== "object" || !("error" in data))) {
      return NextResponse.json({ ...(data && typeof data === "object" ? data : {}), error: `ระบบเก็บรูปตอบผิดพลาด (${res.status}) ลองใหม่อีกครั้ง` }, { status: res.status })
    }
    return NextResponse.json(data, { status: res.status })
  } catch {
    return NextResponse.json({ error: "ระบบเก็บรูปไม่ตอบ ลองใหม่อีกครั้ง" }, { status: 502 })
  }
}
