"use client";

import { useRef, useState, type FormEvent } from "react";
import { ChevronDown, Download, Plus, Upload } from "lucide-react";
import type { adminOverview } from "@/lib/ai-template-admin.server";
import type { readTemplateFunnel } from "@/lib/ai-template-funnel.server";
import { templateStoreEnabled, templateAgents, templateLaunchPrices, templatePlatforms } from "@/lib/ai-template-contract";

type Overview = Awaited<ReturnType<typeof adminOverview>>;
type Funnel = Awaited<ReturnType<typeof readTemplateFunnel>>;
type Item = Overview["items"][number];
type Version = Item["versions"][number];
type Submit = (path: string, data: Record<string, unknown> | Blob, success: string, headers?: HeadersInit) => Promise<boolean>;
const base = "/api/admin/templates";
const control = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-primary";
const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const primary = button + " bg-primary text-primary-foreground hover:bg-primary/90";
const row = "flex flex-wrap items-center justify-between gap-3";
const fold = "cursor-pointer py-4 font-semibold marker:text-primary";
const divider = "border-t border-border";
const label = "grid min-w-0 gap-1.5 text-sm font-medium";
const hint = "text-sm leading-relaxed text-muted-foreground";
const number = (slot: number) => String(slot).padStart(2, "0");
const statusLabel = (v: Version) => {
  const passed = v.qa.filter(q => q.passed).length;
  const review = !v.review ? "รอทีมทบทวน" : v.review.approved ? "ทีมอนุมัติแล้ว" : "ทีมยังไม่อนุมัติ";
  return `ผลทดสอบ ${passed}/4 · ${review}`;
};
const pin = ({ versionId, zipSha256, previewSha256 }: Version) => ({ versionId, zipSha256, previewSha256 });

function Stats({ data }: { data: Overview["totals"]["all"] }) {
  return <dl className="grid grid-cols-3 gap-y-3 py-3 sm:grid-cols-6">
    {([["รับฟรี", data.free], ["ซื้อ", data.paid], ["เครดิตรวม", data.credits],
      ["เติมเอง", data.purchased], ["รายเดือน", data.granted], ["โปรโมชัน", data.promotional]] as const)
      .map(([name, value]) => <div key={name}>
        <dt className={hint}>{name}</dt>
        <dd className="text-lg font-semibold tabular-nums">{value.toLocaleString("th-TH")}</dd>
      </div>)}
  </dl>;
}

// HERO-206: customer-only funnel (team accounts excluded). Counts of distinct
// people/sessions per step, never money.
function FunnelPanel({ funnel }: { funnel: Funnel | null }) {
  if (!funnel) return <p className={hint + " mb-5"}>อ่านข้อมูลเส้นทางลูกค้าไม่ได้ในตอนนี้</p>;
  const top = funnel.steps[0]?.actors ?? 0;
  return <section className="mb-5" aria-labelledby="template-funnel-title">
    <h2 id="template-funnel-title" className="font-semibold">เส้นทางลูกค้า {funnel.days} วันล่าสุด</h2>
    <ol className="grid grid-cols-2 gap-y-3 py-3 sm:grid-cols-5">
      {funnel.steps.map(step => <li key={step.key}>
        <p className={hint}>{step.label}</p>
        <p className="text-lg font-semibold tabular-nums">{step.actors.toLocaleString("th-TH")}
          {top > 0 && step.key !== "list" && <span className={hint + " ml-1 font-normal"}>({Math.round(step.actors / top * 100)}%)</span>}
        </p>
        <p className={hint}>ล็อกอิน {step.signedIn.toLocaleString("th-TH")}</p>
      </li>)}
    </ol>
    <p className={hint}>การ์ดรับฟรีบน Dashboard: เห็น {funnel.starterCard.shown} · รับ {funnel.starterCard.claimed} · ซ่อน {funnel.starterCard.dismissed} · ไม่นับบัญชีทีม ผู้ที่ไม่ได้ล็อกอินนับตามเซสชันเบราว์เซอร์</p>
  </section>;
}

function ListingForm({ item, submit, launched }: { item?: Item; submit: Submit; launched: boolean }) {
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const price = Number(data.price);
    if (item) void submit(base + "/" + item.id, { ...data, action: "edit", price }, "บันทึกรายละเอียดแล้ว");
    else void submit(base, { ...data, action: "create", price, launchNumber: Number(data.launchNumber) || null },
      "บันทึกร่างแล้ว อัปโหลด ZIP และตัวอย่างวิดีโอเพื่อเพิ่มรุ่นแรก");
  }
  return <form className="grid gap-4 pb-5 sm:grid-cols-2" onSubmit={save}>
    {!item && <>
      <label className={label}>ชื่อ URL ถาวร
        <input required name="slug" className={control} maxLength={128} placeholder="photo-story"
          pattern="[a-z0-9]+(-[a-z0-9]+)*" />
        <span className={hint}>ใช้ a–z ตัวเลข และขีดกลางระหว่างคำ</span>
      </label>
      <label className={label}>หมายเลขชุดเปิดตัวถาวร
        <select className={control} name="launchNumber" defaultValue="">
          <option value="">รายการอื่น</option>
          {!launched && templateLaunchPrices.map((price, i) =>
            <option key={i} value={i + 1}>{number(i + 1)} · {price} เครดิต</option>)}
        </select>
      </label>
    </>}
    {([["title", "ชื่อเทมเพลต", 160], ["category", "หมวดหมู่", 72], ["description", "รายละเอียด", 2400],
      ["requirements", "ไฟล์ที่ผู้ใช้ต้องเตรียม", 2400], ["tools", "เครื่องมือและระบบที่ต้องใช้", 2400],
      ["externalCosts", "สิทธิ์และค่าใช้จ่ายภายนอก", 2400]] as const).map(([name, title, max]) =>
      <label key={name} className={label}>{title}
        {max > 160 ? <textarea className={control} name={name} required rows={3} defaultValue={item?.[name]} maxLength={max} />
          : <input className={control} name={name} required defaultValue={item?.[name]} maxLength={max} />}
      </label>)}
    <label className={label}>ราคาเป็นเครดิต · 0 สำหรับชุดฟรี
      <input required className={control} type="number" min="0" max="2147483647" step="1" name="price" defaultValue={item?.price} />
    </label>
    <button className={primary + " self-end justify-self-start"}>{item ? "บันทึกการแก้ไข" : "สร้างร่าง"}</button>
  </form>;
}

function UploadForm({ item, submit }: { item: Item; submit: Submit }) {
  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const zip = data.get("zip") as File;
    const preview = data.get("preview") as File;
    const blob = new Blob([zip, preview], { type: "application/octet-stream" });
    if (await submit(base + "/" + item.id + "/versions", blob, "เพิ่มรุ่นร่างแล้ว กรุณาตรวจไฟล์ทั้งคู่", {
      "x-template-zip-bytes": String(zip.size), "x-release-notes": encodeURIComponent(String(data.get("notes"))),
    })) form.reset();
  }
  return <form className="grid gap-4 pb-5 sm:grid-cols-2" onSubmit={upload}>
    <p className={hint + " sm:col-span-2"}>ระบบอ่านเลขรุ่นจาก manifest.json ใน ZIP ใช้เลขรุ่นใหม่ทุกครั้งที่เปลี่ยนไฟล์
      {" "}ชื่อ URL และหมายเลขชุดต้องตรงกับรายการนี้</p>
    <label className={label}>โปรเจกต์ ZIP · ไม่เกิน 100 MiB
      <input className={control} required type="file" accept=".zip" name="zip" />
    </label>
    <label className={label}>พรีวิว MP4 · ไม่เกิน 30 MiB
      <input className={control} required type="file" accept="video/mp4" name="preview" />
    </label>
    <label className={label}>สิ่งที่เปลี่ยนแปลง
      <textarea className={control} maxLength={500} rows={2} name="notes" />
    </label>
    <button className={primary + " self-end justify-self-start"}><Upload size={16} aria-hidden />อัปโหลดเป็นร่าง</button>
  </form>;
}

function VersionReview({ item, v, launched, submit }: { item: Item; v: Version; launched: boolean; submit: Submit }) {
  const path = base + "/" + item.id + "/versions/" + v.versionId;
  const current = item.currentVersionId === v.versionId;
  const publishLabel = current ? "เปิดขายอีกครั้ง" : v.published ? "ย้อนกลับรุ่นนี้และเปิดขาย" : "เปิดขายรุ่นนี้";
  const [error, setError] = useState("");
  function review(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submit(path, { ...Object.fromEntries(new FormData(e.currentTarget)), ...pin(v), action: "review" }, "บันทึกการอนุมัติของทีมแล้ว");
  }
  async function qa(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError("");
    let report;
    try { report = JSON.parse(String(new FormData(form).get("report"))); }
    catch { setError("อ่าน JSON ไม่ได้ กรุณาตรวจรูปแบบรายงาน"); return; }
    if (await submit(path, { ...report, action: "qa" }, "บันทึกผลทดสอบแล้ว")) form.reset();
  }
  return <details className={divider}>
    <summary className={fold}>
      รุ่น {v.version} · {v.withdrawn ? "ถอนแล้ว" : current ? "รุ่นปัจจุบัน" : v.published ? "เคยเปิดขาย" : "ร่าง"}
      <span className="ml-2 text-sm font-normal">{statusLabel(v)}</span>
    </summary>
    <div className="grid min-w-0 gap-4 pb-6">
      {v.releaseNotes && <p className={hint}>{v.releaseNotes}</p>}
      <div className="grid min-w-0 gap-5 sm:grid-cols-[9rem_minmax(0,1fr)]">
        {!v.withdrawn && <video className="aspect-[9/16] w-full max-w-48 rounded-lg bg-muted" controls muted playsInline
          preload="none" aria-label={"พรีวิวรุ่น " + v.version} src={path + "/preview"} />}
        <div className="min-w-0 space-y-3">
          <p className={hint}>สร้างรุ่นเมื่อ <time dateTime={v.createdAt}>{v.createdAt}</time></p>
          <div className={hint}>รหัสรุ่นและแฮช SHA-256 สำหรับเทียบกับรายงาน</div>
          <pre className="whitespace-pre-wrap break-all text-xs leading-relaxed">{JSON.stringify(pin(v), null, 2)}</pre>
          {!v.withdrawn && <a href={path + "/download"} className={button}><Download size={16} aria-hidden />ตรวจ ZIP</a>}
        </div>
      </div>
      <p className={hint}>ผลทบทวนโดยทีม · {v.review
        ? `${v.review.approved ? "อนุมัติแล้ว" : "ใช้ยืนยันไม่ได้"} · ${v.review.evidenceId}`
        : "รอตรวจ"}</p>
      {!v.withdrawn && !v.review && <form className="grid gap-3 sm:grid-cols-2" onSubmit={review}>
        {([["codeReview", "ผลตรวจโค้ด"], ["skillReview", "ผลตรวจ Skill ทั้งสองโปรแกรม"],
          ["rightsReview", "ที่มาและสิทธิ์ของสื่อ"], ["previewReview", "ผลตรวจภาพและเสียงพรีวิว"]]).map(([name, title]) =>
          <label className={label} key={name}>{title}
            <textarea className={control} name={name} required minLength={8} maxLength={1200} />
          </label>)}
        <label className={label}>รหัสหลักฐานการทบทวน
          <input className={control} required name="evidenceId" minLength={6} maxLength={160} />
        </label>
        <label className="flex min-h-11 items-start gap-3 text-sm leading-relaxed sm:col-span-2">
          <input className="mt-1 size-5 shrink-0 accent-primary" type="checkbox" name="decision" required value="approved" />
          ฉันตรวจโค้ด Skill สิทธิ์สื่อ และพรีวิวครบแล้ว ทุกข้อผ่านและฉันอนุมัติรุ่นนี้ในนามทีม
        </label>
        <button className={button + " self-end justify-self-start"}>บันทึกการอนุมัติของทีม</button>
      </form>}
      <ul className="grid gap-2 text-sm sm:grid-cols-2">
        {templatePlatforms.flatMap(platform => templateAgents.map(agent => {
          const result = v.qa.find(q => q.platform === platform && q.agent === agent);
          return <li key={platform + agent}>{platform} · {agent} · {result
            ? `${result.passed ? "ผ่าน" : "ใช้ยืนยันไม่ได้"} · ${result.evidenceId}` : "รอผล"}</li>;
        }))}
      </ul>
      {!v.withdrawn && v.qa.length < 4 && <form className="grid gap-3" onSubmit={qa}>
        <label className={label}>รายงานจากเครื่องทดสอบจริง (JSON ครั้งละ 1 คู่)
          <textarea className={control} name="report" rows={5} required maxLength={30000} />
        </label>
        <p className={hint}>เทียบรหัสรุ่นและแฮชทั้งคู่ ทดสอบหลังสร้างรุ่นนี้ และตรวจว่า Skill การสลับสื่อ เสียง ภาพ และซับผ่านทุกข้อใน outcomes ก่อนบันทึกถาวร</p>
        {error && <p role="alert">{error}</p>}
        <button className={button + " justify-self-start"}>บันทึกผลทดสอบ</button>
      </form>}
      {!v.withdrawn && <div className={row}>
        {templateStoreEnabled && launched && v.ready && !(current && item.isPublished) &&
          <button className={primary} onClick={() => {
            if (confirm(`${publishLabel} · ${v.version} ราคา ${item.price} เครดิต ใช่ไหม`))
              void submit(path, { ...pin(v), action: "publish", expectedPrice: item.price }, "เปิดขายรุ่นที่เลือกแล้ว");
          }}>{publishLabel}</button>}
        <button className={button + " text-destructive"} onClick={() => {
          const reason = prompt("ถอนรุ่น " + v.version + " ถาวร ทุกคนจะโหลดรุ่นนี้ไม่ได้ กรุณาระบุเหตุผล");
          if (reason?.trim()) void submit(path, { ...pin(v), action: "withdraw", reason }, "ถอนรุ่นแล้ว สิทธิ์ของผู้ซื้อยังคงอยู่");
        }}>ถอนรุ่นที่มีปัญหา</button>
      </div>}
    </div>
  </details>;
}

function Launch({ data, submit }: { data: Overview; submit: Submit }) {
  const [selected, setSelected] = useState<Record<number, string>>({});
  const slots = templateLaunchPrices.map((price, index) => {
    const launchNumber = index + 1;
    const item = data.items.find(t => t.launchNumber === launchNumber);
    const version = item?.versions.find(v => v.versionId === selected[launchNumber]);
    return { item, version, price, launchNumber };
  });
  const ready = slots.every(s => s.item?.price === s.price && s.version?.ready);
  return <details className={divider}>
    <summary className={fold}>เปิดขายชุดแรก · เลือกรุ่นที่ตรวจแล้วทั้ง 10 แบบ</summary>
    <p className={hint}>เลือกรุ่นให้ตรงกับผลทดสอบ 40 รายการ ราคาต้องตรงตามรายการเปิดตัว การบันทึกผลจะไม่เปิดขายเอง</p>
    <div className="my-4 grid gap-4 sm:grid-cols-2">
      {slots.map(({ item, launchNumber, price }) => <label className={label} key={launchNumber}>
        {number(launchNumber)} · {item?.title ?? "ยังไม่มีร่าง"} · {price} เครดิต
        <select className={control} value={selected[launchNumber] ?? ""} disabled={!item}
          onChange={e => setSelected({ ...selected, [launchNumber]: e.target.value })}>
          <option value="">เลือกรุ่น</option>
          {item?.versions.filter(v => !v.withdrawn).map(v => <option key={v.versionId} value={v.versionId}>
            {v.version} · {statusLabel(v)}
          </option>)}
        </select>
        {item && item.price !== price && <span>แก้ราคาจาก {item.price} เป็น {price} เครดิตก่อนเปิด</span>}
      </label>)}
    </div>
    <button disabled={!ready} className={primary + " mb-5"} onClick={() => {
      if (ready && confirm("ยืนยันเปิดขายทั้ง 10 แบบพร้อมกันตามรุ่นและราคาที่เลือกใช่ไหม"))
        void submit(base, { action: "launch", items: slots.map(s => ({ launchNumber: s.launchNumber, ...pin(s.version!) })) },
          "เปิดขายทั้ง 10 แบบแล้ว");
    }}>ยืนยันเปิดขายทั้ง 10 แบบ</button>
  </details>;
}

export function AdminTemplates({ initial, funnel = null }: { initial: Overview; funnel?: Funnel | null }) {
  const [data, setData] = useState(initial);
  const [selected, setSelected] = useState(initial.items[0]?.id ?? "");
  const [period, setPeriod] = useState<"all" | "first30">("all");
  const [status, setStatus] = useState({ message: "", error: false });
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const item = data.items.find(t => t.id === selected);

  const submit: Submit = async (path, input, success, headers) => {
    if (locked.current) return false;
    locked.current = true;
    setBusy(true);
    setStatus({ message: input instanceof Blob ? "กำลังอัปโหลดและตรวจไฟล์…" : "กำลังบันทึก…", error: false });
    try {
      const upload = input instanceof Blob;
      const response = await fetch(path, {
        method: !upload && ["edit", "delist"].includes(String(input.action)) ? "PATCH" : "POST",
        headers: headers ?? { "Content-Type": "application/json" },
        body: upload ? input : JSON.stringify(input),
      });
      const result = await response.json();
      if (!response.ok) {
        setStatus({ error: true, message: result.error || "บันทึกไม่ได้ กรุณาโหลดใหม่เพื่อตรวจสิทธิ์" });
        return false;
      }
      const refresh = await fetch(base, { cache: "no-store" });
      if (!refresh.ok) throw new Error();
      setData(await refresh.json());
      if (result.id) setSelected(result.id);
      setStatus({ message: success, error: false });
      return true;
    } catch {
      setStatus({ message: "ยืนยันผลไม่ได้ กรุณาโหลดหน้าใหม่และตรวจรายการก่อนส่งซ้ำ", error: true });
      return false;
    } finally { setBusy(false); locked.current = false; }
  };

  return <div className="mx-auto max-w-5xl pb-12 text-foreground [overflow-wrap:anywhere]">
    <header className={row}>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Admin Templates</h1>
      <button className={primary} disabled={busy} onClick={() => setSelected("")}><Plus size={18} aria-hidden />เพิ่มเทมเพลต</button>
    </header>
    <div className="mt-6"><FunnelPanel funnel={funnel} /></div>
    <div className={row}>
      <h2 className="font-semibold">ยอดปลดล็อกทุกรายการ</h2>
      <label className="flex flex-wrap items-center gap-2 text-sm">ช่วงเวลา
        <select className={control + " w-auto"} value={period} onChange={e => setPeriod(e.target.value === "all" ? "all" : "first30")}>
          <option value="all">ทั้งหมด</option>
          <option value="first30">30 วันแรกของแต่ละแบบ</option>
        </select>
      </label>
    </div>
    <Stats data={data.totals[period]} />
    <p className={hint + " mb-5"}>นับสิทธิ์ครั้งแรกตามเครดิตที่ใช้จริง ยอดเครดิตรวมไม่ใช่ยอดรายได้</p>
    <div role={status.error ? "alert" : "status"} className={status.message
      ? "sticky top-2 z-10 mb-3 rounded-lg border border-border bg-card px-4 py-3 text-sm font-medium " + (status.error ? "text-destructive" : "text-primary")
      : ""}>{status.message}</div>
    <fieldset disabled={busy} className="min-w-0" aria-busy={busy}>
      {!templateStoreEnabled && <p className={hint + " mb-5"}>ปิดการขายอยู่ ตรวจรับรุ่นได้โดยไม่เปิดให้ลูกค้ารับฟรีหรือใช้เครดิต</p>}
      {templateStoreEnabled && !data.launched && <Launch data={data} submit={submit} />}
      <div className="grid min-w-0 gap-5 border-t border-border pt-5 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-8">
        <nav aria-label="เลือกเทมเพลต" className="min-w-0">
          <label className={label + " lg:hidden"}>รายการทั้งหมด ({data.items.length})
            <select className={control} value={selected} onChange={e => setSelected(e.target.value)}>
              <option value="">เพิ่มเทมเพลต</option>
              {data.items.map(t => <option key={t.id} value={t.id}>{t.title} · {t.isPublished ? "เปิดขาย" : "ยังไม่เปิดขาย"}</option>)}
            </select>
          </label>
          <div className="hidden lg:block">
            <h2 className="mb-3 font-semibold">ทั้งหมด {data.items.length} รายการ</h2>
            {!data.items.length && <p className={hint}>เริ่มจากกรอกข้อมูลชุดแรก จากนั้นเพิ่มไฟล์และผลทดสอบ</p>}
            {data.items.map(t => <button key={t.id} aria-pressed={selected === t.id} onClick={() => setSelected(t.id)}
              className="mb-1 grid w-full gap-1 rounded-lg px-3 py-3 text-left hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary">
              <span className="font-medium">{t.launchNumber ? number(t.launchNumber) + " · " : ""}{t.title}</span>
              <span className={hint}>{t.isPublished ? "เปิดขาย" : t.firstPublishedAt ? "ปิดขาย" : "ร่าง"} · {t.price} เครดิต</span>
            </button>)}
          </div>
        </nav>
        <section className="min-w-0" key={item?.id ?? "new"}>
          {!item ? <>
            <h2 className="mb-4 text-xl font-semibold">สร้างร่างใหม่</h2>
            <ListingForm submit={submit} launched={data.launched} />
          </> : <>
            <div className={row}>
              <div className="min-w-0">
                <h2 className="text-xl font-semibold">{item.title}</h2>
                <p className={hint}>/{item.slug} · {item.isPublished ? "เปิดขาย" : item.firstPublishedAt ? "ปิดขาย" : "ร่าง"} · {item.price} เครดิต</p>
              </div>
              {item.isPublished && <button className={button} onClick={() => {
                if (confirm("ปิดขายรายการนี้และคงสิทธิ์ดาวน์โหลดให้เจ้าของเดิมใช่ไหม"))
                  void submit(base + "/" + item.id, { action: "delist" }, "ปิดขายแล้ว เจ้าของเดิมยังดาวน์โหลดได้");
              }}>ปิดขาย</button>}
            </div>
            <Stats data={item.stats[period]} />
            <details className={divider}>
              <summary className={fold}>แก้รายละเอียดและราคา</summary>
              <ListingForm item={item} submit={submit} launched={data.launched} />
            </details>
            <details className={divider} open={!item.versions.length}>
              <summary className={fold}>เพิ่มรุ่นใหม่</summary>
              <UploadForm item={item} submit={submit} />
            </details>
            <h3 className="flex items-center gap-2 py-4 text-lg font-semibold"><ChevronDown aria-hidden size={18} />รุ่นและผลตรวจ ({item.versions.length})</h3>
            {item.versions.map(v => <VersionReview key={v.versionId} v={v} item={item} launched={data.launched} submit={submit} />)}
          </>}
        </section>
      </div>
    </fieldset>
  </div>;
}
