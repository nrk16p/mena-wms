import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import clientPromise from "@/lib/mongo"
import { invalidateCache, CACHE_TAGS } from "@/lib/shared-cache"

export const dynamic = "force-dynamic"

// "YYYY-MM-DD" ที่เป็นวันจริง — กัน 2026-02-30 (Date.parse ปัดไป 2 มี.ค. เงียบ ๆ) และเดือน 13
function isRealDate(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false
  const t = Date.parse(d)
  return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === d
}

// PUT /api/pr/track — บันทึกวันกำหนดส่ง (คาดว่าจะได้รับ) ของ PR
// body: { prCode, expectedDelivery: "YYYY-MM-DD" | "", note?: string }
export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const prCode = String(body?.prCode ?? "").trim()
  if (!prCode) return NextResponse.json({ error: "ไม่พบเลข PR" }, { status: 400 })

  const expectedDelivery = String(body?.expectedDelivery ?? "").trim()
  if (expectedDelivery && !isRealDate(expectedDelivery)) {
    return NextResponse.json({ error: "วันที่ไม่ถูกต้อง ลองเลือกวันใหม่" }, { status: 400 })
  }
  const note = String(body?.note ?? "").trim()

  try {
    const session = await getServerSession(authOptions)
    const by = session?.user?.name || session?.user?.email || ""

    const client = await clientPromise
    const col = client.db("master_data").collection("pr_tracking")
    await col.updateOne(
      { prCode },
      { $set: { prCode, expectedDelivery, note, updatedAt: new Date(), updatedBy: by } },
      { upsert: true },
    )
    await invalidateCache([CACHE_TAGS.pr])   // GET /api/pr แคชไว้ — ให้เห็นวันใหม่ทันที
    return NextResponse.json({ ok: true, prCode, expectedDelivery })
  } catch (err) {
    console.error("[pr/track]", err)
    return NextResponse.json({ error: "บันทึกวันกำหนดส่งไม่สำเร็จ ลองใหม่อีกครั้ง" }, { status: 500 })
  }
}
