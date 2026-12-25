import "server-only";
import { foundingStatus } from "@/lib/founding";
import { getPlanConfig } from "@/lib/plan-config";
import { FoundingPage } from "./founding-page";

/** The campaign page with today's seats and prices, for `/founding` and its preview address. */
export async function FoundingPageNow() {
  const [founding, { pro, business }] = await Promise.all([foundingStatus(), getPlanConfig()]);
  const shown = ({ name, badge, price }: typeof pro) => ({ name, badge, price });
  return <FoundingPage founding={founding} plans={{ pro: shown(pro), business: shown(business) }} minuteQuota={process.env.MINUTE_QUOTA === "1"} />;
}
