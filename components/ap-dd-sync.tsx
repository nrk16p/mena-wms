"use client"
// แถวปุ่ม "ดึงใบนี้จาก ATMS" ในกล่องผลค้นของ /ap-tracking — โผล่เมื่อพิมพ์เลข DD เต็มใบแล้วไม่เจอในฐานเลย
// กดแล้วสั่งดึงใบเดียว (lib/ap-dd-sync.ts) รอผลในแถวนี้เลย ไม่ต้องรอรอบดึงข้อมูลถัดไป

import { useEffect, useRef, useState } from "react"
import { CloudDownload, Loader2 } from "lucide-react"
import { DD_SYNC_WAIT_SEC, type DdSyncResult } from "@/lib/ap-dd-sync"

type Phase = "idle" | "running" | "not_found" | "busy" | "error" | "slow"

const NOTE: Record<Exclude<Phase, "idle" | "running">, string> = {
  not_found: "ATMS ก็ไม่มีเลขนี้ ใบอาจถูกลบไปแล้ว หรือเลขพิมพ์ผิด ลองเปิดใน ATMS ดูอีกที",
  busy: "มีคนกำลังดึงใบอื่นอยู่ รอสักครู่แล้วกดอีกครั้ง",
  error: "ดึงไม่สำเร็จ ลองกดใหม่อีกครั้ง ถ้ายังไม่ได้ใช้ปุ่มดึงข้อมูล ATMS ด้านขวาแทน",
  slow: "ATMS ตอบช้า ยังไม่ได้ผล ลองกดใหม่อีกครั้งในอีกสักครู่",
}

export function ApDdSyncRow({ code, onFound }: { code: string; onFound: (code: string) => void }) {
  const [phase, setPhase] = useState<Phase>("idle")
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  const run = async () => {
    setPhase("running")
    try {
      const res = await fetch("/api/ap-tracking/sync-dd", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }),
      })
      const d = (await res.json().catch(() => ({ status: "error" }))) as DdSyncResult
      if (d.status === "exists" || d.status === "found") { onFound(code); return }
      if (d.status !== "started") { setPhase(d.status === "not_found" || d.status === "busy" ? d.status : "error"); return }

      const until = Date.now() + DD_SYNC_WAIT_SEC * 1000
      while (alive.current && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 2000))
        const st = (await fetch(`/api/ap-tracking/sync-dd?code=${encodeURIComponent(code)}&since=${encodeURIComponent(d.at)}`, { cache: "no-store" })
          .then((r) => r.json()).catch(() => ({ status: "running" }))) as DdSyncResult
        if (st.status === "running") continue
        if (st.status === "found") { onFound(code); return }
        setPhase(st.status === "not_found" ? "not_found" : "error")
        return
      }
      if (alive.current) setPhase("slow")
    } catch {
      if (alive.current) setPhase("error")
    }
  }

  return (
    <div className="space-y-1.5 px-3 py-2">
      {phase === "running" ? (
        <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />กำลังดึง {code} จาก ATMS…
        </div>
      ) : (
        <>
          <div className="text-[11px] text-gray-500 dark:text-gray-400">
            {phase === "idle" ? "ใบใหม่อาจยังไม่ถูกดึงเข้ามา ดึงใบนี้จาก ATMS ได้เลย ใช้เวลาไม่ถึงนาที" : NOTE[phase]}
          </div>
          <button onClick={run}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700">
            <CloudDownload className="h-3.5 w-3.5" />
            {phase === "idle" ? `ดึง ${code} จาก ATMS` : "ลองอีกครั้ง"}
          </button>
        </>
      )}
    </div>
  )
}
