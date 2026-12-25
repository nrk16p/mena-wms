import { NextRequest, NextResponse } from "next/server"
import { ObjectId } from "mongodb"
import clientPromise from "@/lib/mongo"
import { invalidateCache, CACHE_TAGS } from "@/lib/shared-cache"
import { uploadImage } from "@/lib/spaces"
import { requestStatusLabel } from "@/lib/tire-request-status"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "tire_change_request"
type Params = { params: Promise<{ id: string }> }

// base64 ~8MB → กันรูปใหญ่เกิน (client ย่อรูปเหลือ ~1280px แล้ว)
const MAX_PHOTO_LENGTH = 8 * 1024 * 1024

// POST /api/tire-change-request/[id]/items — add a per-tire change request item
// photo: base64 data URL → uploaded to DigitalOcean Spaces, stored as public URL
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "Invalid id" }, { status: 400 })

  const body = await req.json().catch(() => ({}))
  const reason = String(body.reason ?? "").trim()
  // accepts photos: string[] (max 2) — single `photo` still works for backward compat
  const photos: string[] = (Array.isArray(body.photos) ? body.photos : body.photo ? [body.photo] : [])
    .map(String)
    .filter(Boolean)

  if (!reason) return NextResponse.json({ error: "กรุณาระบุสาเหตุ" }, { status: 400 })
  if (photos.length > 3) return NextResponse.json({ error: "รูปถ่ายได้สูงสุด 3 รูป" }, { status: 400 })
  for (const p of photos) {
    if (!p.startsWith("data:image/")) {
      return NextResponse.json({ error: "รูปถ่ายต้องเป็น data URL (data:image/...)" }, { status: 400 })
    }
    if (p.length > MAX_PHOTO_LENGTH) {
      return NextResponse.json({ error: "รูปถ่ายใหญ่เกินไป กรุณาย่อรูปก่อนส่ง" }, { status: 400 })
    }
  }

  const client = await clientPromise
  const col = client.db(DB).collection(COLL)

  // ensure the parent request exists before uploading the photo
  const parent = await col.findOne({ _id: new ObjectId(id) }, { projection: { _id: 1, status: 1 } })
  if (!parent) {
    return NextResponse.json({ error: "ไม่พบคำขอ — กรุณาส่งฟอร์มใหม่อีกครั้ง" }, { status: 404 })
  }

  // ใบที่ปิด/ปฏิเสธไปแล้วต้องรับยางเส้นใหม่ไม่ได้ — เส้นที่ยัดเข้าไปจะกลายเป็นเส้นที่
  // อนุมัติไม่ได้ตลอดกาล (ฝั่ง PATCH items ปฏิเสธ 409 เพราะใบปิดแล้ว) = คนขับรอฟรี
  const parentStatus: string = parent.status ?? "pending"
  if (parentStatus === "done" || parentStatus === "rejected") {
    return NextResponse.json(
      { error: `คำขอใบนี้ปิดไปแล้ว (${requestStatusLabel(parentStatus)}) — กรุณาส่งฟอร์มใหม่เพื่อตั้งคำขอใบใหม่` },
      { status: 409 },
    )
  }

  const photoUrls: string[] = []
  for (const p of photos) {
    try {
      photoUrls.push(await uploadImage(p, id))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return NextResponse.json({ error: `อัปโหลดรูปไม่สำเร็จ: ${msg}` }, { status: 502 })
    }
  }

  const item = {
    _id:          new ObjectId(),
    tirePosition: String(body.tirePosition ?? ""),
    positionCode: String(body.positionCode ?? ""),
    positionName: String(body.positionName ?? ""),
    serialNo:     String(body.serialNo ?? ""),
    product:      String(body.product ?? ""),
    reason,
    note: String(body.note ?? "").trim(),
    photoUrl: photoUrls[0] ?? "",
    photoUrls,
    currentTreadMm: Number(body.currentTreadMm) || 0,
    mileageStart: Number(body.mileageStart) || 0,
    usedDistance: Number(body.usedDistance) || 0,
    createdAt:    new Date(),
  }

  // เส้นใหม่ยังไม่มีใครตัดสิน → สถานะใบต้องถอยกลับเป็น "รออนุมัติ" ตามกติกาเดิมของระบบ
  // (ดู PATCH items: มีเส้น pending อยู่ = ใบเป็น pending) ไม่งั้นใบจะค้างเป็น approved/appointment
  // แล้วถูกกดปิดงานทับเส้นที่ยังไม่ได้ตัดสิน — ต้นตอของทางตันที่เจอกับ สบ.70-5556
  const reqSet: Record<string, unknown> = { updatedAt: new Date() }
  if (parentStatus !== "pending") reqSet.status = "pending"

  await col.updateOne(
    { _id: new ObjectId(id) },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    { $push: { items: item }, $set: reqSet } as any
  )
  await invalidateCache([CACHE_TAGS.tire])

  return NextResponse.json({ ok: true, itemId: item._id, photoUrls, requestStatus: reqSet.status ?? parentStatus }, { status: 201 })
}
