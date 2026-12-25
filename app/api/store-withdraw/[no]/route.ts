// app/api/store-withdraw/[no]/route.ts — รายละเอียดใบ + log · ผู้ขอดูได้เฉพาะใบตัวเอง · สโตร์ (คิวงานสโตร์ ดูได้ขึ้นไป) ดูได้ทุกใบ
import { NextResponse, type NextRequest } from "next/server"
import { swCol, swLogCol, withRef } from "@/lib/store-withdraw/db"
import { getActor, guard, hasStoreView, isResponse, err, type RouteCtx } from "@/lib/store-withdraw/http"

export const dynamic = "force-dynamic"

export function GET(req: NextRequest, ctx: RouteCtx<{ no: string }>) {
  return guard(async () => {
    const actor = await getActor(req, true)
    if (isResponse(actor)) return actor
    const { no } = await ctx.params
    const request = await (await swCol()).findOne({ no }, { projection: { _id: 0 } })
    if (!request) return err("ไม่พบใบขอเบิกนี้ — ตรวจเลขที่ใบอีกครั้ง", 404)
    const owner = request.requestedBy.email.trim().toLowerCase() === actor.email
    if (!owner && !(await hasStoreView(actor))) return err("ใบนี้ไม่ใช่ของคุณ", 403)
    const log = await (await swLogCol()).find({ no }, { projection: { _id: 0 } }).sort({ at: 1 }).limit(500).toArray()
    return NextResponse.json({ request: withRef(request), log })
  })
}
