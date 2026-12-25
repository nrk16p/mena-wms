"use client"

import { useEffect, useRef, useState } from "react"
import { ImagePlus, Eye, Trash2, Loader2, AlertCircle, X, Download, FileText } from "lucide-react"
import { webpUrl, thumbnailUrl, sanitizeMediaFilename, MEDIA_MAX_BYTES, MEDIA_UI_MAX_BYTES, type SkuImage } from "@/lib/media"
import { swalDeleteConfirm, swalToast } from "@/lib/swal"

type UploadItem = {
  localId:       string
  filename:      string
  previewUrl:    string                 // local blob URL for instant preview
  status:        "uploading" | "done" | "error"
  mediaId?:      number
  batchId?:      string
  webpUrl?:      string
  thumbnailUrl?: string
  error?:        string
}

function uid(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)
}

// กล่องอัปโหลดที่อยู่บนหน้าตอนนี้ — ใช้ตัดสินว่ารูปที่วาง (Ctrl+V) ควรเข้ากล่องไหน
// มีกล่องเดียวบนหน้า = วางตรงไหนก็เข้ากล่องนั้น · หลายกล่อง = ต้องชี้เมาส์/โฟกัสที่กล่องก่อน
const mountedBoxes = new Set<object>()

// PDF ใช้เส้นทางอัปโหลดของเราเอง (Spaces ตรง) — batchId sentinel "doc"
const isPdfFile = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name)
const isPdfName = (name: string) => /\.pdf$/i.test(name)

export function ImageUpload({
  onChange,
  disabled,
  max = 30,
  initial,
}: {
  onChange: (images: SkuImage[]) => void
  disabled?: boolean
  max?: number
  initial?: SkuImage[]   // already-saved images (edit mode)
}) {
  const [items, setItems]       = useState<UploadItem[]>(() =>
    (initial ?? []).map((img) => ({
      localId:      uid(),
      filename:     img.filename,
      previewUrl:   img.thumbnailUrl || img.webpUrl,  // remote preview for existing media
      status:       "done" as const,
      mediaId:      img.mediaId,
      batchId:      img.batchId,
      webpUrl:      img.webpUrl,
      thumbnailUrl: img.thumbnailUrl,
    }))
  )
  const [dragOver, setDragOver] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef   = useRef<HTMLDivElement>(null)
  const hoverRef = useRef(false)
  const batchRef = useRef<string | undefined>(undefined)

  /**
   * วางรูปที่คัดลอกมา (Ctrl/⌘+V) — เคสหลักคือคัดลอกรูปจาก LINE Desktop หรือ screenshot
   * (ผู้ใช้ขอ 23/09/2569 "เอาได้ทุกกล่อง") · หน้าหนึ่งมีหลายกล่อง จึงต้องรู้ว่ารูปเข้ากล่องไหน:
   * เมาส์อยู่บนกล่องไหน → กล่องนั้น · ไม่ได้ชี้กล่องไหน → กล่องที่กำลังโฟกัสอยู่
   * กล่องแรกที่รับแล้ว preventDefault กล่องอื่นจึงไม่รับซ้ำ · คัดลอกข้อความไม่มีไฟล์ = ไม่ยุ่ง
   */
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || disabled) return
      const files = e.clipboardData?.files
      if (!files?.length) return
      const box = boxRef.current
      if (!box) return
      const focused = document.activeElement
      const mine = mountedBoxes.size === 1
        || hoverRef.current
        || (focused instanceof Node && box.contains(focused))
      if (!mine) return
      e.preventDefault()
      addFiles(files)
      // ไฟล์ขึ้นในกล่องทันทีอยู่แล้ว — กะพริบขอบให้รู้ว่าเข้ากล่องไหน (กล่องเด้งถามกดปิดกวนเกินไป)
      setDragOver(true)
      setTimeout(() => setDragOver(false), 600)
    }
    mountedBoxes.add(boxRef)
    window.addEventListener("paste", onPaste)
    return () => {
      mountedBoxes.delete(boxRef)
      window.removeEventListener("paste", onPaste)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, items.length, max])

  // notify parent of the committed (done) images whenever the set changes
  useEffect(() => {
    onChange(
      items
        .filter((i) => i.status === "done" && i.mediaId != null && i.batchId)
        .map((i) => ({
          mediaId:      i.mediaId!,
          batchId:      i.batchId!,
          filename:     i.filename,
          webpUrl:      i.webpUrl!,
          thumbnailUrl: i.thumbnailUrl!,
        }))
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  // revoke blob URLs on unmount — อ่านจาก ref เพราะ closure ของ effect ว่างเห็นแค่รายการตอนเปิดหน้า
  // (รูปที่เพิ่งแนบหลังจากนั้นเลยไม่เคยถูกคืนหน่วยความจำ)
  const itemsRef = useRef(items)
  useEffect(() => { itemsRef.current = items }, [items])
  useEffect(() => () => {
    itemsRef.current.forEach((i) => { if (i.previewUrl.startsWith("blob:")) URL.revokeObjectURL(i.previewUrl) })
  }, [])

  // ปิดรูปขยายด้วย Esc
  useEffect(() => {
    if (!lightbox) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setLightbox(null) }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [lightbox])

  async function uploadOne(file: File, localId: string, safeName: string) {
    const fail = (msg: string) =>
      setItems((prev) => prev.map((it) => (it.localId === localId ? { ...it, status: "error", error: msg } : it)))

    try {
      // ── PDF: อัปโหลดตรงเข้า Spaces (presign-api ภายนอกรับเฉพาะรูป) ──
      if (isPdfFile(file)) {
        const pres = await fetch("/api/media/doc-presign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: safeName, file_size: file.size }),
        })
        if (!pres.ok) {
          if (pres.status === 401) return fail("หลุดจากระบบ รีเฟรชหน้าแล้วลองใหม่")
          const e = await pres.json().catch(() => ({}))
          return fail(e.error || "เริ่มอัปโหลดไม่ได้ ลองใหม่")
        }
        const { upload_url, public_url } = await pres.json()
        const put = await fetch(upload_url, { method: "PUT", headers: { "Content-Type": "application/pdf", "x-amz-acl": "public-read" }, body: file })
        if (put.status !== 200 && put.status !== 204) return fail("อัปโหลดไฟล์ไม่สำเร็จ")
        setItems((prev) => prev.map((it) => it.localId === localId
          ? { ...it, status: "done", mediaId: 0, batchId: "doc", webpUrl: public_url, thumbnailUrl: "" }
          : it))
        return
      }
      // 1. presign (reuse one batch for the whole set) — ใช้ชื่อไฟล์ที่ sanitize แล้วเป็น key
      const presignRes = await fetch("/api/media/presign", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename:     safeName,
          content_type: file.type,
          file_size:    file.size,
          source_type:  "sku",
          ...(batchRef.current ? { batch_id: batchRef.current } : {}),
        }),
      })
      if (!presignRes.ok) return fail(presignRes.status === 401 ? "หลุดจากระบบ รีเฟรชหน้าแล้วลองใหม่" : "เริ่มอัปโหลดไม่ได้ ลองใหม่")
      const { media_id, batch_id, upload_url } = await presignRes.json()
      if (!media_id || !upload_url) return fail("เริ่มอัปโหลดไม่ได้ ลองใหม่")
      if (!batchRef.current) batchRef.current = batch_id

      // 2. PUT directly to S3
      const putRes = await fetch(upload_url, {
        method:  "PUT",
        headers: { "Content-Type": file.type },
        body:    file,
      })
      if (putRes.status !== 200 && putRes.status !== 204) return fail("อัปโหลดไฟล์ไม่สำเร็จ")

      // 3. complete → worker builds webp + thumbnail
      const compRes = await fetch(`/api/media/${media_id}/complete`, { method: "POST" })
      if (!compRes.ok) return fail("ยืนยันอัปโหลดไม่สำเร็จ")

      setItems((prev) =>
        prev.map((it) =>
          it.localId === localId
            ? {
                ...it,
                status:       "done",
                mediaId:      media_id,
                batchId:      batch_id,
                webpUrl:      webpUrl(batch_id, media_id, safeName),
                thumbnailUrl: thumbnailUrl(batch_id, media_id, safeName),
              }
            : it
        )
      )
    } catch {
      fail("อัปโหลดไม่สำเร็จ เช็กเน็ตแล้วลองใหม่")
    }
  }

  // ย่อรูปในเบราว์เซอร์ให้ต่ำกว่าเพดานของ presign-api (25MB) — ลดขนาด/คุณภาพเป็นขั้น ๆ
  async function shrinkImage(file: File): Promise<File | null> {
    try {
      const bmp = await createImageBitmap(file)
      let scale = Math.min(1, 4096 / Math.max(bmp.width, bmp.height))  // จำกัดด้านยาวสุด 4096px ก่อน
      for (let i = 0; i < 6; i++) {
        const w = Math.max(1, Math.round(bmp.width * scale))
        const h = Math.max(1, Math.round(bmp.height * scale))
        const canvas = document.createElement("canvas")
        canvas.width = w; canvas.height = h
        canvas.getContext("2d")?.drawImage(bmp, 0, 0, w, h)
        const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.85))
        if (blob && blob.size <= MEDIA_MAX_BYTES) {
          return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" })
        }
        scale *= 0.75
      }
    } catch { /* decode ไม่ได้ (เช่นไฟล์เสีย) */ }
    return null
  }

  function addFiles(fileList: FileList | null) {
    if (!fileList || disabled) return
    const all = Array.from(fileList)
    // รับรูปภาพ + PDF — อื่น ๆ บล็อกพร้อมแจ้ง
    const accepted = all.filter((f) => f.type.startsWith("image/") || isPdfFile(f))
    const blocked  = all.filter((f) => !f.type.startsWith("image/") && !isPdfFile(f))
    // รวมข้อความแจ้งไว้เด้งครั้งเดียว — swal เด้งซ้อนกันได้ทีละกล่อง เรียกหลายครั้งข้อความแรก ๆ หายไปหมด
    const errors: string[] = []
    const infos: string[]  = []
    const names = (fs: File[]) => fs.map((f) => f.name).slice(0, 3).join(", ") + (fs.length > 3 ? " ..." : "")
    if (blocked.length) {
      errors.push(`แนบได้เฉพาะรูปและ PDF ข้าม ${blocked.length} ไฟล์: ${names(blocked)}`)
    }
    // PDF เกิน 25MB ย่อไม่ได้ — บล็อกพร้อมแจ้ง · รูปเกิน 50MB ไม่รับ
    const pdfTooBig = accepted.filter((f) => isPdfFile(f) && f.size > MEDIA_MAX_BYTES)
    if (pdfTooBig.length) {
      errors.push(`PDF ใหญ่เกิน 25MB อัปโหลดไม่ได้: ${names(pdfTooBig)}`)
    }
    const tooBig = accepted.filter((f) => !isPdfFile(f) && f.size > MEDIA_UI_MAX_BYTES)
    if (tooBig.length) {
      errors.push(`รูปใหญ่เกิน 50MB อัปโหลดไม่ได้ ${tooBig.length} ไฟล์: ${names(tooBig)}`)
    }
    // รูป 25–50MB → รับไว้แล้วย่ออัตโนมัติ (แจ้งให้รู้)
    const needShrink = accepted.filter((f) => !isPdfFile(f) && f.size <= MEDIA_UI_MAX_BYTES && f.size > MEDIA_MAX_BYTES)
    if (needShrink.length) {
      infos.push(`รูปใหญ่เกิน 25MB ${needShrink.length} ไฟล์ กำลังย่อให้อัตโนมัติ`)
    }

    const remaining = max - items.length
    const sizeOk = accepted.filter((f) => (isPdfFile(f) ? f.size <= MEDIA_MAX_BYTES : f.size <= MEDIA_UI_MAX_BYTES))
    const picked = sizeOk.slice(0, Math.max(0, remaining))
    // เกินจำนวนที่แนบได้ — เดิมตัดทิ้งเงียบ ๆ คนเลยไม่รู้ว่าบางรูปไม่ได้แนบ
    if (sizeOk.length > picked.length) {
      errors.push(`แนบได้สูงสุด ${max} ไฟล์ ข้าม ${sizeOk.length - picked.length} ไฟล์`)
    }
    if (errors.length) swalToast("error", [...errors, ...infos].join(" · "))
    else if (infos.length) swalToast("info", infos.join(" · "))

    // sanitize ชื่อไฟล์ก่อนอัปโหลด — อักขระอย่าง # ทำ URL รูปพัง (กลายเป็น fragment)
    const safeNames = picked.map((f) =>
      !isPdfFile(f) && f.size > MEDIA_MAX_BYTES
        ? sanitizeMediaFilename(f.name.replace(/\.[^.]+$/, "") + ".jpg")  // ย่อแล้วกลายเป็น jpeg
        : sanitizeMediaFilename(f.name)
    )
    const fresh: UploadItem[] = picked.map((f, i) => ({
      localId:    uid(),
      filename:   safeNames[i],
      previewUrl: URL.createObjectURL(f),
      status:     "uploading",
    }))

    setItems((prev) => [...prev, ...fresh])
    picked.forEach(async (f, i) => {
      let toSend: File | null = f
      if (!isPdfFile(f) && f.size > MEDIA_MAX_BYTES) {
        toSend = await shrinkImage(f)
        if (!toSend) {
          setItems((prev) => prev.map((it) => (it.localId === fresh[i].localId ? { ...it, status: "error", error: "ย่อรูปไม่ได้ ไฟล์ยังเกิน 25MB" } : it)))
          return
        }
      }
      uploadOne(toSend, fresh[i].localId, safeNames[i])
    })
  }

  // ดาวน์โหลดไฟล์ — CDN คนละ origin ใช้ <a download> ตรง ๆ ไม่ได้ ต้อง fetch เป็น blob ก่อน
  async function downloadItem(item: UploadItem) {
    const url = item.webpUrl || item.previewUrl
    if (!url) return
    try {
      const res  = await fetch(url)
      if (!res.ok) throw new Error()
      const blob = await res.blob()
      const a    = document.createElement("a")
      a.href     = URL.createObjectURL(blob)
      // PDF เก็บไฟล์ต้นฉบับ — ชื่อเดิม · รูปถูกแปลงเป็น webp
      a.download = item.batchId === "doc" ? item.filename : item.filename.replace(/\.[^.]+$/, "") + ".webp"
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(a.href)
    } catch {
      // CORS/network มีปัญหา → เปิดแท็บใหม่ให้ผู้ใช้เซฟเอง
      window.open(url, "_blank")
    }
  }

  async function removeItem(item: UploadItem) {
    // เอกสารถูกล็อก (เช่น ใบเทียบราคาสถานะเสร็จสิ้น) — ห้ามลบไฟล์แนบ
    if (disabled) return
    // ไฟล์ที่อัปโหลดสำเร็จแล้ว → ถามยืนยันก่อนลบ (tile ที่ error/กำลังอัปโหลด ลบได้เลย)
    if (item.status === "done") {
      const ok = await swalDeleteConfirm(`ลบไฟล์ ${item.filename}?`)
      if (!ok.isConfirmed) return
    }
    setItems((prev) => prev.filter((i) => i.localId !== item.localId))
    URL.revokeObjectURL(item.previewUrl)
    // ไม่ลบไฟล์ออกจาก storage ตรงนี้ — กด X แล้วยังไม่ได้กดบันทึก (หรือกดยกเลิก) ใบงานยังชี้ไฟล์นี้อยู่
    // เคยลบทันทีแล้วทำให้ลิงก์ในใบงานเสีย (NoSuchKey) · ไฟล์ค้างใน bucket ดีกว่าลิงก์เสีย
  }

  const atLimit = items.length >= max

  return (
    <div ref={boxRef} onMouseEnter={() => { hoverRef.current = true }} onMouseLeave={() => { hoverRef.current = false }}>
      {/* Dropzone */}
      <button
        type="button"
        disabled={disabled || atLimit}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files) }}
        className={[
          "flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors",
          dragOver
            ? "border-[#1B8C4B] bg-[#f0fdf4] dark:bg-[#1B8C4B]/10"
            : "border-gray-300 dark:border-white/15 hover:border-[#1B8C4B] hover:bg-[#f0fdf4] dark:hover:bg-white/5",
          (disabled || atLimit) ? "cursor-not-allowed opacity-50" : "cursor-pointer",
        ].join(" ")}
      >
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#f0fdf4] text-[#1B8C4B] dark:bg-[#1B8C4B]/15">
          <ImagePlus size={18} />
        </span>
        <span className="text-[13px] font-semibold text-gray-700 dark:text-gray-200">
          {atLimit ? `ครบ ${max} รูปแล้ว` : "ลากรูปมาวาง คลิกเพื่อเลือก หรือกด Ctrl+V"}
        </span>
        <span className="text-[11px] text-gray-400 dark:text-gray-500">
          <span title="JPG / PNG / WebP / PDF · รูปไม่เกิน 50MB (เกิน 25MB ย่อให้อัตโนมัติ) · PDF ไม่เกิน 25MB">รูป / PDF · แนบได้หลายไฟล์ · คัดลอกรูปจากไลน์มาวางได้</span>
        </span>
      </button>

      <input
        ref={inputRef}
        type="file"
        accept="image/*,application/pdf"
        multiple
        hidden
        onChange={(e) => { addFiles(e.target.files); e.target.value = "" }}
      />

      {/* Preview grid */}
      {items.length > 0 && (
        <div className="mt-3 grid grid-cols-3 gap-2.5 sm:grid-cols-4">
          {items.map((item) => (
            <div
              key={item.localId}
              className="group relative aspect-square overflow-hidden rounded-lg border border-gray-200 bg-gray-50 dark:border-white/10 dark:bg-white/5"
            >
              {isPdfName(item.filename) ? (
                <div className={`flex h-full w-full flex-col items-center justify-center gap-1 bg-[#FEF3F2] dark:bg-red-950/20 px-1.5 text-center ${item.status === "uploading" ? "opacity-40" : ""}`}>
                  <FileText size={24} className="text-[#DC2626]" />
                  <span className="line-clamp-2 break-all text-[9px] font-medium leading-tight text-[#7A2E2E] dark:text-red-300">{item.filename}</span>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={item.previewUrl}
                  alt={item.filename}
                  className={`h-full w-full object-cover transition-opacity ${item.status === "uploading" ? "opacity-40" : ""}`}
                />
              )}

              {/* uploading overlay */}
              {item.status === "uploading" && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <Loader2 size={20} className="animate-spin text-[#1B8C4B]" />
                </div>
              )}

              {/* error overlay */}
              {item.status === "error" && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-red-50/90 px-1 text-center dark:bg-red-950/70">
                  <AlertCircle size={18} className="text-red-500" />
                  <span className="text-[9px] font-medium leading-tight text-red-600 dark:text-red-400">{item.error}</span>
                </div>
              )}

              {/* hover actions */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-black/0 opacity-0 transition-all group-hover:bg-black/40 group-hover:opacity-100 group-focus-within:bg-black/40 group-focus-within:opacity-100">
                {item.status !== "error" && (
                  <button
                    type="button"
                    onClick={() => isPdfName(item.filename)
                      ? window.open(item.webpUrl || item.previewUrl, "_blank")
                      : setLightbox(item.webpUrl || item.previewUrl)}
                    title={isPdfName(item.filename) ? "เปิดไฟล์" : "ดูรูป"}
                    aria-label={isPdfName(item.filename) ? `เปิดไฟล์ ${item.filename}` : `ดูรูป ${item.filename}`}
                    className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-gray-800 shadow hover:bg-white"
                  >
                    <Eye size={15} />
                  </button>
                )}
                {item.status === "done" && (
                  <button
                    type="button"
                    onClick={() => downloadItem(item)}
                    title="ดาวน์โหลด"
                    aria-label={`ดาวน์โหลด ${item.filename}`}
                    className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-gray-800 shadow hover:bg-[#1B8C4B] hover:text-white"
                  >
                    <Download size={15} />
                  </button>
                )}
                {!disabled && (
                  <button
                    type="button"
                    onClick={() => removeItem(item)}
                    title={isPdfName(item.filename) ? "ลบไฟล์" : "ลบรูป"}
                    aria-label={`ลบ ${item.filename}`}
                    className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-red-500 shadow hover:bg-red-500 hover:text-white"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>

              {/* done badge */}
              {item.status === "done" && (
                <span className="absolute left-1.5 top-1.5 rounded-full bg-[#1B8C4B] px-1.5 py-0.5 text-[9px] font-bold text-white shadow">
                  ✓
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-100 flex items-center justify-center bg-black/80 p-6"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            onClick={() => setLightbox(null)}
            aria-label="ปิดรูป"
            title="ปิด (Esc)"
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X size={18} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox}
            alt=""
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  )
}
