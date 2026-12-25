"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { AlertTriangle, PackageX, RefreshCw } from "lucide-react"
import { AGE_BUCKETS, KPI_AGE_DAYS, START_YM, type BucketKey, type DeadstockPayload } from "@/lib/deadstock-core"

export const mitr = { fontFamily: "var(--font-mitr), sans-serif" }

export const baht = (n: number) =>
  "฿" + n.toLocaleString("th-TH", { minimumFractionDigits: 0, maximumFractionDigits: 0 })

export const thaiDate = (iso: string) =>
  new Date(iso).toLocaleDateString("th-TH", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" })

/** สีตามสถานะอายุ — ยิ่งค้างนานยิ่งแดง */
export const BUCKET_STYLE: Record<BucketKey, { bg: string; fg: string; ring: string; solid: string }> = {
  normal: { bg: "#ECFDF5", fg: "#047857", ring: "#A7F3D0", solid: "#10B981" },
  watch: { bg: "#FEFCE8", fg: "#A16207", ring: "#FDE68A", solid: "#F59E0B" },
  slow: { bg: "#FFF7ED", fg: "#C2410C", ring: "#FED7AA", solid: "#F97316" },
  candidate: { bg: "#FEF2F2", fg: "#B91C1C", ring: "#FECACA", solid: "#DC2626" },
  confirmed: { bg: "#7F1D1D", fg: "#FFFFFF", ring: "#7F1D1D", solid: "#7F1D1D" },
}

const BUCKET_META = Object.fromEntries(AGE_BUCKETS.map((b) => [b.key, b])) as Record<BucketKey, (typeof AGE_BUCKETS)[number]>

/** ป้ายจำนวนวันที่ค้าง ระบายสีตามสถานะ */
export function BucketBadge({ bucket, days }: { bucket: BucketKey; days: number }) {
  const s = BUCKET_STYLE[bucket]
  const m = BUCKET_META[bucket]
  return (
    <span
      title={`${m.label} (${m.th}) — ${m.range}`}
      style={{
        background: s.bg,
        color: s.fg,
        border: `1px solid ${s.ring}`,
        padding: "2px 8px",
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 700,
        whiteSpace: "nowrap",
      }}
    >
      {days} วัน
    </span>
  )
}

/** ป้ายสถานะตามศัพท์ Lean — ใช้ในคอลัมน์ "สถานะ" */
export function StatusBadge({ bucket }: { bucket: BucketKey }) {
  const s = BUCKET_STYLE[bucket]
  const m = BUCKET_META[bucket]
  return (
    <span
      title={`${m.th} · ${m.range}`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        background: s.bg,
        color: s.fg,
        border: `1px solid ${s.ring}`,
        padding: "2px 9px",
        borderRadius: 999,
        fontSize: 11.5,
        fontWeight: 700,
        whiteSpace: "nowrap",
      }}
    >
      <i style={{ width: 7, height: 7, borderRadius: 999, background: s.solid, flexShrink: 0 }} />
      {m.label}
    </span>
  )
}

/** "ซื้อซ้ำ" — จำนวนใบ DD ของรหัสเดียวกันที่รับเข้ามาหลังใบนี้ ทั้งที่ใบนี้ยังไม่ถูกเบิก
 *  0 = ไม่ได้ซื้อซ้ำ แสดงเป็นขีดจาง เพื่อให้สายตาไปจับเฉพาะตัวที่มีปัญหา */
export function RepurchaseBadge({ n }: { n: number }) {
  if (n <= 0) return <span style={{ color: "#D1D5DB" }}>–</span>
  const heavy = n >= 4
  return (
    <span
      title={`มีใบ DD ของรหัสนี้รับเข้ามาหลังใบนี้อีก ${n} ใบ ทั้งที่ใบนี้ยังไม่ถูกเบิก`}
      style={{
        background: heavy ? "#7C2D12" : "#FFF7ED",
        color: heavy ? "#fff" : "#C2410C",
        border: `1px solid ${heavy ? "#7C2D12" : "#FED7AA"}`,
        padding: "2px 8px",
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 700,
        whiteSpace: "nowrap",
      }}
    >
      +{n} ใบ
    </span>
  )
}

/** ข้อความ error ที่คนอ่านเข้าใจ — ไม่โชว์ "HTTP 500" / "Failed to fetch" ดิบ ๆ */
function loadErrorText(status: number | null, serverMsg?: string): string {
  if (status === null) return "ต่อเซิร์ฟเวอร์ไม่ได้ เช็กเน็ตแล้วกดรีเฟรชอีกครั้ง"
  if (status === 401) return "หมดเวลาเข้าระบบ ลอง login ใหม่"
  if (status === 403) return serverMsg || "บัญชีนี้ยังไม่มีสิทธิ์ดูหน้านี้"
  return `${serverMsg || "ดึงข้อมูลไม่สำเร็จ"} ลองกดรีเฟรชอีกครั้ง (รหัส ${status})`
}

async function fetchDeadstock(refresh: boolean): Promise<DeadstockPayload> {
  let res: Response
  try {
    res = await fetch(`/api/deadstock${refresh ? "?refresh=1" : ""}`)
  } catch {
    throw new Error(loadErrorText(null))
  }
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(loadErrorText(res.status, json?.error))
  // กันหน้าแตกถ้าได้ของหน้าตาไม่ตรง (เช่น หน้า login ที่ไม่ใช่ JSON)
  if (!json?.summary || !Array.isArray(json.pending) || !Array.isArray(json.monthly)) {
    throw new Error("ข้อมูลที่ได้กลับมาไม่ครบ ลองกดรีเฟรชอีกครั้ง")
  }
  return json as DeadstockPayload
}

export function useDeadstock() {
  const [data, setData] = useState<DeadstockPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const reload = useCallback(async (refresh = false) => {
    setLoading(true)
    setError(null)
    try {
      setData(await fetchDeadstock(refresh))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  // โหลดครั้งแรก — setState ทุกตัวเกิดหลัง await เท่านั้น (กัน cascading render)
  // และเช็ค cancelled กันเซ็ต state หลังผู้ใช้ออกจากหน้าไปแล้ว
  useEffect(() => {
    let cancelled = false
    fetchDeadstock(false)
      .then((d) => { if (!cancelled) setData(d) })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  return { data, error, loading, reload }
}

const TABS = [
  { href: "/deadstock", label: "ภาพรายเดือน" },
  { href: "/deadstock/pending", label: "สถานะล่าสุด" },
  { href: "/deadstock/items", label: "รายรหัสสินค้า" },
  { href: "/deadstock/baseline", label: "นิยามตัวชี้วัด" },
]

export function DeadstockShell({
  data,
  loading,
  error,
  reload,
  children,
}: {
  data: DeadstockPayload | null
  loading: boolean
  error: string | null
  reload: (refresh?: boolean) => void
  children: React.ReactNode
}) {
  const pathname = usePathname()
  return (
    <div style={{ padding: "20px 24px 48px", maxWidth: 1400, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 4 }}>
        <PackageX size={26} color="#B91C1C" />
        <h1 style={{ ...mitr, fontSize: 24, fontWeight: 700, margin: 0 }}>ของค้างคลัง (DD ที่ยังไม่ถูกเบิก)</h1>
        <button
          onClick={() => reload(true)}
          disabled={loading}
          title="ดึงข้อมูลล่าสุดจาก ATMS ใหม่ (ปกติจำไว้ 1 ชั่วโมง)"
          style={{
            marginLeft: "auto",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "6px 14px",
            borderRadius: 8,
            border: "1px solid #E5E7EB",
            background: "#fff",
            fontSize: 13,
            fontWeight: 600,
            cursor: loading ? "wait" : "pointer",
            opacity: loading ? 0.6 : 1,
          }}
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> {loading ? "กำลังโหลด…" : "รีเฟรช"}
        </button>
      </div>
      <p style={{ fontSize: 13, color: "#6B7280", margin: "0 0 14px" }}>
        {data?.warehouse ?? "คลังลาดกระบัง"} · ตั้งแต่ {data?.startYm ?? START_YM} · ตัดของแบบ FIFO · เน้นรายการที่ค้างเกิน{" "}
        {data?.staleDays ?? 7} วัน
      </p>

      <nav style={{ display: "flex", gap: 6, marginBottom: 18, flexWrap: "wrap" }}>
        {TABS.map((t) => {
          const active = pathname === t.href
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              style={{
                padding: "7px 16px",
                borderRadius: 999,
                fontSize: 13,
                fontWeight: 700,
                textDecoration: "none",
                background: active ? "#111827" : "#F3F4F6",
                color: active ? "#fff" : "#374151",
              }}
            >
              {t.label}
            </Link>
          )
        })}
      </nav>

      {error && (
        <div role="alert" style={{ padding: 16, borderRadius: 10, background: "#FEF2F2", color: "#B91C1C", marginBottom: 16 }}>
          โหลดข้อมูลไม่สำเร็จ: {error}
          {data && <div style={{ fontSize: 12.5, marginTop: 4 }}>ตอนนี้ยังแสดงข้อมูลชุดเดิมอยู่</div>}
        </div>
      )}
      {loading && !data && (
        <p style={{ color: "#6B7280", display: "flex", alignItems: "center", gap: 8 }}>
          <RefreshCw size={14} className="animate-spin" /> กำลังคำนวณ FIFO… ครั้งแรกอาจใช้เวลาสักครู่
        </p>
      )}
      {data && children}
      {data && <DataQualityNote data={data} />}
    </div>
  )
}

export function SummaryCards({ data }: { data: DeadstockPayload }) {
  const s = data.summary
  const cards = [
    { label: "ค้างทั้งหมด", value: `${s.pendingCount.toLocaleString()} รายการ`, sub: baht(s.pendingValue), tone: "#111827" },
    { label: `ค้างเกิน ${data.staleDays} วัน`, value: `${s.staleCount.toLocaleString()} รายการ`, sub: baht(s.staleValue), tone: "#B91C1C" },
    // ตัวเลขที่ KPI คุม — Deadstock Candidate ขึ้นไป (ค้างเกิน KPI_AGE_DAYS วัน)
    { label: `ค้างเกิน ${KPI_AGE_DAYS} วัน (Deadstock)`, value: `${s.kpiCount.toLocaleString()} รายการ`, sub: baht(s.kpiValue), tone: "#7F1D1D" },
    { label: "รหัสสินค้าที่ค้าง", value: `${data.items.length.toLocaleString()} รายการ`, sub: `${s.pendingQty.toLocaleString()} ชิ้น`, tone: "#374151" },
  ]
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, marginBottom: 20 }}>
      {cards.map((c) => (
        <div key={c.label} style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 12, padding: "14px 16px" }}>
          <div style={{ fontSize: 12, color: "#6B7280", fontWeight: 600 }}>{c.label}</div>
          <div style={{ ...mitr, fontSize: 22, fontWeight: 700, color: c.tone, marginTop: 2 }}>{c.value}</div>
          <div style={{ fontSize: 13, color: "#6B7280" }}>{c.sub}</div>
        </div>
      ))}
    </div>
  )
}

/** ข้อจำกัดของข้อมูล — ต้องแสดงเสมอ ห้ามซ่อน (ระบุไว้ใน spec ข้อ 4) */
function DataQualityNote({ data }: { data: DeadstockPayload }) {
  return (
    <div
      style={{
        marginTop: 24,
        padding: "12px 16px",
        borderRadius: 10,
        background: "#F9FAFB",
        border: "1px solid #E5E7EB",
        fontSize: 12.5,
        color: "#4B5563",
        lineHeight: 1.7,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, color: "#374151", marginBottom: 4 }}>
        <AlertTriangle size={14} /> ข้อจำกัดของข้อมูล
      </div>
      • FIFO เริ่มนับที่ {data.startYm} ของที่รับเข้ามาก่อนหน้านั้นไม่ปรากฏ — มียอดเบิก{" "}
      <b>{data.dataQuality.unmatchedIssueQty.toLocaleString()}</b> หน่วยที่หาใบ DD ต้นทางมาตัดไม่เจอ
      <br />• แสดงเฉพาะของที่ระบุทะเบียนรถในหมายเหตุ — ของที่รับเข้าสต็อกกลางอีก{" "}
      <b>{data.dataQuality.stockLayersRemaining.toLocaleString()}</b> ชั้นถูกนำไปร่วมตัด FIFO แล้วแต่ไม่แสดงในตาราง
      <br />• ไม่รวมรายการค่าแรง · ข้อมูล ณ {new Date(data.asOf).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}
    </div>
  )
}
