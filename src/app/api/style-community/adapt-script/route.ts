import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-error";
import { getCurrentUser } from "@/lib/clerk-auth";
import {
  adaptTopicJsonResponse,
  adaptTopicToStyleBlueprint,
} from "@/lib/style-community-script-adapter.server";

export async function POST(req: Request) {
  try {
    const user = await getCurrentUser().catch(() => null);
    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized", message: "กรุณาเข้าสู่ระบบก่อนให้ AI ปรับบท" },
        { status: 401 },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const slug = typeof body.slug === "string" ? body.slug.trim() : "";
    const topic = typeof body.topic === "string" ? body.topic : "";
    const targetDurationSec =
      typeof body.targetDurationSec === "number" ? body.targetDurationSec : undefined;

    if (!slug) {
      return NextResponse.json({ error: "กรุณาระบุสไตล์อ้างอิง" }, { status: 400 });
    }

    const result = await adaptTopicToStyleBlueprint({
      userId: user.id,
      slug,
      topic,
      targetDurationSec,
    });
    return adaptTopicJsonResponse(result);
  } catch (error) {
    return apiError({ route: "POST /api/style-community/adapt-script", error });
  }
}
