"use client"

import { useState, useEffect, useMemo, useCallback } from "react"
import { useSession } from "next-auth/react"
import {
  Search, Plus, Pencil, Check, X, Trash2,
  ChevronDown, ChevronRight, Shield, Eye, RefreshCw, Loader2,
} from "lucide-react"
import { swalDeleteConfirm, swalToast, swalError } from "@/lib/swal"

// ─── Types ───────────────────────────────────────────────────────────────────
type Entry = {
  _id: string; dict: string; code: string
  th: string; en: string; parent: string | null
  order: number; meta: Record<string, unknown>
}

type TreeL3 = { entry: Entry }
type TreeL2 = { entry: Entry; l3: TreeL3[] }
type TreeL1 = { entry: Entry; l2: TreeL2[] }

// Which L1 codes belong to each expense type
const PRT_L1 = new Set(["ENG","COL","FUL","TRN","SUS","BRK","STR","ELC","EXH","TYR","LUB","MXS","REF","PTO","TRL","BOD","SAF","CSM","ACS"])
const LAB_L1 = new Set(["ENG","TRN","BRK","SUS","STR","ELC","MXS","TRL","BOD","TYR","PTO","ACS"])

// ─── L1 colour palette — 2 tones only ───────────────────────────────────────
const COLOR_LAB  = { bg: "bg-amber-50 dark:bg-amber-950/40",  badge: "bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300",  dot: "bg-amber-400" }
const COLOR_PRT  = { bg: "bg-blue-50 dark:bg-blue-950/40",    badge: "bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300",      dot: "bg-blue-400" }
const COLOR_NONE = { bg: "bg-gray-50 dark:bg-white/3",        badge: "bg-gray-100 dark:bg-white/8 text-gray-600 dark:text-gray-300",          dot: "bg-gray-400" }

function c(l1code: string) {
  if (LAB_L1.has(l1code)) return COLOR_LAB
  if (PRT_L1.has(l1code)) return COLOR_PRT
  return COLOR_NONE
}

function TypeLabels({ code, meta }: { code: string; meta?: Record<string, unknown> }) {
  let isPRT: boolean
  let isLAB: boolean

  if (meta !== undefined) {
    // L2 / L3: derive from stored meta.expenseType
    isLAB = meta.expenseType === "LAB"
    isPRT = !isLAB && PRT_L1.has(code)
  } else {
    // L1: derive from expense-type filter sets
    isPRT = PRT_L1.has(code)
    isLAB = LAB_L1.has(code)
  }

  if (!isPRT && !isLAB) return null
  return (
    <span className="flex items-center gap-1 shrink-0">
      {isPRT && <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-blue-100 dark:bg-blue-900/50 text-blue-600 dark:text-blue-300">อะไหล่</span>}
      {isLAB && <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 dark:bg-amber-900/50 text-amber-600 dark:text-amber-300">ค่าแรง</span>}
    </span>
  )
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function matches(entry: Entry, q: string) {
  const lq = q.trim().toLowerCase()
  if (!lq) return false
  return (
    (entry.code ?? "").toLowerCase().includes(lq) ||
    (entry.th ?? "").toLowerCase().includes(lq) ||
    (entry.en ?? "").toLowerCase().includes(lq)
  )
}

function buildTree(l1s: Entry[], l2s: Entry[], l3s: Entry[]): TreeL1[] {
  const l2ByParent = new Map<string, Entry[]>()
  const l3ByParent = new Map<string, Entry[]>()
  for (const e of l2s) { const k = e.parent ?? ""; (l2ByParent.get(k) ?? l2ByParent.set(k, []).get(k)!).push(e) }
  for (const e of l3s) { const k = e.parent ?? ""; (l3ByParent.get(k) ?? l3ByParent.set(k, []).get(k)!).push(e) }

  return l1s.map((l1) => ({
    entry: l1,
    l2: (l2ByParent.get(l1.code) ?? []).map((l2) => ({
      entry: l2,
      l3: (l3ByParent.get(`${l1.code}:${l2.code}`) ?? []).map((l3) => ({ entry: l3 })),
    })),
  }))
}

// ─── Shared style shortcuts ──────────────────────────────────────────────────
const inputCls = "rounded-md border border-gray-200 dark:border-white/10 bg-white dark:bg-[#0a0a10] text-gray-900 dark:text-white px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-white/30"
const iconBtn  = (color = "text-gray-400 hover:text-gray-700 dark:hover:text-white") => `transition-colors ${color}`

// ─── Inline add form ─────────────────────────────────────────────────────────
// Must stay at module scope: nested inside PartsPage it gets a fresh function
// identity every render, which remounts the inputs and drops focus mid-typing.
function AddForm({
  label, code, th, en, err, adding, onCode, onTh, onEn, onSubmit, onCancel,
}: {
  label: string
  code: string; th: string; en: string
  err: string; adding: boolean
  onCode: (v: string) => void
  onTh: (v: string) => void
  onEn: (v: string) => void
  onSubmit: (e: React.FormEvent) => void
  onCancel: () => void
}) {
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2 py-2 px-3 bg-gray-50 dark:bg-white/3 rounded-lg border border-dashed border-gray-300 dark:border-white/15 mt-1 mb-1">
      <div>
        <p className="text-[10px] font-semibold text-gray-400 mb-1 uppercase tracking-wider">{label}</p>
        <input value={code} onChange={(e) => onCode(e.target.value)} placeholder="รหัส (เช่น DSC)" aria-label="รหัส" className={inputCls + " w-28 uppercase"} required />
      </div>
      <div>
        <p className="text-[10px] font-semibold text-gray-400 mb-1">ชื่อ TH *</p>
        <input value={th} onChange={(e) => onTh(e.target.value)} placeholder="ชื่อภาษาไทย" aria-label="ชื่อไทย" className={inputCls + " w-52"} required />
      </div>
      <div>
        <p className="text-[10px] font-semibold text-gray-400 mb-1">ชื่อ EN</p>
        <input value={en} onChange={(e) => onEn(e.target.value)} placeholder="English name" aria-label="ชื่ออังกฤษ" className={inputCls + " w-44"} />
      </div>
      {err && <p className="w-full text-xs text-red-500">{err}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={adding} className="flex items-center gap-1 rounded-md bg-gray-950 dark:bg-white text-white dark:text-gray-900 px-3 py-1.5 text-xs font-semibold hover:opacity-90 disabled:opacity-50">
          {adding ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} {adding ? "กำลังบันทึก..." : "บันทึก"}
        </button>
        <button type="button" onClick={onCancel} aria-label="ยกเลิก" title="ยกเลิก" className="rounded-md border border-gray-200 dark:border-white/10 px-3 py-1.5 text-xs text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/8">
          <X size={12} />
        </button>
      </div>
    </form>
  )
}

// ─── Component ───────────────────────────────────────────────────────────────
export default function PartsPage({ allowAdminMode }: { allowAdminMode?: boolean }) {
  const { data: session } = useSession()
  const canAdmin = allowAdminMode ?? session?.user?.role === "admin"

  const [tree, setTree]       = useState<TreeL1[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [search, setSearch]   = useState("")
  const [l1Filter, setL1Filter] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [adminMode, setAdminMode] = useState(false)

  // Edit state
  const [editId, setEditId]   = useState<string | null>(null)
  const [editTh, setEditTh]   = useState("")
  const [editEn, setEditEn]   = useState("")
  const [saving, setSaving]   = useState(false)

  // Add state
  type AddTarget = { level: "l2"; l1: string } | { level: "l3"; l1: string; l2: string } | { level: "l1" } | null
  const [addTarget, setAddTarget] = useState<AddTarget>(null)
  const [addCode, setAddCode]     = useState("")
  const [addTh, setAddTh]         = useState("")
  const [addEn, setAddEn]         = useState("")
  const [addErr, setAddErr]       = useState("")
  const [adding, setAdding]       = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError("")
    try {
      const res  = await fetch("/api/codes/parts-tree")
      const data = await res.json().catch(() => null)
      if (!res.ok || !data) {
        setLoadError(data?.error ?? "โหลดแคตาล็อกไม่สำเร็จ")
      } else {
        setTree(buildTree(data.l1 ?? [], data.l2 ?? [], data.l3 ?? []))
      }
    } catch {
      setLoadError("โหลดแคตาล็อกไม่สำเร็จ เช็กอินเทอร์เน็ตแล้วลองใหม่")
    } finally {
      setLoading(false)
    }
  }, [])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- โหลดรายการตอนเปิดหน้า/ตัวกรองเปลี่ยน (ดึงข้อมูล ไม่ใช่ derived state)
  useEffect(() => { load() }, [load])

  // Auto-expand all when searching
  useEffect(() => {
    if (!search.trim()) return
    const exp: Record<string, boolean> = {}
    tree.forEach((t1) => {
      const l1match = matches(t1.entry, search)
      t1.l2.forEach((t2) => {
        const l2match = matches(t2.entry, search)
        t2.l3.forEach((t3) => {
          if (l1match || l2match || matches(t3.entry, search)) {
            exp[t1.entry.code] = true
            exp[`${t1.entry.code}:${t2.entry.code}`] = true
          }
        })
        if (l1match || l2match) exp[t1.entry.code] = true
      })
    })
    // eslint-disable-next-line react-hooks/set-state-in-effect -- กางทุกกิ่งที่ตรงคำค้น แต่ผู้ใช้ยังพับ/กางเองต่อได้
    setExpanded(exp)
  }, [search, tree])

  function toggle(key: string) { setExpanded((p) => ({ ...p, [key]: !p[key] })) }

  // Filtered tree
  const displayed = useMemo(() => {
    let t = tree
    if (l1Filter) t = t.filter((n) => n.entry.code === l1Filter)
    if (!search.trim()) return t
    return t
      .map((t1) => ({
        ...t1,
        l2: t1.l2
          .map((t2) => ({
            ...t2,
            l3: t2.l3.filter((t3) => matches(t3.entry, search) || matches(t2.entry, search) || matches(t1.entry, search)),
          }))
          .filter((t2) => t2.l3.length > 0 || matches(t2.entry, search) || matches(t1.entry, search)),
      }))
      .filter((t1) => t1.l2.length > 0 || matches(t1.entry, search))
  }, [tree, search, l1Filter])

  // ── Edit ────────────────────────────────────────────────────────────────
  function startEdit(e: Entry) { setEditId(e._id); setEditTh(e.th ?? ""); setEditEn(e.en ?? "") }
  function cancelEdit()        { setEditId(null) }
  function editKey(ev: React.KeyboardEvent<HTMLInputElement>, e: Entry) {
    if (ev.key === "Enter") { ev.preventDefault(); saveEdit(e) }
    else if (ev.key === "Escape") { ev.preventDefault(); cancelEdit() }
  }

  async function saveEdit(e: Entry) {
    if (saving) return
    if (!editTh.trim()) { swalError("ชื่อไทยห้ามว่าง"); return }
    setSaving(true)
    const codeKey = e._id.slice(e.dict.length + 1)
    const res = await fetch(`/api/codes/${e.dict}/${encodeURIComponent(codeKey)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ th: editTh, en: editEn }),
    }).catch(() => null)
    setSaving(false)
    if (!res || !res.ok) {
      const d = await res?.json().catch(() => null)
      swalError(d?.error ?? "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง")
      return
    }
    setEditId(null)
    swalToast("success", "บันทึกสำเร็จ")
    load()
  }

  // ── Delete ──────────────────────────────────────────────────────────────
  async function handleDelete(e: Entry) {
    const label = `"${e.code}" (${e.th})`
    const warn  = e.dict === "SYSTEM_L1"      ? ` L2 และ L3 ทั้งหมดใต้ ${e.code} จะถูกลบไปด้วย` :
                  e.dict === "SUB_ASSEMBLY_L2" ? ` L3 ทั้งหมดใต้ ${e.parent}:${e.code} จะถูกลบไปด้วย` : ""
    const result = await swalDeleteConfirm(`ลบ ${label}?${warn}`)
    if (!result.isConfirmed) return
    setDeletingId(e._id)
    const codeKey = e._id.slice(e.dict.length + 1)
    const res = await fetch(`/api/codes/${e.dict}/${encodeURIComponent(codeKey)}`, { method: "DELETE" }).catch(() => null)
    setDeletingId(null)
    if (!res || !res.ok) {
      const d = await res?.json().catch(() => null)
      swalError(d?.error ?? "ลบไม่สำเร็จ ลองใหม่อีกครั้ง")
      return
    }
    swalToast("success", "ลบแล้ว")
    load()
  }

  // ── Add ─────────────────────────────────────────────────────────────────
  function openAdd(target: AddTarget) {
    setAddTarget(target); setAddCode(""); setAddTh(""); setAddEn(""); setAddErr("")
  }
  function closeAdd() { setAddTarget(null) }

  async function submitAdd(e: React.FormEvent) {
    e.preventDefault()
    if (!addTarget || adding) return
    setAdding(true); setAddErr("")

    let dict = ""; let parent: string | undefined

    if (addTarget.level === "l1")      { dict = "SYSTEM_L1" }
    else if (addTarget.level === "l2") { dict = "SUB_ASSEMBLY_L2"; parent = addTarget.l1 }
    else                               { dict = "COMPONENT_L3";    parent = `${addTarget.l1}:${addTarget.l2}` }

    const res = await fetch(`/api/codes/${dict}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: addCode.trim().toUpperCase(), th: addTh.trim(), en: addEn.trim(), parent }),
    }).catch(() => null)
    setAdding(false)
    if (!res || !res.ok) {
      const d = await res?.json().catch(() => null)
      const msg = d?.error ?? (res ? "เพิ่มรหัสไม่สำเร็จ" : "เพิ่มรหัสไม่สำเร็จ เช็กอินเทอร์เน็ตแล้วลองใหม่")
      setAddErr(msg); swalError(msg); return
    }
    closeAdd()
    swalToast("success", "เพิ่มรหัสแล้ว")
    load()
  }

  const addFormProps = {
    code: addCode, th: addTh, en: addEn, err: addErr, adding,
    onCode: setAddCode, onTh: setAddTh, onEn: setAddEn,
    onSubmit: submitAdd, onCancel: closeAdd,
  }

  // ─── Render ─────────────────────────────────────────────────────────────
  return (
    <div>
      {/* ── Header ── */}
      <div className="flex items-start justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white">แคตาล็อกอะไหล่</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
            ค้นหาและจัดการ L1 → L2 → L3 ทั้งหมดในที่เดียว
            <span className="ml-2 font-mono text-[11px] text-gray-400">{tree.length} ระบบ · {tree.reduce((a, t) => a + t.l2.length, 0)} L2 · {tree.reduce((a, t) => a + t.l2.reduce((b, u) => b + u.l3.length, 0), 0)} L3</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} disabled={loading} className="flex items-center gap-1.5 rounded-lg border border-gray-200 dark:border-white/10 px-3 py-1.5 text-xs text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/8 transition-colors">
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} /> รีเฟรช
          </button>
          {canAdmin && (
            <button
              onClick={() => setAdminMode(!adminMode)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${adminMode ? "bg-gray-950 dark:bg-white text-white dark:text-gray-900" : "border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/8"}`}
            >
              {adminMode ? <><Shield size={12} /> Admin Mode</> : <><Eye size={12} /> View Mode</>}
            </button>
          )}
        </div>
      </div>

      {/* ── Search + L1 filter ── */}
      <div className="flex flex-col gap-3 mb-5">
        <div className="relative max-w-md">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาด้วยรหัส ชื่อไทย หรือชื่ออังกฤษ..."
            aria-label="ค้นหาในแคตาล็อก"
            className="w-full pl-9 pr-3 py-2.5 text-sm border border-gray-200 dark:border-white/10 rounded-xl bg-white dark:bg-[#0f1117] text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-white/30"
          />
          {search && (
            <button onClick={() => setSearch("")} aria-label="ล้างคำค้น" className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
              <X size={13} />
            </button>
          )}
        </div>

        {/* L1 pills */}
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setL1Filter(null)}
            className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${!l1Filter ? "bg-gray-950 dark:bg-white text-white dark:text-gray-900" : "bg-gray-100 dark:bg-white/8 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-white/12"}`}
          >
            ทั้งหมด
          </button>
          {tree.map((t1) => {
            const col = c(t1.entry.code)
            return (
              <button
                key={t1.entry.code}
                onClick={() => setL1Filter(l1Filter === t1.entry.code ? null : t1.entry.code)}
                className={`rounded-full px-3 py-1 text-[12px] font-semibold transition-colors ${l1Filter === t1.entry.code ? col.badge : "bg-gray-100 dark:bg-white/8 text-gray-500 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-white/12"}`}
              >
                {t1.entry.code}
              </button>
            )
          })}
        </div>
      </div>

      {/* ── Add L1 ── */}
      {adminMode && (
        <div className="mb-3">
          {addTarget?.level === "l1" ? (
            <AddForm label="เพิ่ม L1 ระบบใหม่" {...addFormProps} />
          ) : (
            <button onClick={() => openAdd({ level: "l1" })} className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-white transition-colors">
              <Plus size={13} /> เพิ่มระบบ L1 ใหม่
            </button>
          )}
        </div>
      )}

      {/* ── Tree ── */}
      {loading && tree.length === 0 ? (
        <div className="py-20 text-center text-sm text-gray-400">กำลังโหลด...</div>
      ) : loadError ? (
        <div className="py-20 text-center text-sm text-red-500">
          {loadError}
          <button onClick={load} className="ml-3 inline-flex items-center gap-1 rounded-md border border-gray-200 dark:border-white/10 px-2.5 py-1 text-xs text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/8">
            <RefreshCw size={11} /> ลองใหม่
          </button>
        </div>
      ) : displayed.length === 0 ? (
        <div className="py-20 text-center text-sm text-gray-400">{search.trim() || l1Filter ? "ไม่พบรายการที่ค้นหา" : "ยังไม่มีรายการ"}</div>
      ) : (
        <div className="space-y-2">
          {displayed.map((t1) => {
            const col      = c(t1.entry.code)
            const l1key    = t1.entry.code
            const l1open   = expanded[l1key] ?? (!!search || !!l1Filter)
            const isEditL1 = editId === t1.entry._id

            return (
              <div key={l1key} className={`rounded-xl border border-gray-200 dark:border-white/8 overflow-hidden`}>
                {/* ── L1 row ── */}
                <div className={`flex items-center gap-2 px-4 py-3 ${col.bg} cursor-pointer select-none`} onClick={() => toggle(l1key)}>
                  <span className="text-gray-400 dark:text-gray-500">
                    {l1open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  </span>
                  <TypeLabels code={t1.entry.code} />
                  <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold ${col.badge}`}>{t1.entry.code}</span>

                  {isEditL1 ? (
                    <div className="flex flex-1 items-center gap-2" onClick={(e) => e.stopPropagation()}>
                      <input value={editTh} onChange={(e) => setEditTh(e.target.value)} onKeyDown={(ev) => editKey(ev, t1.entry)} aria-label="ชื่อไทย" className={inputCls + " flex-1"} autoFocus />
                      <input value={editEn} onChange={(e) => setEditEn(e.target.value)} onKeyDown={(ev) => editKey(ev, t1.entry)} aria-label="ชื่ออังกฤษ" className={inputCls + " flex-1"} placeholder="EN" />
                      <button onClick={() => saveEdit(t1.entry)} disabled={saving} aria-label="บันทึก" title="บันทึก (Enter)" className={iconBtn("text-green-600 dark:text-green-400 hover:opacity-70")}>{saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}</button>
                      <button onClick={cancelEdit} aria-label="ยกเลิก" title="ยกเลิก (Esc)" className={iconBtn()}><X size={15} /></button>
                    </div>
                  ) : (
                    <>
                      <div className="flex-1 min-w-0">
                        <span className="font-semibold text-sm text-gray-900 dark:text-white">{t1.entry.th}</span>
                        <span className="ml-2 text-xs text-gray-400 dark:text-gray-600 hidden sm:inline">{t1.entry.en}</span>
                      </div>
                      <span className="text-[11px] text-gray-400 dark:text-gray-600 mr-2">{t1.l2.length} L2 · {t1.l2.reduce((a, u) => a + u.l3.length, 0)} L3</span>
                      {adminMode && (
                        <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                          <button onClick={() => startEdit(t1.entry)} aria-label={`แก้ไข ${t1.entry.code}`} title="แก้ไข" className={iconBtn()}><Pencil size={13} /></button>
                          <button onClick={() => handleDelete(t1.entry)} disabled={deletingId === t1.entry._id} aria-label={`ลบ ${t1.entry.code}`} title="ลบ" className={iconBtn("text-gray-400 hover:text-red-500 dark:hover:text-red-400 disabled:opacity-40")}>{deletingId === t1.entry._id ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}</button>
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* ── L2 rows ── */}
                {l1open && (
                  <div className="bg-white dark:bg-[#0f1117]">
                    {t1.l2.map((t2) => {
                      const l2key   = `${l1key}:${t2.entry.code}`
                      const l2open  = expanded[l2key] ?? (!!search)
                      const isEditL2 = editId === t2.entry._id

                      return (
                        <div key={l2key}>
                          {/* L2 header row */}
                          <div
                            className="flex items-center gap-2 pl-8 pr-4 py-2.5 border-t border-gray-100 dark:border-white/5 hover:bg-gray-50 dark:hover:bg-white/2 cursor-pointer select-none"
                            onClick={() => toggle(l2key)}
                          >
                            <span className="text-gray-300 dark:text-gray-700">
                              {l2open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            </span>
                            <div className={`h-2 w-2 shrink-0 rounded-full ${col.dot}`} />
                            <TypeLabels code={t1.entry.code} meta={t2.entry.meta} />
                            <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold bg-gray-100 dark:bg-white/8 text-gray-600 dark:text-gray-400 font-mono">{t2.entry.code}</span>

                            {isEditL2 ? (
                              <div className="flex flex-1 items-center gap-2" onClick={(e) => e.stopPropagation()}>
                                <input value={editTh} onChange={(e) => setEditTh(e.target.value)} onKeyDown={(ev) => editKey(ev, t2.entry)} aria-label="ชื่อไทย" className={inputCls + " flex-1"} autoFocus />
                                <input value={editEn} onChange={(e) => setEditEn(e.target.value)} onKeyDown={(ev) => editKey(ev, t2.entry)} aria-label="ชื่ออังกฤษ" className={inputCls + " flex-1"} placeholder="EN" />
                                <button onClick={() => saveEdit(t2.entry)} disabled={saving} aria-label="บันทึก" title="บันทึก (Enter)" className={iconBtn("text-green-600 dark:text-green-400")}>{saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}</button>
                                <button onClick={cancelEdit} aria-label="ยกเลิก" title="ยกเลิก (Esc)" className={iconBtn()}><X size={14} /></button>
                              </div>
                            ) : (
                              <>
                                <span className="flex-1 text-sm text-gray-800 dark:text-gray-200">{t2.entry.th}</span>
                                <span className="text-[11px] text-gray-400 dark:text-gray-600 mr-2">{t2.l3.length} L3</span>
                                {adminMode && (
                                  <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                                    <button
                                      onClick={() => { openAdd({ level: "l3", l1: t1.entry.code, l2: t2.entry.code }); setExpanded((p) => ({ ...p, [l2key]: true })) }}
                                      className={iconBtn("text-gray-400 hover:text-green-600 dark:hover:text-green-400")}
                                      title="เพิ่ม L3"
                                      aria-label={`เพิ่ม L3 ใน ${t1.entry.code}:${t2.entry.code}`}
                                    >
                                      <Plus size={13} />
                                    </button>
                                    <button onClick={() => startEdit(t2.entry)} aria-label={`แก้ไข ${t2.entry.code}`} title="แก้ไข" className={iconBtn()}><Pencil size={13} /></button>
                                    <button onClick={() => handleDelete(t2.entry)} disabled={deletingId === t2.entry._id} aria-label={`ลบ ${t2.entry.code}`} title="ลบ" className={iconBtn("text-gray-400 hover:text-red-500 dark:hover:text-red-400 disabled:opacity-40")}>{deletingId === t2.entry._id ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}</button>
                                  </div>
                                )}
                              </>
                            )}
                          </div>

                          {/* Add L3 inline form */}
                          {adminMode && addTarget && addTarget.level === "l3" && addTarget.l1 === t1.entry.code && addTarget.l2 === t2.entry.code && (
                            <div className="pl-12 pr-4 pb-2">
                              <AddForm label={`เพิ่ม L3 ใน ${t1.entry.code}:${t2.entry.code}`} {...addFormProps} />
                            </div>
                          )}

                          {/* L3 rows */}
                          {l2open && (
                            <div>
                              {t2.l3.map((t3) => {
                                const isEditL3 = editId === t3.entry._id
                                const hl = search && matches(t3.entry, search)
                                return (
                                  <div
                                    key={t3.entry._id}
                                    className={`flex items-center gap-2 pl-14 pr-4 py-2 border-t border-gray-100 dark:border-white/5 ${hl ? "bg-yellow-50/60 dark:bg-yellow-900/10" : "hover:bg-gray-50 dark:hover:bg-white/2"}`}
                                  >
                                    <TypeLabels code={t1.entry.code} meta={t3.entry.meta} />
                                    <span className="shrink-0 text-[10px] font-bold font-mono text-gray-400 dark:text-gray-600 w-8">{t3.entry.code}</span>

                                    {isEditL3 ? (
                                      <div className="flex flex-1 items-center gap-2">
                                        <input value={editTh} onChange={(e) => setEditTh(e.target.value)} onKeyDown={(ev) => editKey(ev, t3.entry)} aria-label="ชื่อไทย" className={inputCls + " flex-1"} autoFocus />
                                        <input value={editEn} onChange={(e) => setEditEn(e.target.value)} onKeyDown={(ev) => editKey(ev, t3.entry)} aria-label="ชื่ออังกฤษ" className={inputCls + " flex-1"} placeholder="EN" />
                                        <button onClick={() => saveEdit(t3.entry)} disabled={saving} aria-label="บันทึก" title="บันทึก (Enter)" className={iconBtn("text-green-600 dark:text-green-400")}>{saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}</button>
                                        <button onClick={cancelEdit} aria-label="ยกเลิก" title="ยกเลิก (Esc)" className={iconBtn()}><X size={13} /></button>
                                      </div>
                                    ) : (
                                      <>
                                        <span className={`flex-1 text-sm ${hl ? "font-semibold text-gray-900 dark:text-white" : "text-gray-700 dark:text-gray-300"}`}>{t3.entry.th}</span>
                                        <span className="text-xs text-gray-400 dark:text-gray-600 mr-2 hidden sm:block">{t3.entry.en}</span>
                                        {adminMode && (
                                          <div className="flex items-center gap-2">
                                            <button onClick={() => startEdit(t3.entry)} aria-label={`แก้ไข ${t3.entry.code}`} title="แก้ไข" className={iconBtn()}><Pencil size={12} /></button>
                                            <button onClick={() => handleDelete(t3.entry)} disabled={deletingId === t3.entry._id} aria-label={`ลบ ${t3.entry.code}`} title="ลบ" className={iconBtn("text-gray-400 hover:text-red-500 dark:hover:text-red-400 disabled:opacity-40")}>{deletingId === t3.entry._id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}</button>
                                          </div>
                                        )}
                                      </>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )
                    })}

                    {/* Add L2 inline form */}
                    {adminMode && (
                      <div className="border-t border-gray-100 dark:border-white/5 pl-8 pr-4 py-2">
                        {addTarget?.level === "l2" && addTarget.l1 === l1key ? (
                          <AddForm label={`เพิ่ม L2 ใน ${l1key}`} {...addFormProps} />
                        ) : (
                          <button
                            onClick={() => { openAdd({ level: "l2", l1: l1key }); setExpanded((p) => ({ ...p, [l1key]: true })) }}
                            className="flex items-center gap-1 text-xs text-gray-400 hover:text-gray-700 dark:hover:text-white transition-colors py-1"
                          >
                            <Plus size={12} /> เพิ่ม L2 ใน {l1key}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
