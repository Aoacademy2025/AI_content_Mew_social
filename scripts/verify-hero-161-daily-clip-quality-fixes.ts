#!/usr/bin/env tsx
/**
 * HERO-161 Verification Harness (2026-12-07 Daily Clip Quality Fixes):
 * 1. `isExportCreatorCaptionTextEdit` tags Post-Phase creator caption text edits with
 *    `creatorEdited: true` on export `subtitle_quality_report` telemetry so daily audits
 *    exclude creator edits from `text_mismatch` defects while preserving ADR 0056
 *    `output.subtitleQa` warning trails and unedited `text_mismatch` detection.
 * 2. `shouldPromoteAppliedAcousticPartial` promotes >=90% CTC-verified clips with interior
 *    natural-pause spans <=2.5s (<=12% of clip, <=15% total uncertain share) while still
 *    rejecting edge-unbounded, <90%, or high-share uncertain spans.
 * 3. `buildNarrativeAlignedBrollWindows` eliminates sub-second flash windows (0.03s–0.9s)
 *    via surplus neighbor borrowing while preserving window count and [0, audioEndMs].
 * 4. `enforceMotionOverrideWindowMinHoldMs` & `applyStyleCommunityWindowOverridesToBgVideos`
 *    prefer keeping neighbor B-roll holds >=2.5s before dipping toward 2.0s.
 * 5. `dedupeBrollBgVideos` falls back to a non-adjacent `usablePool` clip with a fresh
 *    non-overlapping `clipOffset` slice when the repeated clip itself is too short.
 * 6. Thai loanword seed (`เมนต์`) prevents ICU mid-word split (`เมน | ต์`).
 * 7. Daily clip quality audit excludes BYOK `"quota"` from system failure rate and
 *    excludes bespoke `stockSource: "kie-image"` runs from stock Vision Rerank denominator.
 */

import "./register-server-only-node.mjs";
import {
  buildNarrativeAlignedBrollWindows,
  dedupeBrollBgVideos,
} from "../src/lib/broll-windows";
import {
  isExportCreatorCaptionTextEdit,
  shouldPromoteAppliedAcousticPartial,
} from "../src/lib/mcp/orchestrator";
import { validateSubtitleQuality } from "../src/lib/mcp/subtitle-quality";
import {
  aggregatePipelineJobMetrics,
  aggregateTelemetryMetrics,
  isUserConfigFailureErrorCode,
  lintClipSample,
} from "../src/lib/ops-clip-quality-audit";
import {
  applyStyleCommunityWindowOverridesToBgVideos,
  enforceMotionOverrideWindowMinHoldMs,
} from "../src/lib/style-community-window-overrides";
import { THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { tokenizeWords } from "../src/lib/tts-timing";

let passed = 0;
function check(name: string, condition: boolean, detail?: string): void {
  if (!condition) {
    throw new Error(`FAIL: ${name}${detail ? ` (${detail})` : ""}`);
  }
  passed += 1;
  console.log(`  PASS: ${name}`);
}

async function main(): Promise<void> {
  console.log("=== HERO-161 Daily Clip Quality Fixes Verification ===\n");

  console.log("[1] Export Creator-Edit Detection & Audit Telemetry Filtering (ADR 0056)");
  {
    const previewFullText = "สวัสดีครับวันนี้เรามีเทคนิคใหม่มาฝาก";
    const previewCaptions = [
      { text: "สวัสดีครับ", startMs: 0, endMs: 1200 },
      { text: "วันนี้เรามีเทคนิคใหม่มาฝาก", startMs: 1200, endMs: 3600 },
    ];
    const editedCaptions = [
      { text: "สวัสดีค่ะ", startMs: 0, endMs: 1200 },
      { text: "วันนี้มีทริคเด็ดมาฝาก", startMs: 1200, endMs: 3600 },
    ];

    check(
      "isExportCreatorCaptionTextEdit returns true for Post-Phase creator caption edits",
      isExportCreatorCaptionTextEdit({
        sourceMode: "broll-rerender",
        sourceTimingSource: "provider_alignment",
        subtitlesVisible: true,
        previewCaptions,
        finalCaptions: editedCaptions,
        hasExplicitCaptionSource: true,
      }) === true,
    );

    const corruptedUneditedCaptions = [
      { text: "สวัสดีครับ", startMs: 0, endMs: 1200 },
    ];
    check(
      "isExportCreatorCaptionTextEdit returns false for unedited exports",
      isExportCreatorCaptionTextEdit({
        sourceMode: "create",
        sourceTimingSource: "provider_alignment",
        subtitlesVisible: true,
        previewCaptions: corruptedUneditedCaptions,
        finalCaptions: corruptedUneditedCaptions,
        hasExplicitCaptionSource: true,
      }) === false,
    );

    // ADR 0056: output.subtitleQa still records warning/text_mismatch against Narration Master
    const editedQa = validateSubtitleQuality({
      script: previewFullText,
      captions: editedCaptions,
      audioDurationMs: 3600,
      timingSource: "provider_alignment",
    });
    check(
      "ADR 0056 preserved: validateSubtitleQuality still emits warning/text_mismatch against Narration Master",
      editedQa.status === "warning" && editedQa.code === "text_mismatch",
      JSON.stringify(editedQa),
    );

    const { subtitleSync } = aggregateTelemetryMetrics([
      { name: "subtitle_quality_report", status: "text_mismatch", creatorEdited: true },
      { name: "subtitle_quality_report", status: "text_mismatch", creatorEdited: false },
    ]);
    check(
      "aggregateTelemetryMetrics excludes creatorEdited=true export text_mismatch while counting unedited mismatches",
      subtitleSync.qualityReportCounts.text_mismatch === 1 && subtitleSync.qualityReportTotal === 1,
      JSON.stringify(subtitleSync),
    );
  }

  console.log("\n[2] Acoustic Partial CTC Promotion (Natural-Pause Interior Spans)");
  {
    // Production Job A: 112/118 (94.9%), 35s clip, one 1.72s interior pause (4.9% of clip, 9.5% total)
    check(
      "Promotes 94.9% CTC-verified 35s clip with 1.72s interior pause",
      shouldPromoteAppliedAcousticPartial(
        {
          status: "partial",
          applied: true,
          verifiedWordCount: 112,
          totalWordCount: 118,
          uncertainRanges: [
            { startMs: 7783, endMs: 7983 },
            { startMs: 15083, endMs: 16803 },
            { startMs: 23983, endMs: 24743 },
            { startMs: 25903, endMs: 26243 },
            { startMs: 32743, endMs: 33043 },
          ],
        },
        35_004,
      ) === true,
    );

    // Production Job B: 127/134 (94.8%), 56s clip, max 1.96s interior pause (3.5% of clip, 11.5% total)
    check(
      "Promotes 94.8% CTC-verified 56s clip with 1.96s interior pause",
      shouldPromoteAppliedAcousticPartial(
        {
          status: "partial",
          applied: true,
          verifiedWordCount: 127,
          totalWordCount: 134,
          uncertainRanges: [
            { startMs: 6103, endMs: 7603 },
            { startMs: 11663, endMs: 11903 },
            { startMs: 21403, endMs: 22303 },
            { startMs: 22343, endMs: 24203 },
            { startMs: 28983, endMs: 30943 },
          ],
        },
        56_000,
      ) === true,
    );

    // Still rejects 2s gap in short 10s clip (20% > 12% single-span share)
    check(
      "Rejects 2.0s uncertain span in 10s clip (exceeds 12% single-span share)",
      shouldPromoteAppliedAcousticPartial(
        {
          status: "partial",
          applied: true,
          verifiedWordCount: 19,
          totalWordCount: 20,
          uncertainRanges: [{ startMs: 2000, endMs: 4000 }],
        },
        10_000,
      ) === false,
    );

    // Still rejects >15% total uncertain duration even if each span <=2.5s
    check(
      "Rejects clip whose total uncertain duration exceeds 15% of audio",
      shouldPromoteAppliedAcousticPartial(
        {
          status: "partial",
          applied: true,
          verifiedWordCount: 95,
          totalWordCount: 100,
          uncertainRanges: [
            { startMs: 2000, endMs: 4000 },
            { startMs: 6000, endMs: 8000 },
            { startMs: 12000, endMs: 14000 },
          ],
        },
        30_000,
      ) === false,
    );

    // Still rejects edge-unbounded span
    check(
      "Rejects edge-unbounded uncertain span (startMs=0)",
      shouldPromoteAppliedAcousticPartial(
        {
          status: "partial",
          applied: true,
          verifiedWordCount: 98,
          totalWordCount: 100,
          uncertainRanges: [{ startMs: 0, endMs: 400 }],
        },
        35_000,
      ) === false,
    );
  }

  console.log("\n[3] Narrative-Aligned B-Roll Flash-Frame Rebalancing");
  {
    const narrativeWindows = [
      "เปิดเรื่องยาวๆ แบบมีรายละเอียดครบถ้วน",
      "สั้น",
      "นิด",
      "เนื้อหาหลักอธิบายต่อยาวๆ เพื่อให้เข้าใจชัดเจนขึ้นมาก",
    ];
    const spokenText = narrativeWindows.join(" ");
    const tokens = tokenizeWords(spokenText);
    // Simulate clustered timestamps that previously collapsed windows 1 & 2 into 30ms–70ms flashes
    const audioEndMs = 20_000;
    const words = tokens.map((t, idx) => {
      const ratio = idx / Math.max(1, tokens.length);
      let startMs: number;
      if (t.word === "สั้น") startMs = 8_000;
      else if (t.word === "นิด") startMs = 8_030;
      else if (t.startChar > spokenText.indexOf("เนื้อหาหลัก") - 1) startMs = 8_100 + Math.round(ratio * 10_000);
      else startMs = Math.round(ratio * 7_500);
      return {
        ...t,
        startMs,
        endMs: Math.min(audioEndMs, startMs + 300),
      };
    });
    const captions = [
      { text: narrativeWindows[0], startMs: 0, endMs: 8000 },
      { text: `${narrativeWindows[1]} ${narrativeWindows[2]}`, startMs: 8000, endMs: 8100 },
      { text: narrativeWindows[3], startMs: 8100, endMs: audioEndMs },
    ];
    const rebalanced = buildNarrativeAlignedBrollWindows({
      captions,
      words,
      spokenText,
      narrativeWindows,
      audioEndMs,
    });
    check("buildNarrativeAlignedBrollWindows returns all 4 windows", rebalanced?.length === 4);
    const durations = (rebalanced ?? []).map((w) => w.endMs - w.startMs);
    check(
      "Rebalanced narrative windows eliminate sub-2.5s flash frames and preserve [0, 20000]",
      rebalanced !== null
        && rebalanced[0].startMs === 0
        && rebalanced[rebalanced.length - 1].endMs === audioEndMs
        && durations.every((d) => d >= 2_500),
      `durations=${JSON.stringify(durations)}`,
    );
  }

  console.log("\n[4] Motion Override Neighbor Hold Pacing Floor (2.5s Preferred)");
  {
    const overrides = {
      "1": {
        motionTemplate: {
          templateId: "bento.glass-metrics",
          title: "Metrics",
        },
      },
    };
    const windows = [
      { startMs: 0, endMs: 4000 },
      { startMs: 4000, endMs: 6000 },
      { startMs: 6000, endMs: 10000 },
    ];
    const held = enforceMotionOverrideWindowMinHoldMs(windows, overrides, 10_000);
    const d0 = held[0].endMs - held[0].startMs;
    const d1 = held[1].endMs - held[1].startMs;
    const d2 = held[2].endMs - held[2].startMs;
    check(
      "Motion override expands to 4.2s while keeping BOTH neighbors >= 2.5s",
      d1 >= 4_200 && d0 >= 2_500 && d2 >= 2_500 && held[2].endMs === 10_000,
      `d0=${d0}, d1=${d1}, d2=${d2}`,
    );

    const bgHeld = applyStyleCommunityWindowOverridesToBgVideos(
      [
        { src: "/api/stocks/a.mp4", start: 0, end: 4.0 },
        { src: "/api/stocks/b.mp4", start: 4.0, end: 6.0 },
        { src: "/api/stocks/c.mp4", start: 6.0, end: 10.0 },
      ],
      overrides,
    );
    const bgD0 = Number(bgHeld[0].end) - Number(bgHeld[0].start);
    const bgD1 = Number(bgHeld[1].end) - Number(bgHeld[1].start);
    const bgD2 = Number(bgHeld[2].end) - Number(bgHeld[2].start);
    check(
      "applyStyleCommunityWindowOverridesToBgVideos keeps neighbors >= 2.5s when surplus exists",
      bgD1 >= 4.0 && bgD0 >= 2.5 && bgD2 >= 2.5,
      `bgD0=${bgD0}, bgD1=${bgD1}, bgD2=${bgD2}`,
    );
  }

  console.log("\n[5] Pool-Wide Non-Overlapping clipOffset Dedupe");
  {
    // s0 is only 5.5s (too short for a second non-overlapping 2.6s slice),
    // s1 is 15s (has plenty of unplayed duration after 3.4s),
    // s2 repeats s0 and there are 0 unused clips left in stockPool.
    const stockPool = [
      { keyword: "k0", localUrl: "/api/stocks/short0.mp4", videoUrl: "/api/stocks/short0.mp4", duration: 5.5, provider: "pexels" as const },
      { keyword: "k1", localUrl: "/api/stocks/long1.mp4", videoUrl: "/api/stocks/long1.mp4", duration: 15, provider: "pexels" as const },
      { keyword: "k2", localUrl: "/api/stocks/long2.mp4", videoUrl: "/api/stocks/long2.mp4", duration: 15, provider: "pexels" as const },
    ];
    const segments = [
      { src: "/api/stocks/short0.mp4", start: 0, end: 3.5, clipOffset: 0, clipDuration: 5.5, provider: "pexels" as const },
      { src: "/api/stocks/long1.mp4", start: 3.5, end: 7.0, clipOffset: 0, clipDuration: 15, provider: "pexels" as const },
      { src: "/api/stocks/long2.mp4", start: 7.0, end: 10.0, clipOffset: 0, clipDuration: 15, provider: "pexels" as const },
      // Duplicate of short0 (non-adjacent to long1, adjacent to long2)
      { src: "/api/stocks/short0.mp4", start: 10.0, end: 12.6, clipOffset: 0, clipDuration: 5.5, provider: "pexels" as const },
    ];
    const deduped = dedupeBrollBgVideos(segments, stockPool, { fps: 30 });
    check(
      "dedupeBrollBgVideos swaps short repeated clip to non-adjacent long pool clip with fresh clipOffset",
      deduped[3].src === "/api/stocks/long1.mp4" && Number(deduped[3].clipOffset) >= 3.5,
      JSON.stringify(deduped[3]),
    );
    const lint = lintClipSample({
      clipAnonId: "clip_pool_offset_test",
      config: { bgVideos: deduped },
    });
    check(
      "lintClipSample reports 0 broll_repeated_asset after pool clipOffset swap",
      lint.defects.filter((d) => d.code === "broll_repeated_asset").length === 0,
      JSON.stringify(lint.defects),
    );
  }

  console.log("\n[6] Thai Loanword Seed (`เมนต์`)");
  {
    check("THAI_LOANWORDS includes เมนต์", THAI_LOANWORDS.includes("เมนต์"));
    const tokens = tokenizeWords("ฝากเมนต์คุยกันใต้คลิปได้เลย").map((t) => t.word);
    check(
      "tokenizeWords keeps เมนต์ intact without splitting into เมน | ต์",
      tokens.includes("เมนต์") && !tokens.includes("ต์"),
      `tokens=${JSON.stringify(tokens)}`,
    );
  }

  console.log("\n[7] Audit Signal Accuracy (BYOK `quota` & `kie-image` Vision Rerank Denominator)");
  {
    check("isUserConfigFailureErrorCode recognizes BYOK quota", isUserConfigFailureErrorCode("quota") === true);
    check(
      "isUserConfigFailureErrorCode keeps real platform error HERO_IMAGE_OUTPUT_FAILED as platform failure",
      isUserConfigFailureErrorCode("HERO_IMAGE_OUTPUT_FAILED") === false,
    );

    const now = Date.now();
    const pipe = aggregatePipelineJobMetrics([
      { id: "c1", type: "create", status: "done", createdAt: now - 5000, startedAt: now - 5000, finishedAt: now - 1000 },
      { id: "c2", type: "create", status: "failed", errorCode: "quota", createdAt: now - 4000 },
    ]);
    check(
      "BYOK quota failure is counted in exportUserConfigFailed and excluded from exportFailureRatePct",
      pipe.exportUserConfigFailed === 1 && pipe.exportFailed === 0 && pipe.exportFailureRatePct === 0,
      JSON.stringify(pipe),
    );

    const { brollTelemetry } = aggregateTelemetryMetrics([
      {
        name: "fetch_stock_server_done",
        status: "done",
        stockSource: "both",
        resolvedSource: "Pexels+Pixabay",
        visionRankingUsed: true,
        availableAssetCount: 10,
        distinctAssetCount: 10,
      },
      {
        name: "fetch_stock_server_done",
        status: "done",
        stockSource: "kie-image",
        resolvedSource: "Hero AI Image (isolated RunPod Z-Image)",
        visionRankingUsed: false,
        availableAssetCount: 15,
        distinctAssetCount: 15,
      },
    ]);
    check(
      "kie-image bespoke AI runs do not dilute stock visionRerankRatePct (1/1 stock = 100%)",
      brollTelemetry.fetchStockRuns === 2 && brollTelemetry.visionRerankRatePct === 100,
      JSON.stringify(brollTelemetry),
    );
  }

  console.log(`\nALL ${passed} HERO-161 CHECKS PASSED!`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
