"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useState, useEffect, useRef } from "react"
import { useSession, signOut } from "next-auth/react"
import { UserAvatar } from "./user-avatar"
import { ChevronDown, Clock, LayoutDashboard, LogOut, PanelLeftClose, Search, Sparkles, Star, X } from "lucide-react"
import { ThemeToggle } from "./theme-toggle"
import { useBranchScope } from "./use-branch-scope"
import { canSeeBranch } from "@/lib/branch-scope"
// เมนูทั้งหมดอยู่ที่ lib/nav.ts ที่เดียว — หน้าหลัก (app/page.tsx) ก็อ่านจากไฟล์เดียวกัน
import { isManagerOrAbove } from "@/lib/roles"
import { sidebarGroups, byCategory, searchNav, favoriteItems, type NavGroup, type NavCategory } from "@/lib/nav"
import { setNavQuery, useNavQuery, useNavFavorites, toggleFavorite, NAV_SEARCH_FOCUS, NAV_NOTICE_OPEN } from "@/lib/nav-search-store"

const sansThai = { fontFamily: "'IBM Plex Sans Thai', sans-serif" }
const CAT_OPEN_KEY = "sidebarCatOpen"

export function Sidebar({ open = false, onClose }: { open?: boolean; onClose?: () => void }) {
  // Sidebar auto-hide (desktop): ปกติย่อเป็นแถบเล็ก เอาเมาส์ไปชิดซ้าย/ชี้ที่แถบ → กางออกอัตโนมัติ
  // กดปุ่มหมุด (logo/ย่อ) เพื่อ "ปักหมุดกางค้าง" ได้ — จำค่าไว้ใน localStorage
  const [pinned, setPinned]     = useState(false)
  const [hovering, setHovering] = useState(false)
  useEffect(() => {
    // อ่านค่าที่จำไว้หลัง hydrate (อ่านตอน render แรกไม่ได้ — server ไม่มี localStorage)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { if (localStorage.getItem("sidebarPinned") === "1") setPinned(true) } catch { /* ignore */ }
  }, [])
  const setPin = (v: boolean) => {
    setPinned(v)
    try { localStorage.setItem("sidebarPinned", v ? "1" : "0") } catch { /* ignore */ }
  }

  // ── ค้นหาเมนู ── ระหว่างค้นหา (โฟกัสอยู่/มีคำค้น) ให้กางค้างแม้เมาส์ออก
  const query = useNavQuery()
  const [searchActive, setSearchActive] = useState(false)
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  // ขอโฟกัสช่องค้นหา — ทำหลัง render (ตอนแถบย่ออยู่ ช่องค้นหายังไม่มีใน DOM จนกว่าจะกาง)
  const [focusTick, setFocusTick] = useState(0)
  useEffect(() => {
    if (!focusTick) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [focusTick])
  const router = useRouter()

  // มือถือ (drawer เปิด) แสดงเต็มเสมอ · เดสก์ท็อปกางเมื่อ ปักหมุด หรือ เมาส์ชี้อยู่ หรือกำลังค้นหา
  const collapsed = !open && !pinned && !hovering && !searchActive
  const [pendingCount, setPendingCount] = useState(0)
  const [groupOpen, setGroupOpen]       = useState<Record<string, boolean>>({})
  // หมวดที่ผู้ใช้พับเอง — จำไว้ข้ามการเปิดหน้า (ไม่ระบุ = กาง)
  const [catOpen, setCatOpen]           = useState<Record<string, boolean>>({})
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- อ่าน localStorage หลัง hydrate
    try { setCatOpen(JSON.parse(localStorage.getItem(CAT_OPEN_KEY) || "{}")) } catch { /* ignore */ }
  }, [])
  const toggleCat = (key: string, next: boolean) => {
    setCatOpen((prev) => {
      const v = { ...prev, [key]: next }
      try { localStorage.setItem(CAT_OPEN_KEY, JSON.stringify(v)) } catch { /* ignore */ }
      return v
    })
  }

  const pathname  = usePathname()
  const { data: session } = useSession()
  const isAdmin = session?.user?.role === "admin"
  const userEmail = session?.user?.email ?? ""
  const canApproveSku = isAdmin || isManagerOrAbove(userEmail, session?.user?.employee?.position, session?.user?.employee?.position_level)
  // ผู้ใช้ที่ผูกกับสาขา (site_id 2/3) ไม่ต้องเห็นเมนูของอีกสาขา
  const scope = useBranchScope()
  const visibleGroups = sidebarGroups({
    email: userEmail,
    isAdmin,
    canSeeBranch: (b) => canSeeBranch(scope, b),
    access: session?.user?.access,
    isSuperAdmin: session?.user?.isSuperAdmin,
  })
  const { top, categories } = byCategory(visibleGroups)
  const hits = searchNav(visibleGroups, query, isAdmin)
  const favHrefs = useNavFavorites()
  const favs = favoriteItems(visibleGroups, favHrefs)

  // เปลี่ยนหน้า = กลุ่มที่กาง/พับเองกลับค่าเดิม + ล้างคำค้น (เทียบ path ตอน render แทน effect)
  const [lastPath, setLastPath] = useState(pathname)
  if (lastPath !== pathname) {
    setLastPath(pathname)
    setGroupOpen({})
    setSearchActive(false)
  }
  useEffect(() => { setNavQuery("") }, [pathname])

  // ⌘K / Ctrl+K และคำขอโฟกัสจากที่อื่น (การ์ดแจ้งเปลี่ยนเมนู)
  useEffect(() => {
    const focus = () => {
      setSearchActive(true)
      setFocusTick((t) => t + 1)
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); focus() }
    }
    window.addEventListener("keydown", onKey)
    window.addEventListener(NAV_SEARCH_FOCUS, focus)
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(NAV_SEARCH_FOCUS, focus) }
  }, [])

  useEffect(() => {
    if (!canApproveSku) return
    let alive = true
    fetch("/api/sku?status=pending&limit=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d) setPendingCount(Number(d.total) || 0) })
      .catch(() => {})
    return () => { alive = false }
  }, [canApproveSku, pathname])

  function isActive(href: string, exact?: boolean) {
    if (exact) return pathname === href
    return pathname === href || pathname.startsWith(href + "/")
  }

  function groupHasActive(group: NavGroup) {
    return group.items.some((i) => !i.subheader && isActive(i.href, i.exact))
      || (group.label === "จัดการ SKU" && isActive("/sku/pending"))
  }

  function isGroupOpen(group: NavGroup) {
    if (!group.collapsible) return true
    const manual = groupOpen[group.label]
    if (manual !== undefined) return manual
    return (
      group.items.some((i) => isActive(i.href, i.exact)) ||
      (group.label === "จัดการ SKU" && isActive("/sku/pending"))
    )
  }

  function isCatOpen(c: NavCategory, groups: NavGroup[]) {
    // หมวดที่มีหน้าเปิดอยู่ กางเสมอ
    if (groups.some(groupHasActive)) return true
    return catOpen[c.key] ?? true
  }

  function clearSearch() {
    setNavQuery("")
    setSearchActive(false)
    inputRef.current?.blur()
  }

  function onSearchKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") { e.preventDefault(); clearSearch(); return }
    if (!hits.length) return
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      setSel((s) => (s + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length)
    } else if (e.key === "Enter") {
      e.preventDefault()
      const h = hits[Math.min(sel, hits.length - 1)]
      clearSearch()
      onClose?.()
      router.push(h.href)
    }
  }

  function renderGroup(group: NavGroup, gi: number) {
    const open = isGroupOpen(group)
    return (
      <div key={group.label} className={gi > 0 ? "mt-1" : ""}>

        {/* Section label (non-collapsible) */}
        {!group.collapsible && (
          <p className={[
            "px-2.5 pb-1.5 text-[9px] font-bold uppercase tracking-[0.2em]",
            "text-[#B3C0B8] dark:text-white/25",
            gi > 0 ? "pt-4" : "pt-1",
          ].join(" ")}>
            — {group.label} —
          </p>
        )}

        {/* Group header (collapsible) */}
        {group.collapsible && (
          <button
            onClick={() => setGroupOpen((prev) => ({ ...prev, [group.label]: !open }))}
            aria-expanded={open}
            className={[
              "relative flex w-full items-center gap-2 min-h-[38px] py-1.5 px-2.5 rounded-[11px] transition-colors duration-150",
              gi > 0 ? "mt-1.5" : "mt-1",
              "bg-[#F0FDF4] dark:bg-[#1B8C4B]/10",
            ].join(" ")}
          >
            <span className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-[18px] rounded-full bg-[#1B8C4B]" />
            <span className="flex-1 text-left text-[11px] font-bold leading-snug text-[#1B8C4B] dark:text-[#1B8C4B]/90" style={sansThai}>
              {group.label}
            </span>
            <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] bg-[#1B8C4B]">
              <ChevronDown
                size={10}
                className={["text-white transition-transform duration-200", open ? "" : "-rotate-90"].join(" ")}
              />
            </span>
          </button>
        )}

        <div className={["mt-0.5 space-y-px", !open ? "hidden" : ""].join(" ")}>
          {group.items.map((item) => {
            const Icon = item.icon
            if (item.adminOnly && !isAdmin) return null

            if (item.subheader) {
              return (
                <p key={item.href} className="flex items-center gap-1.5 px-2.5 pt-2.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-[#9AA8A0] dark:text-gray-500" style={sansThai}>
                  <Icon size={10} className="shrink-0" />
                  {item.label}
                </p>
              )
            }

            const active = isActive(item.href, item.exact)
            const isAdminItem = item.adminOnly

            return (
              <div key={item.href} className="group/item relative">
              <Link
                href={item.href}
                onClick={onClose}
                aria-current={active ? "page" : undefined}
                className={[
                  "relative flex items-center gap-[11px] rounded-[11px] transition-all duration-100 ease-out",
                  item.indent ? "h-9 pl-7 pr-8" : "h-9 pl-3 pr-8",
                  isAdminItem
                    ? active
                      ? "bg-[#E8A317] text-[#14271C]"
                      : "bg-[#FFFBEB] dark:bg-amber-950/20 text-[#B07D12] dark:text-amber-400 hover:bg-amber-50"
                    : active
                      ? "bg-[#1B8C4B] text-white"
                      : "text-[#4B5F54] dark:text-gray-400 hover:bg-[#F0FDF4] dark:hover:bg-white/5 hover:text-[#0F6A3C] dark:hover:text-white",
                ].join(" ")}
                style={{ fontSize: item.indent ? 12.5 : 13, fontFamily: "'IBM Plex Sans Thai', sans-serif", fontWeight: 500 }}
              >
                <Icon size={item.indent ? 14 : 15} className="shrink-0" />
                <span className="truncate leading-none">{item.label}</span>
              </Link>
              <StarButton href={item.href} on={favHrefs.includes(item.href)} light={active && !isAdminItem} />
              </div>
            )
          })}

          {/* รออนุมัติ SKU (admin only) */}
          {group.label === "จัดการ SKU" && canApproveSku && (
            <Link
              href="/sku/pending"
              className={[
                "relative flex items-center gap-[11px] rounded-[11px] transition-all duration-100 h-9 px-3",
                isActive("/sku/pending")
                  ? "bg-[#E8A317] text-[#14271C]"
                  : "bg-[#FFFBEB] dark:bg-amber-950/20 text-[#B07D12] dark:text-amber-400 hover:bg-amber-50",
              ].join(" ")}
              style={{ fontSize: 13, fontFamily: "'IBM Plex Sans Thai', sans-serif", fontWeight: 500 }}
            >
              <Clock size={15} className="shrink-0" />
              <span className="flex-1 truncate leading-none">รออนุมัติ SKU</span>
              {pendingCount > 0 && (
                <span className="shrink-0 flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold text-white bg-[#E8A317] dark:bg-amber-500">
                  {pendingCount}
                </span>
              )}
            </Link>
          )}
        </div>
      </div>
    )
  }

  function renderSearchResults() {
    if (!hits.length) {
      return (
        <p className="px-2.5 py-6 text-center text-[12px] text-[#9AA8A0]" style={sansThai}>
          ไม่พบเมนู &quot;{query}&quot;<br />ลองคำอื่น เช่น PO, ยาง, อู่
        </p>
      )
    }
    let last = ""
    return hits.map((h, idx) => {
      const head = h.groupLabel !== last
      last = h.groupLabel
      const Icon = h.icon
      return (
        <div key={h.href}>
          {head && (
            <p className="px-2.5 pt-3 pb-1 text-[10px] text-[#9AA8A0] dark:text-gray-500" style={sansThai}>
              {h.category ? `${h.category.label} › ` : ""}<b className="font-bold text-[#1B8C4B]">{h.groupLabel}</b>
            </p>
          )}
          <Link
            href={h.href}
            onClick={() => { setNavQuery(""); setSearchActive(false); onClose?.() }}
            onMouseEnter={() => setSel(idx)}
            className={[
              "relative flex items-center gap-[11px] rounded-[11px] h-9 px-3 transition-colors duration-100",
              idx === sel
                ? "bg-[#F0FDF4] dark:bg-white/5 text-[#0F6A3C] dark:text-white ring-2 ring-inset ring-[#1B8C4B]/60"
                : "text-[#4B5F54] dark:text-gray-400 hover:bg-[#F0FDF4] dark:hover:bg-white/5",
            ].join(" ")}
            style={{ fontSize: 13, fontFamily: "'IBM Plex Sans Thai', sans-serif", fontWeight: 500 }}
          >
            <Icon size={15} className="shrink-0" />
            <span className="truncate leading-none"><Highlight text={h.label} query={query} /></span>
          </Link>
        </div>
      )
    })
  }

  return (
    <aside
      onMouseEnter={() => setHovering(true)}
      onMouseLeave={() => setHovering(false)}
      className={[
      // มือถือ: drawer เลื่อนจากซ้าย (fixed) · เดสก์ท็อป: flex ในแนวเดิม
      "fixed inset-y-0 left-0 z-50 duration-200 ease-out",
      open ? "translate-x-0" : "-translate-x-full",
      "lg:static lg:z-auto lg:translate-x-0 lg:transition-[width]",
      "flex h-screen flex-col shrink-0 select-none",
      "bg-white dark:bg-[#111714]",
      "border-r border-[#EEF2F0] dark:border-white/[0.07]",
      // ความกว้าง: มือถือเต็ม w-64 เสมอ · เดสก์ท็อปย่อได้
      collapsed ? "w-64 lg:w-[60px]" : "w-64",
    ].join(" ")}>

      {/* ── Logo ── */}
      <div className={[
        "flex h-16 shrink-0 items-center gap-2.5",
        "border-b border-[#EEF2F0] dark:border-white/[0.07]",
        collapsed ? "justify-center px-0" : "px-4",
      ].join(" ")}>
        {collapsed ? (
          <button
            onClick={() => setPin(true)}
            title="ปักหมุดกาง Sidebar ค้างไว้"
            aria-label="ปักหมุดกางเมนูค้างไว้"
            className="flex h-9 w-9 items-center justify-center rounded-[11px] border border-[#EEF2F0] dark:border-white/10 hover:bg-[#F0FDF4] dark:hover:bg-white/5 transition-colors duration-100"
          >
            <svg width="26" height="26" viewBox="0 0 120 120" fill="none">
              <rect x="26" y="44" width="68" height="56" rx="11" fill="#ecca99"/>
              <path d="M30 50 L18 30 L46 40 Z" fill="#dab686"/>
              <path d="M90 50 L102 30 L74 40 Z" fill="#dab686"/>
              <path d="M26 60 H94" stroke="#d3a96f" strokeWidth="2.4"/>
              <rect x="45" y="80" width="30" height="13" rx="4" fill="#1B8C4B"/>
              <circle cx="48" cy="69" r="3.4" fill="#2b2b2b"/>
              <circle cx="72" cy="69" r="3.4" fill="#2b2b2b"/>
              <path d="M53 75 Q60 80 67 75" stroke="#2b2b2b" strokeWidth="2" strokeLinecap="round" fill="none"/>
            </svg>
          </button>
        ) : (
          <>
            <Link href="/" className="flex min-w-0 flex-1 items-center gap-2.5">
              <svg width="34" height="34" viewBox="0 0 120 120" fill="none" className="shrink-0">
                <rect x="26" y="44" width="68" height="56" rx="11" fill="#ecca99"/>
                <path d="M30 50 L18 30 L46 40 Z" fill="#dab686"/>
                <path d="M90 50 L102 30 L74 40 Z" fill="#dab686"/>
                <path d="M26 60 H94" stroke="#d3a96f" strokeWidth="2.4"/>
                <rect x="45" y="80" width="30" height="13" rx="4" fill="#1B8C4B"/>
                <circle cx="48" cy="69" r="3.4" fill="#2b2b2b"/>
                <circle cx="72" cy="69" r="3.4" fill="#2b2b2b"/>
                <path d="M53 75 Q60 80 67 75" stroke="#2b2b2b" strokeWidth="2" strokeLinecap="round" fill="none"/>
              </svg>
              <div className="min-w-0 leading-none">
                <p className="truncate text-[16px] text-[#14271C] dark:text-white leading-tight" style={{ fontFamily: "'Mitr', sans-serif", fontWeight: 600 }}>
                  Mena WMS
                </p>
                <p className="text-[10px] text-[#9AA8A0] tracking-[0.03em]" style={sansThai}>
                  คลังอะไหล่ · ยาง
                </p>
              </div>
            </Link>
            <button
              onClick={() => setPin(!pinned)}
              title={pinned ? "เลิกปักหมุด — ให้ย่ออัตโนมัติ (กางเมื่อชี้เมาส์)" : "ปักหมุดกางค้างไว้"}
              aria-label={pinned ? "เลิกปักหมุดเมนู" : "ปักหมุดกางเมนูค้างไว้"}
              aria-pressed={pinned}
              className="hidden h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[#9AA8A0] transition-colors hover:bg-[#F0FDF4] hover:text-[#1B8C4B] dark:hover:bg-white/5 dark:hover:text-white lg:flex"
            >
              <PanelLeftClose size={13} />
            </button>
            {/* ปิด drawer (มือถือ) */}
            <button
              onClick={onClose}
              aria-label="ปิดเมนู"
              className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#9AA8A0] hover:bg-gray-100 dark:hover:bg-white/5 lg:hidden"
            >
              <X size={18} />
            </button>
          </>
        )}
      </div>

      {/* ── ค้นหาเมนู ── */}
      {collapsed ? (
        <button
          onClick={() => window.dispatchEvent(new Event(NAV_SEARCH_FOCUS))}
          title="ค้นหาเมนู (Ctrl+K)"
          aria-label="ค้นหาเมนู"
          className="mx-auto mt-3 flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px] text-[#4B5F54] dark:text-gray-400 hover:bg-[#F0FDF4] dark:hover:bg-white/5"
        >
          <Search size={17} />
        </button>
      ) : (
        <div className="relative shrink-0 px-3 pt-3">
          <Search size={14} className="pointer-events-none absolute left-[22px] top-[calc(50%+6px)] -translate-y-1/2 text-[#9AA8A0]" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => { setNavQuery(e.target.value); setSel(0) }}
            onFocus={() => setSearchActive(true)}
            onBlur={() => { if (!query) setSearchActive(false) }}
            onKeyDown={onSearchKey}
            placeholder="ค้นหาเมนู เช่น PO, ยาง, เบิก"
            aria-label="ค้นหาเมนู"
            autoComplete="off"
            className="h-9 w-full rounded-[11px] border border-[#EEF2F0] dark:border-white/10 bg-[#F6FAF7] dark:bg-white/5 pl-8 pr-12 text-[13px] text-[#14271C] dark:text-white placeholder:text-[#9AA8A0] outline-none focus:border-[#1B8C4B] focus:ring-2 focus:ring-[#1B8C4B]/20"
            style={sansThai}
          />
          <kbd className={`pointer-events-none absolute right-[22px] top-[calc(50%+6px)] -translate-y-1/2 ${query ? "hidden" : "hidden lg:block"} rounded-md border border-[#EEF2F0] dark:border-white/10 bg-white dark:bg-[#111714] px-1.5 text-[10px] text-[#9AA8A0]`}>⌘K</kbd>
        </div>
      )}

      {/* ── Navigation ── */}
      <nav className="flex-1 overflow-y-auto px-3 py-3">
        {collapsed ? (
          /* ── ย่อ: หน้าหลัก + เมนูโปรด + ไอคอนหมวด (เอาเมาส์ชี้เพื่อกางดูทั้งหมด) ── */
          <>
            <RailLink href="/" title="หน้าหลัก" active={pathname === "/"} onClick={onClose}>
              <LayoutDashboard size={17} />
            </RailLink>
            {favs.length > 0 && (
              <div className="mt-2 border-t border-[#EEF2F0] pt-2 dark:border-white/[0.07]">
                {favs.map((f) => {
                  const FIcon = f.icon
                  return (
                    <RailLink key={f.href} href={f.href} title={`★ ${f.label}`} active={isActive(f.href, true)} onClick={onClose}>
                      <FIcon size={17} />
                      <Star size={8} className="absolute right-1 top-1 fill-[#E8A317] text-[#E8A317]" />
                    </RailLink>
                  )
                })}
              </div>
            )}
            <div className="mt-2 border-t border-[#EEF2F0] pt-2 dark:border-white/[0.07]">
              {categories.map(({ category: c, groups }) => {
                const CIcon = c.icon
                const active = groups.some(groupHasActive)
                return (
                  <RailLink key={c.key} href={`/?cat=${c.key}`} title={c.label} active={active} onClick={onClose}
                    dot={c.key === "stock" && canApproveSku && pendingCount > 0}>
                    <CIcon size={17} />
                  </RailLink>
                )
              })}
            </div>
          </>
        ) : query.trim() ? (
          renderSearchResults()
        ) : (
          <>
            {top.map((g, gi) => renderGroup(g, gi))}
            {/* ── เมนูโปรด (กดดาวที่เมนูไหนก็ได้) ── */}
            {favs.length > 0 && (
              <div className="mt-3">
                <p className="flex items-center gap-1.5 px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#B07D12] dark:text-amber-400" style={sansThai}>
                  <Star size={10} className="fill-current" />เมนูโปรด
                </p>
                <div className="space-y-px">
                  {favs.map((f) => {
                    const FIcon = f.icon
                    const active = isActive(f.href, true)
                    return (
                      <div key={f.href} className="group/item relative">
                        <Link
                          href={f.href}
                          onClick={onClose}
                          title={`${f.category ? f.category.label + " › " : ""}${f.groupLabel}`}
                          className={[
                            "relative flex h-9 items-center gap-[11px] rounded-[11px] pl-3 pr-8 transition-all duration-100",
                            active ? "bg-[#1B8C4B] text-white" : "text-[#4B5F54] dark:text-gray-400 hover:bg-[#F0FDF4] dark:hover:bg-white/5 hover:text-[#0F6A3C] dark:hover:text-white",
                          ].join(" ")}
                          style={{ fontSize: 13, fontFamily: "'IBM Plex Sans Thai', sans-serif", fontWeight: 500 }}
                        >
                          <FIcon size={15} className="shrink-0" />
                          <span className="truncate leading-none">{f.label}</span>
                        </Link>
                        <StarButton href={f.href} on light={active} />
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
            {categories.map(({ category: c, groups }) => {
              const catIsOpen = isCatOpen(c, groups)
              const CIcon = c.icon
              const count = groups.reduce((s, g) => s + g.items.filter((i) => !i.subheader && (!i.adminOnly || isAdmin)).length, 0)
              return (
                <div key={c.key} className="mt-3">
                  <button
                    onClick={() => toggleCat(c.key, !catIsOpen)}
                    aria-expanded={catIsOpen}
                    className="flex w-full items-center gap-2.5 rounded-[12px] border border-[#EEF2F0] dark:border-white/[0.07] bg-[#F6FAF7] dark:bg-white/[0.03] px-2.5 py-2 text-left transition-colors hover:bg-[#F0FDF4] dark:hover:bg-white/5"
                  >
                    <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[8px] dark:bg-white/10" style={{ background: c.bg, color: c.color }}>
                      <CIcon size={14} />
                    </span>
                    <span className="flex-1 text-[14px] text-[#14271C] dark:text-white" style={{ fontFamily: "'Mitr', sans-serif", fontWeight: 500 }}>
                      {c.label}
                    </span>
                    <span className="text-[10.5px] text-[#9AA8A0]" style={sansThai}>{count}</span>
                    <ChevronDown size={14} className={["text-[#9AA8A0] transition-transform duration-200", catIsOpen ? "" : "-rotate-90"].join(" ")} />
                  </button>
                  {catIsOpen && (
                    <div className="ml-3 border-l border-dashed border-[#DDE5E0] pl-2 dark:border-white/10">
                      {groups.map((g, gi) => renderGroup(g, gi))}
                    </div>
                  )}
                </div>
              )
            })}
          </>
        )}
      </nav>

      {/* ── Footer ── */}
      <div className={[
        "shrink-0 pt-2 pb-3 border-t border-[#EEF2F0] dark:border-white/[0.07]",
        collapsed ? "px-1.5" : "px-3",
      ].join(" ")}>
        <ThemeToggle collapsed={collapsed} />
        {session?.user && (
          <div className={[
            "mt-1 flex items-center gap-2.5 rounded-[12px] py-2 px-2.5 bg-[#F6FAF7] dark:bg-white/5",
            collapsed ? "justify-center px-1" : "",
          ].join(" ")}>
            <UserAvatar src={session.user.image} name={session.user.name} size={30} />
            {!collapsed && (
              <>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-bold leading-snug text-[#14271C] dark:text-gray-200" style={sansThai}>
                    {session.user.name}
                  </p>
                  <p className="truncate text-[10px] leading-none text-[#9AA8A0]" style={sansThai}>
                    {/* มีข้อมูลพนักงาน → โชว์ตำแหน่ง·แผนก ให้รู้ทันทีว่า login ด้วยสิทธิ์ไหน */}
                    {[session.user.employee?.position, session.user.employee?.department].filter(Boolean).join(" · ")
                      || session.user.email}
                  </p>
                </div>
                <button
                  onClick={() => signOut({ callbackUrl: "/login" })}
                  title="ออกจากระบบ"
                  aria-label="ออกจากระบบ"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[#9AA8A0] hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/20 dark:hover:text-red-400 transition-colors"
                >
                  <LogOut size={13} />
                </button>
              </>
            )}
          </div>
        )}
        {!collapsed && (
          <button
            onClick={() => { window.dispatchEvent(new Event(NAV_NOTICE_OPEN)); onClose?.() }}
            className="mt-1.5 flex items-center gap-1.5 px-2.5 text-[11px] text-[#1B8C4B] hover:underline"
            style={sansThai}
          >
            <Sparkles size={12} />
            เมนูใหม่ เปลี่ยนอะไรบ้าง
          </button>
        )}
      </div>
    </aside>
  )
}

/** ไฮไลต์คำค้นในป้ายเมนู (ไม่สนตัวพิมพ์เล็กใหญ่ · เทียบแบบตรงตัว) */
export function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim()
  if (!q) return <>{text}</>
  const i = text.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-[3px] bg-[#FDE68A] px-px text-inherit dark:bg-amber-500/40">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  )
}

/** ไอคอนบนแถบย่อ */
function RailLink({ href, title, active, onClick, dot, children }: {
  href: string; title: string; active: boolean; onClick?: () => void; dot?: boolean; children: React.ReactNode
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      title={title}
      aria-label={title}
      className={[
        "relative mx-auto mb-1 flex h-10 w-10 items-center justify-center rounded-[11px] transition-all duration-100",
        active
          ? "bg-[#1B8C4B] text-white"
          : "text-[#4B5F54] dark:text-gray-400 hover:bg-[#F0FDF4] dark:hover:bg-white/5 hover:text-[#0F6A3C] dark:hover:text-white",
      ].join(" ")}
    >
      {children}
      {active && <span className="absolute -right-1 top-1/2 h-4 w-1 -translate-y-1/2 rounded-full bg-white" />}
      {dot && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-[#E8A317] ring-2 ring-white dark:ring-[#111714]" />}
    </Link>
  )
}

/** ปุ่มดาว — กดเพื่อปักเมนูไว้ในเมนูโปรด (โชว์ตอนชี้เมาส์ หรือเมื่อติดดาวแล้ว) */
function StarButton({ href, on, light }: { href: string; on: boolean; light?: boolean }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleFavorite(href) }}
      title={on ? "เอาออกจากเมนูโปรด" : "ปักไว้ในเมนูโปรด"}
      aria-label={on ? "เอาออกจากเมนูโปรด" : "ปักไว้ในเมนูโปรด"}
      aria-pressed={on}
      className={[
        "absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md transition-opacity",
        on ? "opacity-100" : "opacity-60 lg:opacity-0 focus:opacity-100 lg:group-hover/item:opacity-100",
        light ? "text-white/90 hover:bg-white/15" : on ? "text-[#E8A317] hover:bg-amber-50 dark:hover:bg-white/5" : "text-[#9AA8A0] hover:bg-[#F0FDF4] hover:text-[#E8A317] dark:hover:bg-white/5",
      ].join(" ")}
    >
      <Star size={13} className={on ? "fill-current" : ""} />
    </button>
  )
}
