"use client";

/** The person's answer to a quote, as the server takes it. Both looks of the confirmation page use it. */
import { useRef, useState } from "react";
import type { QuoteSource, VideoQuoteView } from "@/lib/mcp/video-quote";

export const QUOTE_SOURCES: Record<QuoteSource, string> = { stock: "สต็อก", "hero-ai-image": "Hero AI Image", automix: "AutoMix · สต็อกผสมภาพ AI", external: "นำเข้าสื่อจากเครื่องมือของคุณ" };

export function useQuoteDecision(initial: VideoQuoteView) {
  const [quote, setQuote] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // `busy` is only known to the next drawing: two presses in one moment would both get through it.
  const sending = useRef(false);
  const actionable = quote.status === "draft" || quote.status === "approved";

  async function decide(action: "approve" | "reject", startNow = false) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/mcp-quotes/${encodeURIComponent(quote.quoteId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "approve" && startNow ? { action, startNow: true } : { action }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(`${result.message ?? "ยืนยันไม่สำเร็จ"} · ${result.next ?? "เปิดหน้านี้ใหม่"}`);
        try {
          const refreshed = await fetch(`/api/mcp-quotes/${encodeURIComponent(quote.quoteId)}`);
          if (refreshed.ok) setQuote(await refreshed.json());
        } catch { /* ignore refresh error */ }
        return;
      }
      setQuote(result);
    } catch { setError("เชื่อมต่อไม่สำเร็จ กรุณาเปิดหน้านี้ใหม่เพื่อตรวจสถานะก่อนลองอีกครั้ง"); }
    finally { sending.current = false; setBusy(false); }
  }

  return { quote, busy, error, actionable, decide };
}
