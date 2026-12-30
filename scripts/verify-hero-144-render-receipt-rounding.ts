// Verification for HERO-144: client/server Render Receipt minute-rounding parity
// and graceful 409 render_receipt_changed recovery UX.
// Run: npx tsx scripts/verify-hero-144-render-receipt-rounding.ts

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
  estimateClipSecV2,
  estimateScriptMeteredMinutes,
  estimateScriptPacedDurationSec,
} from "../src/app/(dashboard)/video-editor/_v2/estimate";
import * as estimateModule from "../src/app/(dashboard)/video-editor/_v2/estimate";
import { buildReceipt, type ReceiptInput } from "../src/app/(dashboard)/video-editor/_v2/receipt";
import { RenderReceiptDialog } from "../src/app/(dashboard)/video-editor/_v2/RenderReceiptDialog";
import * as brollSourceModule from "../src/app/(dashboard)/video-editor/_v2/broll-source";
import * as createJobBodyModule from "../src/app/(dashboard)/video-editor/_v2/create-job-body";
import * as exportEditStateModule from "../src/app/(dashboard)/video-editor/_v2/export-edit-state";
import * as failureViewModule from "../src/app/(dashboard)/video-editor/_v2/failure-view";
import type { V2Project } from "../src/app/(dashboard)/video-editor/_v2/useV2Project";
import * as avatarDurationModule from "../src/lib/avatar-duration";
import * as automixPlanModule from "../src/lib/automix-plan";
import * as brandVisualPinAdmissionModule from "../src/lib/brand-visual-pin-admission";
import * as brollFillYourselfModule from "../src/lib/broll-fill-yourself";
import * as brollPreferencesModule from "../src/lib/broll-preferences";
import * as brollWindowStyleModule from "../src/lib/broll-window-style";
import * as cutawayPlanModule from "../src/lib/cutaway-plan";
import { EDITOR_DEFAULT_DRAFT } from "../src/lib/editor-default-draft";
import * as firstClipPathModule from "../src/lib/first-clip-path";
import * as geminiVoiceStylesModule from "../src/lib/gemini-voice-styles";
import * as editorStylePresetContract from "../src/lib/editor-style-preset-contract";
import * as orchestratorSteps from "../src/lib/mcp/orchestrator-steps";
import * as headlineHookModule from "../src/lib/headline-hook";
import * as lookModule from "../src/lib/look";
import * as mcpChainKeyModule from "../src/lib/mcp/chain-key";
import { minutesFromSeconds } from "../src/lib/minute-round";
import * as minuteRoundModule from "../src/lib/minute-round";
import * as motionBrollCatalogModule from "../src/lib/motion-broll-catalog";
import * as presenterTightenModule from "../src/lib/presenter-tighten";
import * as providerErrorsModule from "../src/lib/provider-errors";
import * as quotaErrorModule from "../src/lib/quota-error";
import * as renderPlanPreflightModule from "../src/lib/render-plan-preflight";
import * as sceneContentPolicyModule from "../src/lib/scene-content-policy";
import * as storyDirectorPlannerModule from "../src/lib/story-director-planner";
import * as stylePackCatalogModule from "../src/lib/style-pack-catalog";
import * as stylePackSnapshotModule from "../src/lib/style-pack-snapshot";
import * as styleCommunityWindowOverridesModule from "../src/lib/style-community-window-overrides";
import * as transitionSfxModule from "../src/lib/transition-sfx";
import { estimatePacedDurationSeconds } from "../src/lib/tts-pace";
import * as ttsPaceModule from "../src/lib/tts-pace";
import {
  legacyVideoJobKeyPrefix,
  resolveLegacyVideoJobAttemptKey,
} from "../src/lib/video-job-idempotency";

const baseReceiptInput: ReceiptInput = {
  estSec: 60,
  remainingMinutes: 10,
  totalMinutes: 30,
  usesAi: false,
  presetWeights: { video: 1, photo: 0, ai: 0 },
  perImageCredits: 2,
  creditBalance: 100,
  minuteCreditRate: 2,
  hasAvatar: false,
};

/**
 * Build a deterministic synthetic Thai + English script with exact character/word counts.
 * Zero customer content — purely synthetic syllable + token blocks.
 */
function buildSyntheticMixedScript(thaiChars: number, engTokens: number): string {
  // "กขคงจฉ" has 6 Thai characters in [U+0E00..U+0E7F] and zero whitespace.
  const thaiAlphabet = "กขคงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ";
  let thaiBlock = "";
  for (let i = 0; i < thaiChars; i++) {
    thaiBlock += thaiAlphabet[i % thaiAlphabet.length];
  }
  const tokens: string[] = [];
  for (let i = 0; i < engTokens; i++) {
    tokens.push(i % 2 === 0 ? `step${i + 1}` : `${100 + i}`);
  }
  if (thaiBlock && tokens.length > 0) return `${thaiBlock} ${tokens.join(" ")}`;
  return thaiBlock || tokens.join(" ");
}

/**
 * Build a synthetic script targeting a specific base duration in seconds at ~0.09s/char resolution.
 */
function buildScriptForBaseSec(targetBaseSec: number): string {
  // Combine Thai chars (1/11s = 0.0909s each) + 0..10 English tokens (0.4s each)
  // to hit dense fractional second offsets around half-minute boundaries.
  let bestScript = "ก";
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let eng = 0; eng <= 10; eng++) {
    const remSec = Math.max(0, targetBaseSec - eng / 2.5);
    const thai = Math.max(eng === 0 ? 1 : 0, Math.round(remSec * 11));
    const actual = thai / 11 + eng / 2.5;
    const diff = Math.abs(actual - targetBaseSec);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestScript = buildSyntheticMixedScript(thai, eng);
    }
  }
  return bestScript;
}

function canonicalRuntimeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalRuntimeValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, child]) => child !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, child]) => [k, canonicalRuntimeValue(child)]),
    );
  }
  return value;
}

function runtimeRequestFingerprint(
  operation: "preview" | "export" | "broll-rerender",
  rawBody: Record<string, unknown>,
): string {
  const body = { ...rawBody };
  delete body.idempotencyKey;
  return createHash("sha256")
    .update(JSON.stringify(canonicalRuntimeValue({ version: 1, operation, body })), "utf8")
    .digest("hex");
}

// Compile the REAL POST /api/videos/jobs route against the REAL estimate + minute-round + tts-pace modules.
const jobsRoutePath = "src/app/api/videos/jobs/route.ts";
const jobsRouteCompiled = ts.transpileModule(readFileSync(jobsRoutePath, "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  },
  fileName: jobsRoutePath,
}).outputText;

async function invokeRealJobsPostRoute(body: Record<string, unknown>) {
  const prevCreditsLive = process.env.CREDITS_LIVE;
  const prevMinuteQuota = process.env.MINUTE_QUOTA;
  process.env.CREDITS_LIVE = "1";
  process.env.MINUTE_QUOTA = "1";

  const createCalls: Array<{ idempotencyKey?: string; options: Record<string, unknown> }> = [];
  class KeyRequiredError extends Error {}
  class BrandAssetError extends Error {
    code = "brand_error";
    status = 400;
  }
  class RenderDeployDrainError extends Error {}
  class VideoJobFundingError extends Error {
    remainingMinutes = 0;
  }

  const requireMock = (specifier: string): unknown => {
    if (specifier === "next/server") {
      return {
        NextResponse: {
          json: (payload: unknown, init: { status?: number } = {}) =>
            new Response(JSON.stringify(payload), {
              status: init.status ?? 200,
              headers: { "Content-Type": "application/json" },
            }),
        },
      };
    }
    if (specifier === "@/lib/clerk-auth") {
      return {
        getCurrentUser: async () => ({
          id: "test-user-hero-144",
          role: "USER",
          plan: "PRO",
          ttsProvider: "gemini",
          pexelsKey: "pexels-test-key",
          pixabayKey: null,
          elevenlabsKey: null,
          elevenlabsVoiceId: null,
        }),
      };
    }
    // REAL modules under test — zero stubs on the estimation/rounding pipeline!
    if (specifier === "@/app/(dashboard)/video-editor/_v2/estimate") return estimateModule;
    if (specifier === "@/lib/minute-limits") return minuteRoundModule;
    if (specifier === "@/lib/tts-pace") return ttsPaceModule;
    if (specifier === "@/lib/avatar-duration") return avatarDurationModule;

    if (specifier === "@/lib/video-job-idempotency") {
      return {
        fingerprintVideoJobRequest: async (
          kind: "preview" | "export" | "broll-rerender",
          reqBody: Record<string, unknown>,
        ) => runtimeRequestFingerprint(kind, reqBody),
        videoJobOperationKind: () => "preview",
        legacyVideoJobKeyPrefix,
        resolveLegacyVideoJobAttemptKey,
      };
    }
    if (specifier === "@/lib/prisma") {
      return {
        prisma: {
          videoJob: {
            count: async () => 0,
            findFirst: async () => null,
            findMany: async () => [],
            findUnique: async () => null,
          },
          editorProject: { updateMany: async () => ({ count: 1 }) },
        },
      };
    }
    if (specifier === "@/lib/mcp/video-job") {
      return {
        createVideoJob: async (
          _userId: string,
          _jobInput: unknown,
          idempotencyKey: string | undefined,
          options: Record<string, unknown> = {},
        ) => {
          createCalls.push({ idempotencyKey, options });
          return { id: "hero-144-created-job", status: "queued" };
        },
        VideoJobFundingError,
        VIDEO_JOB_INFLIGHT_STATUSES: ["queued", "processing", "waiting_provider", "waiting_import"],
      };
    }
    if (specifier === "@/lib/usage-limits") return { checkClipQuota: async () => ({ allowed: true }) };
    if (specifier === "@/lib/gemini-key") return { resolveGeminiKey: () => ({ key: "k", mode: "byok" }), KeyRequiredError };
    if (specifier === "@/lib/key-crypto") return { decryptKey: (v: string) => v };
    if (specifier === "@/lib/key-preflight") {
      return {
        preflightElevenLabs: async () => null,
        preflightStockProviders: async () => ({ providers: ["pexels"], block: null }),
        stockVideoProvidersMayBeUsed: () => false,
      };
    }
    if (specifier === "@/lib/heygen-readiness") {
      return { checkHeygenReadiness: async () => null, toHeygenBlockedResponse: () => ({}) };
    }
    if (specifier === "@/lib/heygen-own-avatars") return { getHeyGenOwnAvatars: async () => ({ avatars: [] }) };
    if (specifier === "@/lib/heygen-avatar-engine") {
      return {
        HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE: "incompatible",
        HEYGEN_ENGINE_UNKNOWN_MESSAGE: "unknown",
        heygenLookEngineCompatibility: () => "compatible",
      };
    }
    if (specifier === "@/lib/mcp/avatar-steps") return { resolveAvatarRequest: () => ({ kind: "none" }) };
    if (specifier === "@/lib/avatar-preset") return { getAvatarPreset: async () => null, resolveAvatarLayout: () => null };
    if (specifier === "@/lib/kie-image-guards") return { resolveKieImageAccess: () => ({ canUseKieImages: false }) };
    if (specifier === "@/lib/automix-weights") return { parseAutoMixWeights: () => null };
    if (specifier === "@/lib/automix-plan") return automixPlanModule;
    if (specifier === "@/lib/cutaway-plan") return cutawayPlanModule;
    if (specifier === "@/lib/broll-preferences") return brollPreferencesModule;
    if (specifier === "@/lib/editor-projects") {
      return { assertEditorProjectOwner: async (_u: string, pid: string) => pid };
    }
    if (specifier === "@/lib/brand-assets.server") return { BrandAssetError };
    if (specifier === "@/lib/brand-profile-library.server") {
      return { BrandProfileLibraryError: class BrandProfileLibraryError extends Error {} };
    }
    if (specifier === "@/lib/editor-export-enqueue") {
      return { enqueueBrollRerender: async () => ({ ok: true }), enqueueEditorExport: async () => ({ ok: true }) };
    }
    if (specifier === "@/lib/mcp/pending-edit-draft") return { MAX_PENDING_EDIT_REVISION: 2_147_483_646 };
    if (specifier === "@/lib/render-deploy-drain") {
      return {
        assertRenderEnqueueOpen: async () => undefined,
        RenderDeployDrainError,
        RENDER_MAINTENANCE_CUSTOMER_MESSAGE: "maintenance",
      };
    }
    if (specifier === "@/lib/gemini-voice-styles") return geminiVoiceStylesModule;
    if (specifier === "@/lib/omnivoice") {
      return {
        checkOmniVoiceReady: async () => false,
        isOmniVoiceUserAllowed: () => false,
        isValidOmniVoiceId: () => false,
        OmniVoiceConfigError: class OmniVoiceConfigError extends Error {},
        omnivoiceConfig: () => ({}),
      };
    }
    if (specifier === "@/lib/omnivoice-limits") return { omnivoiceScriptCharCapForPlan: () => 0 };
    if (specifier === "@/lib/render-plan-preflight") return renderPlanPreflightModule;
    if (specifier === "@/lib/ai-spend-limits") {
      return {
        canFundAiAudioOverflowFromWallet: async () => true,
        checkAiAudioCeiling: async () => ({
          allowed: true,
          used: 0,
          ceiling: Number.POSITIVE_INFINITY,
          remaining: Number.POSITIVE_INFINITY,
        }),
      };
    }
    if (specifier === "@/lib/hero-voice-speech") return { prepareHeroVoiceSpeech: () => ({ risks: [] }) };
    if (specifier === "@/lib/internal-ai-access") {
      return {
        HERO_AI_IMAGE_PLAN_REQUIRED_RESPONSE: { status: 403, body: { error: "plan_required" } },
        HERO_AI_IMAGE_ALLOWANCE_EXHAUSTED_RESPONSE: { status: 403, body: { error: "exhausted" } },
        resolveHeroAiImageAccess: async () => ({ canUse: true, reason: "eligible", remainingTrialImages: 0 }),
        isInternalAiBetaEnabledFor: () => false,
        isInternalAiTester: () => false,
      };
    }
    if (specifier === "@/lib/ai-image-policy") return { AI_IMAGE_MODELS: [] };
    if (specifier === "@/lib/quota-error") return quotaErrorModule;
    if (specifier === "@/lib/image-generation-provider.server") return { describeImageOffer: () => null };
    if (specifier === "@/lib/hero-image-route-policy") {
      return { isHeroRunpodRoute: () => false, usesCustomRunpodEndpoint: () => false };
    }
    if (specifier === "@/lib/runpod-image-cost.server") {
      return { getRunpodImageCostSnapshot: async () => ({ admitted: true }) };
    }
    if (specifier === "@/lib/brand-visual-rollout.server") {
      return {
        decideBrandLibraryAccess: () => ({ canUse: false, reason: "disabled" }),
        resolveBrandVisualAccess: async () => ({ canUse: false, reason: "disabled" }),
      };
    }
    if (specifier === "@/lib/brand-visual-pin-admission") return brandVisualPinAdmissionModule;
    if (specifier === "@/lib/project-look.server") {
      return {
        prepareProjectVisualPin: async () => null,
        prepareProjectVisualSnapshotAwaitingPreflight: async () => null,
        prepareUploadProjectVisualSnapshot: async () => null,
        projectHasAdmittedPersistedPin: async () => false,
        projectHasPersistedVisualPin: async () => false,
        ProjectLookError: class ProjectLookError extends Error {
          code = "ERR";
        },
        syncTemplateStylePackLookForRender: async () => false,
      };
    }
    if (specifier === "@/lib/content-preflight.server") {
      return { contentPreflightSourceHash: (kind: string, s: string) => `${kind}:${s}` };
    }
    if (specifier === "@/lib/scene-content-policy") return sceneContentPolicyModule;
    if (specifier === "@/lib/brand-visual-job-acceptance.server") {
      return {
        prepareBrandVisualJobAcceptance: async () => null,
        resolveBrandVisualRenderAccess: () => null,
      };
    }
    if (specifier === "@/lib/first-clip-path.server") {
      return {
        ensureFirstClipProjectSpine: async () => ({ profileId: "p", revisionId: "r" }),
        resolveFirstClipPath: async () => ({ onPath: false, reason: "has_completed_video" }),
      };
    }
    if (specifier === "@/lib/first-clip-path") return firstClipPathModule;
    // The accounts of this harness are customers: no new look, so `startedFrom` never counts.
    if (specifier === "@/lib/studio-look.server") return { canSeeNewLook: () => false };
    if (specifier === "@/lib/managed-stock.server") {
      return { resolveManagedStockAccess: async () => ({ eligible: false }) };
    }
    if (specifier === "@/lib/mcp/chain-key") return mcpChainKeyModule;
    if (specifier === "@/lib/presenter-tighten") return presenterTightenModule;
    if (specifier === "@/lib/broll-window-style") return brollWindowStyleModule;
    if (specifier === "@/lib/style-pack-catalog") return stylePackCatalogModule;
    if (specifier === "@/lib/style-pack-snapshot") return stylePackSnapshotModule;
    if (specifier === "@/lib/transition-sfx") return transitionSfxModule;
    if (specifier === "@/lib/motion-broll-catalog") return motionBrollCatalogModule;
    if (specifier === "@/lib/story-director-planner") return storyDirectorPlannerModule;
    if (specifier === "@/lib/headline-hook") return headlineHookModule;
    if (specifier === "@/lib/look") return lookModule;
    if (specifier === "@/lib/broll-fill-yourself") return brollFillYourselfModule;
    if (specifier === "@/lib/editor-style-preset-contract") return editorStylePresetContract;
    if (specifier === "@/lib/mcp/orchestrator-steps") return orchestratorSteps;
    if (specifier === "@/lib/style-community-window-overrides") return styleCommunityWindowOverridesModule;
    throw new Error(`unhandled jobs route import in HERO-144 test: ${specifier}`);
  };

  try {
    const evaluatedModule = { exports: {} as Record<string, unknown> };
    const factory = new Function("require", "module", "exports", jobsRouteCompiled);
    factory(requireMock, evaluatedModule, evaluatedModule.exports);
    const POST = evaluatedModule.exports.POST as (req: Request) => Promise<Response>;
    const response = await POST(
      new Request("https://example.test/api/videos/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    const responseBody = (await response.json()) as Record<string, unknown>;
    return { status: response.status, body: responseBody, createCalls };
  } finally {
    if (prevCreditsLive === undefined) delete process.env.CREDITS_LIVE;
    else process.env.CREDITS_LIVE = prevCreditsLive;
    if (prevMinuteQuota === undefined) delete process.env.MINUTE_QUOTA;
    else process.env.MINUTE_QUOTA = prevMinuteQuota;
  }
}

// Minimal React hook runner to exercise useV2Job + EditorV2Shell end-to-end on 409 recovery.
type HookSlot =
  | { kind: "state"; value: unknown; setter: (next: unknown) => void }
  | { kind: "ref"; value: { current: unknown } }
  | { kind: "memo"; value: unknown; deps: readonly unknown[] }
  | { kind: "effect"; create: () => void | (() => void); cleanup?: () => void; deps?: readonly unknown[] };

function depsEqual(a?: readonly unknown[], b?: readonly unknown[]): boolean {
  return !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
}

class MiniHookRunner<T> {
  private readonly slots: HookSlot[] = [];
  private readonly pendingEffects = new Set<number>();
  private cursor = 0;
  private dirty = false;
  current!: T;

  constructor(private readonly renderFn: () => T) {}

  readonly react = {
    useState: <V,>(initial: V): [V, (next: V | ((prev: V) => V)) => void] => {
      const idx = this.cursor++;
      let slot = this.slots[idx] as Extract<HookSlot, { kind: "state" }> | undefined;
      if (!slot) {
        slot = {
          kind: "state",
          value: initial,
          setter: (next) => {
            const prev = slot!.value as V;
            slot!.value = typeof next === "function" ? (next as (p: V) => V)(prev) : next;
            this.dirty = true;
          },
        };
        this.slots[idx] = slot;
      }
      return [slot.value as V, slot.setter as (next: V | ((prev: V) => V)) => void];
    },
    useRef: <V,>(initial: V): { current: V } => {
      const idx = this.cursor++;
      let slot = this.slots[idx] as Extract<HookSlot, { kind: "ref" }> | undefined;
      if (!slot) {
        slot = { kind: "ref", value: { current: initial } };
        this.slots[idx] = slot;
      }
      return slot.value as { current: V };
    },
    useCallback: <V,>(cb: V, deps: readonly unknown[]): V => {
      const idx = this.cursor++;
      let slot = this.slots[idx] as Extract<HookSlot, { kind: "memo" }> | undefined;
      if (!slot || !depsEqual(slot.deps, deps)) {
        slot = { kind: "memo", value: cb, deps: [...deps] };
        this.slots[idx] = slot;
      }
      return slot.value as V;
    },
    useEffect: (create: () => void | (() => void), deps?: readonly unknown[]): void => {
      const idx = this.cursor++;
      let slot = this.slots[idx] as Extract<HookSlot, { kind: "effect" }> | undefined;
      if (!slot) {
        slot = { kind: "effect", create, deps: undefined };
        this.slots[idx] = slot;
      }
      slot.create = create;
      if (!depsEqual(slot.deps, deps)) {
        slot.deps = deps ? [...deps] : undefined;
        this.pendingEffects.add(idx);
      }
    },
  };

  mount(): void {
    this.dirty = true;
    this.flush();
  }

  flush(): void {
    let guard = 0;
    while ((this.dirty || this.pendingEffects.size > 0) && guard++ < 50) {
      if (this.dirty) {
        this.dirty = false;
        this.cursor = 0;
        this.current = this.renderFn();
      }
      const pending = [...this.pendingEffects];
      this.pendingEffects.clear();
      for (const idx of pending) {
        const eff = this.slots[idx] as Extract<HookSlot, { kind: "effect" }>;
        eff.cleanup?.();
        eff.cleanup = eff.create() || undefined;
      }
    }
  }
}

type RuntimeNode = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
function collectNodes(root: unknown): RuntimeNode[] {
  const out: RuntimeNode[] = [];
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(visit);
      return;
    }
    if (!v || typeof v !== "object") return;
    const n = v as Partial<RuntimeNode>;
    if ("type" in n && n.props && typeof n.props === "object") {
      out.push(n as RuntimeNode);
      visit(n.props.children);
    }
  };
  visit(root);
  return out;
}

async function verifyUseV2JobAndShellRecovery(): Promise<void> {
  // 1) Verify useV2Job preserves code: "render_receipt_changed" on 409 and releases the stale attempt
  //    so confirming the updated minute count immediately succeeds on the next click.
  const jobSourcePath = "src/app/(dashboard)/video-editor/_v2/useV2Job.ts";
  const jobCompiled = ts.transpileModule(readFileSync(jobSourcePath, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: jobSourcePath,
  }).outputText;

  const postedBodies: Array<Record<string, unknown>> = [];
  const fakeJobReact: Record<string, unknown> = {};
  const jobExports = { exports: {} as Record<string, unknown> };
  const jobProject = {
    projectId: "hero-144-proj",
    projectReady: true,
    projectInitialization: "ready",
    recovery: { status: "none" },
    projectStatus: "draft",
    activeJobId: null,
    activeExportJobId: null,
    previewMediaState: null,
    canRunProjectOperation: () => true,
    mode: "script",
    script: buildScriptForBaseSec(130), // ~130s -> 2 minutes on server
    ttsSpeed: 1,
    clipUrl: "",
    clipDurationSec: 0,
    brollSource: "stock",
    targetClipCount: 0,
    brollRegionPreference: "auto",
    brollVisualStyle: "auto",
    kieModel: "",
    autoMixProviders: [],
    isAdmin: false,
    mixPreset: "free",
    voiceEngine: "gemini",
    geminiVoiceName: "Aoede",
    voiceId: "",
    musicTrack: null,
    musicTrackKind: "system",
    bgmVolume: 0.12,
    useAvatar: false,
    avatarId: "",
    avatarMode: "bookend",
    avatarIntroSecs: 5,
    avatarTailSecs: 5,
  };

  const fetchViaRealRoute = async (url: string, init: Record<string, unknown> = {}) => {
    if (url === "/api/videos/jobs" && init.method === "POST") {
      const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
      postedBodies.push(parsed);
      const res = await invokeRealJobsPostRoute(parsed);
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        async json() {
          return res.body;
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          id: "hero-144-created-job",
          projectId: jobProject.projectId,
          type: "create",
          status: "queued",
          currentStep: null,
          progress: 0,
          errorMessage: null,
        };
      },
    };
  };

  const jobFactory = new Function(
    "require",
    "module",
    "exports",
    "fetch",
    "window",
    "document",
    "setInterval",
    "clearInterval",
    jobCompiled,
  );
  jobFactory(
    (specifier: string): unknown => {
      if (specifier === "react") return fakeJobReact;
      if (specifier === "./create-job-body") return createJobBodyModule;
      if (specifier === "./estimate") return estimateModule;
      if (specifier === "./ExpiredPreviewView") {
        return {
          mediaStateFromJobPoll: (s: unknown, fb: unknown) => s ?? fb,
          previewMediaStateAfterVideoError: (s: unknown) => s,
        };
      }
      if (specifier === "./export-edit-state") return exportEditStateModule;
      if (specifier === "@/lib/video-job-idempotency") {
        return {
          fingerprintVideoJobRequest: async (
            op: "preview" | "export" | "broll-rerender",
            b: Record<string, unknown>,
          ) => runtimeRequestFingerprint(op, b),
        };
      }
      if (specifier === "@/lib/provider-errors") return providerErrorsModule;
      if (specifier === "@/lib/authenticated-fetch") return { authenticatedFetch: fetchViaRealRoute };
      if (specifier === "@/lib/client-polling") {
        return {
          createClientPoller: () => ({ start() {}, stop() {}, wake() {}, isRunning: () => false }),
        };
      }
      if (specifier === "@/lib/quota-error") return quotaErrorModule;
      if (specifier === "@/lib/avatar-duration") return avatarDurationModule;
      if (specifier === "@/lib/heygen-avatar-engine") return { HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE: "incompatible" };
      throw new Error(`unhandled useV2Job import in HERO-144 test: ${specifier}`);
    },
    jobExports,
    jobExports.exports,
    fetchViaRealRoute,
    {
      localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => true,
    },
    { visibilityState: "visible", addEventListener: () => undefined, removeEventListener: () => undefined },
    () => ({}),
    () => undefined,
  );

  const useV2Job = jobExports.exports.useV2Job as (p: typeof jobProject) => {
    job: { phase: string };
    submit: (confirmedMeteredMinutes?: number) => Promise<{
      ok: boolean;
      code?: string;
      message?: string;
    }>;
  };
  const jobRunner = new MiniHookRunner(() => useV2Job(jobProject));
  Object.assign(fakeJobReact, jobRunner.react);
  jobRunner.mount();

  // Submit stale 1-minute receipt against 130s (2-minute) script -> 409 render_receipt_changed
  const staleResult = await jobRunner.current.submit(1);
  jobRunner.flush();
  assert.equal(staleResult.ok, false, "stale 1-minute receipt for 130s script must fail");
  assert.equal(
    staleResult.code,
    "render_receipt_changed",
    "useV2Job must preserve code: 'render_receipt_changed' on HTTP 409",
  );
  assert.equal(
    staleResult.message,
    "ประมาณการคลิปเปลี่ยนแล้ว กรุณาตรวจและยืนยันอีกครั้ง",
    "useV2Job surfaces exact Thai render_receipt_changed guidance",
  );
  assert.equal(jobRunner.current.job.phase, "idle", "job returns to idle after 409 refusal");

  // Confirming again with refreshed 2-minute receipt must build a fresh attempt and succeed!
  const refreshedResult = await jobRunner.current.submit(2);
  jobRunner.flush();
  assert.equal(refreshedResult.ok, true, "re-confirming with refreshed 2-minute receipt succeeds immediately");
  assert.equal(postedBodies.length, 2, "two distinct POST requests were sent");
  assert.equal(postedBodies[0].confirmedMeteredMinutes, 1);
  assert.equal(postedBodies[1].confirmedMeteredMinutes, 2);
  assert.notEqual(
    postedBodies[0].idempotencyKey,
    postedBodies[1].idempotencyKey,
    "409 refusal releases the stale attempt so the refreshed receipt gets a fresh idempotencyKey",
  );

  // 2) Verify EditorV2Shell keeps RenderReceiptDialog open and fires toast.info (not toast.error)
  //    when submit returns { ok: false, code: "render_receipt_changed" }.
  const shellPath = "src/app/(dashboard)/video-editor/_v2/EditorV2Shell.tsx";
  const shellCompiled = ts.transpileModule(readFileSync(shellPath, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
    fileName: shellPath,
  }).outputText;

  const toasts: Array<{ level: string; message: string }> = [];
  const markers = new Map<string, { displayName: string }>();
  const marker = (name: string) => {
    let m = markers.get(name);
    if (!m) {
      m = { displayName: name };
      markers.set(name, m);
    }
    return m;
  };
  const fakeShellReact: Record<string, unknown> = {};
  const shellExports = { exports: {} as Record<string, unknown> };
  const confirmedMinutesLog: number[] = [];
  const shellJobApi = {
    job: {
      phase: "idle",
      jobId: null,
      jobType: null,
      projectId: null,
      currentStep: null,
      progress: 0,
      errorMessage: null,
      output: null,
      mediaState: null,
    },
    submit: async (minutes?: number) => {
      confirmedMinutesLog.push(minutes ?? -1);
      if (minutes === 1) {
        return {
          ok: false,
          code: "render_receipt_changed" as const,
          message: "ประมาณการคลิปเปลี่ยนแล้ว กรุณาตรวจและยืนยันอีกครั้ง",
        };
      }
      shellJobApi.job.phase = "rendering";
      return { ok: true };
    },
    submitExport: async () => ({ ok: true }),
    cancel: async () => ({ ok: true }),
    reset: () => undefined,
    adoptJob: () => undefined,
    resumeJob: () => undefined,
    resumeExportEditSnapshot: () => undefined,
    markPreviewMissing: () => undefined,
  };
  const shellProject = {
    projectId: "shell-hero-144-proj",
    projectReady: true,
    projectInitialization: "ready",
    recovery: { status: "none" },
    canRunProjectOperation: () => true,
    projectTitle: "Test Project",
    setProjectTitle: () => undefined,
    saveStatus: "idle",
    retryProjectSave: () => undefined,
    mode: "script",
    useAvatar: false,
    avatarId: "",
    activeJobId: null,
    activeExportJobId: null,
    latestVideoId: null,
    previewMediaState: null,
    logoOverlay: undefined,
    setLogoOverlay: () => undefined,
    canUseLogoOverlay: false,
    resetProject: async () => null,
    completeArchivedProject: () => true,
    retryProjectBootstrap: () => undefined,
    retryConflictServerRefresh: async () => undefined,
    chooseLocalProjectDraft: async () => undefined,
    chooseServerProjectDraft: () => undefined,
  };
  const jsx = (type: unknown, props: Record<string, unknown> | null) => ({ type, props: props ?? {} });
  const shellFactory = new Function("require", "module", "exports", "fetch", "window", shellCompiled);
  shellFactory(
    function requireMock(specifier: string): unknown {
      if (specifier === "react") return fakeShellReact;
      if (specifier === "@/lib/authenticated-fetch") return { authenticatedFetch: fetchViaRealRoute };
      if (specifier === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: marker("Fragment") };
      if (specifier === "next/link") return { __esModule: true, default: marker("Link") };
      if (specifier === "next/navigation") return { useRouter: () => ({ push: () => undefined }) };
      if (specifier === "./failure-view") return failureViewModule;
      if (specifier === "sonner") {
        return {
          toast: {
            error: (msg: string) => toasts.push({ level: "error", message: String(msg) }),
            info: (msg: string) => toasts.push({ level: "info", message: String(msg) }),
            success: (msg: string) => toasts.push({ level: "success", message: String(msg) }),
            warning: (msg: string) => toasts.push({ level: "warning", message: String(msg) }),
          },
        };
      }
      if (specifier === "lucide-react") return new Proxy({}, { get: (_t, k) => marker(String(k)) });
      if (specifier === "./tokens") {
        return {
          color: new Proxy({}, { get: () => "#000" }),
          font: new Proxy({}, { get: () => "sans-serif" }),
        };
      }
      if (specifier === "./fonts") return { v2FontClass: "font" };
      if (specifier === "./ui") {
        return {
          StepIndicator: marker("StepIndicator"),
          BtnPrimary: marker("BtnPrimary"),
          BtnSecondary: marker("BtnSecondary"),
          BtnGhost: marker("BtnGhost"),
        };
      }
      if (specifier === "@/components/layout/account-menu") return { AccountMenu: marker("AccountMenu") };
      if (specifier === "@/components/layout/poster/studio-help") return { StudioHelp: marker("StudioHelp") };
      if (specifier === "@/components/ui/support-modal") return { SupportModal: marker("SupportModal") };
      if (specifier === "@/components/layout/notification-bell") return { NotificationBell: marker("NotificationBell") };
      if (specifier === "@/components/quota-status") return { QuotaStatus: marker("QuotaStatus") };
      if (specifier === "@/components/ui/api-key-modal") return { ApiKeyModal: marker("ApiKeyModal") };
      if (specifier === "@/components/ui/upgrade-modal") return { UpgradeModal: marker("UpgradeModal") };
      if (specifier === "@/lib/client-telemetry") return { trackEvent: () => undefined };
      if (specifier === "@/lib/quota-error") return quotaErrorModule;
      if (specifier === "@/components/ui/dropdown-menu") {
        return Object.fromEntries(
          [
            "DropdownMenu",
            "DropdownMenuContent",
            "DropdownMenuItem",
            "DropdownMenuLabel",
            "DropdownMenuSeparator",
            "DropdownMenuTrigger",
          ].map((n) => [n, marker(n)]),
        );
      }
      if (specifier === "@/components/ui/alert-dialog") {
        return Object.fromEntries(
          [
            "AlertDialog",
            "AlertDialogAction",
            "AlertDialogCancel",
            "AlertDialogContent",
            "AlertDialogDescription",
            "AlertDialogFooter",
            "AlertDialogHeader",
            "AlertDialogTitle",
          ].map((n) => [n, marker(n)]),
        );
      }
      // The real wiring of project, draft and job, over the stubs below.
      if (specifier === "./use-clip-session") {
        const session = { exports: {} as Record<string, unknown> };
        const source = readFileSync("src/app/(dashboard)/video-editor/_v2/use-clip-session.ts", "utf8");
        new Function("require", "module", "exports", ts.transpileModule(source, {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        }).outputText)(requireMock, session, session.exports);
        return session.exports;
      }
      // Its part for the clip pages (`scripts/verify-clip-session.ts`), which the Shell never runs.
      if ([
        "./usePostPhaseEditor", "./pending-edit-view", "./subtitle-draft-storage", "./subtitle-style",
        "@/lib/ai-picture-orders", "@/lib/broll-playback", "@/lib/credit-costs", "@/lib/mcp/subtitle-quality",
      ].includes(specifier)) return {};
      if (specifier === "@/lib/look") return lookModule;
      if (specifier === "./useV2Project") return { useV2Project: () => shellProject };
      if (specifier === "./useV2Job") return { useV2Job: () => shellJobApi };
      if (specifier === "./usePendingEditDraft") {
        return { usePendingEditDraft: () => ({ pendingEdit: null, reloadPendingEdit: async () => null }) };
      }
      if (specifier === "./Step1Script") return { Step1Script: marker("Step1Script") };
      if (specifier === "./Step2Elements") return { Step2Elements: marker("Step2Elements") };
      if (specifier === "./RenderingScreen") return { RenderingScreen: marker("RenderingScreen") };
      if (specifier === "./NarrationDurationReview") return { NarrationDurationReview: marker("NarrationDurationReview") };
      if (specifier === "./PostPhase") return { PostPhase: marker("PostPhase"), SubtitleQaInlineBanner: marker("SubtitleQaInlineBanner") };
      if (specifier === "./PostPhaseMobile") return { PostPhaseMobile: marker("PostPhaseMobile") };
      if (specifier === "./ExpiredPreviewView") {
        return {
          ExpiredPreviewView: marker("ExpiredPreviewView"),
          prepareExpiredPreviewRerender: () => undefined,
          shouldShowUnavailablePreview: () => false,
        };
      }
      if (specifier === "./export-edit-state") return exportEditStateModule;
      if (specifier === "./broll-source") return brollSourceModule;
      if (specifier === "./RenderReceiptDialog") return { RenderReceiptDialog: marker("RenderReceiptDialog") };
      if (specifier === "./EditorProjectRecoveryDialog") return { EditorProjectRecoveryDialog: marker("EditorProjectRecoveryDialog") };
      if (specifier === "./useEditorDiagnostics") return { useEditorDiagnostics: () => ({}) };
      if (specifier === "./useIsMobile") return { useIsMobile: () => false };
      if (specifier === "../_hooks/useCreditsQuota") return { CREDITS_LIVE_CLIENT: true };
      if (specifier === "./project-menu") {
        return {
          PROJECT_STATUS_FILTER_LABEL: { all: "all" },
          fetchRecentProjectMenu: async () => ({ projects: [], total: 0 }),
          filterProjectMenuItems: (items: unknown[]) => items,
          projectDeleteBlocked: () => false,
          projectMenuDate: () => null,
          projectStatusLabel: (s: string) => s,
          projectMenuAgentLabel: () => null,
        };
      }
      if (specifier === "@/lib/video-export-name") return { resolveVideoDownloadFilename: () => "project.mp4" };
      if (specifier === "@/lib/customer-api-error") return { customerApiErrorMessage: (_p: unknown, fb: string) => fb, customerSentence: () => null };
      if (specifier === "@/lib/use-me") return { fetchMe: async () => ({ firstClipPath: false }) };
      if (specifier === "@/lib/first-clip-path") return firstClipPathModule;
      if (specifier === "@/components/convert/first-clip-exported-view-signal") {
        return { FirstClipExportedViewSignal: marker("FirstClipExportedViewSignal") };
      }
      if (specifier === "@/components/billing/grant-expiry-banner") {
        return { GrantExpiryBanner: marker("GrantExpiryBanner") };
      }
      if (specifier === "@/lib/clip-download-telemetry") return { trackClipDownload: () => undefined };
      if (specifier === "@/lib/first-clip-convert-events") {
        return {
          emitFirstClipExportedView: () => undefined,
          emitFirstClipViewed: () => undefined,
          emitFirstClipRenderActive: () => undefined,
        };
      }
      if (specifier === "@/lib/style-pack-catalog") return { isActiveStylePackId: () => false };
      if (specifier === "@/lib/motion-broll-catalog") return { isMotionThemeId: () => false };
      if (specifier === "@/lib/video-template-apply") return { findFlagshipMotionPreset: () => null };
      if (specifier === "@/lib/social-post-handoff") {
        return {
          HERO_AI_SOCIAL_SCHEDULER_URL: "https://app.heroaiengine.com/?utm_source=hero_studio",
          HERO_AI_VIDEO_HANDOFF_URL: "https://app.heroaiengine.com/studio/video-handoff",
          buildHeroSocialHandoffUrl: () => "https://app.heroaiengine.com/studio/video-handoff",
          buildSocialPostCaptionPack: () => ({ hookLine: "", bodySummary: "", hashtags: [], captionText: "" }),
          buildWeeklySeriesHref: () => "/hero-script",
        };
      }
      if (specifier === "@/lib/first-clip-starter") {
        return { findFirstClipStarter: () => undefined, shouldApplyFirstClipStarterScript: () => false };
      }
      if (specifier === "@/lib/use-dynamic-thai-loanwords") return { useDynamicThaiLoanwords: () => 0 };
      if (specifier === "./use-project-menu") {
        return {
          useProjectMenu: () => ({
            projects: [],
            projectTotal: 0,
            projectsLoading: false,
            projectsError: null,
            reloadProjects: () => undefined,
            projectFilter: "all",
            setProjectFilter: () => undefined,
            visibleProjects: [],
            deleteProject: null,
            setDeleteProject: () => undefined,
            deletingProjectId: null,
            archiveProject: async () => undefined,
          }),
        };
      }
      if (specifier === "@/components/style-community/StyleCommunityDrawer") {
        return { StyleCommunityDrawer: marker("StyleCommunityDrawer") };
      }
      throw new Error(`unhandled EditorV2Shell import in HERO-144 test: ${specifier}`);
    },
    shellExports,
    shellExports.exports,
    async () => ({ ok: true, json: async () => ({ projects: [] }) }),
    { location: { href: "https://example.test/video-editor?ui=v2", assign: () => undefined } },
  );

  const EditorV2Shell = shellExports.exports.EditorV2Shell as () => unknown;
  const shellRunner = new MiniHookRunner(EditorV2Shell);
  Object.assign(fakeShellReact, shellRunner.react);
  shellRunner.mount();
  const findNode = (name: string) => collectNodes(shellRunner.current).find((n) => n.type === marker(name));

  // Advance Step 1 -> Step 2 -> click Render -> open RenderReceiptDialog
  (findNode("Step1Script")!.props.onNext as () => void)();
  shellRunner.flush();
  await (findNode("Step2Elements")!.props.onRender as () => Promise<void>)();
  shellRunner.flush();
  assert.equal(findNode("RenderReceiptDialog")?.props.open, true, "RenderReceiptDialog opens before confirm");

  // First confirm sends stale 1-minute -> receives render_receipt_changed -> dialog STAYS OPEN + toast.info!
  await (findNode("RenderReceiptDialog")!.props.onConfirm as (m: number) => Promise<void>)(1);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  shellRunner.flush();

  const receiptAfter409 = findNode("RenderReceiptDialog");
  assert.equal(
    receiptAfter409?.props.open,
    true,
    "EditorV2Shell keeps RenderReceiptDialog open on 409 render_receipt_changed instead of closing in finally",
  );
  assert.equal(
    receiptAfter409?.props.submitting,
    false,
    "RenderReceiptDialog unlocks buttons so the user can re-confirm in 1 click",
  );
  assert.deepEqual(
    toasts,
    [{ level: "info", message: "ประมาณการคลิปเปลี่ยนแล้ว กรุณาตรวจและยืนยันอีกครั้ง" }],
    "EditorV2Shell shows informational toast.info (never toast.error) on render_receipt_changed",
  );

  // Second confirm on the still-open receipt with refreshed 2-minute count -> succeeds and closes dialog!
  await (receiptAfter409!.props.onConfirm as (m: number) => Promise<void>)(2);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  shellRunner.flush();
  assert.deepEqual(confirmedMinutesLog, [1, 2], "user confirms refreshed receipt in 1 click");
  assert.equal(findNode("RenderReceiptDialog")?.props.open, false, "RenderReceiptDialog closes once submit succeeds");
}

async function main() {
  // ── 1. Exact HERO-144 reproduction: 786 Thai chars + 46 English/number tokens (~903 chars -> 89.8545s) ──
  const reproScript = buildSyntheticMixedScript(786, 46);
  const rawBaseSec = estimateClipSecV2(reproScript);
  assert.ok(
    rawBaseSec >= 89.85 && rawBaseSec < 89.86,
    `repro script raw duration is ~89.8545s (got ${rawBaseSec})`,
  );

  // Demonstrate why the legacy server double-rounding deadlocked:
  const legacyServerRoundedWholeSec = Math.max(
    1,
    Math.round(estimatePacedDurationSeconds(estimateClipSecV2(reproScript.trim()), {}).durationSeconds),
  );
  const legacyServerMinutes = minutesFromSeconds(legacyServerRoundedWholeSec);
  assert.equal(legacyServerRoundedWholeSec, 90, "legacy server rounded 89.85s up to 90 whole seconds first");
  assert.equal(legacyServerMinutes, 2, "legacy server then rounded 90s up to 2 minutes");

  // Verify the fixed canonical estimators + RenderReceiptDialog + POST /api/videos/jobs agree 1 === 1:
  const canonicalPacedSec = estimateScriptPacedDurationSec(reproScript, { ttsSpeed: 1 });
  assert.equal(canonicalPacedSec, 89.85, "canonical paced script duration is 89.85s");
  const clientReceipt = buildReceipt({ ...baseReceiptInput, estSec: canonicalPacedSec });
  assert.equal(clientReceipt.estMinutes, 1, "client buildReceipt quotes 1 minute for 89.85s (nearest minute)");
  assert.equal(estimateScriptMeteredMinutes(reproScript, { ttsSpeed: 1 }), 1, "estimateScriptMeteredMinutes is 1");

  const dialogProject = {
    ...EDITOR_DEFAULT_DRAFT,
    mode: "script",
    script: reproScript,
    ttsSpeed: 1,
    isAdmin: false,
    mixPreset: "free",
    brollSource: "stock",
    targetClipCount: 0,
    useAvatar: false,
    usage: { minutes: { remaining: 10, limit: 30 } },
    plan: "PRO",
  } as unknown as V2Project;
  const dialogHtml = renderToStaticMarkup(
    createElement(RenderReceiptDialog, {
      p: dialogProject,
      open: true,
      submitting: false,
      onConfirm: () => undefined,
      onCancel: () => undefined,
    }),
  );
  assert.match(dialogHtml, /นาทีที่จะใช้ \(ประมาณ\): 1 นาที/, "RenderReceiptDialog renders 1 minute for 89.85s script");

  const routeRepro = await invokeRealJobsPostRoute({
    idempotencyKey: "hero-144-repro-89-85s",
    script: reproScript,
    confirmedMeteredMinutes: clientReceipt.estMinutes,
    voiceProvider: "gemini",
    stockSource: "stock",
    subtitleMode: "sentence",
    subtitlePosition: "bottom",
  });
  assert.equal(
    routeRepro.status,
    200,
    `POST /api/videos/jobs must accept 1-minute receipt at 89.85s (got ${routeRepro.status}: ${JSON.stringify(routeRepro.body)})`,
  );
  assert.equal(routeRepro.createCalls.length, 1, "job created on first confirmation");
  assert.deepEqual(
    routeRepro.createCalls[0].options.funding,
    { meteredMinutes: 1, creditsLive: true },
    "server meters 1 minute matching the confirmed receipt",
  );
  console.log("✓ 1. Exact ~903-char (89.85s) Thai+English boundary reproduction passes with 1 === 1 client/server parity");

  // ── 2. 1,000+ sweep across [1s..360s], half-minute boundaries, ttsSpeed [undefined..1.25], and whitespace ──
  const speeds: Array<number | undefined> = [undefined, 0.85, 0.9, 1.0, 1.08, 1.15, 1.25];
  const boundaryCenters = [30, 90, 150, 210, 270];
  const targetDurations: number[] = [];

  // Dense 0.05s grid across every [center - 0.6s .. center + 0.6s] half-minute boundary (5 × 25 = 125 points)
  for (const center of boundaryCenters) {
    for (let offset = -60; offset <= 60; offset += 5) {
      targetDurations.push(center + offset / 100);
    }
  }
  // Broad sweep from 1s to 360s (55 additional points -> 180 durations × 7 speeds = 1,260 combinations)
  for (let sec = 1; sec <= 360; sec += 7) {
    targetDurations.push(sec + 0.37);
  }

  const paddings = ["", "   ", "\n\t  ", "  \n  "];
  let totalChecked = 0;
  let mismatches = 0;

  for (let i = 0; i < targetDurations.length; i++) {
    const baseTargetSec = targetDurations[i];
    const coreScript = buildScriptForBaseSec(baseTargetSec);
    for (let sIdx = 0; sIdx < speeds.length; sIdx++) {
      const speed = speeds[sIdx];
      const pad = paddings[(i + sIdx) % paddings.length];
      const rawClientScript = `${pad}${coreScript}${pad}`;

      // Client side: useV2Project defaults p.ttsSpeed to 1 when unset
      const clientTtsSpeed = speed ?? 1;
      const clientEstSec = estimateScriptPacedDurationSec(rawClientScript, { ttsSpeed: clientTtsSpeed });
      const clientMinutes = buildReceipt({ ...baseReceiptInput, estSec: clientEstSec }).estMinutes;

      // useV2Job side: receiptEstSec for maxAiImages + wire body serialization
      const jobHookEstSec = estimateScriptPacedDurationSec(rawClientScript, { ttsSpeed: clientTtsSpeed });
      assert.equal(clientEstSec, jobHookEstSec, "RenderReceiptDialog and useV2Job estSec are 100% identical");

      // Server side: jobs/route.ts trims script and omits ttsSpeed when 1/undefined
      const wireTtsSpeed = typeof clientTtsSpeed === "number" && clientTtsSpeed !== 1 ? clientTtsSpeed : undefined;
      const serverScript = rawClientScript.trim();
      const serverPacedSec = estimateScriptPacedDurationSec(serverScript, {
        ttsSpeed: wireTtsSpeed,
        targetDurationSec: undefined,
      });
      const serverMinutes = minutesFromSeconds(serverPacedSec);

      totalChecked++;
      if (clientMinutes !== serverMinutes || clientEstSec !== serverPacedSec) {
        mismatches++;
        console.error("MISMATCH:", {
          baseTargetSec,
          speed,
          clientEstSec,
          serverPacedSec,
          clientMinutes,
          serverMinutes,
        });
      }
    }
  }

  assert.ok(totalChecked >= 1000, `expected >= 1,000 sweep cases, ran ${totalChecked}`);
  assert.equal(mismatches, 0, `expected 0 client/server mismatches across ${totalChecked} cases, got ${mismatches}`);

  // Also hammer the REAL POST /api/videos/jobs route across every half-minute danger zone
  // [89.50..89.99s], 90.00s, [149.50..149.99s], [209.50..209.99s], [269.50..269.99s] + speeds!
  const routeDangerCases: Array<{ label: string; script: string; ttsSpeed?: number }> = [
    { label: "89.55s @ 1.0x", script: buildSyntheticMixedScript(985, 0) }, // 985/11 = 89.5454s -> 89.55s -> 1m
    { label: "89.91s @ 1.0x", script: buildSyntheticMixedScript(989, 0) }, // 989/11 = 89.909s -> 89.91s -> 1m
    { label: "89.999s raw -> 90.00s paced", script: `  ${buildSyntheticMixedScript(1089, 0)}  `, ttsSpeed: 1.1 }, // 99/1.1=90s -> 2m
    { label: "90.00s @ 1.0x", script: buildSyntheticMixedScript(990, 0) }, // 990/11 = 90.00s -> 2m
    { label: "149.64s @ 1.0x", script: buildSyntheticMixedScript(1646, 0) }, // 149.636s -> 149.64s -> 2m
    { label: "149.91s @ 1.0x", script: buildSyntheticMixedScript(1649, 0) }, // 149.909s -> 149.91s -> 2m
    { label: "209.82s @ 1.0x", script: buildSyntheticMixedScript(2308, 0) }, // 209.818s -> 209.82s -> 3m
    { label: "269.73s @ 1.0x", script: buildSyntheticMixedScript(2967, 0) }, // 269.727s -> 269.73s -> 4m
    { label: "89.76s @ 0.85x", script: buildScriptForBaseSec(89.76 * 0.85), ttsSpeed: 0.85 },
    { label: "89.88s @ 1.15x", script: buildScriptForBaseSec(89.88 * 1.15), ttsSpeed: 1.15 },
    { label: "149.85s @ 1.25x", script: buildScriptForBaseSec(149.85 * 1.25), ttsSpeed: 1.25 },
  ];

  for (let idx = 0; idx < routeDangerCases.length; idx++) {
    const c = routeDangerCases[idx];
    const estSec = estimateScriptPacedDurationSec(c.script, { ttsSpeed: c.ttsSpeed ?? 1 });
    const quotedMin = buildReceipt({ ...baseReceiptInput, estSec }).estMinutes;
    const res = await invokeRealJobsPostRoute({
      idempotencyKey: `hero-144-danger-${idx}`,
      script: c.script,
      ...(c.ttsSpeed && c.ttsSpeed !== 1 ? { ttsSpeed: c.ttsSpeed } : {}),
      confirmedMeteredMinutes: quotedMin,
      voiceProvider: "gemini",
      stockSource: "stock",
      subtitleMode: "sentence",
      subtitlePosition: "bottom",
    });
    assert.equal(
      res.status,
      200,
      `route danger boundary (${c.label}, estSec=${estSec}s, min=${quotedMin}) must return 200, got ${res.status}`,
    );
    assert.deepEqual(res.createCalls[0].options.funding, { meteredMinutes: quotedMin, creditsLive: true });
  }
  console.log(`✓ 2. Boundary sweep passed: 0 mismatches across ${totalChecked} synthetic script × ttsSpeed cases + ${routeDangerCases.length} live route boundary checks`);

  // ── 3. Genuine stale receipt still returns 409 render_receipt_changed + Shell keeps receipt open ──
  const twoMinuteScript = buildScriptForBaseSec(130); // ~130s -> 2 minutes
  assert.equal(estimateScriptMeteredMinutes(twoMinuteScript), 2);
  const staleRes = await invokeRealJobsPostRoute({
    idempotencyKey: "hero-144-genuine-stale",
    script: twoMinuteScript,
    confirmedMeteredMinutes: 1,
    voiceProvider: "gemini",
    stockSource: "stock",
    subtitleMode: "sentence",
    subtitlePosition: "bottom",
  });
  assert.equal(staleRes.status, 409, "genuine stale receipt (1m sent for 130s/2m script) must still return 409");
  assert.deepEqual(staleRes.body, {
    error: "render_receipt_changed",
    message: "ประมาณการคลิปเปลี่ยนแล้ว กรุณาตรวจและยืนยันอีกครั้ง",
  });
  assert.equal(staleRes.createCalls.length, 0, "genuine stale receipt creates zero jobs");

  await verifyUseV2JobAndShellRecovery();
  console.log("✓ 3. Genuine stale receipt returns 409 render_receipt_changed and EditorV2Shell keeps RenderReceiptDialog open with toast.info");
  console.log("\nAll HERO-144 render receipt rounding & recovery checks passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
