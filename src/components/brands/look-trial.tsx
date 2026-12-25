"use client";

/** Three trial pictures of the brand's own AI look, with what they cost before anything is made. */
import Link from "next/link";
import { KitIcon } from "@/components/create/kit";
import { lookPreviewFacts, PHASE_LABEL, STATUS_LABEL } from "@/app/(dashboard)/brands/_components/BrandLookPreviewPanel";
import type { useBrandLibrary } from "@/app/(dashboard)/brands/_components/use-brand-library";
import { brandPreviewInputKey } from "@/lib/brand-setup";
import { More } from "./parts";

export function LookTrial({ kit, disabled }: { kit: ReturnType<typeof useBrandLibrary>; disabled: boolean }) {
  const { preview, previewKey, previewExpanded, setPreviewExpanded, payload, sourceProjectId, allowance, busy } = kit;
  const imageAccess = kit.library!.imageAccess;
  const canPublish = payload.name.trim().length > 0;
  const { imagesToReuse, quotePending, costLabel, fundingInsufficient, disabledReason } = lookPreviewFacts({
    previewGenerationCount: kit.previewGenerationCount, allowance, imageAccess, canPublish, busy, linkClassName: "bw-in",
  });
  const stale = !!preview && previewKey !== brandPreviewInputKey(payload);
  return (
    <More
      label={sourceProjectId ? "ลองภาพ AI กับคลิปนี้" : "ลองภาพ AI 3 ฉาก"}
      open={previewExpanded}
      onToggle={setPreviewExpanded}
    >
      <p>{sourceProjectId ? "ใช้เนื้อเรื่องของคลิปที่เลือก" : "ภาพกว้าง มือกับของ และภาพคน"} ไม่ต้องลองก่อนก็บันทึกได้</p>
      {imageAccess.canUse && !quotePending && (
        <p><b>{costLabel}</b>{imagesToReuse > 0 && ` · ใช้ภาพเดิม ${imagesToReuse} ภาพ`}</p>
      )}
      <button
        type="button" className="pk-b2" onClick={kit.previewLook}
        disabled={disabled || busy !== null || !canPublish || !imageAccess.canUse || kit.previewGenerationCount === null || fundingInsufficient}
      >
        {busy === "preview" ? "กำลังทำภาพ…" : "ลองทำ 3 ภาพ"}
      </button>
      {disabledReason && <p data-testid="preview-disabled-reason">{disabledReason}</p>}
      {fundingInsufficient && <Link href="/pricing" className="pk-lk">สิทธิ์ไม่พอ ดูแผนรายเดือน</Link>}
      {preview && (
        <div className="bw-trial">
          {stale && <p className="bw-hint">ภาพนี้มาจากค่าก่อนที่คุณแก้ กดลองทำอีกครั้งเพื่อดูแบบล่าสุด</p>}
          <p><b>ภาพที่ลองทำ</b> · {STATUS_LABEL[preview.status] ?? "กำลังสร้าง"}</p>
          <ul>
            {preview.items.map((item) => (
              <li key={item.id}>
                <div className="bw-pic">
                  {item.outputUrl
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={item.outputUrl} alt={`ภาพทดลอง ${PHASE_LABEL[item.phase] ?? item.phase}`} />
                    : <p>{item.errorCode || "สร้างไม่สำเร็จ"}</p>}
                </div>
                <p>{PHASE_LABEL[item.phase] ?? item.phase}<br />{item.sourceType === "reused" ? "ใช้ภาพเดิม" : "ภาพใหม่"}</p>
                <button
                  type="button" className="pk-lk" disabled={disabled || busy !== null}
                  aria-label={`ลอง${PHASE_LABEL[item.phase] ?? "ภาพนี้"}ใหม่`} onClick={() => kit.rerollPreviewItem(item.id)}
                >
                  {busy === `reroll:${item.id}` ? "กำลังทำ…" : <><KitIcon name="again" />ลองใหม่</>}
                </button>
              </li>
            ))}
          </ul>
          <p>ลองใหม่ครั้งละ 1 ภาพ ({allowance?.eligible ? "สิทธิ์ทดลอง 1 ภาพ" : "2 เครดิต"}) ถ้าไม่สำเร็จ ภาพเดิมยังอยู่</p>
        </div>
      )}
    </More>
  );
}
