"use client";

/** เครดิต: how many there are, where they came from, and buying more. */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KitIcon } from "@/components/create/kit";
import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { CREDIT_PACK_LIST, returnWorkspaceLabel, type CreditPackId } from "@/lib/credit-packs";
import { useCreditHub } from "./credits-billing-section";
import { Line, MainButton, NotRead, Slip, Waiting } from "./se-parts";

type Hub = ReturnType<typeof useCreditHub>;

/** What became of a purchase. A finished one is told by the message the page always gave, so it is not read out twice. */
function PurchaseSlip({ hub, isFree, returnTo }: { hub: Hub; isFree: boolean; returnTo: string | null }) {
  const router = useRouter();
  const { checkoutBanner, creditSessionId, confirmedCredits, balance } = hub;
  if (checkoutBanner === "confirming") {
    return (
      <>
        <p className="sr-only" role="status">กำลังยืนยันยอดชำระกับ Stripe</p>
        <Slip title="กำลังยืนยันยอดชำระกับ Stripe" waiting><p>กรุณารอสักครู่ ระบบกำลังอัปเดตเครดิตเข้ากระเป๋าอัตโนมัติ</p></Slip>
      </>
    );
  }
  if (checkoutBanner === "confirmed") {
    return (
      <Slip
        title="เติมเครดิตสำเร็จ!"
        actions={returnTo && <MainButton icon="back" onClick={() => router.push(returnTo)}>{returnWorkspaceLabel(returnTo)}</MainButton>}
      >
        <p>
          {confirmedCredits ? `+${confirmedCredits.toLocaleString("en-US")} เครดิตเข้ากระเป๋าแล้ว` : "เครดิตพร้อมใช้งานทันที"}
          {balance && ` ยอดพร้อมใช้ปัจจุบัน ${balance.total.toLocaleString("en-US")} เครดิต (เครดิตที่ซื้อไม่มีวันหมดอายุ)`}
        </p>
        {isFree && (
          <p>
            บัญชีปัจจุบันยังเป็นแผน FREE หากต้องการเชื่อมต่อ Claude/Codex MCP หรือใช้ฟีเจอร์แผน PRO สามารถ{" "}
            <Link className="se-word" href="/pricing?source=settings_credits_free_guard">อัปเกรดเป็น PRO</Link>{" "}
            ได้ทันที (เครดิตที่ซื้อไว้จะตามไปใช้ต่อได้ครบ)
          </p>
        )}
      </Slip>
    );
  }
  if (checkoutBanner === "delayed") {
    return (
      <>
        <p className="sr-only" role="status">กำลังรอสัญญาณยืนยันจากธนาคาร / Stripe</p>
        <Slip
          title="กำลังรอสัญญาณยืนยันจากธนาคาร / Stripe"
          actions={<MainButton icon="again" onClick={() => { hub.setPollTrigger((n) => n + 1); hub.setCheckoutBanner("confirming"); }}>ตรวจสอบอีกครั้ง</MainButton>}
        >
          <p>หากสแกน PromptPay แล้ว ระบบจะเติมเครดิตให้อัตโนมัติภายในไม่กี่วินาที</p>
        </Slip>
      </>
    );
  }
  // Left at Stripe: the message says so, and the pack is still chosen. Refused by Stripe: the old page said nothing at all.
  if (checkoutBanner === "cancelled" && creditSessionId) {
    return (
      <>
        <p className="sr-only" role="status">รายการนี้ยังไม่ได้เพิ่มเครดิต</p>
        <Slip title="รายการนี้ยังไม่ได้เพิ่มเครดิต"><p>ดูสถานะได้ที่ประวัติการชำระเงินในหัวข้อแพ็กและนาที หรือเลือกแพ็กใหม่ด้านล่าง</p></Slip>
      </>
    );
  }
  return null;
}

/** What credits do not do on a free account, before anybody pays for them. */
function FreeNote({ postTrial, mcpLocked }: { postTrial: boolean; mcpLocked: boolean }) {
  return (
    <div className="se-note" data-testid="free-credit-pack-pro-clarity">
      <span className="se-tag">
        {postTrial ? "สิทธิ์ทดลอง PRO สิ้นสุดแล้ว · บัญชี FREE" : mcpLocked ? "แพ็กเกจเดิมหมดอายุ · บัญชี FREE" : "บัญชีแผน FREE · เช็กก่อนเติมเครดิต"}
      </span>
      <p><b>{templateStoreEnabled ? "ใช้ปลดล็อก AI Templates หรือทำคลิปเกินโควตาได้" : "ใช้เติมนาทีทำคลิปส่วนเกินได้"} ไม่ปลดล็อกฟีเจอร์แผน PRO</b></p>
      <p>
        การเติมแพ็กเครดิตด้านล่างไม่ปลดล็อกฟีเจอร์แผน PRO (เช่น การเชื่อมต่อผู้ช่วย AI Claude / Codex MCP, Hero Script และโควตา 80 นาที/เดือน)
        {mcpLocked && " หากต้องการกลับมาเชื่อม Claude หรือ Codex MCP ต่อ ต้องอัปเกรดเป็นแผน PRO หรือ BUSINESS"}
      </p>
      <p>
        เครดิตไม่ปลดล็อก Hero AI Image, AutoMix, Avatar หรือเสียงพรีเมียม และไม่เปิดสิทธิ์ Claude/Codex MCP บนแผน FREE ใช้{templateStoreEnabled && "รับ ZIP จาก AI Templates หรือ"}เติมนาทีทำคลิปส่วนเกินบนเว็บได้ (2 เครดิต = 1 นาที, คลิปยาวไม่เกิน 2 นาที และยังมีลายน้ำ)
      </p>
      <p className="se-links">
        <Link className="pk-lk" href="/pricing?source=settings_credits_free_guard">อัปเกรดเป็น PRO</Link>
        <Link className="pk-lk" href="/pricing?source=settings_credits_guardrail">ดูราคารายปี</Link>
      </p>
    </div>
  );
}

function Packs({ hub, isFree, quiet }: { hub: Hub; isFree: boolean; quiet: boolean }) {
  const { method, setMethod, buying, buyPack, cancelledPack } = hub;
  const [picked, setPicked] = useState<CreditPackId | null>(null);
  const chosen = CREDIT_PACK_LIST.find((pack) => pack.id === (picked ?? cancelledPack ?? "popular")) ?? CREDIT_PACK_LIST[0];
  const price = `฿${chosen.baht.toLocaleString("en-US")}`;
  return (
    <section className="se-part" aria-labelledby="se-packs">
      <h3 id="se-packs">เติมเครดิต</h3>
      <p className="se-quiet">จ่ายครั้งเดียว ไม่ตัดอัตโนมัติ ระบบหักเครดิตแถมและโปรโมชันก่อนเสมอ และเก็บเครดิตที่ซื้อไว้ใช้ลำดับสุดท้าย</p>
      <fieldset className="se-packs" disabled={buying !== null}>
        <legend className="sr-only">เลือกแพ็กเครดิต</legend>
        {CREDIT_PACK_LIST.map((pack) => (
          <label key={pack.id} className="se-pack">
            <input type="radio" name="se-pack" value={pack.id} checked={pack.id === chosen.id} onChange={() => setPicked(pack.id)} />
            <span className="se-dot" aria-hidden="true" />
            <span className="se-pack-what">
              <b>{pack.credits.toLocaleString("en-US")} เครดิต</b>
              <span>
                {isFree ? `ทำคลิปเกินโควต้าได้ประมาณ ${pack.overflowMinutes.toLocaleString("en-US")} นาที` : `สร้างรูป AI ได้ ${pack.aiImages.toLocaleString("en-US")} รูป (ประมาณ ${pack.estimatedClipsLabel})`}
                {pack.bonusCredits > 0 && ` แถมฟรี +${pack.bonusCredits} แล้ว`}
              </span>
            </span>
            <span className="se-pack-price"><b>฿{pack.baht.toLocaleString("en-US")}</b><span>{pack.bahtPerCreditLabel}/เครดิต</span></span>
          </label>
        ))}
      </fieldset>
      <fieldset className="se-ways" disabled={buying !== null}>
        <legend>จ่ายด้วย</legend>
        {([["promptpay", "PromptPay QR"], ["card", "บัตรเครดิต/เดบิต"]] as const).map(([id, name]) => (
          <label key={id} className="se-way">
            <input type="radio" name="se-way" value={id} checked={method === id} onChange={() => setMethod(id)} />
            <span className="se-dot" aria-hidden="true" />{name}
          </label>
        ))}
      </fieldset>
      <div className="se-acts">
        <MainButton quiet={quiet} icon="ok" disabled={buying !== null} onClick={() => void buyPack(chosen.id)}>
          {buying ? "กำลังเปิดหน้าชำระเงิน" : method === "promptpay" ? `สแกนจ่าย ${price}` : `ชำระด้วยบัตร ${price}`}
        </MainButton>
      </div>
      <p className="se-trust"><KitIcon name="ok" />ชำระปลอดภัยผ่าน Stripe รองรับทั้งสแกน PromptPay QR ทุกธนาคาร และบัตรเครดิต/เดบิต</p>
    </section>
  );
}

const moment = (iso: string) => new Date(iso).toLocaleDateString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Ledger({ items }: { items: NonNullable<NonNullable<Hub["balance"]>["recentLedger"]> }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <section className="se-part">
      <button type="button" className="pk-lk se-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        ประวัติการใช้และเติมเครดิตล่าสุด ({items.length})<KitIcon name="chev" />
      </button>
      {open && (
        <ul className="se-history">
          {items.map((entry) => (
            <li key={entry.id}>
              <span className="se-what"><b>{entry.label}</b></span>
              <span className="se-day">{moment(entry.createdAt)}</span>
              <span className="se-status">คงเหลือ {entry.balanceAfter.toLocaleString("en-US")}</span>
              <b className="se-sum">{entry.delta > 0 ? "+" : ""}{entry.delta.toLocaleString("en-US")}</b>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function CreditsSection({ returnTo }: { returnTo: string | null }) {
  const hub = useCreditHub({ look: "poster", returnTo });
  const { balance, balanceLoading, fetchBalance, checkoutBanner } = hub;
  const isFree = !!balance && (balance.effectivePlan ?? balance.plan) === "FREE" && !balance.canUsePaidFeatures;
  const postTrial = isFree && Boolean(balance.postTrialFree);
  const mcpLocked = isFree && (postTrial || balance.mcpAccessState === "locked_free");
  const slip = <PurchaseSlip hub={hub} isFree={isFree} returnTo={returnTo} />;

  if (balanceLoading) return <>{slip}<Waiting>กำลังนับเครดิตของคุณ</Waiting></>;
  if (!balance) return <>{slip}<NotRead what="ยังอ่านจำนวนเครดิตไม่ได้" onAgain={() => void fetchBalance()} /></>;
  if (!balance.live) return <>{slip}<p className="se-quiet">ตอนนี้ยังเติมเครดิตไม่ได้</p></>;

  const resets = balance.grantedResetAt
    ? new Date(new Date(balance.grantedResetAt).getTime() + 30 * 24 * 60 * 60 * 1000).toLocaleDateString("th-TH", { day: "numeric", month: "short" })
    : null;
  const count = (value: number | undefined) => (value ?? 0).toLocaleString("en-US");
  const half = Math.floor(balance.total / 2);
  // What the slip asks for comes first; while a payment is still being looked at nobody is led to pay again.
  const quiet = checkoutBanner === "confirming" || checkoutBanner === "delayed" || (checkoutBanner === "confirmed" && returnTo !== null);

  return (
    <>
      {slip}
      <p className="se-big">{balance.total > 0 ? `${count(balance.total)} เครดิต` : "ยังไม่มีเครดิต"}</p>
      <p className="se-under">
        {balance.total > 0 && (isFree
          ? `ใช้ทำคลิปส่วนเกินได้อีกประมาณ ${count(half)} นาที `
          : `สร้างรูป AI ได้อีกประมาณ ${count(half)} รูป (ประมาณ ${count(Math.floor(balance.total / 12))} คลิป) `)}
        {templateStoreEnabled && "ปลดล็อก AI Templates หรือ"}
        {isFree ? "ทำคลิปเกินโควต้าในอัตรา 2 เครดิต = 1 นาที" : "สร้างรูป AI ประกอบคลิป (2 เครดิต/รูป) หรือทำคลิปเกินโควต้านาที"} เครดิตที่ซื้อไม่หมดอายุ
      </p>
      {returnTo?.startsWith("/templates/") && (
        <p className="se-note">เติมแล้วให้กลับไปตรวจราคาและกดยืนยันอีกครั้ง ระบบจะไม่ปลดล็อกหรือหักเครดิตอัตโนมัติ</p>
      )}
      {(balance.total > 0 || (balance.reserved ?? 0) > 0) && <div className="se-lines se-purse">
        <Line title="แถมเดือนนี้" action={<b className="se-sum">{count(balance.granted)}</b>}>{resets && !isFree ? `เริ่มใหม่ประมาณวันที่ ${resets}` : "มากับแพ็กเกจ"}</Line>
        <Line title="โปรโมชัน" action={<b className="se-sum">{count(balance.promotional)}</b>}>ใช้ก่อนอัตโนมัติ</Line>
        <Line title="ที่ซื้อสะสม" action={<b className="se-sum">{count(balance.purchased)}</b>}>ไม่หมดอายุ</Line>
        {(balance.reserved ?? 0) > 0 && (
          <Line title="กันไว้" action={<b className="se-sum">{count(balance.reserved)}</b>}>สำหรับงานที่กำลังสร้างอยู่ (หากงานไม่สำเร็จ ระบบคืนเข้ากระเป๋าอัตโนมัติ)</Line>
        )}
      </div>}
      {isFree && <FreeNote postTrial={postTrial} mcpLocked={mcpLocked} />}
      <Packs hub={hub} isFree={isFree} quiet={quiet} />
      <Ledger items={balance.recentLedger ?? []} />
    </>
  );
}
