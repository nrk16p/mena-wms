import { NextRequest, NextResponse } from "next/server"
import { ObjectId } from "mongodb"
import { getServerSession } from "next-auth"
import type { Session } from "next-auth"
import { authOptions } from "@/lib/auth"
import clientPromise from "@/lib/mongo"
import { deptScope, canUseDept } from "@/lib/dept-access"

const DB   = process.env.MONGO_DB ?? "master_data"
const COLL = "order_tracking_comment"
type Params = { params: Promise<{ id: string }> }

const s = (v: unknown) => String(v ?? "").trim()

/** อ่าน/เขียนความคิดเห็นได้เมื่อเห็นเรื่องนั้นได้ — กติกาเดียวกับ /api/order-tracking/[id] */
async function canSeeTrack(session: Session | null, id: string): Promise<"ok" | "notfound" | "forbidden"> {
  const client = await clientPromise
  const doc = await client.db(DB).collection("order_tracking")
    .findOne({ _id: new ObjectId(id) }, { projection: { dept: 1, requesterEmail: 1 } })
  if (!doc) return "notfound"
  const scope = deptScope(session?.user?.employee, session?.user?.role)
  if (scope.all) return "ok"
  if (s(doc.requesterEmail) && s(doc.requesterEmail) === (session?.user?.email ?? "")) return "ok"
  return canUseDept(scope, s(doc.dept)) ? "ok" : "forbidden"
}

function denied(r: "notfound" | "forbidden") {
  return r === "notfound"
    ? NextResponse.json({ error: "ไม่พบเรื่อง" }, { status: 404 })
    : NextResponse.json({ error: "เรื่องนี้อยู่นอกแผนกของคุณ" }, { status: 403 })
}

// GET /api/order-tracking/[id]/comment — ความคิดเห็นของเรื่องนี้ (เก่า→ใหม่)
export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "รหัสเรื่องไม่ถูกต้อง" }, { status: 400 })
  const session = await getServerSession(authOptions)
  const access  = await canSeeTrack(session, id)
  if (access !== "ok") return denied(access)

  const client = await clientPromise
  const items  = await client.db(DB).collection(COLL)
    .find({ trackId: id })
    .sort({ at: 1 })
    .limit(500)
    .toArray()
  return NextResponse.json(items)
}

// POST /api/order-tracking/[id]/comment — เพิ่มความคิดเห็น { text, parentId? }
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params
  if (!ObjectId.isValid(id)) return NextResponse.json({ error: "รหัสเรื่องไม่ถูกต้อง" }, { status: 400 })
  const body   = (await req.json().catch(() => null)) ?? {}
  const text   = String(body.text ?? "").trim()
  if (!text) return NextResponse.json({ error: "กรุณาพิมพ์ข้อความ" }, { status: 400 })

  const session = await getServerSession(authOptions)
  const access  = await canSeeTrack(session, id)
  if (access !== "ok") return denied(access)

  const client  = await clientPromise
  const col     = client.db(DB).collection(COLL)

  const doc = {
    trackId: id,
    parentId: body.parentId ? String(body.parentId) : null,
    text,
    by:      session?.user?.name  || "",
    byEmail: session?.user?.email || "",
    at:      new Date(),
  }
  const result = await col.insertOne(doc)
  return NextResponse.json({ ...doc, _id: result.insertedId }, { status: 201 })
}
