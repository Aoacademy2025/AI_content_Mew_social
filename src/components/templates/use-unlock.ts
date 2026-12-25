"use client";

import { useRef, useState } from "react";
import { trackEvent } from "@/lib/client-telemetry";
import { TEMPLATE_FUNNEL_EVENTS } from "@/lib/ai-template-funnel";
import type { TemplateConfirmation, TemplateOffer, TemplateUnlockResponse } from "@/lib/ai-template-contract";
import type { PublicTemplate } from "@/lib/ai-templates.server";

const refreshMessage = "ยังยืนยันผลไม่ได้ ตรวจสิทธิ์ใน My Templates หรือโหลดหน้านี้ใหม่ก่อนลองอีกครั้ง";

/** Getting a template, free or with credits: what both looks ask the server and count. `onSettled` closes the question. */
export function useUnlock({ item, offer, onSettled }: { item: PublicTemplate; offer: TemplateOffer | null; onSettled: () => void }) {
  const { slug, versionId, price } = item;
  const path = "/templates/" + slug;
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<TemplateUnlockResponse>();
  const [error, setError] = useState("");
  const balance = result?.ok === false && result.error === "insufficient" ? result.balance : offer?.balance ?? 0;
  const click = (step: "signin" | "open" | "topup") =>
    trackEvent(TEMPLATE_FUNNEL_EVENTS.unlockClick, { step, properties: { slug, price } });

  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      const confirmation: TemplateConfirmation = { versionId, expectedPrice: price };
      const response = await fetch("/api/templates/" + slug + "/unlock", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmation), redirect: "error", signal: AbortSignal.timeout(30000),
      });
      const data: TemplateUnlockResponse = await response.json();
      if (response.ok && data.ok) setResult(data);
      else if (!data.ok && data.error === "insufficient") setResult(data);
      else if (response.status === 401 || response.status === 403) setError("กรุณาเข้าสู่ระบบอีกครั้งด้วยบัญชีที่ใช้งานได้");
      else if (response.status === 409) setError("ราคาหรือรุ่นเปลี่ยนแล้ว กรุณาตรวจรายละเอียดใหม่");
      else if (response.status === 404) setError("เทมเพลตนี้ปิดรับการปลดล็อกแล้ว");
      else setError(refreshMessage);
    } catch {
      setError(refreshMessage);
    } finally {
      onSettled();
      inFlight.current = false;
      setPending(false);
    }
  }

  return { path, pending, result, error, balance, click, confirm };
}
