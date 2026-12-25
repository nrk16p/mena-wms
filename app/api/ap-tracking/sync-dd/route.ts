// app/api/ap-tracking/sync-dd/route.ts — ดึงใบ DD ใบเดียวจาก ATMS (ปุ่มในช่องค้นหาของ /ap-tracking)
// POST { code }        → สั่ง api-ncac pipeline atms_dd_one · มีในฐานอยู่แล้วตอบ exists ไม่ยิง ATMS
// GET  ?code=&since=   → ผลรอบล่าสุดของเลขนี้ที่จบหลัง since (หน้าเว็บถามซ้ำทุก 2 วิ ระหว่างรอ)
// สิทธิ์: อยู่ใต้ /api/ap-tracking → middleware ตรวจสิทธิ์ "ap" ให้แล้ว (lib/access-policy.ts)
import { NextRequest, NextResponse } from "next/server"
import clientPromise from "@/lib/mongo"
import { MENA_API_BASE } from "@/lib/mena-api"
import { CACHE_TAGS, invalidateCache } from "@/lib/shared-cache"
import { DD_SYNC_COOLDOWN_SEC, ddCodeOf, type DdSyncResult } from "@/lib/ap-dd-sync"

export const dynamic = "force-dynamic"

const KEY = process.env.MENA_API_KEY ?? ""
const PIPELINE = "atms_dd_one"

const json = (r: DdSyncResult, status = 200) => NextResponse.json(r, { status })
const atms = async () => (await clientPromise).db("atms")

async function lastRun(code: string) {
  return (await atms()).collection("procurement_runs")
    .find({ pipeline: PIPELINE, dd_code: code }, { maxTimeMS: 5_000 })
    .sort({ created_at: -1 }).limit(1).next()
}

/** created_at ของ procurement_runs เป็น Date (pymongo) — เผื่อเป็นสตริงไม่มี timezone = UTC */
const ms = (v: unknown) => v instanceof Date ? v.getTime() : Date.parse(String(v ?? "") + (/(Z|[+-]\d\d:?\d\d)$/.test(String(v)) ? "" : "Z"))

// ห่อ try/catch — ฐานหมดเวลา (maxTimeMS 5 วิ) ต้องตอบรูป DdSyncResult เดิม ปุ่มจะขึ้น "ดึงไม่สำเร็จ" ให้กดใหม่
export async function POST(req: NextRequest) {
  try {
    return await startSync(req)
  } catch (e) {
    console.error("[ap-tracking/sync-dd] POST failed", e)
    return json({ status: "error", error: "db_error" }, 500)
  }
}

async function startSync(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const code = ddCodeOf(String(body?.code ?? ""))
  if (!code) return json({ status: "error", error: "bad_code" }, 400)

  const head = await (await atms()).collection("deposit_header")
    .findOne({ deposit_code: code }, { projection: { _id: 1 }, maxTimeMS: 5_000 })
  if (head) {
    await invalidateCache([CACHE_TAGS.apDd])
    return json({ status: "exists" })
  }

  const last = await lastRun(code)
  if (last && Date.now() - ms(last.created_at) < DD_SYNC_COOLDOWN_SEC * 1000) {
    return json(last.found ? { status: "found" } : { status: "not_found" })
  }

  try {
    const res = await fetch(`${MENA_API_BASE}/pipeline/run/${PIPELINE}`, {
      method: "POST",
      headers: { "x-api-key": KEY, "content-type": "application/json" },
      body: JSON.stringify({ dd_code: code }),
      cache: "no-store",
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) return json({ status: "error", error: "trigger_failed" }, 502)
    if (d.status === "already_running") return json({ status: "busy" })
    return json({ status: "started", at: new Date().toISOString() })
  } catch (e) {
    return json({ status: "error", error: String(e) }, 502)
  }
}

export async function GET(req: NextRequest) {
  try {
    return await pollSync(req)
  } catch (e) {
    // หน้าเว็บมองผลที่ไม่ใช่ running/found/not_found เป็น error — ส่ง running แทน ให้รอบถัดไปถามใหม่
    // (ฐานสะดุดรอบเดียวไม่ควรตัดการรอทั้งที่ ATMS อาจกำลังดึงอยู่ · หน้าเว็บมีเพดานรอ 90 วิอยู่แล้ว)
    console.error("[ap-tracking/sync-dd] GET failed", e)
    return json({ status: "running" })
  }
}

async function pollSync(req: NextRequest) {
  const code = ddCodeOf(req.nextUrl.searchParams.get("code") ?? "")
  const since = Date.parse(req.nextUrl.searchParams.get("since") ?? "")
  if (!code || isNaN(since)) return json({ status: "error", error: "bad_params" }, 400)

  const last = await lastRun(code)
  // นาฬิกาเครื่อง Vercel กับ Render ต่างกันได้นิดหน่อย — เผื่อ 5 วิ
  if (!last || ms(last.created_at) < since - 5_000) return json({ status: "running" })
  if (!last.ok) return json({ status: "error", error: String(last.error ?? "") })
  if (!last.found) return json({ status: "not_found" })
  await invalidateCache([CACHE_TAGS.apDd])
  return json({ status: "found", receivedAt: last.received_at ? String(last.received_at) : undefined })
}
