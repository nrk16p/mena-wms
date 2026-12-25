"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import { Sidebar } from "./sidebar"
import { Navbar } from "./navbar"
import { TourHighlight } from "./tour-highlight"
import { SessionGuard } from "./session-guard"
import { ViewOnlyBanner } from "./view-only-banner"
import { NavUpdateNotice } from "./nav-update-notice"
import { NAV_SEARCH_FOCUS } from "@/lib/nav-search-store"

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [navOpen, setNavOpen] = useState(false)
  // ปิด drawer อัตโนมัติเมื่อเปลี่ยนหน้า (เทียบ path ตอน render แทน effect — ไม่ต้อง render ซ้ำ)
  const [lastPath, setLastPath] = useState(pathname)
  if (lastPath !== pathname) {
    setLastPath(pathname)
    setNavOpen(false)
  }
  // กด Esc ปิด drawer (มือถือ)
  useEffect(() => {
    if (!navOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) setNavOpen(false) }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [navOpen])
  // มีคนขอโฟกัสช่องค้นหาเมนู (⌘K / ปุ่มในการ์ดแจ้งเปลี่ยนเมนู) → มือถือเปิด drawer ให้เห็นช่องค้นหา
  useEffect(() => {
    const openOnMobile = () => { if (window.innerWidth < 1024) setNavOpen(true) }
    window.addEventListener(NAV_SEARCH_FOCUS, openOnMobile)
    return () => window.removeEventListener(NAV_SEARCH_FOCUS, openOnMobile)
  }, [])

  const isLoginPage        = pathname === "/login"
  const isPresentationPage = pathname === "/presentation"
  const isPrdPage          = pathname === "/prd"
  // ใบขออนุมัติเปลี่ยนยาง (หน้าพิมพ์ A4) — ไม่มี sidebar/navbar ให้พิมพ์ได้ทั้งหน้า
  const isPrintPage        = pathname.startsWith("/tire/saraburi/sheet/print/")
  // ฟอร์มขอราคาอู่ + ฟอร์มลงทะเบียน Vendor: ไม่มี sidebar/navbar/session guard
  // + พอร์ทัลเจ้าหนี้ (/vendor-portal) — คนนอกไม่มี session พนักงาน SessionGuard จะเตะออก
  const isVendorPage       = pathname.startsWith("/q/") || pathname === "/form-vendor" || pathname.startsWith("/form-vendor/")
    || pathname === "/vendor-portal" || pathname.startsWith("/vendor-portal/")

  // เบิกอะไหล่แบบลิงก์แยก (/store-withdraw-link, /store-withdraw-link/queue) — ไม่มี sidebar/navbar แต่ยังต้อง login (เฝ้า session ด้วย)
  const isStandaloneWithdraw = pathname === "/store-withdraw-link" || pathname.startsWith("/store-withdraw-link/")

  if (isLoginPage || isPresentationPage || isVendorPage) {
    return <div className="w-full h-full">{children}</div>
  }

  if (isStandaloneWithdraw) {
    return (
      <>
        <SessionGuard />
        <div className="main-canvas w-full h-full overflow-y-auto">{children}</div>
      </>
    )
  }

  if (isPrdPage || isPrintPage) {
    return <div className="w-full h-full overflow-y-auto">{children}</div>
  }

  return (
    <>
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      {/* backdrop (มือถือเท่านั้น) */}
      {navOpen && (
        <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setNavOpen(false)} aria-hidden />
      )}
      <TourHighlight />
      <SessionGuard />
      <div className="flex flex-col flex-1 overflow-hidden">
        <Navbar onMenuClick={() => setNavOpen(true)} />
        <main className="main-canvas flex-1 overflow-y-auto px-3 py-4 lg:px-7 lg:py-6"><ViewOnlyBanner /><NavUpdateNotice />{children}</main>
      </div>
    </>
  )
}
