"use client"

// ฟอร์มเพิ่มอู่ — ใช้ทั้งหน้าแผนที่ (/vendors/map) และหน้าสรุปอู่รายจังหวัด (/vendors/coverage)
// ชื่อ + พิกัดบังคับ ที่เหลือใส่ทีหลังได้ · จังหวัด/อำเภอระบบหาเองจากพิกัด
// 8/12/2569 ผู้ใช้ขอ: ชื่อเล่นอู่ · lat/lng แยกช่อง · หลายเบอร์พร้อมชื่อผู้ติดต่อ · รายการงาน 9 อย่าง
import { useState } from "react"
import { Loader2, Plus, TriangleAlert, Trash2, X } from "lucide-react"
import { parseLatLng, isShortMapLink } from "@/lib/garage-geo"

const C = {
  brand: "#1c6ef2", ink: "#0f2748", ink2: "#33476b", muted: "#6b7f9e", line: "#e3effd",
  sun: "#ff8a3d", sunText: "#c2570c", red: "#e5484d",
}
const DISPLAY = "'Prompt', 'Noto Sans Thai', sans-serif"
const BODY = "'Noto Sans Thai', 'Prompt', Tahoma, sans-serif"

/** งานที่อู่ทำได้ → รหัสประเภทงานซ่อม (repair-type-master) · ฟิล์มไม่มีรหัส เก็บเป็นชื่องานตรง ๆ · นอกที่ = ออกไปซ่อมนอกสถานที่ */
export const ADD_WORKS: { label: string; codes: string[]; extra?: string; onsite?: boolean }[] = [
  { label: "เบรก", codes: ["S35", "S37"] },
  { label: "เครื่อง", codes: ["S33"] },
  { label: "โม่", codes: ["S45"] },
  { label: "ตัวถัง", codes: ["S57", "S43"] },
  { label: "นอกที่", codes: [], onsite: true },
  { label: "แอร์", codes: ["S39"] },
  { label: "หัวฉีด", codes: ["S61"] },
  { label: "ฟิล์ม", codes: [], extra: "ฟิล์ม" },
  { label: "ท่อ", codes: ["S47"] },
]

type Contact = { name: string; phone: string }

export function AddGarageModal({ origin, onClose, onSaved }: {
  origin?: { lat: number; lng: number } | null
  onClose: () => void; onSaved: (name: string) => void
}) {
  const [name, setName] = useState("")
  const [nickname, setNickname] = useState("")
  const [lat, setLat] = useState("")
  const [lng, setLng] = useState("")
  const [contacts, setContacts] = useState<Contact[]>([{ name: "", phone: "" }])
  const [works, setWorks] = useState<string[]>([])
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState("")

  const latN = Number(lat), lngN = Number(lng)
  const latOk = lat.trim() !== "" && Number.isFinite(latN) && latN >= 5 && latN <= 21
  const lngOk = lng.trim() !== "" && Number.isFinite(lngN) && lngN >= 97 && lngN <= 106

  // วาง "13.7, 100.5" หรือลิงก์ Google Maps ลงช่อง lat → แยกให้ทั้งสองช่องเลย
  const pasteLoc = (t: string): boolean => {
    const p = parseLatLng(t)
    if (p) { setLat(p.lat.toFixed(6)); setLng(p.lng.toFixed(6)); return true }
    if (isShortMapLink(t)) { setErr("ลิงก์ย่อ Google Maps อ่านพิกัดไม่ได้ เปิดลิงก์แล้วคัดลอกตัวเลขพิกัดมาแทน"); return true }
    return false
  }

  const setContact = (i: number, k: keyof Contact, v: string) =>
    setContacts((cur) => cur.map((c, j) => (j === i ? { ...c, [k]: v } : c)))

  // กดนอกกล่อง/ยกเลิกระหว่างบันทึก = ไม่ปิด (กันข้อมูลหายและกันกดซ้ำ)
  const close = () => { if (!saving) onClose() }

  const save = async () => {
    if (saving) return
    if (!name.trim()) { setErr("ใส่ชื่ออู่ก่อน"); return }
    if (!latOk || !lngOk) { setErr("ใส่ lat / lng ให้ถูก เช่น 13.724510 และ 100.780320"); return }
    setSaving(true); setErr("")
    try {
      const picked = ADD_WORKS.filter((w) => works.includes(w.label))
      const r = await fetch("/api/vendors/map/manual", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name, nickname, lat: latN, lng: lngN,
          contacts: contacts.filter((c) => c.phone.trim()),
          codes: [...new Set(picked.flatMap((w) => w.codes))],
          extraWorks: picked.map((w) => w.extra).filter(Boolean),
          onsite: picked.some((w) => w.onsite), note,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? "เพิ่มอู่ไม่สำเร็จ ลองใหม่อีกครั้ง")
      onSaved(name.trim())
    } catch (e) {
      setErr(e instanceof TypeError ? "บันทึกไม่ได้ เช็กอินเทอร์เน็ตแล้วลองใหม่" : e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const label: React.CSSProperties = { fontSize: 12.5, fontWeight: 600, color: C.ink2, marginBottom: 4, display: "block" }
  const input: React.CSSProperties = { width: "100%", border: `1.5px solid ${C.line}`, borderRadius: 12, padding: "8px 11px", fontSize: 13.5, fontFamily: BODY, color: C.ink, outline: "none", boxSizing: "border-box" }

  return (
    <div onClick={close} onKeyDown={(e) => { if (e.key === "Escape") close() }} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(15,39,72,.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="เพิ่มอู่"
        style={{ width: "100%", maxWidth: 480, maxHeight: "90vh", overflowY: "auto", background: "#fff", borderRadius: 20, padding: "18px 20px", boxShadow: "0 24px 60px -20px rgba(15,39,72,.5)", fontFamily: BODY, color: C.ink }}>
        <div style={{ display: "flex", alignItems: "center", marginBottom: 4 }}>
          <h2 style={{ flex: 1, margin: 0, fontFamily: DISPLAY, fontSize: 18, fontWeight: 600 }}>เพิ่มอู่</h2>
          <button onClick={close} aria-label="ปิด" style={{ border: 0, background: "none", cursor: "pointer", color: C.muted, display: "flex" }}><X size={18} /></button>
        </div>
        <p style={{ margin: "0 0 14px", fontSize: 12, color: C.muted }}>อู่ขึ้นบนแผนที่และนับในสรุปรายจังหวัดทันที เป็นอู่ที่ยังไม่ได้ยืนยัน ไม่เข้า AVL หรือ ATMS</p>

        <div style={{ display: "grid", gridTemplateColumns: "3fr 2fr", gap: 8 }}>
          <div>
            <label style={label} htmlFor="ag-name">ชื่ออู่ *</label>
            <input id="ag-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น หจก. เอกยนต์ บางนา" style={input} maxLength={120} />
          </div>
          <div>
            <label style={label} htmlFor="ag-nick">ชื่อเล่นอู่</label>
            <input id="ag-nick" value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="เช่น อู่ช่างเอก" style={input} maxLength={60} />
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 12 }}>
          <div>
            <label style={label} htmlFor="ag-lat">lat *</label>
            <input id="ag-lat" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="13.724510" inputMode="decimal"
              onPaste={(e) => { if (pasteLoc(e.clipboardData.getData("text").trim())) e.preventDefault() }}
              style={{ ...input, borderColor: lat && !latOk ? C.sun : C.line }} />
          </div>
          <div>
            <label style={label} htmlFor="ag-lng">lng *</label>
            <input id="ag-lng" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="100.780320" inputMode="decimal"
              onPaste={(e) => { if (pasteLoc(e.clipboardData.getData("text").trim())) e.preventDefault() }}
              style={{ ...input, borderColor: lng && !lngOk ? C.sun : C.line }} />
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4, fontSize: 11.5, color: C.muted }}>
          {(lat && !latOk) || (lng && !lngOk)
            ? <span style={{ color: C.sunText }}>พิกัดอยู่นอกประเทศไทย ลองเช็กว่าสลับ lat กับ lng หรือเปล่า</span>
            : <span>วางพิกัดจาก Google Maps (เช่น 13.72451, 100.78032) ลงช่องไหนก็ได้ ระบบแยกให้เอง</span>}
          {origin && (
            <button onClick={() => { setLat(origin.lat.toFixed(6)); setLng(origin.lng.toFixed(6)) }}
              style={{ marginLeft: "auto", border: 0, background: "none", color: C.brand, cursor: "pointer", fontSize: 11.5, whiteSpace: "nowrap", padding: 0 }}>
              ใช้จุดที่เลือกบนแผนที่
            </button>
          )}
        </div>

        <label style={{ ...label, marginTop: 12 }}>เบอร์โทร</label>
        {contacts.map((c, i) => (
          <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 6, marginBottom: 6 }}>
            <input value={c.name} onChange={(e) => setContact(i, "name", e.target.value)} placeholder="ชื่อ เช่น ช่างเอก" aria-label={`ชื่อผู้ติดต่อ ${i + 1}`} style={input} maxLength={40} />
            <input value={c.phone} onChange={(e) => setContact(i, "phone", e.target.value)} placeholder="08x-xxx-xxxx" aria-label={`เบอร์โทร ${i + 1}`} style={input} inputMode="tel" maxLength={20} />
            <button onClick={() => setContacts((cur) => (cur.length > 1 ? cur.filter((_, j) => j !== i) : [{ name: "", phone: "" }]))}
              aria-label="ลบเบอร์นี้" style={{ border: 0, background: "none", color: C.muted, cursor: "pointer", display: "flex", alignItems: "center" }}>
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        {contacts.length < 6 && (
          <button onClick={() => setContacts((cur) => [...cur, { name: "", phone: "" }])}
            style={{ display: "flex", alignItems: "center", gap: 4, border: 0, background: "none", color: C.brand, cursor: "pointer", fontSize: 12.5, padding: 0, fontFamily: BODY }}>
            <Plus size={13} /> เพิ่มเบอร์
          </button>
        )}

        <label style={{ ...label, marginTop: 12 }}>ทำอะไรได้บ้าง</label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {ADD_WORKS.map((w) => {
            const on = works.includes(w.label)
            return (
              <button key={w.label} aria-pressed={on} onClick={() => setWorks((cur) => (on ? cur.filter((x) => x !== w.label) : [...cur, w.label]))}
                style={{
                  border: `1.5px solid ${on ? C.brand : C.line}`, background: on ? C.brand : "#fff", color: on ? "#fff" : C.ink2,
                  borderRadius: 999, padding: "5px 14px", fontSize: 13, fontWeight: on ? 500 : 400, cursor: "pointer", fontFamily: BODY,
                }}>
                {w.label}
              </button>
            )
          })}
        </div>

        <label style={{ ...label, marginTop: 12 }} htmlFor="ag-note">หมายเหตุ</label>
        <textarea id="ag-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="เช่น รับรถใหญ่ได้ เปิด 8 โมง ถึง 5 โมงเย็น" style={{ ...input, resize: "vertical" }} maxLength={500} />

        {err && <div style={{ marginTop: 10, color: C.red, fontSize: 12.5, display: "flex", gap: 5, alignItems: "center" }}><TriangleAlert size={13} /> {err}</div>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button onClick={close} disabled={saving} style={{ border: `1px solid ${C.line}`, background: "#fff", color: C.ink2, borderRadius: 999, padding: "8px 18px", cursor: "pointer", fontFamily: DISPLAY, fontSize: 13.5 }}>ยกเลิก</button>
          <button onClick={() => void save()} disabled={saving}
            style={{ display: "flex", alignItems: "center", gap: 6, border: 0, background: C.brand, color: "#fff", borderRadius: 999, padding: "8px 20px", cursor: saving ? "wait" : "pointer", fontFamily: DISPLAY, fontSize: 13.5, opacity: saving ? 0.7 : 1 }}>
            {saving && <Loader2 size={14} className="animate-spin" />} {saving ? "กำลังบันทึก…" : "บันทึกอู่"}
          </button>
        </div>
      </div>
    </div>
  )
}
