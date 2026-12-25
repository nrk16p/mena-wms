import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { deleteDoc } from "@/lib/spaces"

// DELETE /api/media/doc?key=media-docs/... — ลบเอกสาร PDF ที่อัปโหลดไว้
export async function DELETE(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.email) return NextResponse.json({ error: "หลุดจากระบบ เข้าสู่ระบบใหม่อีกครั้ง" }, { status: 401 })

  const key = req.nextUrl.searchParams.get("key")?.trim() ?? ""
  if (!key.startsWith("media-docs/")) return NextResponse.json({ error: "key ไม่ถูกต้อง" }, { status: 400 })

  // searchParams ถอดรหัสมาแล้ว 1 ชั้น · ถอดซ้ำได้ก็ใช้ ถ้าเจอ % เดี่ยว ๆ (ถอดไม่ได้) ใช้ค่าเดิม ไม่ให้ตอบ 500
  let realKey = key
  try { realKey = decodeURIComponent(key) } catch { /* ใช้ key เดิม */ }

  try {
    await deleteDoc(realKey)
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error("doc-delete:", e)
    return NextResponse.json({ error: "ลบไม่สำเร็จ" }, { status: 500 })
  }
}
