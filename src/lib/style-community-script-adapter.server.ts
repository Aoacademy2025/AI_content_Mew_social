import "server-only";

import { NextResponse } from "next/server";
import {
  generateValidatedJson,
  heroScriptLlmErrorResponse,
  resolveLlmTriad,
} from "@/lib/hero-script.server";
import { getStyleCommunityDetail } from "@/lib/style-community.server";
import {
  buildStyleTopicSwapPrompt,
  MAX_ADAPT_TOPIC_CHARS,
  MIN_ADAPT_TOPIC_CHARS,
  validateAdaptedStyleScriptResponse,
} from "@/lib/style-community-script-adapter";

export type AdaptTopicResult = {
  status: number;
  body: Record<string, unknown>;
};

export async function adaptTopicToStyleBlueprint(input: {
  userId: string;
  slug: string;
  topic: string;
  targetDurationSec?: number;
}): Promise<AdaptTopicResult> {
  const topic = input.topic.trim();
  if (topic.length < MIN_ADAPT_TOPIC_CHARS) {
    return {
      status: 400,
      body: { error: `กรุณาพิมพ์หัวข้ออย่างน้อย ${MIN_ADAPT_TOPIC_CHARS} ตัวอักษร` },
    };
  }
  if (topic.length > MAX_ADAPT_TOPIC_CHARS) {
    return {
      status: 400,
      body: { error: `หัวข้อยาวเกิน ${MAX_ADAPT_TOPIC_CHARS} ตัวอักษร` },
    };
  }

  const { item } = await getStyleCommunityDetail({
    slug: input.slug,
    userId: input.userId,
  });

  if (!item) {
    return {
      status: 404,
      body: { error: "not_found", message: "ไม่พบสไตล์ที่เลือก" },
    };
  }

  if (!item.access?.canApply) {
    return {
      status: 403,
      body: {
        error: item.access?.reason ?? "locked_pro_preview",
        message: "สไตล์นี้ต้องปลดล็อกแพ็กเกจก่อนจึงจะให้ AI ปรับบทตามสไตล์ได้",
      },
    };
  }

  const triad = await resolveLlmTriad(input.userId, { script: topic }, { count: 1 });
  if (!triad.ok) {
    return { status: triad.status, body: triad.body };
  }

  try {
    const prompt = buildStyleTopicSwapPrompt({
      topic,
      style: item,
      targetDurationSec: input.targetDurationSec,
    });
    const adapted = await generateValidatedJson({
      apiKey: triad.apiKey,
      prompt,
      maxOutputTokens: 1536,
      tier: "fast",
      validate: validateAdaptedStyleScriptResponse,
    });
    if (!adapted) {
      return {
        status: 502,
        body: { error: "AI ตอบผิดรูปแบบ ลองใหม่อีกครั้ง" },
      };
    }

    return {
      status: 200,
      body: {
        ok: true,
        styleSlug: item.slug,
        structureGuide: item.starterScriptBlueprint?.structureGuide ?? null,
        script: adapted.lines.join("\n"),
        lines: adapted.lines,
        headline: adapted.headline,
      },
    };
  } catch (error) {
    const llmError = heroScriptLlmErrorResponse(error, {
      route: "POST /api/style-community/adapt-script",
      tier: "fast",
    });
    if (llmError) {
      const payload = (await llmError.json().catch(() => ({ error: "LLM error" }))) as Record<
        string,
        unknown
      >;
      return { status: llmError.status, body: payload };
    }
    throw error;
  }
}

export function adaptTopicJsonResponse(result: AdaptTopicResult): NextResponse {
  return NextResponse.json(result.body, { status: result.status });
}
