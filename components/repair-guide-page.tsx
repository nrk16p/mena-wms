import Link from "next/link"
import {
  Wrench, Table as TableIcon, Columns3, Plus, Search, Filter, Clock, Timer,
  MessageSquare, History, Link2, Factory, Flag, FileText, MousePointerClick,
} from "lucide-react"
import {
  REPAIR_STATUSES,
  REPAIR_STATUS_REQUIRED_FIELD,
  REPAIR_STATUS_SLA_DAYS,
} from "@/lib/repair-external"

const COLORS: Record<string, string> = {
  "แจ้งซ่อมอู่นอก": "#9ca3af", "รถเข้าซ่อมอู่นอก": "#3b82f6", "รอใบเสนอราคา": "#06b6d4",
  "จัดทำใบเสนอราคา": "#0891b2", "รอ PR อนุมัติ": "#f59e0b", "ชะลองานซ่อม": "#64748b", "รถยุติการซ่อม": "#e11d48",
  "รอ PR": "#eab308", "ซ่อมไม่มีกำหนด": "#f97316", "ซ่อมมีกำหนดเสร็จ": "#14b8a6",
  "รถเสร็จ(ไม่มี PR)": "#84cc16", "รถเสร็จ": "#22c55e", "รถเสร็จ(เคลมอู่)": "#6366f1",
}

function Section({ icon: Icon, title, children }: { icon: React.ElementType; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-[#EEF2F0] dark:border-white/8 bg-white dark:bg-[#151a10] p-5">
      <h2 className="mb-3 flex items-center gap-2 text-[15px] font-bold text-[#14271C] dark:text-white" style={{ fontFamily: "'Mitr', sans-serif" }}>
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#1B8C4B]/10 text-[#1B8C4B]"><Icon size={16} /></span>
        {title}
      </h2>
      <div className="space-y-2 text-[13px] leading-relaxed text-[#4B5F54] dark:text-gray-300">{children}</div>
    </section>
  )
}

export function RepairGuidePage() {
  return (
    <div className="mx-auto max-w-[860px] px-4 py-6" style={{ fontFamily: "'IBM Plex Sans Thai', sans-serif" }}>
      {/* Header */}
      <div className="mb-5 flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1B8C4B]/10 text-[#1B8C4B]">
          <FileText size={22} />
        </div>
        <div>
          <h1 className="text-xl font-bold text-[#14271C] dark:text-white" style={{ fontFamily: "'Mitr', sans-serif" }}>
            คู่มือการใช้งาน · อู่นอก & อะไหล่ลงคัน
          </h1>
          <p className="text-xs text-[#9AA8A0]">ระบบติดตามงานซ่อมรถที่ส่งอู่ภายนอก — ตั้งแต่รับแจ้ง จนซ่อมเสร็จ</p>
        </div>
      </div>

      <div className="space-y-4">
        {/* ภาพรวม */}
        <Section icon={Wrench} title="ภาพรวม">
          <p>ระบบนี้ใช้ติดตามงานซ่อมรถที่ส่งอู่ภายนอก แบ่งเป็น 2 หน้า:</p>
          <ul className="ml-1 space-y-1">
            <li className="flex items-start gap-2"><Wrench size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>อู่นอก & อะไหล่ลงคัน</b> — งานที่<b>กำลังดำเนินการ</b> (ยังไม่เสร็จ) ทั้งซ่อมอู่นอกและสั่งซื้ออะไหล่ลงคัน</span></li>
            <li className="flex items-start gap-2"><Flag size={14} className="mt-0.5 shrink-0 text-[#22c55e]" /><span><b>งานเสร็จ</b> — งานที่ปิดแล้ว (สถานะ "รถเสร็จ" / "รถเสร็จ(เคลมอู่)" / "รถยุติการซ่อม" / "ลงคันเสร็จ") จะย้ายมาที่นี่อัตโนมัติ</span></li>
          </ul>
          <p className="flex flex-wrap items-center gap-2 pt-1">มี 2 มุมมอง สลับได้ที่มุมขวาบน:
            <span className="inline-flex items-center gap-1 rounded-md bg-[#F6FAF7] dark:bg-white/5 px-2 py-0.5 text-xs"><TableIcon size={13} /> ตาราง</span>
            <span className="inline-flex items-center gap-1 rounded-md bg-[#F6FAF7] dark:bg-white/5 px-2 py-0.5 text-xs"><Columns3 size={13} /> บอร์ด (Kanban)</span>
          </p>
        </Section>

        {/* Workflow สถานะ */}
        <Section icon={Timer} title="ขั้นตอนงาน (Workflow) & เกณฑ์ค้างงาน (SLA)">
          <p>งานไหลตามสถานะด้านล่าง — แต่ละขั้นมีข้อมูลที่ควรกรอก · เปลี่ยนสถานะกลางได้อิสระ (<b>ไม่มี PR/PO ก็ได้</b>) · จะ<b>บังคับข้อมูลครบก็ต่อเมื่อปิดงาน</b> และเตือนเมื่อ<b>ค้างเกินกำหนด</b>:</p>
          <div className="overflow-x-auto">
            <table className="mt-1 w-full min-w-[520px] border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-[#EEF2F0] dark:border-white/8 text-left text-[11px] uppercase text-[#9AA8A0]">
                  <th className="py-2 pr-3 font-semibold">สถานะ</th>
                  <th className="py-2 pr-3 font-semibold">ข้อมูลของขั้นนี้</th>
                  <th className="py-2 font-semibold">SLA (ไม่ควรค้างเกิน)</th>
                </tr>
              </thead>
              <tbody>
                {REPAIR_STATUSES.map((s) => {
                  const req = REPAIR_STATUS_REQUIRED_FIELD[s.value]
                  const sla = REPAIR_STATUS_SLA_DAYS[s.value]
                  return (
                    <tr key={s.value} className="border-b border-[#F1F5F2] dark:border-white/5">
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full" style={{ background: COLORS[s.value] }} />
                          {s.emoji} {s.value}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-[#5B7568] dark:text-gray-400">{req ? req.label : "—"}</td>
                      <td className="py-2 text-[#5B7568] dark:text-gray-400">
                        {sla ? "ไม่เกิน 24 ชม. (นับจากเวลาเข้าสถานะ)" : "ไม่จำกัด"}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="pt-1 text-[12px] text-[#9AA8A0]">* SLA มีเฉพาะสถานะ "รอ PR" (24 ชม.) · รายการที่เลย<b>วันกำหนดเสร็จ</b>จะขึ้นป้ายแดง "เลยกำหนด" ในตาราง</p>
          <div className="rounded-lg bg-[#EEF2FF] dark:bg-blue-900/15 px-3 py-2.5 text-[12.5px] text-[#3b5bdb] dark:text-blue-300">
            <p className="font-semibold">🔩 งานประเภท "อะไหล่ลงคัน" ใช้ workflow ของตัวเอง 6 ขั้น:</p>
            <p className="mt-1">⏳ รอดำเนินการ → 🔍 รอใบเสนอราคา → ⏰ รอ PR → 📦 สั่งซื้อแล้ว-รอของ → 🔩 ของถึง-รอลงคัน → 🏁 <b>ลงคันเสร็จ</b> (ปิดงาน)</p>
            <p className="mt-1">SLA "รอ PR" 24 ชม. เหมือนอู่นอก · ปิดเป็น "ลงคันเสร็จ" ต้องกรอก<b>กำหนดของถึง + วันที่ลงคันเสร็จ</b> · เลือกประเภทงานได้ตอน<b>เพิ่มรายการ</b></p>
          </div>
          <ul className="mt-1 ml-1 space-y-1">
            <li className="flex items-start gap-2"><span className="mt-0.5 shrink-0">↔️</span><span><b>ข้ามสถานะได้อิสระ</b> — สถานะกลางเปลี่ยนได้แม้ยัง<b>ไม่มี PR / PO</b> · <b>รถเสร็จ(ไม่มี PR)</b> = ซ่อมเสร็จแล้วแต่ยังไม่มี PR (ยังไม่ปิดงาน) · ระบบจะ<b>บังคับข้อมูลให้ครบก็ต่อเมื่อปิดเป็น "รถเสร็จ"</b> (ตอนนั้นต้องมีครบทั้ง วันที่รถเข้าซ่อม / PO / วันกำหนดเสร็จ / วันที่ซ่อมเสร็จ / <b>รหัส PR</b>)</span></li>
            <li className="flex items-start gap-2"><span className="mt-0.5 shrink-0">🛡️</span><span><b>ปิดงานได้ 4 แบบ</b> — <b>"รถเสร็จ"</b> = ซ่อมโดยจ่ายเงินตามปกติ ต้องมีเอกสารครบถึง<b>รหัส PR</b> · <b>"รถเสร็จ(เคลมอู่)"</b> = อู่รับผิดชอบค่าซ่อมเอง (งานในประกันของอู่) <b>ไม่มี PR/PO</b> ปิดได้เลยจากสถานะไหนก็ได้ ขอแค่<b>วันที่ซ่อมเสร็จ</b> · <b>"ชะลองานซ่อม"</b> = ยังไม่ซ่อม พักไว้ก่อน ไม่ต้องกรอกอะไรเพิ่ม (เหตุผลอยู่ในข้อความอัพเดทงาน) · <b>"รถยุติการซ่อม"</b> = เลิกซ่อมคันนี้ นับเท่ากับรถเสร็จ ไม่ต้องกรอกอะไรเพิ่ม เขียนเหตุผลในข้อความอัพเดทงาน · ทั้งสี่แบบย้ายไปหน้า "งานเสร็จ" หลุดจากรายการตาม PR และปลดล็อกให้เปิดใบใหม่ของรถคันนั้นได้</span></li>
            <li className="flex items-start gap-2"><span className="mt-0.5 shrink-0">↩️</span><span><b>ย้อนสถานะกลับได้</b> — ในฟอร์มแก้ไข หัวข้อ "🔄 เส้นทางสถานะ · ประวัติการแก้ไข" มีปุ่ม "ย้อนเป็นสถานะก่อนหน้า"</span></li>
            <li className="flex items-start gap-2"><span className="mt-0.5 shrink-0">🔒</span><span><b>ปิดงานแล้วล็อก</b> — "รถเสร็จ" / "รถเสร็จ(เคลมอู่)" / "ชะลองานซ่อม" / "รถยุติการซ่อม" / "ลงคันเสร็จ" เปลี่ยน/ย้อนสถานะไม่ได้อีก (แก้ฟิลด์อื่นได้ · จะกลับมาซ่อมให้เปิดใบใหม่)</span></li>
          </ul>
        </Section>

        {/* เพิ่ม/แก้ไข */}
        <Section icon={Plus} title="เพิ่ม / แก้ไขรายการ (ฟอร์มหน้าเดียว เลื่อนบนลงล่าง)">
          <p>เลือก<b>ประเภทงาน</b>ตอนเพิ่มรายการ (🔧 ซ่อมอู่นอก / 🔩 อะไหล่ลงคัน) แล้วกรอกตามหมวดการ์ดสี — ทุกหมวดอยู่หน้าเดียว ปุ่มบันทึกตรึงล่างตลอด:</p>
          <ol className="ml-1 space-y-1.5">
            <li className="flex gap-2"><b className="text-[#1B8C4B]">🚚</b><span><b>ข้อมูลรถ</b> (เขียว) — พิมพ์/เลือก <b>ทะเบียน</b> หรือ<b>เบอร์รถ</b> ระบบเติมอีกฝั่ง + ฟลีท/แพล้นท์อัตโนมัติ · <b>ชื่อ-เบอร์โทรคนขับ</b> · <b>🚦 วิ่งได้/วิ่งไม่ได้</b> · <b>🥣 มีปูน/ไม่มีปูน</b> · <b>📍 พิกัดที่รถเสีย</b> (วางลิงก์แผนที่/พิกัด — กดเปิดแผนที่ได้) · ไฟล์แนบ (รูป/PDF สูงสุด 30 ไฟล์ รูปใหญ่ระบบย่อให้เอง)</span></li>
            <li className="flex gap-2"><b className="text-[#C2410C]">🔧</b><span><b>งานซ่อม / อะไหล่</b> (ส้ม/น้ำเงิน) — รายละเอียดอาการหรือรายการอะไหล่, อู่/ร้านค้า, วันที่รถเข้าอู่, เลข MR</span></li>
            <li className="flex gap-2"><b className="text-[#0E7490]">🧾</b><span><b>ใบเสนอราคา</b> (ฟ้า) — รายละเอียดใบเสนอราคา + แนบไฟล์ PDF/รูป · รายการที่มีจะติดป้าย "🧾 มีใบเสนอราคา" ในตาราง</span></li>
            <li className="flex gap-2"><b className="text-[#7C3AED]">📋</b><span><b>สถานะ · เอกสาร</b> (ม่วง) — สถานะ, รหัส PR, <b>รหัส PO (หลายอันได้ — พิมพ์+Enter)</b>, วันกำหนดเสร็จ, ราคา, รับประกัน, หมายเหตุ, <b>การต่อรอง</b> (ราคาเสนอ/ต่อรอง + หลักฐาน — ระบบคำนวณส่วนลด %)</span></li>
            <li className="flex gap-2"><b className="text-[#37473E]">🔄</b><span><b>เส้นทางสถานะ · ประวัติ</b> (เทา) — timeline สถานะพร้อม "อยู่ขั้นนี้กี่วัน", ปุ่มย้อนสถานะ, การแก้ field อื่นพับใต้ "ดูการแก้ไขอื่น"</span></li>
            <li className="flex gap-2"><b className="text-[#1B8C4B]">💬</b><span><b>ความคิดเห็น / โน้ต</b> — คุยอัปเดตงาน ตอบกลับได้ แสดงชื่อ+เวลา</span></li>
          </ol>
          <p className="flex items-start gap-2 rounded-lg bg-[#FDF3DD] px-3 py-2 text-[12px] text-[#B07D12]">
            <Clock size={14} className="mt-0.5 shrink-0" />
            บันทึกสถานะระหว่างทางได้เสมอแม้ข้อมูลไม่ครบ · <b>เฉพาะตอนปิดงาน</b> ("รถเสร็จ" / "ลงคันเสร็จ") ช่องที่ขาดจะ<b>ไฮไลต์สีเหลือง</b>และบันทึกไม่ได้จนกว่าจะครบ · ปิดแบบ <b>"รถเสร็จ(เคลมอู่)"</b> ขอแค่วันที่ซ่อมเสร็จ
          </p>
          <p className="flex items-start gap-2"><span className="mt-0.5 shrink-0">🗑</span><span><b>ลบรายการได้จากในฟอร์มเท่านั้น</b> (ปุ่มแดงมุมซ้ายล่าง พร้อมยืนยันก่อนลบ) — ตารางไม่มีปุ่มลบ ป้องกันกดพลาด</span></p>
        </Section>

        {/* มุมมองตาราง */}
        <Section icon={TableIcon} title="มุมมองตาราง">
          <ul className="ml-1 space-y-1.5">
            <li className="flex items-start gap-2"><Filter size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>การ์ดสรุปด้านบน</b> — รถทั้งหมด (+เฉลี่ยวันซ่อม), ค้างเกินกำหนด (คลิกกรองได้), การกระจายตามวันซ่อม, และ<b>สัดส่วนตามฟลีท</b> (คลิกฟลีทเพื่อกรอง)</span></li>
            <li className="flex items-start gap-2"><Search size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>ค้นหา + ตัวกรอง</b> — ค้นหา MR/ทะเบียน/อาการ/PR/PO · กรองตาม <b>อู่ / ฟลีท / สร้างโดย / แก้ไขโดย</b> (พิมพ์ค้นหาได้)</span></li>
            <li className="flex items-start gap-2"><MousePointerClick size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>ชิปสถานะแยก 2 แถวตามประเภท</b> (🔧 อู่นอก / 🔩 อะไหล่ลงคัน) นับแยกประเภทจริง — คลิกชิป = กรองประเภท+สถานะพร้อมกัน · คลิกหัวแถว = ดูทั้งประเภท · ปุ่ม <b>⏱️ ค้างเกินกำหนด</b> และ <b>🔍 ไม่มี PR</b> · <b>คลิกทั้งแถว</b>เพื่อเปิดแก้ไข (ไม่มีคอลัมน์จัดการแล้ว)</span></li>
            <li className="flex items-start gap-2"><Clock size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>คอลัมน์อายุงาน</b> — จำนวนวันตั้งแต่รับแจ้ง ตัวใหญ่มีสีตามความช้า · ทุกแถวติดป้ายประเภท (🔧/🔩) + <b>แถบ progress ตามขั้น workflow</b> ใต้สถานะ · เคสด่วนขึ้นป้ายแดง <b>🛑 วิ่งไม่ได้ / ⚠ มีปูน / 📍 จุดรถเสีย</b> · เบอร์โทรคนขับกดโทรได้</span></li>
            <li className="flex items-start gap-2"><Link2 size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>คลิกเลข MR / PR / PO</b> เพื่อ<b>คัดลอก</b>ได้ทันที</span></li>
            <li className="flex items-start gap-2"><span className="mt-0.5 shrink-0">📋</span><span>ปุ่ม <b>"คัดลอกสรุป"</b> (ข้าง "สถานะ:") — คัดลอกสรุปจำนวน/เฉลี่ยวันต่อสถานะ + priority + ลิงก์ พร้อมส่งกลุ่มไลน์</span></li>
          </ul>
        </Section>

        {/* มุมมองบอร์ด */}
        <Section icon={Columns3} title="มุมมองบอร์ด (Kanban)">
          <ul className="ml-1 space-y-1.5">
            <li className="flex items-start gap-2"><Columns3 size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>แยกบอร์ดต่อประเภทงาน</b> (อู่นอก / อะไหล่ลงคัน — workflow คนละชุด) · คอลัมน์ = สถานะที่กำลังดำเนินการของประเภทนั้น · หัวคอลัมน์บอก<b>จำนวน + เฉลี่ยวัน</b> · การ์ดมี แถบความคืบหน้า, อายุ, ฟลีท/แพล้นท์, ต้นทุน, ป้าย <b>"⚠ ยังไม่มี PR"</b></span></li>
            <li className="flex items-start gap-2"><MousePointerClick size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>ลากการ์ดข้ามคอลัมน์</b> = เปลี่ยนสถานะ — ถ้าปลายทางต้องกรอกฟิลด์ (รวมที่ข้ามมา) จะเด้งฟอร์มให้กรอกก่อน <span className="text-[#9AA8A0]">(บนมือถือลากไม่ได้ ให้แก้ในฟอร์มแทน)</span></span></li>
            <li className="flex items-start gap-2"><span className="mt-0.5 shrink-0">📋</span><span>ปุ่ม<b>คัดลอกที่หัวคอลัมน์</b> — คัดลอกข้อมูลทุกคันในสถานะนั้นพร้อมอีโมจิ (ทะเบียน/ฟลีท/อาการ/อู่/อายุ/PR-PO/ราคา) พร้อมส่งกลุ่มไลน์</span></li>
          </ul>
        </Section>

        {/* SLA + เครื่องมือ */}
        <Section icon={Timer} title="ติดตามงานค้าง & เครื่องมือ">
          <ul className="ml-1 space-y-1.5">
            <li className="flex items-start gap-2"><span className="mt-0.5 shrink-0">⏱️</span><span><b>ปุ่ม "ค้างเกินกำหนด"</b> (สีแดง ที่แถบสถานะ) — คลิกเพื่อดูเฉพาะรายการที่ค้างเกิน SLA</span></li>
            <li className="flex items-start gap-2"><MessageSquare size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>ความคิดเห็น / โน้ต</b> — อยู่ท้ายฟอร์มแก้ไข เขียนโน้ต/ตอบกลับได้ แสดงชื่อ+เวลา</span></li>
            <li className="flex items-start gap-2"><History size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>เส้นทางสถานะ · ประวัติ</b> — อยู่ในฟอร์มแก้ไข เห็น timeline ว่าใครเปลี่ยนสถานะเมื่อไร อยู่ขั้นละกี่วัน (สีเขียว/เหลือง/แดงตามความช้า)</span></li>
            <li className="flex items-start gap-2"><Link2 size={14} className="mt-0.5 shrink-0 text-[#1B8C4B]" /><span><b>คัดลอกลิงก์</b> (ในหน้าแก้ไข) — ส่งลิงก์ให้เพื่อนเปิดรายการนั้นได้ตรงๆ</span></li>
          </ul>
        </Section>

        {/* จัดการอู่ */}
        <Section icon={Factory} title="จัดการอู่ / ร้านอะไหล่ (Master)">
          <p>หน้า <Link href="/garages" className="font-medium text-[#1B8C4B] hover:underline">จัดการอู่ / ร้านอะไหล่</Link> ใช้ดู/เพิ่ม/แก้ชื่อ/ลบรายชื่ออู่และร้านอะไหล่ · แก้ชื่อแล้ว<b>รายการที่ใช้ชื่อนั้นจะอัปเดตตามอัตโนมัติ</b> · มีตัวเลขบอกว่าชื่อไหนถูกใช้กี่รายการ</p>
        </Section>

        {/* ทางลัด */}
        <div className="flex flex-wrap gap-2 pt-1">
          <Link href="/repair-external" className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B8C4B] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0F6A3C]"><Wrench size={15} /> ไปหน้าอู่นอก & อะไหล่ลงคัน</Link>
          <Link href="/repair-external/completed" className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8E4] dark:border-white/10 px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"><Flag size={15} /> งานเสร็จ</Link>
          <Link href="/garages" className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8E4] dark:border-white/10 px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/5"><Factory size={15} /> จัดการอู่ / ร้านอะไหล่</Link>
        </div>
      </div>
    </div>
  )
}
