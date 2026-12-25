"use client"

// GarageCombobox — เลือก/ค้นหา/เพิ่มอู่ (ย้ายออกจาก repair-external-page.tsx เพื่อให้
// แท็บแผนซ่อม (repair-plan-tab) ใช้ร่วมได้โดยไม่ import วนกลับเข้าหน้าใหญ่)
import { useState, useEffect, useLayoutEffect, useRef } from "react"
import { createPortal } from "react-dom"
import { ChevronDown, X, Check, Plus } from "lucide-react"
import { swalError } from "@/lib/swal"

/** _id = atmsId (เป็น string) สำหรับอู่จาก ATMS · type = ประเภทซัพพลายเออร์ใน ATMS */
export type Garage = { _id: string; name: string; type?: string }

// เทียบแบบไม่สนช่องว่างซ้อน — ชื่อใน ATMS มีช่องว่างสองเคาะปนอยู่
const looseKey = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase()
// รายชื่อ ATMS มีพันกว่าราย — วาดแค่ส่วนบน ที่เหลือให้พิมพ์ค้นหา
const MAX_SHOWN = 200

// ความสูงโดยประมาณของ dropdown (ช่องค้นหา + รายการ max-h-48) — ใช้ตัดสินว่าจะกางลงหรือกางขึ้น
const DROP_H = 260

type DropPos = { left: number; width: number; top?: number; bottom?: number }

export const inputCls =
  "w-full rounded-[11px] border border-[#E2E8E4] dark:border-white/10 bg-white dark:bg-[#0f1117] px-3.5 py-2.5 text-sm text-gray-900 dark:text-white placeholder:text-gray-400 focus:border-[#1B8C4B] focus:outline-none focus:ring-1 focus:ring-[#1B8C4B]"

export function GarageCombobox({
  value, garages, onChange, onCreated, filterMode, placeholder, noCreate, emptyHint,
}: {
  value: string
  garages: Garage[]
  onChange: (name: string) => void
  onCreated?: (g: Garage) => void
  filterMode?: boolean   // โหมดตัวกรอง: ไม่มีปุ่มเพิ่มอู่ใหม่
  placeholder?: string
  noCreate?: boolean     // รายชื่อมาจาก ATMS — ห้ามพิมพ์ชื่อใหม่เอง (ต้องไปเพิ่มซัพพลายเออร์ใน ATMS)
  emptyHint?: string     // ข้อความเมื่อค้นหาไม่เจอ
}) {
  const [open, setOpen]     = useState(false)
  const [text, setText]     = useState("")
  const [adding, setAdding] = useState(false)
  const [pos, setPos]       = useState<DropPos | null>(null)
  const addingRef = useRef(false)
  const boxRef  = useRef<HTMLDivElement>(null)
  const dropRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      const t = e.target as Node
      if (boxRef.current?.contains(t) || dropRef.current?.contains(t)) return
      setOpen(false)
    }
    document.addEventListener("mousedown", onDoc)
    return () => document.removeEventListener("mousedown", onDoc)
  }, [])

  // dropdown วาดผ่าน portal ที่ body + position fixed — ไม่งั้นกล่องแม่ที่ overflow-hidden
  // (เช่นหมวด "งานซ่อม" ใน drawer รายละเอียด) จะตัดรายการอู่ทิ้ง
  useLayoutEffect(() => {
    if (!open) return
    function place() {
      const r = boxRef.current?.getBoundingClientRect()
      if (!r) return
      const below = window.innerHeight - r.bottom
      const up = below < DROP_H && r.top > below
      setPos(up
        ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 4 }
        : { left: r.left, width: r.width, top: r.bottom + 4 })
    }
    place()
    window.addEventListener("scroll", place, true)
    window.addEventListener("resize", place)
    return () => {
      window.removeEventListener("scroll", place, true)
      window.removeEventListener("resize", place)
    }
  }, [open])

  const q = looseKey(text)
  const matched = garages.filter((g) => looseKey(g.name).includes(q))
  const filtered = matched.slice(0, MAX_SHOWN)
  const exactMatch = garages.some((g) => looseKey(g.name) === q)
  const canCreate = !filterMode && !noCreate && q.length > 0 && !exactMatch

  async function createGarage() {
    const name = text.trim()
    if (!name || addingRef.current) return   // กด Enter รัว ๆ ไม่ให้ยิงซ้ำ
    addingRef.current = true
    setAdding(true)
    try {
      const res = await fetch("/api/garage-master", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      })
      const g = await res.json().catch(() => ({}))
      // เดิมไม่เช็กสถานะ — API ตอบ error (เช่น 410 ปิดการเพิ่มอู่เอง) ก็ยังเอาชื่อที่พิมพ์ไปใส่ช่อง เหมือนเพิ่มสำเร็จ
      if (!res.ok) { swalError(g?.error || "เพิ่มอู่ไม่สำเร็จ"); return }
      if (g?._id) onCreated?.(g)
      onChange(g?.name ?? name)
      setText("")
      setOpen(false)
    } catch {
      swalError("เพิ่มอู่ไม่สำเร็จ")
    } finally {
      addingRef.current = false
      setAdding(false)
    }
  }

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={inputCls + " flex items-center justify-between text-left"}
      >
        <span className={"truncate " + (value ? "text-gray-900 dark:text-white" : "text-gray-400")}>{value || placeholder || "เลือกอู่..."}</span>
        <ChevronDown size={15} className="shrink-0 text-gray-400" />
      </button>
      {open && pos && createPortal(
        <div
          ref={dropRef}
          className="fixed z-[70] rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0f1117] shadow-lg"
          style={pos}
        >
          <div className="p-2">
            <input
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && canCreate) { e.preventDefault(); createGarage() } }}
              placeholder={filterMode || noCreate ? "ค้นหาอู่ (ชื่อเต็มหรือชื่อในวงเล็บ)..." : "ค้นหา หรือพิมพ์ชื่ออู่ใหม่..."}
              className="w-full rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-[#151a10] px-2.5 py-1.5 text-sm focus:border-[#1B8C4B] focus:outline-none"
            />
          </div>
          <div className="max-h-48 overflow-y-auto pb-1">
            {(value || filterMode) && (
              <button type="button" onClick={() => { onChange(""); setText(""); setOpen(false) }} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-gray-400 hover:bg-gray-50 dark:hover:bg-white/5">
                <X size={12} /> {filterMode ? "ทุกอู่" : "ล้างค่า"}
              </button>
            )}
            {filtered.map((g) => (
              <button
                key={g._id}
                type="button"
                onClick={() => { onChange(g.name); setText(""); setOpen(false) }}
                className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm text-gray-700 dark:text-gray-200 hover:bg-[#F0FDF4] dark:hover:bg-white/5"
              >
                <span className="min-w-0 flex-1">
                  {g.name}
                  {g.type && g.type !== "อู่" && <span className="ml-1.5 rounded bg-gray-100 px-1 text-[10px] text-gray-500 dark:bg-white/10 dark:text-gray-400">{g.type}</span>}
                </span>
                {looseKey(value) === looseKey(g.name) && <Check size={14} className="shrink-0 text-[#1B8C4B]" />}
              </button>
            ))}
            {canCreate && (
              <button
                type="button"
                onClick={createGarage}
                disabled={adding}
                className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-sm font-medium text-[#1B8C4B] hover:bg-[#F0FDF4] dark:hover:bg-white/5 disabled:opacity-60"
              >
                <Plus size={14} /> เพิ่มอู่ “{text.trim()}”
              </button>
            )}
            {matched.length > MAX_SHOWN && (
              <p className="px-3 py-1.5 text-[11px] text-gray-400">แสดง {MAX_SHOWN} จาก {matched.length} ราย — พิมพ์ค้นหาเพื่อแคบลง</p>
            )}
            {!canCreate && filtered.length === 0 && (
              <p className="px-3 py-2 text-xs text-gray-400">{emptyHint || "ไม่พบอู่"}</p>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
