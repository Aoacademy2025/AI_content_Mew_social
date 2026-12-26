#!/usr/bin/env tsx
/**
 * HERO-217 regression verification (Daily audit 2026-12-26):
 *   1. MCP export Card Line Budget parity (`src/lib/mcp/pending-edit-draft.ts`,
 *      `src/lib/mcp/edit-tools.ts`, `src/lib/mcp/rerender-chain.ts`):
 *      - `toBurnConfig` enforces `enforceV2ExportCardLineBudget` at the active `draft.cardLen`
 *        and `draft.subtitleConfig.fontSize` so edited/long cards never leak over-budget
 *        popups into `subtitleOverlayConfig.keywordPopups` (matching Web V2 export / HERO-214).
 *      - `toEditorSnapshotDraft(draft, base.preview)` returns matching budgeted captions and
 *        propagated per-card `captionOverrides` so `editSnapshot.captions` matches burned popups.
 *      - Cards already within budget remain untouched.
 *      - `edit-tools.ts` (`export_video`) and `rerender-chain.ts` pass `state.base.preview`
 *        into `toEditorSnapshotDraft` and derive `exportSceneCount` from the budgeted snapshot.
 *   2. Manual B-roll window stock pick observability (`src/lib/ops-clip-quality-audit.ts`):
 *      - Manual per-window picks from `POST /api/videos/broll-window/select`
 *        (`stock-<userId>-window-(pexels|pixabay)-<hash>.mp4` or `selectionReason: "manual-window-select"`)
 *        bypass the automated stock ranker, so they do not mark `evidence.brollQuality = false`
 *        or collapse the daily Scorecard `Composite Overall` to `unknown`.
 *      - Regular automated stock clips without `relevanceScore` still keep `brollQuality` false.
 *      - Pacing and structural checks still apply to manual window stock picks.
 *   3. SSH audit retry resilience (`scripts/ops-daily-clip-quality-audit.ts`):
 *      - Default `SSH_AUDIT_MAX_ATTEMPTS` is 4 with increasing backoff `[500, 1500, 3000]`.
 *      - Recovers from 3 consecutive transient SSH/SQLite lock errors; fails fast on deterministic SQL errors.
 *   4. Verified Thai loanword seeds (`src/lib/thai-loanwords.ts`):
 *      - `คราฟต์`, `เฮลิคอปเตอร์`, `กิออน`, `ชิโจ`, `ซันเนนซากะ`, `ยาซากะ` are seeded in
 *        `THAI_LOANWORDS`, kept whole by `tokenizeWords` in Thai phrase context, and no longer
 *        spawn broken ICU fragment candidates in `extractSanitizedLoanwordCandidates`.
 */
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_V2_SUB,
  type V2Caption,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { fitsCardLineBudget } from "../src/lib/card-line-budget";
import {
  toBurnConfig,
  toEditorSnapshotDraft,
  type PendingEditDraft,
} from "../src/lib/mcp/pending-edit-draft";
import {
  computeQualityScorecard,
  extractSanitizedLoanwordCandidates,
  lintClipSamples,
  type ClipAuditSample,
  type Layer1QuantitativeMetrics,
} from "../src/lib/ops-clip-quality-audit";
import { THAI_LOANWORDS } from "../src/lib/thai-loanwords";
import { tokenizeWords } from "../src/lib/tts-timing";
import {
  SSH_AUDIT_MAX_ATTEMPTS,
  isRetryableSshAuditError,
  runWithSshAuditRetry,
} from "./ops-daily-clip-quality-audit";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed += 1;
    console.log(`  PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function makePendingDraft(captions: V2Caption[], overrides: PendingEditDraft["captionOverrides"] = {}): PendingEditDraft {
  return {
    captions,
    originalCaptions: captions,
    cardLen: "3",
    subtitleConfig: {
      ...DEFAULT_V2_SUB,
      preset: "bold-shadow",
      fontSize: 64,
    },
    captionOverrides: overrides,
    tailHoldMs: 0,
  };
}

function main() {
  console.log("[1] MCP export Card Line Budget parity (toBurnConfig + toEditorSnapshotDraft)");
  {
    const overBudgetText = "ทำไมการวางแผนการเงินระยะยาวถึงช่วยลดความเสี่ยงได้มากกว่าที่คิด";
    const fittingText = "สรุปสั้นๆ";
    const captions: V2Caption[] = [
      { text: fittingText, startMs: 0, endMs: 1200, tag: "hook" },
      { text: overBudgetText, startMs: 1200, endMs: 4200, tag: "body" },
      { text: "จบคลิปนี้", startMs: 4200, endMs: 5400, tag: "cta" },
    ];
    const draft = makePendingDraft(captions, {
      1: { textColor: "#FFE600", accentColor: "#FF3B30" },
    });
    const preview = {
      audioDurationMs: 5500,
      fullText: `${fittingText} ${overBudgetText} จบคลิปนี้`,
      words: [],
      captions,
      config: {},
    } as never;

    const burn = toBurnConfig(draft, { videoUrl: "/api/renders/base.mp4", preview });
    const popups = burn.keywordPopups ?? [];
    const allPopupsFit = popups.length > captions.length
      && popups.every((p) => fitsCardLineBudget(p.text, "3", 64) && !p.text.includes("\n"));
    check(
      "1a. toBurnConfig splits over-budget MCP draft captions to fit 1-line cardLen=3 budget at fontSize=64",
      allPopupsFit,
      `popupCount=${popups.length} texts=${JSON.stringify(popups.map((p) => p.text))}`,
    );

    const middlePopups = popups.slice(1, -1);
    check(
      "1b. toBurnConfig preserves per-card captionOverrides across split child popups",
      middlePopups.length >= 2 && middlePopups.every((p) => p.color === "#FFE600" && p.accentColor === "#FF3B30"),
      `middleColors=${JSON.stringify(middlePopups.map((p) => ({ color: p.color, accent: p.accentColor })))}`,
    );

    const snapshot = toEditorSnapshotDraft(draft, preview);
    check(
      "1c. toEditorSnapshotDraft(draft, preview) matches budgeted popup count and propagates captionOverrides",
      snapshot.captions.length === popups.length
        && snapshot.captions.every((c) => fitsCardLineBudget(c.text, "3", 64))
        && snapshot.captionOverrides[1]?.textColor === "#FFE600"
        && snapshot.captionOverrides[2]?.textColor === "#FFE600",
      `snapshotCaps=${snapshot.captions.length} popupCount=${popups.length} ovKeys=${JSON.stringify(Object.keys(snapshot.captionOverrides))}`,
    );

    const fitOnlyDraft = makePendingDraft([
      { text: "เปิดเรื่องให้ชัด", startMs: 0, endMs: 1400, tag: "hook" },
      { text: "จบครบในคลิปเดียว", startMs: 1400, endMs: 3000, tag: "cta" },
    ]);
    const fitBurn = toBurnConfig(fitOnlyDraft, {
      videoUrl: "/api/renders/base.mp4",
      preview: { audioDurationMs: 3000, fullText: "เปิดเรื่องให้ชัด จบครบในคลิปเดียว", words: [], captions: fitOnlyDraft.captions, config: {} } as never,
    });
    check(
      "1d. toBurnConfig leaves already-fitting captions untouched",
      (fitBurn.keywordPopups?.length ?? 0) === 2,
      `popupCount=${fitBurn.keywordPopups?.length}`,
    );

    const editToolsSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/mcp/edit-tools.ts"), "utf8");
    const rerenderChainSrc = fs.readFileSync(path.resolve(process.cwd(), "src/lib/mcp/rerender-chain.ts"), "utf8");
    check(
      "1e. edit-tools.ts passes state.base.preview to toEditorSnapshotDraft and uses snapshot caption count",
      editToolsSrc.includes("toEditorSnapshotDraft(state.draft, state.base.preview)")
        && editToolsSrc.includes("exportSceneCount: editorSnapshot.captions.length"),
    );
    check(
      "1f. rerender-chain.ts passes state.base.preview to toEditorSnapshotDraft and uses snapshot caption count",
      rerenderChainSrc.includes("toEditorSnapshotDraft(state.draft, state.base.preview)")
        && rerenderChainSrc.includes("exportSceneCount: editorSnapshot.captions.length"),
    );
  }

  console.log("[2] Manual B-roll window stock pick observability in audit linter");
  {
    const manualWindowClip: ClipAuditSample = {
      rawId: "hero-217-manual-window-clip",
      fps: 30,
      subtitleCardMode: "sentence",
      subtitleSize: 64,
      audioDurationMs: 12000,
      renderConfig: {
        durationInFrames: 360,
        bgmVolume: 0,
        headlineHook: null,
        subtitleHighlightKeywords: false,
        subtitleStatCards: false,
        sfxMode: "none",
        keywordPopups: [
          { text: "เปิดคลิปสั้นๆ", start: 0, end: 90, size: 64 },
          { text: "เปลี่ยนภาพด้วยตัวเอง", start: 90, end: 180, size: 64 },
          { text: "ภาพคมชัดทั้งเรื่อง", start: 180, end: 270, size: 64 },
          { text: "จบครบในคลิปเดียว", start: 270, end: 360, size: 64 },
        ],
        bgVideos: [
          { src: "http://127.0.0.1:3000/api/stocks/broll-upload-abc12345-6437-4058-8747-deadbeef.mp4", start: 0, end: 3 },
          { src: "http://127.0.0.1:3000/api/stocks/stock-user4cx8f-window-pexels-bdc3c51ae540991a.mp4", start: 3, end: 6 },
          { src: "http://127.0.0.1:3000/api/stocks/stock-user4cx8f-window-pixabay-0123456789abcdef.mp4", start: 6, end: 9 },
          { src: "http://127.0.0.1:3000/api/stocks/custom-pick.mp4", selectionReason: "manual-window-select", start: 9, end: 12 },
        ],
      },
    };
    const manualSummary = lintClipSamples([manualWindowClip]);
    const manualRes = manualSummary.clipResults[0];
    check(
      "2a. manual window stock picks (pexels/pixabay filename & selectionReason) satisfy evidence.brollQuality with 0 defects",
      manualRes?.evidence?.brollQuality === true && (manualRes?.defects.length ?? -1) === 0,
      JSON.stringify({ evidence: manualRes?.evidence, defects: manualRes?.defects }),
    );

    const layer1: Layer1QuantitativeMetrics = {
      northStarLatest: {
        snapshotDate: "2026-12-26",
        activeRecurringPayers: 13,
        activePayingCustomers: 33,
        activeCreators: 13,
        monthlyCreators: 5,
        annualCreators: 8,
        videoCreators: 12,
        scriptCreators: 2,
        imageCreators: 8,
      },
      northStarPrior: {
        snapshotDate: "2026-12-25",
        activeRecurringPayers: 13,
        activePayingCustomers: 33,
        activeCreators: 13,
        monthlyCreators: 5,
        annualCreators: 8,
        videoCreators: 12,
        scriptCreators: 2,
        imageCreators: 8,
      },
      supportTickets: { openCount: 1, openLast24hCount: 1, bySeverity: {}, byCategory: {} },
      pipeline: {
        totalJobs: 10,
        doneJobs: 10,
        failedJobs: 0,
        canceledJobs: 0,
        inFlightJobs: 0,
        exportTotal: 10,
        exportDone: 10,
        exportFailed: 0,
        exportUserConfigFailed: 0,
        exportByokProviderFailed: 0,
        exportCompletionRatePct: 100,
        exportFailureRatePct: 0,
        renderLatencyP50Ms: 40000,
        renderLatencyP95Ms: 75000,
        renderLatencySampleCount: 10,
        timing: {
          queue: { eligibleJobs: 10, sampleCount: 10, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 1000, p95Ms: 3000 },
          processing: { eligibleJobs: 10, sampleCount: 10, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 40000, p95Ms: 75000 },
          endToEnd: { eligibleJobs: 10, sampleCount: 10, missingCount: 0, invalidCount: 0, coveragePct: 100, targetMet: true, p50Ms: 41000, p95Ms: 78000 },
        },
      },
      subtitleSync: {
        acousticTotal: 5,
        acousticApplied: 5,
        acousticAligned: 5,
        acousticFailed: 0,
        acousticTimeout: 0,
        acousticDisagreementMedianMs: 120,
        acousticDisagreementMaxMs: 400,
        verificationTotal: 5,
        verificationAligned: 5,
        verificationTimeout: 0,
        verificationFailed: 0,
        verificationMedianDeltaMs: 150,
        verificationMaxDeltaMs: 450,
        qualityReportTotal: 0,
        qualityReportCounts: { text_mismatch: 0, unverified_alignment: 0, card_exceeds_line_budget: 0, other: 0 },
      },
      brollTelemetry: {
        fetchStockRuns: 4,
        fetchStockErrors: 0,
        visionRerankUsedCount: 4,
        visionRerankFailedCount: 0,
        visionRerankEligibleRuns: 4,
        visionRerankRatePct: 100,
        availableAssetTotal: 40,
        distinctAssetTotal: 40,
        dedupeRatio: 1,
        noCandidateKeywordsTotal: 0,
        forcedFallbackTotal: 0,
        normalizeSampleCount: 4,
        normalizeEvidenceComplete: true,
        normalizeP50Ms: 0,
        normalizeP95Ms: 4000,
        normalizeAvgMs: 1000,
        normalizeRanCount: 1,
        normalizeSkippedCount: 39,
        normalizeFailedCount: 0,
      },
      viralPolish: manualSummary.viralPolish,
      unavailableSources: [],
    };
    const scorecard = computeQualityScorecard(layer1, manualSummary);
    check(
      "2b. computeQualityScorecard produces numeric brollQuality and overallScore (not unknown) for manual window clips",
      scorecard.pillars.brollQuality !== null && scorecard.overallScore !== null && scorecard.grade !== "unknown",
      JSON.stringify(scorecard),
    );

    const unscoredAutoStock = lintClipSamples([
      {
        rawId: "hero-217-unscored-auto-stock",
        fps: 30,
        renderConfig: {
          durationInFrames: 90,
          bgVideos: [
            { src: "http://127.0.0.1:3000/api/stocks/stock-user4cx8f-pexels-998877.mp4", start: 0, end: 3 },
          ],
        },
      },
    ]);
    check(
      "2c. regular automated stock clip without relevanceScore still marks evidence.brollQuality = false",
      unscoredAutoStock.clipResults[0]?.evidence?.brollQuality === false,
    );

    const slowManualWindow = lintClipSamples([
      {
        rawId: "hero-217-slow-manual-window",
        fps: 30,
        renderConfig: {
          durationInFrames: 240,
          bgVideos: [
            { src: "http://127.0.0.1:3000/api/stocks/stock-user4cx8f-window-pexels-bdc3c51ae540991a.mp4", start: 0, end: 8 },
          ],
        },
      },
    ]);
    check(
      "2d. manual window stock pick still enforces B-roll pacing checks (8s flags broll_pacing_out_of_range)",
      slowManualWindow.clipResults[0]?.evidence?.brollQuality === true
        && slowManualWindow.clipResults[0]?.defects.some((d) => d.code === "broll_pacing_out_of_range"),
    );
  }

  console.log("[3] SSH audit retry resilience");
  {
    check("3a. SSH_AUDIT_MAX_ATTEMPTS is raised to 4", SSH_AUDIT_MAX_ATTEMPTS === 4, `got ${SSH_AUDIT_MAX_ATTEMPTS}`);

    const delays: number[] = [];
    let calls = 0;
    const recovered = runWithSshAuditRetry(
      () => {
        calls += 1;
        if (calls < 4) throw new Error("OperationalError: database is locked");
        return "ok-on-4th";
      },
      undefined,
      (ms) => delays.push(ms),
    );
    check(
      "3b. default runWithSshAuditRetry recovers on attempt 4 with increasing backoff [500, 1500, 3000]",
      recovered === "ok-on-4th"
        && calls === 4
        && delays.length === 3
        && delays[0] === 500
        && delays[1] === 1500
        && delays[2] === 3000,
      `calls=${calls} delays=${JSON.stringify(delays)}`,
    );

    let detCalls = 0;
    let detThrew = false;
    try {
      runWithSshAuditRetry(
        () => {
          detCalls += 1;
          throw new Error("OperationalError: no such column: secret");
        },
        undefined,
        () => {},
      );
    } catch {
      detThrew = true;
    }
    check(
      "3c. deterministic SQL error still fails immediately on attempt 1",
      detThrew && detCalls === 1 && !isRetryableSshAuditError(new Error("OperationalError: no such column: secret")),
    );
  }

  console.log("[4] Verified Thai loanword seeds (2026-12-26 ICU audit)");
  {
    const seeded = ["คราฟต์", "เฮลิคอปเตอร์", "กิออน", "ชิโจ", "ซันเนนซากะ", "ยาซากะ"] as const;
    for (const term of seeded) {
      check(`4a. THAI_LOANWORDS includes "${term}"`, THAI_LOANWORDS.includes(term));
    }

    const contexts: Array<[string, string]> = [
      ["คราฟต์", "เดินชมงานคราฟต์สวยๆ"],
      ["เฮลิคอปเตอร์", "ขึ้นไปดูเฮลิคอปเตอร์เยอะๆเลย"],
      ["กิออน", "เดินต่อจากกิออนไปวัด"],
      ["ชิโจ", "เดินถนนชิโจช่วงเย็น"],
      ["ซันเนนซากะ", "แวะถ่ายรูปซันเนนซากะ"],
      ["ยาซากะ", "ไหว้ศาลเจ้ายาซากะตอนเช้า"],
    ];
    for (const [term, phrase] of contexts) {
      const toks = tokenizeWords(phrase).map((t) => t.word);
      check(
        `4b. tokenizeWords keeps "${term}" whole in "${phrase}"`,
        toks.includes(term),
        `got=${toks.join("|")}`,
      );
    }

    const auditClips: ClipAuditSample[] = [
      {
        rawId: "hero-217-loanword-clip-1",
        fps: 30,
        renderConfig: {
          keywordPopups: [
            { text: "เดินชมงานคราฟต์สวยๆ แล้วขึ้นไปดูเฮลิคอปเตอร์เยอะๆ", start: 0, end: 90 },
            { text: "เริ่มเดินจากกิออน ผ่านถนนชิโจ ไปซันเนนซากะ และศาลเจ้ายาซากะ", start: 90, end: 180 },
          ],
        },
      },
    ];
    const candidates = extractSanitizedLoanwordCandidates(auditClips);
    const leaked = ["เตอร์เยอะๆ", "ลิคอป", "คอปเต", "ดูเฮลิ", "งานคราฟต์", "จากกิออน", "เจ้ายาซา", "ชิโจ", "ซันเนนซา"];
    const foundLeaks = candidates.filter((c) => leaked.includes(c.candidate)).map((c) => c.candidate);
    check(
      "4c. extractSanitizedLoanwordCandidates emits zero broken fragments for seeded terms",
      foundLeaks.length === 0,
      `foundLeaks=${JSON.stringify(foundLeaks)} allCandidates=${JSON.stringify(candidates.map((c) => c.candidate))}`,
    );
  }

  console.log(`\nHERO-217 verification complete: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
