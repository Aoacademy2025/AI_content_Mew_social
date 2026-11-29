"use client";

import { useCallback, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import CostMarginPanel from "@/components/admin/cost-margin-panel";
import RevenueGrowthDashboard from "@/components/admin/revenue-growth-dashboard";
import ManualPaymentPanel from "@/components/admin/manual-payment-panel";

// ADR 0062: /admin/revenue is the single surface that renders money figures:
// "MRR (รายได้/เดือน)", "จ่ายจริง (จ่ายเงินสด)", "Comped (แจกสิทธิ์)",
// "รอเก็บเงินครั้งแรก (trial ผูกบัตรแล้ว)", and CostMarginPanel.
const cardStyle: React.CSSProperties = {
  background: "var(--ui-card-bg)",
  border: "1px solid var(--ui-card-border)",
};

export default function AdminRevenuePage() {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [planProPrice, setPlanProPrice] = useState(599);
  const [planBusinessPrice, setPlanBusinessPrice] = useState(990);
  const [manualOpen, setManualOpen] = useState(false);

  const handlePlanPrices = useCallback((prices: { pro: number; business: number }) => {
    if (prices.pro > 0) setPlanProPrice(prices.pro);
    if (prices.business > 0) setPlanBusinessPrice(prices.business);
  }, []);

  return (
    <div className="ve-no-padding relative flex-1 overflow-y-auto isolate">
      <div className="relative z-10 mx-auto max-w-7xl px-4 md:px-6 pt-4 md:pt-6 pb-12">
        <RevenueGrowthDashboard
          days={days}
          onDaysChange={setDays}
          onPlanPricesLoaded={handlePlanPrices}
          unitEconomicsSlot={<CostMarginPanel days={days} embedded />}
          manualPaymentSlot={
            <section className="rounded-xl overflow-hidden" style={cardStyle}>
              <button
                type="button"
                onClick={() => setManualOpen((v) => !v)}
                className="flex w-full items-center justify-between px-5 py-4 text-left transition hover:bg-white/[0.03]"
              >
                <div>
                  <p className="text-sm font-semibold" style={{ color: "var(--ui-text-primary)" }}>
                    บันทึกรับเงินนอก Stripe (โอนธนาคาร / Manual Receipt)
                  </p>
                  <p className="text-xs" style={{ color: "var(--ui-text-muted)" }}>
                    กดกางเมื่อต้องบันทึกหรือตรวจสอบยอดรับชำระนอกระบบอัตโนมัติ
                  </p>
                </div>
                <span style={{ color: "var(--ui-text-muted)" }}>
                  {manualOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </span>
              </button>
              {manualOpen && (
                <div className="border-t p-4 sm:p-5" style={{ borderColor: "var(--ui-divider)" }}>
                  <ManualPaymentPanel proPrice={planProPrice} businessPrice={planBusinessPrice} />
                </div>
              )}
            </section>
          }
        />
      </div>
    </div>
  );
}
