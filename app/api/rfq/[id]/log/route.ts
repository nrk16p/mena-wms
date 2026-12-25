import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { listLog } from "@/lib/rfq"
export const dynamic = "force-dynamic"
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const s = await getServerSession(authOptions)
  if (!s?.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  const { id } = await params
  try { return NextResponse.json({ log: await listLog(id) }) }
  catch (e) { console.error("[rfq] log", e); return NextResponse.json({ error: "โหลดประวัติไม่สำเร็จ" }, { status: 500 }) }
}
