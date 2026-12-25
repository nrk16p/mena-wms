import { NextRequest, NextResponse } from "next/server"
import { ObjectId } from "mongodb"
import clientPromise from "@/lib/mongo"
import { invalidateCache, CACHE_TAGS } from "@/lib/shared-cache"
import { snoozeDays } from "@/lib/tire-due"

const DB = process.env.MONGO_DB ?? "master_data"

type Params = { params: Promise<{ id: string }> }

// PATCH /api/tire-due/[id]
//   body { snooze: true, days?: 7|14|30, by?: "ชื่อคนกด", note?: "เหตุผล" }  → เงียบตามที่เลือก (ไม่ระบุ = 14 วัน)
//   body { snooze: false }                                   → ยกเลิกการเลื่อน
//
// ใช้ทั้งปุ่มบนเว็บและแอปคนขับ: คนขับที่ไปดูของจริงแล้วเห็นว่าดอกยางยังเหลือ
// เลื่อนเองได้เลยไม่ต้องรออนุมัติ — แต่บันทึกไว้ว่าใครเลื่อนเพราะอะไร
// ไม่งั้นยางที่ถูกเลื่อนซ้ำ ๆ จะหายไปจากเรดาร์โดยไม่มีใครรับผิดชอบ
export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "id ไม่ถูกต้อง" }, { status: 400 })

  const raw  = await req.json().catch(() => null)
  const body = raw && typeof raw === "object" ? raw : {}
  const on   = body.snooze !== false
  const days = snoozeDays(body.days)
  const now  = new Date()

  const update = on
    ? {
        snoozedUntil: new Date(now.getTime() + days * 86_400_000),
        snoozedAt:    now,
        snoozedBy:    String(body.by ?? "").trim(),
        snoozedNote:  String(body.note ?? "").trim(),
      }
    : { snoozedUntil: null, snoozedAt: null, snoozedBy: "", snoozedNote: "" }

  const client = await clientPromise
  const res = await client.db(DB).collection("tire_distance")
    .updateOne({ _id: new ObjectId(id) }, { $set: update })

  if (!res.matchedCount) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 })
  await invalidateCache([CACHE_TAGS.tire])
  return NextResponse.json({ ok: true, snoozeDays: on ? days : 0, ...update })
}
