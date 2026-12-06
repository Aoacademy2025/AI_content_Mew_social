import assert from "node:assert/strict";
import {
  AI_IMAGE_MODELS,
  DEFAULT_HERO_IMAGE_MODEL_ID,
  isHeroImageModelId,
  resolveHeroImageModelDefinition,
  resolveHeroImageModelId,
} from "../src/lib/ai-image-policy";
import { isAiImageQuoteCostSafe, quoteAiImageModel } from "../src/lib/ai-image-cost-policy";
import {
  isTrustedRunpodTemporaryUrl,
  publicQwenImageProviderInput,
} from "../src/lib/runpod-image-contract";
import { aiImageCostBucket } from "../src/lib/ai-image-ledger-report";

// 1. Default Hero AI Image model is qwen-image-2512, with instant env rollback to z-image-turbo.
assert.equal(DEFAULT_HERO_IMAGE_MODEL_ID, "qwen-image-2512");
assert.equal(resolveHeroImageModelId({}), "qwen-image-2512");
assert.equal(resolveHeroImageModelId({ HERO_IMAGE_MODEL_ID: "z-image-turbo" }), "z-image-turbo");
assert.equal(resolveHeroImageModelId({ HERO_IMAGE_MODEL_ID: "unknown-model" }), "qwen-image-2512");
assert.equal(isHeroImageModelId("qwen-image-2512"), true);
assert.equal(isHeroImageModelId("z-image-turbo"), true);
assert.equal(isHeroImageModelId("gpt-image-2"), false);

// 2. Qwen-Image-2512 catalog definition & 2-credit cost safety ($0.02 = ฿0.72 <= ฿0.90 target).
const qwen = resolveHeroImageModelDefinition({});
assert.equal(qwen.id, "qwen-image-2512");
assert.equal(qwen.provider, "runpod");
assert.equal(qwen.providerModel, "qwen-image-t2i");
assert.equal(qwen.runpodProtocol, "public-qwen-image");
assert.equal(qwen.endpointDefault, "qwen-image-t2i");
assert.equal(qwen.estimatedCostUsdMicros, 20_000);
assert.equal(qwen.negativePromptDelivery, "ignored");

const quote = quoteAiImageModel(qwen, qwen.estimatedCostUsdMicros);
assert.equal(quote.credits, 2);
assert.equal(isAiImageQuoteCostSafe(quote), true, "Qwen-Image-2512 at $0.02 must pass 2cr cost-safety policy");

// 3. RunPod Public Qwen-Image payload contract.
assert.deepEqual(
  publicQwenImageProviderInput({ prompt: "Thai cafe morning", width: 768, height: 1344, seed: 42 }),
  {
    prompt: "Thai cafe morning",
    size: "768*1344",
    seed: 42,
    output_format: "jpeg",
    enable_safety_checker: true,
  },
);
assert.equal(
  publicQwenImageProviderInput({ prompt: "x", width: 1024, height: 1024, seed: 1 }).size,
  "1024*1024",
);
assert.equal(
  publicQwenImageProviderInput({ prompt: "x", width: 1344, height: 768, seed: 1 }).size,
  "1344*768",
);

// 4. Ledger attribution maps both qwen-image-2512 and z-image-turbo into hero1k.
assert.equal(aiImageCostBucket({ model: "qwen-image-2512", delta: -2 }), "hero1k");
assert.equal(aiImageCostBucket({ model: "qwen-image-t2i", delta: -2 }), "hero1k");
assert.equal(aiImageCostBucket({ model: "z-image-turbo", delta: -2 }), "hero1k");

// 5. Z-Image Turbo stays in catalog for instant rollback.
assert.ok(AI_IMAGE_MODELS.some((m) => m.id === "z-image-turbo"));

// 6. Trusted RunPod temporary URLs cover both Z-Image (image.runpod.ai) and Qwen-Image T2I CDN (cloudfront.net/output/*).
assert.equal(
  isTrustedRunpodTemporaryUrl(new URL("https://image.runpod.ai/job/output.png")),
  true,
);
assert.equal(
  isTrustedRunpodTemporaryUrl(new URL("https://d2h7xmz5gqybh9.cloudfront.net/output/6305ebc5-f074-44fc-ad03-b7e32a446d99.jpeg")),
  true,
);
assert.equal(
  isTrustedRunpodTemporaryUrl(new URL("https://evil.example.com/output/a.jpeg")),
  false,
);
assert.equal(
  isTrustedRunpodTemporaryUrl(new URL("http://image.runpod.ai/job/output.png")),
  false,
);
assert.equal(
  isTrustedRunpodTemporaryUrl(new URL("https://abc123.cloudfront.net/not-output/evil.png")),
  false,
);

console.log("verify-qwen-hero-image: ALL PASS");
