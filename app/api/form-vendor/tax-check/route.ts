// GET /api/form-vendor/tax-check?taxId=&branch= — เลขผู้เสียภาษี + สาขา นี้ลงทะเบียนไว้แล้วไหม (public)
// ตอบแค่ { taken } ไม่บอกชื่อบริษัท · จำกัดครั้งต่อไอพี กันไล่สุ่มเลข
import { NextResponse, type NextRequest } from "next/server"
import { clientIp, guard, rateLimit } from "@/lib/vendor-onboarding/http"
import { checkTaxId } from "@/lib/vendor-onboarding/public"

export const dynamic = "force-dynamic"

export function GET(req: NextRequest) {
  return guard(async () => {
    rateLimit("tax-check", clientIp(req), 40, 10 * 60_000)
    const q = req.nextUrl.searchParams
    return NextResponse.json(await checkTaxId(q.get("taxId"), q.get("branch")))
  })
}
