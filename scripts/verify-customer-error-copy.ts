import assert from "node:assert/strict";
import fs from "node:fs";
import {
  classifyFailure,
  failureViewCopy,
  type FailureJobLike,
} from "../src/app/(dashboard)/video-editor/_v2/failure-view";
import { mapHeygenPollResponse } from "../src/lib/heygen-poll";
import { customerGenerationErrorCopy } from "../src/lib/customer-generation-error";
import { customerApiErrorMessage, customerSentence } from "../src/lib/customer-api-error";
import {
  brollWindowSearchErrorMessage,
  brollWindowSearchErrorNeedsApiKeys,
  brollWindowSelectErrorMessage,
} from "../src/lib/broll-window-search";

const DEV_TEXT = /MOVIO_|INSUFFICIENT_CREDIT|Insufficient credit|provider_failed|HTTP \d{3}|manual recovery|required 'api' credits/i;

function videoJob(overrides: Record<string, unknown>): FailureJobLike {
  return {
    errorCode: null,
    errorMessage: null,
    errorProvider: null,
    currentStep: null,
    ...overrides,
  } as FailureJobLike;
}

function assertCustomerSafe(copy: { heading: string; body: string }, original: string) {
  assert.ok(copy.heading.trim().length > 0);
  assert.ok(copy.body.trim().length > 0);
  assert.notEqual(copy.body, original, "customer copy must not echo the diagnostic message");
  assert.doesNotMatch(copy.heading, DEV_TEXT);
  assert.doesNotMatch(copy.body, DEV_TEXT);
}

const realHeygenMessage = "avatar generation failed: MOVIO_PAYMENT_INSUFFICIENT_CREDIT: Insufficient credit. This operation requires 'api' credits.: Insufficient credit";
const heygenJob = videoJob({
  currentStep: "avatar",
  errorProvider: "heygen",
  errorCode: "fatal",
  errorMessage: realHeygenMessage,
});
assert.equal(classifyFailure(heygenJob), "heygen-quota");
const heygenCopy = failureViewCopy(classifyFailure(heygenJob), heygenJob, false);
assertCustomerSafe(heygenCopy, realHeygenMessage);
assert.equal(heygenCopy.heading, "เครดิต HeyGen ไม่เพียงพอ");
assert.match(heygenCopy.body, /คนละส่วนกับเครดิต Hero/);
assert.match(heygenCopy.body, /เติมเครดิต.*HeyGen|ปิด Avatar/);

// HERO-18: HeyGen refused the avatar itself (404 "avatar look not found"). The generic
// avatar copy told this customer to check their API key and credits, and they opened a
// ticket reporting a HeyGen credit problem that never existed. The refusal owns its own
// copy, and that copy must never send anyone to top up credits.
const avatarRefusedMessage = 'HeyGen generate failed (404): {"code":"internal_error","message":"avatar look not found, look_id: xxx, space_id: yyy"}';
const avatarRefusedJob = videoJob({
  currentStep: "avatar",
  errorProvider: "heygen",
  errorCode: "fatal",
  errorMessage: avatarRefusedMessage,
});
assert.equal(classifyFailure(avatarRefusedJob), "heygen-avatar-rejected");
const avatarRefusedCopy = failureViewCopy(classifyFailure(avatarRefusedJob), avatarRefusedJob, false);
assertCustomerSafe(avatarRefusedCopy, avatarRefusedMessage);
assert.match(avatarRefusedCopy.heading, /Avatar/);
assert.doesNotMatch(
  avatarRefusedCopy.body,
  /เติมเครดิต|ตรวจสอบ API Key|เครดิตไม่เพียงพอ/,
  "an avatar the provider refused is not a credit or key problem",
);
assert.match(avatarRefusedCopy.body, /เลือก Avatar ใหม่|ปิด Avatar/);

// A definitive provider refusal can still have a pending Hero reservation refund.
// Its copy must not promise either provider billing or a completed Hero refund.
const avatarRefundPendingCopy = failureViewCopy(
  classifyFailure(videoJob({
    currentStep: "avatar",
    errorProvider: "heygen",
    errorCode: "HEYGEN_AVATAR_NOT_FOUND",
    errorMessage: null,
    reservationRefundPending: true,
  })),
  videoJob({
    currentStep: "avatar",
    errorProvider: "heygen",
    errorCode: "HEYGEN_AVATAR_NOT_FOUND",
    errorMessage: null,
    reservationRefundPending: true,
  }),
  false,
);
assert.doesNotMatch(
  avatarRefundPendingCopy.body,
  /หยุดก่อนใช้เครดิต HeyGen|คืนนาทีเรนเดอร์ของ Hero ให้แล้ว/,
  "a pending reservation refund must not be presented as a completed financial outcome",
);

const invalidKeyMessage = "HeyGen returned HTTP 401: invalid api key";
const invalidKeyJob = videoJob({
  currentStep: "avatar",
  errorProvider: "heygen",
  errorCode: "invalid_key",
  errorMessage: invalidKeyMessage,
});
assert.equal(classifyFailure(invalidKeyJob), "provider-key");
const invalidKeyCopy = failureViewCopy(classifyFailure(invalidKeyJob), invalidKeyJob, false);
assertCustomerSafe(invalidKeyCopy, invalidKeyMessage);
assert.match(invalidKeyCopy.heading, /เชื่อมต่อ HeyGen/);
assert.match(invalidKeyCopy.body, /Settings/);

const heroOutputMessage = "Hero AI Image สร้างไม่ครบ 1 ฉาก ระบบคืนเครดิตภาพของงานนี้แล้ว";
const heroOutputJob = videoJob({
  currentStep: "stock",
  errorCode: "HERO_IMAGE_OUTPUT_FAILED",
  errorMessage: heroOutputMessage,
});
assert.equal(classifyFailure(heroOutputJob), "hero-image-transient");
const heroOutputCopy = failureViewCopy(classifyFailure(heroOutputJob), heroOutputJob, false);
assert.notEqual(heroOutputCopy.body, heroOutputMessage);
assert.match(heroOutputCopy.heading, /ภาพ AI/);
assert.match(heroOutputCopy.body, /ไม่ถูกคิด|ถูกคืน/);
assert.match(heroOutputCopy.body, /ลองเรนเดอร์ใหม่/);

const contentPreflightMessage =
  "ผลวิเคราะห์แนวภาพยังไม่สมบูรณ์หลังลองแก้อัตโนมัติ กรุณาลองใหม่อีกครั้ง";
const contentPreflightJob = videoJob({
  currentStep: "captions",
  errorCode: "CONTENT_PREFLIGHT_INVALID_ANALYSIS",
  errorMessage: contentPreflightMessage,
});
assert.equal(classifyFailure(contentPreflightJob), "content-preflight");
const contentPreflightCopy = failureViewCopy(
  classifyFailure(contentPreflightJob),
  contentPreflightJob,
  false,
);
assertCustomerSafe(contentPreflightCopy, contentPreflightMessage);
assert.equal(contentPreflightCopy.heading, "วิเคราะห์แนวภาพไม่สำเร็จ");
assert.match(contentPreflightCopy.body, /แนวภาพ/);
assert.doesNotMatch(contentPreflightCopy.body, /คำบรรยาย|ซับ/);

const narrativeMismatchMessage = "ข้อมูลฉากไม่ตรงกับเนื้อหาที่เสียงพูดจริง — กรุณาเตรียมแนวภาพใหม่";
const narrativeMismatchJob = videoJob({
  currentStep: "captions",
  errorMessage: narrativeMismatchMessage,
});
assert.equal(classifyFailure(narrativeMismatchJob), "script-narrative-mismatch");
const narrativeMismatchCopy = failureViewCopy(
  classifyFailure(narrativeMismatchJob),
  narrativeMismatchJob,
  false,
);
assertCustomerSafe(narrativeMismatchCopy, narrativeMismatchMessage);
assert.match(narrativeMismatchCopy.heading, /สคริปต์|บทพูด|แผนภาพ/);
assert.match(narrativeMismatchCopy.body, /พากย์|บทพูด/);
assert.doesNotMatch(narrativeMismatchCopy.body, /คำบรรยาย|ซับ/);
assert.equal(
  classifyFailure(videoJob({
    currentStep: "captions",
    errorCode: "CONTENT_PREFLIGHT_NARRATIVE_MISMATCH",
    errorMessage: narrativeMismatchMessage,
  })),
  "script-narrative-mismatch",
);

const jobsRoute = fs.readFileSync("src/app/api/videos/jobs/route.ts", "utf8");
const renderRoute = fs.readFileSync("src/app/api/videos/render/route.ts", "utf8");
assert.match(jobsRoute, /RENDER_MAINTENANCE_CUSTOMER_MESSAGE/);
assert.match(renderRoute, /RENDER_MAINTENANCE_CUSTOMER_MESSAGE/);
assert.match(
  fs.readFileSync("src/app/api/[transport]/route.ts", "utf8"),
  /RENDER_MAINTENANCE_CUSTOMER_MESSAGE/,
);
assert.match(
  fs.readFileSync("src/lib/render-deploy-drain.ts", "utf8"),
  /ระบบเรนเดอร์กำลังปรับปรุงชั่วคราว กรุณาลองใหม่/,
);

for (const [currentStep, expectedHeading] of [
  ["tts", "สร้างเสียงพากย์ไม่สำเร็จ"],
  ["captions", "สร้างคำบรรยายไม่สำเร็จ"],
  ["stock", "เตรียมภาพประกอบไม่สำเร็จ"],
  ["render", "ประกอบวิดีโอไม่สำเร็จ"],
  ["avatar", "สร้าง Avatar ไม่สำเร็จ"],
  ["burn", "ส่งออกวิดีโอไม่สำเร็จ"],
] as const) {
  const raw = `internal ${currentStep} provider_failed HTTP 503`;
  const job = videoJob({ currentStep, errorMessage: raw });
  const copy = failureViewCopy(classifyFailure(job), job, currentStep === "burn");
  assertCustomerSafe(copy, raw);
  assert.equal(copy.heading, expectedHeading);
}

// HERO-25: the managed AI-audio ceiling (TTS/transcribe spend) is a different pool
// from the render-minute/clip quota "plan-quota" already covers. Before this fix
// QUOTA_AI_AUDIO fell through to the generic "tts" copy, which tells the customer to
// retry and check their OWN API key/quota — wrong and misleading for a managed-ceiling
// refusal the customer cannot self-service by retrying.
const aiAudioQuotaMessage = "ใช้เสียง AI (สร้างเสียง/ถอดเสียง) ครบเพดานรอบนี้แล้ว (Business: 160 นาที/30 วัน)";
const aiAudioQuotaJob = videoJob({
  currentStep: "tts",
  errorCode: "QUOTA_AI_AUDIO",
  errorMessage: aiAudioQuotaMessage,
});
assert.equal(classifyFailure(aiAudioQuotaJob), "ai-audio-quota");
const aiAudioQuotaCopy = failureViewCopy(classifyFailure(aiAudioQuotaJob), aiAudioQuotaJob, false);
assertCustomerSafe(aiAudioQuotaCopy, aiAudioQuotaMessage);
assert.match(aiAudioQuotaCopy.heading, /โควต้าเสียง AI/);
assert.match(aiAudioQuotaCopy.body, /เสียง AI|เพดาน/);
assert.doesNotMatch(
  aiAudioQuotaCopy.body,
  /ลองใหม่อีกครั้ง หากใช้ API Key ส่วนตัว/,
  "a managed-ceiling refusal must not show the generic tts copy that blames the customer's own key",
);
assert.match(aiAudioQuotaCopy.body, /อัปเกรด|เครดิต|รอบถัดไป/);

const rateMessage = "RunPod RATE_LIMITED HTTP 429 internal provider response";
const rateJob = videoJob({ currentStep: "stock", errorCode: "RATE_LIMITED", errorMessage: rateMessage });
assertCustomerSafe(failureViewCopy(classifyFailure(rateJob), rateJob, false), rateMessage);

const poll = mapHeygenPollResponse({
  httpStatus: 200,
  body: {
    code: 100,
    data: {
      status: "failed",
      error: {
        code: "MOVIO_PAYMENT_INSUFFICIENT_CREDIT",
        message: "Insufficient credit. This operation requires 'api' credits.",
      },
    },
  },
});
assert.equal(poll.status, "failed");
assert.equal(poll.error?.code, "insufficient_credit");
assert.equal(poll.error?.message, "เครดิต HeyGen ไม่เพียงพอ");
assert.doesNotMatch(poll.errorMsg ?? "", DEV_TEXT);

assert.equal(
  customerGenerationErrorCopy({
    kind: "image",
    provider: "runpod",
    errorCode: "OUTPUT_INVALID",
    chargeState: "refunded",
    creditCost: 2,
  }),
  "สร้างภาพรอบนี้ไม่สำเร็จ ระบบคืนเครดิตหรือสิทธิ์ของงานนี้แล้ว — กดลองใหม่ได้",
);

assert.equal(
  customerApiErrorMessage(
    { error: "MOVIO_PAYMENT_INSUFFICIENT_CREDIT: HTTP 402 Insufficient credit" },
    "สร้าง Avatar ไม่สำเร็จ กรุณาลองใหม่",
  ),
  "สร้าง Avatar ไม่สำเร็จ กรุณาลองใหม่",
);
assert.equal(
  customerApiErrorMessage(
    { userAction: "เติมเครดิตในบัญชี HeyGen แล้วลองใหม่", error: "provider_failed HTTP 402" },
    "fallback",
  ),
  "เติมเครดิตในบัญชี HeyGen แล้วลองใหม่",
);

// A page that shows the server's sentence as it is: a Thai one, and nothing out of the machine behind it.
for (const sentence of [
  "ใส่ภาพไม่สำเร็จ ลองใหม่อีกครั้ง",
  "สร้าง Hero AI Image ไม่สำเร็จ ระบบคืนเครดิตแล้ว กรุณาลองใหม่อีกครั้ง",
  "กรุณาโหลด Editor ใหม่ แล้วกด Apply อีกครั้ง",
  "คลิปยาวเกิน 60 วินาทีของแผน Free อัปเกรดเป็น Pro เพื่อทำคลิปยาวขึ้น",
  "ภาพ B-roll จาก Pexels/Pixabay ใช้ไม่ได้ เปลี่ยนภาพแล้วลองใหม่ (ช่วงที่ 3)",
]) {
  assert.equal(customerSentence(sentence), sentence);
  assert.equal(customerSentence({ message: sentence }), sentence);
}
for (const words of [
  "เรนเดอร์วิดีโอไม่สำเร็จ (render_unknown): ffmpeg exited with code 1",
  "เรนเดอร์วิดีโอไม่สำเร็จ (timeout)",
  "เรนเดอร์วิดีโอไม่สำเร็จ: Applied Scene Reroll no longer matches its generation job",
  "อัปโหลดไม่สำเร็จ: sourceJobId",
  "โหลดภาพไม่สำเร็จ https://example.com/a.jpg",
  "เรนเดอร์ไม่สำเร็จ {\"ok\":false}",
  "Render failed", "", null, undefined, { error: "internal_error" },
]) assert.equal(customerSentence(words), null, String(words));

const aiStudio = fs.readFileSync("src/app/(dashboard)/ai-studio/page.tsx", "utf8");
assert.doesNotMatch(aiStudio, />\{job\.errorMessage\}<\/p>/, "AI Studio must not render durable diagnostic text directly");
assert.match(aiStudio, /customerGenerationErrorCopy\(job\)/, "AI Studio must use the customer-safe copy helper");

const previewRecovery = fs.readFileSync("src/app/(dashboard)/brands/_components/preview-recovery.ts", "utf8");
assert.doesNotMatch(previewRecovery, /value\.message \|\| value\.error/, "Brand Preview must not trust API text directly");
assert.match(previewRecovery, /customerApiErrorMessage/, "Brand Preview must filter API copy at its browser boundary");

const postEditor = fs.readFileSync("src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts", "utf8");
assert.doesNotMatch(postEditor, /throw new Error\(p\.errorMessage \?\?/, "B-roll updates must not echo VideoJob diagnostics");
assert.match(postEditor, /customerApiErrorMessage/, "B-roll updates must filter API and job failures");

// HERO-120: B-roll stock swap errors must show clear Thai customer copy for disabled/throttled
// managed stock and never leak raw HTTP status codes or diagnostic payloads.
const missingStockMsg = brollWindowSearchErrorMessage(400, { error: "missing_key" });
assert.match(missingStockMsg, /คลังสต็อก/);
assert.doesNotMatch(missingStockMsg, DEV_TEXT);
assert.equal(brollWindowSearchErrorNeedsApiKeys({ error: "missing_key" }), true);

const rateLimitedStockMsg = brollWindowSearchErrorMessage(429, { error: "managed_stock_rate_limited" });
assert.match(rateLimitedStockMsg, /โควต้าชั่วคราว|รอสักครู่/);
assert.doesNotMatch(rateLimitedStockMsg, DEV_TEXT);
assert.equal(brollWindowSearchErrorNeedsApiKeys({ error: "managed_stock_rate_limited" }), true);

const monthlyStockMsg = brollWindowSearchErrorMessage(429, { error: "managed_stock_budget_exceeded" });
assert.match(monthlyStockMsg, /ประจำเดือน/);
assert.doesNotMatch(monthlyStockMsg, DEV_TEXT);
assert.equal(brollWindowSearchErrorNeedsApiKeys({ error: "managed_stock_budget_exceeded" }), true);

const sanitizedSearchMsg = brollWindowSearchErrorMessage(502, { message: "provider_failed HTTP 502 upstream" });
assert.doesNotMatch(sanitizedSearchMsg, DEV_TEXT);
assert.match(sanitizedSearchMsg, /ค้นหาคลิปสต็อกไม่สำเร็จ/);

const sanitizedSelectMsg = brollWindowSelectErrorMessage(502, { message: "provider_failed HTTP 502" });
assert.doesNotMatch(sanitizedSelectMsg, DEV_TEXT);
assert.match(sanitizedSelectMsg, /เปลี่ยนคลิปไม่สำเร็จ/);

const brollInspector = fs.readFileSync("src/app/(dashboard)/video-editor/_v2/BrollWindowInspector.tsx", "utf8");
assert.match(brollInspector, /brollWindowSearchErrorMessage/, "B-roll search must format errors through the customer-safe helper");
assert.match(brollInspector, /brollWindowSelectErrorMessage/, "B-roll select must format errors through the customer-safe helper");

console.log("verify-customer-error-copy: ALL PASS");
