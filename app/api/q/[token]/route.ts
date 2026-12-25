// app/api/q/[token]/route.ts — ฝั่งอู่ ไม่มี session · token คือสิทธิ์
import { NextRequest, NextResponse } from "next/server"
import { bkkToday } from "@/lib/bkk-time"
import { getInviteByToken, getCatalog, markOpened, saveContact, saveAnswers, saveProfile, httpError } from "@/lib/rfq"
import { effectiveStatus, canVendorWrite, validateContact, validateVendorName, validateAnswer, validatePartAnswer, validateRate, validateProfile, parseLatLng, partKey, jobsForInvite, partsForInvite, labourSheets, type RfqAnswer, type RfqPartAnswer, type RfqRate, type RfqInvite } from "@/lib/rfq-core"
import { loadThaiAddress } from "@/lib/thai-address"

export const dynamic = "force-dynamic"
type Params = { params: Promise<{ token: string }> }
const MAX_BATCH = 20

function publicView(inv: RfqInvite, today: string) {
  const { confirm: _c, createdBy: _b, _id: _i, ...rest } = inv
  void _c; void _b; void _i
  return { ...rest, effective: effectiveStatus(inv, today), canWrite: canVendorWrite(inv, today),
    priceValidTo: inv.confirm?.validTo ?? null }   // อู่เห็นได้แค่ว่าราคาตัวเองมีผลถึงเมื่อไหร่
}

/** ลิงก์ย่อ Google Maps (maps.app.goo.gl / goo.gl/maps) ไม่มีพิกัดในตัว — ตาม redirect ไปหาลิงก์ยาวฝั่ง server
 *  จำกัดโดเมนที่ยอมตาม + timeout 5 วิ · ไม่สำเร็จก็แค่ไม่ได้พิกัด ไม่ล้ม */
const MAP_HOST = /^(maps\.app\.goo\.gl|goo\.gl|maps\.google\.com|www\.google\.com|google\.com|g\.co)$/
async function expandMapUrl(url: string): Promise<string> {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 5000)
  try {
    // ตาม redirect เองทีละทอด และตรวจโดเมนทุกทอด — redirect: "follow" จะพาไปโดเมนไหนก็ได้
    let cur = url
    for (let hop = 0; hop < 5; hop++) {
      const u = new URL(cur)
      if (u.protocol !== "https:" && u.protocol !== "http:") return cur
      if (!MAP_HOST.test(u.hostname) || parseLatLng(cur)) return cur
      const r = await fetch(cur, { redirect: "manual", signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0" } })
      void r.body?.cancel()
      const loc = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null
      if (!loc) return cur
      cur = new URL(loc, cur).toString()
    }
    return cur
  } catch { return url } finally { clearTimeout(t) }
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { token } = await params
  const inv = await getInviteByToken(token)
  if (!inv) return NextResponse.json({ error: "ไม่พบลิงก์นี้" }, { status: 404 })
  if (!inv.openedAt) await markOpened(token)
  const cat = await getCatalog(inv.catalogVersion)
  const today = bkkToday()
  return NextResponse.json({
    invite: publicView({ ...inv, openedAt: inv.openedAt ?? today }, today),
    jobs: jobsForInvite(inv, cat.jobs),
    parts: partsForInvite(inv, cat.parts),
    today,
  })
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { token } = await params
  const inv = await getInviteByToken(token)
  if (!inv) return NextResponse.json({ error: "ไม่พบลิงก์นี้" }, { status: 404 })
  // ปิดรับแล้วตอบทันที ไม่ต้องไปตามลิงก์แผนที่หรือโหลดแคตตาล็อกก่อน (lib/rfq ตรวจซ้ำตอนบันทึกอยู่แล้ว)
  if (!canVendorWrite(inv, bkkToday())) return NextResponse.json({ error: "ลิงก์นี้ปิดรับแล้ว" }, { status: 409 })
  const raw = await req.json().catch(() => null)
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  try {
    if (body.profile !== undefined) {
      const raw = (body.profile && typeof body.profile === "object" ? body.profile : {}) as Record<string, unknown>
      const mapUrl = String(raw.mapUrl ?? "").trim()
      const expanded = mapUrl ? await expandMapUrl(mapUrl) : ""
      // ถ้าอู่ไม่ได้พิมพ์พิกัดเอง ให้ดึงจากลิงก์ที่ตามมาแล้ว
      const fromLink = raw.lat === undefined || raw.lat === "" ? parseLatLng(expanded) : null
      const p = validateProfile({ ...raw, mapUrl, ...(fromLink ? { lat: fromLink.lat, lng: fromLink.lng } : {}) }, await loadThaiAddress())
      if (typeof p === "string") return NextResponse.json({ error: p }, { status: 400 })
      const saved = await saveProfile(token, p)
      return NextResponse.json({ ok: true, profile: saved })
    }
    if (body.contact !== undefined) {
      const c = validateContact(body.contact)
      if (typeof c === "string") return NextResponse.json({ error: c }, { status: 400 })
      let vendorName: string | undefined
      if (inv.newVendor) {
        vendorName = validateVendorName(body.vendorName)
        if (!vendorName) return NextResponse.json({ error: "กรุณากรอกชื่ออู่" }, { status: 400 })
      }
      const after = await saveContact(token, c, vendorName)
      return NextResponse.json({ ok: true, invite: publicView(after, bkkToday()) })
    }
    const items: Record<string, RfqAnswer> = {}
    const parts: Record<string, RfqPartAnswer> = {}
    const rates: Record<string, RfqRate> = {}
    const cat = await getCatalog(inv.catalogVersion)
    const jobOk = new Set(jobsForInvite(inv, cat.jobs).map((j) => j.jobCode))
    const partOk = new Set(partsForInvite(inv, cat.parts).map((p) => partKey(p.sheet, p.sku)))
    const rateOk = new Set(labourSheets(inv, cat.jobs))
    let n = 0
    for (const [k, v] of Object.entries((body.items ?? {}) as Record<string, unknown>)) {
      if (!jobOk.has(k) || /[.$]/.test(k)) return NextResponse.json({ error: `ไม่มีงาน ${k} ในใบนี้` }, { status: 400 })
      const a = validateAnswer(v); if (typeof a === "string") return NextResponse.json({ error: `${k}: ${a}` }, { status: 400 })
      items[k] = a; n++
    }
    for (const [k, v] of Object.entries((body.parts ?? {}) as Record<string, unknown>)) {
      if (!partOk.has(k) || /[.$]/.test(k)) return NextResponse.json({ error: `ไม่มีอะไหล่ ${k} ในใบนี้` }, { status: 400 })
      const a = validatePartAnswer(v); if (typeof a === "string") return NextResponse.json({ error: `${k}: ${a}` }, { status: 400 })
      parts[k] = a; n++
    }
    for (const [k, v] of Object.entries((body.rates ?? {}) as Record<string, unknown>)) {
      if (!rateOk.has(k) || /[.$]/.test(k)) return NextResponse.json({ error: `ไม่มีอัตราค่าแรงชีต ${k} ในใบนี้` }, { status: 400 })
      const r = validateRate(v); if (typeof r === "string") return NextResponse.json({ error: `${k}: ${r}` }, { status: 400 })
      rates[k] = r; n++
    }
    if (!n) return NextResponse.json({ error: "ไม่มีอะไรให้บันทึก" }, { status: 400 })
    if (n > MAX_BATCH) return NextResponse.json({ error: `บันทึกได้ครั้งละไม่เกิน ${MAX_BATCH} รายการ` }, { status: 400 })
    await saveAnswers(token, items, parts, rates)
    return NextResponse.json({ ok: true, saved: n, at: new Date().toISOString() })
  } catch (e) { const { status, error } = httpError(e); if (status === 500) console.error("[q] PATCH", e); return NextResponse.json({ error }, { status }) }
}
