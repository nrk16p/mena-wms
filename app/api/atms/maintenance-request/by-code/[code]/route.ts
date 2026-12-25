import { NextRequest, NextResponse } from "next/server"
import { sharedCache } from "@/lib/shared-cache"
import { cachedIf } from "@/lib/cache-if"
import { isExactMrMatch } from "@/lib/atms-links"

export const dynamic = "force-dynamic"

// server-side เท่านั้น — api key ไม่หลุดถึง browser
const NCAC = process.env.NCAC_BASE ?? "https://api-ncac.onrender.com"
const KEY  = process.env.NCAC_API_KEY ?? "mena-pipeline-2026"
const DAY  = 24 * 3600_000

type Params = { params: Promise<{ code: string }> }
type Lookup = { ok: boolean; status: number; data: { code?: unknown; id?: unknown; view_url?: unknown } }

async function lookup(code: string): Promise<Lookup> {
  const res = await fetch(`${NCAC}/atms/maintenance-request/by-code/${encodeURIComponent(code)}`, {
    headers: { "x-api-key": KEY },
    cache: "no-store",
  })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, data }
}

/** % ที่ถอดไม่ได้ (เช่น "100%") ไม่ควรทำให้ route ล้ม — ใช้ค่าดิบแทน */
function safeDecode(s: string) {
  try { return decodeURIComponent(s) } catch { return s }
}

/** ?go=1 คือคนกดลิงก์ (จากหน้าเว็บ/ไฟล์ Excel) — ตอบเป็นข้อความไทยอ่านง่าย ไม่ใช่ JSON ดิบ
 *  ใช้ text/plain เพราะมีเลขที่ผู้ใช้พิมพ์มาอยู่ในข้อความ (กัน HTML แทรก) */
function goFailed(message: string, status: number) {
  return new NextResponse(`${message}\n\nปิดแท็บนี้แล้วกลับไปหน้าเดิมได้เลย`, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  })
}

// GET /api/atms/maintenance-request/by-code/[code]
//   แปลงเลขที่ใบแจ้งซ่อม (เช่น BKMR26080001) → internal id ของ ATMS
//   คืน { code, id, view_url } — ใส่ ?go=1 เพื่อ redirect ไปหน้า ATMS เลย
//   เลขใบ → id ไม่เปลี่ยน จึงแคชผลที่เจอ "ตรงเลขเป๊ะ" ไว้ (สด 1 วัน / เก่าสุด 7 วัน) · ไม่พบ/error/ผลจาก prefix ไม่แคช
export async function GET(req: NextRequest, { params }: Params) {
  const { code } = await params
  const clean = safeDecode(code).trim()
  const go = req.nextUrl.searchParams.get("go") === "1"
  if (!clean) {
    return go ? goFailed("ไม่มีเลขใบแจ้งซ่อม", 400) : NextResponse.json({ error: "code is required" }, { status: 400 })
  }

  try {
    const { ok, status, data } = await cachedIf(sharedCache, {
      key: `atms-mr-by-code:${clean}`,
      load: () => lookup(clean),
      keep: (r) => r.ok && !!r.data?.view_url && isExactMrMatch(r.data.code, clean),
      freshMs: DAY,
      maxStaleMs: 7 * DAY,
    })

    if (!ok || !data?.view_url || !/^https?:\/\//i.test(String(data.view_url))) {
      // 404 = ไม่มีเลขเคสนี้ใน ATMS (พิมพ์ผิด / ยังไม่ sync)
      const failStatus = status === 404 ? 404 : 502
      if (go) {
        return goFailed(failStatus === 404
          ? `ไม่พบเลข ${clean} ใน ATMS ตรวจว่าพิมพ์ถูกไหม หรือใบยังไม่ถูก sync`
          : `เปิดใบ ${clean} ไม่สำเร็จ ATMS ไม่ตอบ ลองใหม่อีกครั้ง`, failStatus)
      }
      return NextResponse.json(
        { error: "lookup_failed", code: clean, detail: data },
        { status: failStatus },
      )
    }

    return go
      ? NextResponse.redirect(String(data.view_url))
      : NextResponse.json({ code: clean, id: data.id ?? null, view_url: String(data.view_url) })
  } catch (e) {
    if (go) return goFailed(`เปิดใบ ${clean} ไม่สำเร็จ เชื่อมต่อ ATMS ไม่ได้ ลองใหม่อีกครั้ง`, 502)
    return NextResponse.json({ error: "lookup_error", code: clean, detail: String(e) }, { status: 502 })
  }
}
